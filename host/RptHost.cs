// Thin bridge between the Orca worker and the SAP Crystal SDK.
// Protocol: one JSON request per stdin line, one JSON answer per stdout line. Exits on EOF.
using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using CrystalDecisions.CrystalReports.Engine;
using CrystalDecisions.ReportAppServer.Controllers;
using CrystalDecisions.ReportAppServer.DataDefModel;
using CrystalDecisions.ReportAppServer.ReportDefModel;
using Dict = System.Collections.Generic.Dictionary<string, object>;
using RasSection = CrystalDecisions.ReportAppServer.ReportDefModel.Section;
using RasArea = CrystalDecisions.ReportAppServer.ReportDefModel.ISCRArea;
using ReportDocument = CrystalDecisions.CrystalReports.Engine.ReportDocument;
using RasFont = CrystalDecisions.ReportAppServer.ReportDefModel.Font;
using RasFieldObject = CrystalDecisions.ReportAppServer.ReportDefModel.ISCRFieldObject;
using RasTextObject = CrystalDecisions.ReportAppServer.ReportDefModel.ISCRTextObject;

/// The language of what a person is told. Each command says it; without one, RPTKIT_LANG does.
static class Lang {
  static bool vi;
  public static void Use(string name) { vi = (name ?? Environment.GetEnvironmentVariable("RPTKIT_LANG")) == "vi"; }
  public static string T(string vietnamese, string english) { return vi ? vietnamese : english; }
}

static class Program {
  static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue, RecursionLimit = 100 };
  static readonly Dictionary<string, Doc> Docs = new Dictionary<string, Doc>();
  static long clock;
  const int MaxDocs = 8;

  static int Main() {
    var t = new Thread(Loop);
    t.SetApartmentState(ApartmentState.STA);
    t.Start();
    t.Join();
    return 0;
  }

  static void Loop() {
    var utf8 = new UTF8Encoding(false);
    var input = new StreamReader(Console.OpenStandardInput(), utf8);
    var output = new StreamWriter(Console.OpenStandardOutput(), utf8) { AutoFlush = true, NewLine = "\n" };
    Console.SetOut(TextWriter.Null); // nothing but answers may reach the pipe
    string line;
    while ((line = input.ReadLine()) != null) {
      if (line.Length == 0) continue;
      object id = null;
      var answer = new Dict();
      try {
        var req = Json.Deserialize<Dict>(line);
        req.TryGetValue("id", out id);
        answer["result"] = Handle(req);
      } catch (Exception e) {
        var inner = e;
        while (inner.InnerException != null) inner = inner.InnerException;
        answer["error"] = inner.Message.Trim();
        if (Environment.GetEnvironmentVariable("RPT_TRACE") != null) Console.Error.WriteLine(inner.StackTrace);
        if (e is GoneException) answer["gone"] = true;
      }
      answer["id"] = id;
      output.WriteLine(Json.Serialize(answer));
    }
    foreach (var d in Docs.Values) d.Close();
  }

  static readonly Dictionary<string, Preview> Previews = new Dictionary<string, Preview>();
  static object ShowPreview(string cmd, string key, Dict r) {
    if (cmd == "preview") {
      var made = new Preview(r); // a failure leaves the preview shown before as it was
      Previews[key] = made;
      return made.Info();
    }
    // Real data is not kept once the preview closes.
    if (cmd == "drop") { Previews.Remove(key); return true; }
    if (cmd == "printInfo") return Doc.PrintInfo((string)r["path"]);
    Preview p;
    if (!Previews.TryGetValue(key, out p)) throw new GoneException();
    if (cmd == "pdf") { p.Pdf((string)r["path"]); return true; }
    p.Page((int)r["index"], (int)r["width"], (string)r["path"]);
    return true;
  }

  static object Handle(Dict r) {
    object lang;
    r.TryGetValue("lang", out lang);
    Lang.Use(lang as string);
    var cmd = (string)r["cmd"];
    if (cmd == "ping") return typeof(ReportDocument).Assembly.GetName().Version.ToString();
    var key = (string)r["doc"];
    if (cmd == "preview" || cmd == "page" || cmd == "pdf" || cmd == "drop" || cmd == "printInfo") return ShowPreview(cmd, key, r);
    Doc doc;
    if (cmd == "open") {
      if (Docs.TryGetValue(key, out doc)) { Docs.Remove(key); doc.Close(); }
      while (Docs.Count >= MaxDocs) {
        var old = Docs.OrderBy(p => p.Value.Used).First();
        Docs.Remove(old.Key);
        old.Value.Close();
      }
      doc = new Doc((string)r["path"]);
      doc.Used = ++clock;
      Docs[key] = doc;
      return doc.Model();
    }
    if (!Docs.TryGetValue(key, out doc)) {
      if (cmd == "close") return true;
      throw new GoneException();
    }
    if (doc.Failed && cmd != "close") { Docs.Remove(key); doc.Close(); throw new GoneException(); }
    doc.Used = ++clock;
    if (r.ContainsKey("scope")) doc.Use((string)r["scope"]);
    switch (cmd) {
      case "edit": return doc.Edit((IList)r["ops"]);
      case "model": return doc.Model();
      case "places": return doc.FieldPlaces();
      case "copy": return doc.Copy((IList)r["names"]);
      case "clipboard": return Doc.Clipboard();
      case "undo": return doc.Undo();
      case "redo": return doc.Redo();
      case "checkFilter": return doc.CheckFilter((string)r["text"], (bool)r["group"]);
      case "check": return doc.Check((string)r["name"], (string)r["text"]);
      case "save": doc.Save((string)r["path"]); return true;
      case "close": Docs.Remove(key); doc.Close(); return true;
    }
    throw new Exception("Unknown command: " + cmd);
  }
}

class GoneException : Exception { public GoneException() : base("Report is no longer open") { } }

/// One reversible change. Do runs again on redo.
class Step { public Action Do; public Action Undo; }

/// What an edit touched, so the editor redraws only that.
class Touched {
  public readonly HashSet<string> Objects = new HashSet<string>();
  public readonly HashSet<string> Sections = new HashSet<string>();
  public readonly HashSet<string> Formulas = new HashSet<string>();
  /** Sections were added or removed: the editor gets the whole list again. */
  public bool Layout;
  /** Filters or sorting changed. */
  public bool Data;
  /** So much may have changed that the editor gets the whole report again. */
  public bool Full;
}

class Batch { public string Scope; public List<Step> Steps = new List<Step>(); public Touched Touched = new Touched(); }

partial class Doc {
  static string T(string vietnamese, string english) { return Lang.T(vietnamese, english); }

  ReportDocument report;
  ISCRReportDefController2 defs;
  ISCRDataDefController data;
  readonly List<string> snapshots = new List<string>();
  readonly Stack<Batch> undo = new Stack<Batch>();
  readonly Stack<Batch> redo = new Stack<Batch>();
  Dictionary<string, ISCRReportObject> texts; // copies of text objects from when the current batch began
  public long Used;

  public Doc(string path) { original = File.ReadAllBytes(path); Load(path); }

  void Load(string path) {
    var next = new ReportDocument();
    try {
      next.Load(path);
      Bind(next, scope);
    } catch { Free(next); throw; }
    var old = report;
    report = next;
    unsettled.Clear(); // what was saved is already settled
    if (old != null) Free(old);
  }

  static void Free(ReportDocument r) { try { r.Close(); } catch { } try { r.Dispose(); } catch { } }
  public void Close() {
    Free(report);
    foreach (var f in snapshots) try { File.Delete(f); } catch { }
  }

  /// After a failed save Crystal drops the pending edits, and the next save "succeeds" without them.
  /// So a report that failed once is never saved again: the editor reads its last good copy back.
  public bool Failed;
  public void Save(string path) {
    try { Write(path); } catch { Failed = true; throw; }
  }

  // ---- reading ----

  ISCRReportObject Find(string name) {
    var o = defs.ReportDefinition.FindObjectByName(name);
    if (o == null) throw new Exception(T("Không tìm thấy đối tượng ", "Object not found: ") + name);
    return o;
  }
  RasSection FindSection(string name) {
    var s = defs.ReportDefinition.FindSectionByName(name);
    if (s == null) throw new Exception(T("Không tìm thấy section ", "Section not found: ") + name);
    return s;
  }

  public Dict Model() {
    // Read first: after the RAS calls below the engine can fail to answer these.
    var po = report.PrintOptions;
    int width = po.PageContentWidth, height = po.PageContentHeight;
    var m = po.PageMargins;
    var sections = AllSections();
    var objects = new List<object>();
    foreach (var o in AllObjects()) objects.Add(Info(o));
    var formulas = new List<object>();
    var seen = new HashSet<string>(); // Crystal lists broken formulas twice
    foreach (var f in Formulas()) if (seen.Add(f.Name)) formulas.Add(FormulaInfo(f));
    // A subreport may be wider than the page it is printed on.
    if (scope != null) foreach (var o in AllObjects()) width = Math.Max(width, o.Left + o.Width);
    return new Dict {
      { "scope", scope }, { "data", DataInfo() },
      { "width", width }, { "height", height }, { "page", PageInfo() },
      { "margins", new[] { m.leftMargin, m.topMargin, m.rightMargin, m.bottomMargin } },
      { "sections", sections }, { "objects", objects }, { "formulas", formulas }, { "fields", Fields() },
      { "canUndo", undo.Count > 0 }, { "canRedo", redo.Count > 0 }
    };
  }

  static Dict SectionInfo(RasSection s, int kind) {
    var f = s.Format;
    var d = new Dict {
      { "name", s.Name }, { "kind", kind }, { "h", s.Height }, { "sup", f.EnableSuppress },
      { "bg", Color(f.BackgroundColor) }, { "npb", f.EnableNewPageBefore }, { "npa", f.EnableNewPageAfter },
      { "keep", f.EnableKeepTogether }, { "blank", f.EnableSuppressIfBlank }, { "under", f.EnableUnderlaySection },
      { "bottom", f.EnablePrintAtBottomOfPage }
    };
    var c = Text(f.ConditionFormulas[CrSectionAreaFormatConditionFormulaTypeEnum.crSectionAreaConditionFormulaTypeEnableSuppress]);
    if (c != "") d["csup"] = c;
    return d;
  }
  static string Text(ConditionFormula c) { return c == null ? "" : c.Text ?? ""; }
  List<object> AllSections() {
    var list = new List<object>();
    foreach (RasArea area in defs.ReportDefinition.Areas)
      foreach (RasSection s in area.Sections) list.Add(SectionInfo(s, (int)area.Kind));
    return list;
  }
  /** The area a section is in, and where in it. */
  RasArea AreaOf(string section, out int index) {
    foreach (RasArea area in defs.ReportDefinition.Areas) {
      index = 0;
      foreach (RasSection s in area.Sections) { if (s.Name == section) return area; index++; }
    }
    throw new Exception(T("Không tìm thấy section ", "Section not found: ") + section);
  }
  RasArea FindArea(string name) {
    foreach (RasArea area in defs.ReportDefinition.Areas) if (area.Name == name) return area;
    throw new Exception("Area not found: " + name);
  }

  // Formulas are read and written through RAS only: the engine's list misses formulas added here.
  IEnumerable<FormulaField> Formulas() { foreach (ISCRField f in data.DataDefinition.FormulaFields) yield return (FormulaField)f; }
  FormulaField FindFormula(string name) { return Formulas().FirstOrDefault(f => f.Name == name); }
  void SetFormulaText(string name, string text) {
    var f = FindFormula(name);
    if (f == null) throw new Exception(T("Không tìm thấy công thức ", "Formula not found: ") + name);
    var copy = (FormulaField)f.Clone(true);
    copy.Text = text;
    data.FormulaFieldController.Modify(f, copy);
    broken = null;
  }

  static Dict FormulaInfo(FormulaField f) {
    return new Dict { { "name", f.Name }, { "text", f.Text ?? "" }, { "used", f.UseCount } };
  }

  Dict Info(ISCRReportObject o) {
    var d = ObjectInfo(o);
    if (BrokenFormula(o) != null) d["locked"] = WhyFixed(o);
    return d;
  }

  static Dict ObjectInfo(ISCRReportObject o) {
    var d = new Dict {
      { "name", o.Name }, { "kind", (int)o.Kind }, { "sec", o.SectionName },
      { "x", o.Left }, { "y", o.Top }, { "w", o.Width }, { "h", o.Height }
    };
    if (o.Format != null) {
      var c = Text(o.Format.ConditionFormulas[CrObjectFormatConditionFormulaTypeEnum.crObjectFormatConditionFormulaTypeEnableSuppress]);
      if (c != "") d["csup"] = c;
      d["sup"] = o.Format.EnableSuppress;
      d["grow"] = o.Format.EnableCanGrow;
      d["al"] = (int)o.Format.HorizontalAlignment;
      d["rot"] = (int)o.Format.TextRotationAngle;
    }
    var line = o as ISCRDrawingObject;
    var sub = o as ISCRSubreportObject;
    if (sub != null) d["sub"] = sub.SubreportName;
    if (line != null) {
      d["x2"] = line.Right; d["y2"] = line.Bottom; d["sec2"] = line.EndSectionName;
      d["style"] = (int)line.LineStyle; d["thick"] = line.LineThickness; d["color"] = Color(line.LineColor);
      var box = o as ISCRBoxObject;
      if (box != null) d["fill"] = Color(box.FillColor);
      return d;
    }
    var b = o.Border;
    if (b != null) {
      var sides = new[] { (int)b.LeftLineStyle, (int)b.TopLineStyle, (int)b.RightLineStyle, (int)b.BottomLineStyle };
      if (sides.Any(x => x != 0)) { d["border"] = sides; d["bc"] = Color(b.BorderColor); }
      d["bg"] = Color(b.BackgroundColor);
    }
    var text = o as RasTextObject;
    if (text != null) {
      d["text"] = TextRuns.Read(text);
      if (text.Paragraphs.Count > 0) d["al"] = (int)text.Paragraphs[0].Alignment;
      PutFont(d, TextRuns.FirstFont(text));
      var runs = TextRuns.Formats(text);
      if (runs.Count > 1) d["runs"] = runs;
      return d;
    }
    var field = o as RasFieldObject;
    if (field != null) {
      d["ds"] = field.DataSource;
      d["vt"] = (int)field.FieldValueType;
      PutFont(d, field.FontColor);
      if (field.FontColor != null) {
        var c = Text(field.FontColor.ConditionFormulas[CrFontColorConditionFormulaTypeEnum.crFontColorConditionFormulaTypeColor]);
        if (c != "") d["ccolor"] = c;
      }
      var fmt = FormatInfo(field);
      if (fmt != null) d["fmt"] = fmt;
    }
    return d;
  }

  static bool IsNumber(CrFieldValueTypeEnum t) { var v = (int)t; return v <= 7 || v == 16 || v == 17 || v == 18; }
  static bool IsDate(CrFieldValueTypeEnum t) { return t == CrFieldValueTypeEnum.crFieldValueTypeDateField || t == CrFieldValueTypeEnum.crFieldValueTypeDateTimeField; }

  /** Number and date settings of a field, in short keys the editor shares. */
  static Dict FormatInfo(RasFieldObject field) {
    var f = field.FieldFormat;
    if (f == null) return null;
    var d = new Dict();
    if (f.CommonFormat != null) { d["sys"] = f.CommonFormat.EnableSystemDefault; d["dup"] = f.CommonFormat.EnableSuppressIfDuplicated; }
    var n = f.NumericFormat;
    if (IsNumber(field.FieldValueType) && n != null) {
      d["dp"] = n.NDecimalPlaces; d["thou"] = n.ThousandsSeparator; d["ts"] = n.ThousandSymbol ?? ""; d["dsym"] = n.DecimalSymbol ?? "";
      d["neg"] = (int)n.NegativeFormat; d["cur"] = (int)n.CurrencySymbolFormat; d["cs"] = n.CurrencySymbol ?? "";
      d["cpos"] = (int)n.CurrencyPosition; d["zero"] = n.EnableSuppressIfZero;
    }
    var t = f.DateFormat;
    if (IsDate(field.FieldValueType) && t != null) {
      d["dsys"] = (int)t.SystemDefaultType; d["order"] = (int)t.DateOrder; d["day"] = (int)t.DayFormat;
      d["month"] = (int)t.MonthFormat; d["year"] = (int)t.YearFormat; d["s1"] = t.DateFirstSeparator ?? ""; d["s2"] = t.DateSecondSeparator ?? "";
      if (field.FieldValueType == CrFieldValueTypeEnum.crFieldValueTypeDateTimeField && f.DateTimeFormat != null) d["dto"] = (int)f.DateTimeFormat.DateTimeOrder;
    }
    return d;
  }

  static void SetFormat(RasFieldObject field, Dict props) {
    if (field == null || field.FieldFormat == null) throw new Exception(T("Chỉ field mới có định dạng số/ngày.", "Only fields have number and date formats."));
    var f = field.FieldFormat;
    var n = f.NumericFormat;
    var t = f.DateFormat;
    foreach (var p in props) {
      var v = p.Value;
      if ((p.Key == "dp" || p.Key == "thou" || p.Key == "ts" || p.Key == "dsym" || p.Key == "neg" || p.Key == "cur" || p.Key == "cs" || p.Key == "cpos" || p.Key == "zero") && (n == null || !IsNumber(field.FieldValueType)))
        throw new Exception(T("Field này không phải kiểu số.", "This field is not a number."));
      if ((p.Key == "dsys" || p.Key == "order" || p.Key == "day" || p.Key == "month" || p.Key == "year" || p.Key == "s1" || p.Key == "s2" || p.Key == "dto") && (t == null || !IsDate(field.FieldValueType)))
        throw new Exception(T("Field này không phải kiểu ngày.", "This field is not a date."));
      switch (p.Key) {
        case "sys": f.CommonFormat.EnableSystemDefault = (bool)v; break;
        case "dup": f.CommonFormat.EnableSuppressIfDuplicated = (bool)v; break;
        case "dp": {
          var places = Math.Max(0, Math.Min(10, Convert.ToInt32(v)));
          n.NDecimalPlaces = places;
          n.RoundingFormat = (CrRoundingTypeEnum)(11 - places); // round to what is shown, as the Designer does
          break;
        }
        case "thou": n.ThousandsSeparator = (bool)v; break;
        case "ts": n.ThousandSymbol = (string)v; break;
        case "dsym": n.DecimalSymbol = (string)v; break;
        case "neg": n.NegativeFormat = (CrNegativeTypeEnum)Convert.ToInt32(v); break;
        case "cur": n.CurrencySymbolFormat = (CrCurrencySymbolTypeEnum)Convert.ToInt32(v); break;
        case "cs": n.CurrencySymbol = (string)v; break;
        case "cpos": n.CurrencyPosition = (CrCurrencyPositionFormatEnum)Convert.ToInt32(v); break;
        case "zero": n.EnableSuppressIfZero = (bool)v; break;
        case "dsys": t.SystemDefaultType = (CrDateSystemDefaultTypeEnum)Convert.ToInt32(v); break;
        case "order": t.DateOrder = (CrDateOrderEnum)Convert.ToInt32(v); break;
        case "day": t.DayFormat = (CrDayFormatEnum)Convert.ToInt32(v); break;
        case "month": t.MonthFormat = (CrMonthFormatEnum)Convert.ToInt32(v); break;
        case "year": t.YearFormat = (CrYearFormatEnum)Convert.ToInt32(v); break;
        case "s1": t.DateFirstSeparator = (string)v; break;
        case "s2": t.DateSecondSeparator = (string)v; break;
        case "dto":
          if (f.DateTimeFormat == null) throw new Exception(T("Field này không có phần giờ.", "This field has no time part."));
          f.DateTimeFormat.DateTimeOrder = (CrDateTimeOrderEnum)Convert.ToInt32(v);
          break;
        default: throw new Exception("Unknown format: " + p.Key);
      }
    }
  }

  static ConditionFormula Condition(string text) {
    return new ConditionFormulaClass { Text = text, Syntax = CrFormulaSyntaxEnum.crFormulaSyntaxCrystal };
  }

  static void PutFont(Dict d, FontColor fc) {
    if (fc == null) return;
    d["color"] = Color(fc.Color);
    if (fc.Font == null) return;
    d["font"] = fc.Font.Name; d["size"] = fc.Font.Size;
    d["b"] = fc.Font.Bold; d["i"] = fc.Font.Italic; d["u"] = fc.Font.Underline;
  }

  // Crystal keeps COLORREF (0x00BBGGRR); 0xFFFFFFFF means none.
  static string Color(uint c) {
    if (c >= 0x01000000) return null;
    return "#" + ((c & 255) << 16 | (c & 0xff00) | (c >> 16 & 255)).ToString("x6");
  }
  static uint Color(string s) {
    if (string.IsNullOrEmpty(s)) return 0xFFFFFFFF;
    var c = Convert.ToUInt32(s.TrimStart('#'), 16);
    return (c & 255) << 16 | (c & 0xff00) | (c >> 16 & 255);
  }

  // ---- clipboard, shared by every open report ----

  static List<ISCRReportObject> clips = new List<ISCRReportObject>();
  static List<int> clipKinds = new List<int>();

  public int Copy(IList names) {
    var next = new List<ISCRReportObject>();
    var kinds = new List<int>();
    foreach (string n in names) {
      var o = Find(n);
      RefuseFixed(o);
      next.Add(o.Clone(true));
      foreach (RasArea area in defs.ReportDefinition.Areas)
        foreach (RasSection s in area.Sections) if (s.Name == o.SectionName) kinds.Add((int)area.Kind);
    }
    clips = next;
    clipKinds = kinds;
    return clips.Count;
  }

  public static List<object> Clipboard() {
    return clips.Select((o, i) => { var d = ObjectInfo(o); d["secKind"] = clipKinds[i]; return (object)d; }).ToList();
  }

  /// A pasted object may name fields this report does not have.
  void RequireFields(ISCRReportObject o) {
    var names = new List<string>();
    var field = o as RasFieldObject;
    if (field != null) names.Add(field.DataSource);
    var text = o as RasTextObject;
    if (text != null)
      foreach (Paragraph p in text.Paragraphs)
        foreach (ISCRParagraphElement e in p.ParagraphElements) {
          var f = e as ISCRParagraphFieldElement;
          if (f != null) names.Add(f.DataSource);
        }
    foreach (var n in names)
      if (n != null && n.StartsWith("{") && data.FindFieldByFormulaForm(n) == null)
        throw new Exception(T("Report này không có field " + n + " nên không dán được.", "This report has no field " + n + ", so it cannot be pasted."));
  }

  // ---- editing ----

  public Dict Edit(IList ops) {
    texts = null;
    var batch = new Batch { Scope = scope };
    wanted = Places();
    var added = new List<string>();
    try {
      foreach (Dict op in ops) {
        var step = Plan(op, batch.Touched, added);
        step.Do();
        batch.Steps.Add(step);
        Watch(batch.Touched);
      }
    } catch {
      // All or nothing: a half-applied batch would leave the editor and the report apart.
      for (var i = batch.Steps.Count - 1; i >= 0; i--) { batch.Steps[i].Undo(); Watch(batch.Touched); }
      wanted = Places(); // undoing put the intended places back
      throw;
    }
    Hold(wanted);
    undo.Push(batch);
    redo.Clear();
    var patch = Patch(batch.Touched);
    patch["added"] = added;
    if (connected != null) { patch["connected"] = connected; connected = null; }
    return patch;
  }

  public Dict Undo() {
    texts = null;
    if (undo.Count == 0) return Patch(new Touched());
    var b = undo.Pop();
    Follow(b);
    wanted = Places();
    for (var i = b.Steps.Count - 1; i >= 0; i--) { b.Steps[i].Undo(); Watch(b.Touched); }
    Hold(wanted);
    redo.Push(b);
    return Patch(b.Touched);
  }

  public Dict Redo() {
    texts = null;
    if (redo.Count == 0) return Patch(new Touched());
    var b = redo.Pop();
    Follow(b);
    wanted = Places();
    foreach (var s in b.Steps) { s.Do(); Watch(b.Touched); }
    Hold(wanted);
    undo.Push(b);
    return Patch(b.Touched);
  }

  /// Undo may reach a change made in another subreport: go there, and tell the editor.
  void Follow(Batch b) {
    if (b.Scope == scope) return;
    Use(b.Scope);
    moved = true;
  }
  bool moved;

  Dict Patch(Touched t) {
    if (t.Full || moved) {
      moved = false;
      return new Dict { { "model", Model() }, { "canUndo", undo.Count > 0 }, { "canRedo", redo.Count > 0 } };
    }
    var objects = new List<object>();
    var removed = new List<string>();
    foreach (var n in t.Objects) {
      var o = defs.ReportDefinition.FindObjectByName(n);
      if (o == null) removed.Add(n); else objects.Add(Info(o));
    }
    var sections = new List<object>();
    foreach (RasArea area in defs.ReportDefinition.Areas)
      foreach (RasSection s in area.Sections)
        if (t.Sections.Contains(s.Name)) sections.Add(SectionInfo(s, (int)area.Kind));
    var formulas = new List<object>();
    var gone = new List<string>();
    foreach (var n in t.Formulas) {
      var f = FindFormula(n);
      if (f == null) gone.Add(n); else formulas.Add(FormulaInfo(f));
    }
    var patch = new Dict {
      { "objects", objects }, { "removed", removed }, { "sections", sections }, { "formulas", formulas }, { "formulasRemoved", gone },
      { "canUndo", undo.Count > 0 }, { "canRedo", redo.Count > 0 }
    };
    if (t.Layout) patch["layout"] = AllSections();
    if (t.Data || t.Layout) patch["data"] = DataInfo();
    return patch;
  }

  Step Plan(Dict op, Touched touched, List<string> added) {
    switch ((string)op["op"]) {
      case "set": {
        var name = (string)op["name"];
        touched.Objects.Add(name);
        var before = Find(name).Clone(true);
        if (BrokenFormula(before) != null) throw new Exception(WhyFixed(before));
        var after = before.Clone(true);
        var props = (Dict)op["props"];
        foreach (var key in new[] { "csup", "ccolor" })
          if (props.ContainsKey(key)) RequireCondition((string)props[key], key == "csup" ? T("Điều kiện ẩn", "Suppress condition") : T("Màu theo điều kiện", "Conditional font color"), before as RasFieldObject);
        Apply(after, props);
        return new Step {
          Do = () => { defs.ReportObjectController.Modify(Find(name), after.Clone(true)); Expect(after); },
          Undo = () => { defs.ReportObjectController.Modify(Find(name), before.Clone(true)); Expect(before); }
        };
      }
      case "delete": {
        var name = (string)op["name"];
        touched.Objects.Add(name);
        var live = defs.ReportDefinition.FindObjectByName(name);
        // A column heading goes with its field, so it may already be gone in the same batch.
        if (live == null && touched.Objects.Contains(name) && texts != null) return new Step { Do = () => { }, Undo = () => { } };
        if (live == null) throw new Exception(T("Không tìm thấy đối tượng ", "Object not found: ") + name);
        var section = live.SectionName;
        // SDK bug: once a subreport is removed, closing the report corrupts memory and kills this process.
        if (live.Kind == CrReportObjectKindEnum.crReportObjectKindSubreport)
          throw new Exception(T("Crystal SDK bị lỗi khi xóa subreport. Hãy dùng Ẩn (Suppress) thay cho xóa.", "The Crystal SDK fails when a subreport is deleted. Suppress it instead."));
        if (WhyFixed(live) != null) {
          // Crystal would not take this object back intact, so undo returns to a saved copy instead.
          var snapshot = Path.Combine(Path.GetTempPath(), "orca-rpt-" + Guid.NewGuid().ToString("N") + ".rpt");
          snapshots.Add(snapshot);
          return new Step {
            Do = () => { Save(snapshot); defs.ReportObjectController.Remove(Find(name)); },
            Undo = () => Load(snapshot)
          };
        }
        var copy = live.Clone(true);
        List<ISCRReportObject> headings = null;
        return new Step {
          Do = () => headings = Remove(name, touched),
          Undo = () => { AddTo(copy, section); Expect(copy); foreach (var x in headings) { AddTo(x, x.SectionName); Expect(x); } }
        };
      }
      case "move": { // to another section, under the same name
        var name = (string)op["name"];
        touched.Objects.Add(name);
        var before = Find(name).Clone(true);
        if (before is ISCRDrawingObject) throw new Exception(T("Đường kẻ và khung không chuyển sang section khác được", "Lines and boxes stay in their section"));
        var after = before.Clone(true);
        string from = before.SectionName, to = (string)op["sec"];
        after.Left = Convert.ToInt32(op["x"]); after.Top = Convert.ToInt32(op["y"]); after.SectionName = to;
        FindSection(to);
        RefuseFixed(before);
        return new Step {
          Do = () => { Swap(name, after, to, from, before, touched); Expect(after); },
          Undo = () => { Swap(name, before, from, to, after, touched); Expect(before); }
        };
      }
      case "add": return PlanAdd(op, touched, added);
      case "section": {
        var name = (string)op["name"];
        touched.Sections.Add(name);
        var s = FindSection(name);
        if (op.ContainsKey("h")) {
          int was = s.Height, now = Convert.ToInt32(op["h"]);
          return new Step {
            Do = () => defs.ReportSectionController.SetProperty(FindSection(name), CrReportSectionPropertyEnum.crReportSectionPropertyHeight, now),
            Undo = () => defs.ReportSectionController.SetProperty(FindSection(name), CrReportSectionPropertyEnum.crReportSectionPropertyHeight, was)
          };
        }
        var old = s.Format.Clone(true);
        var format = s.Format.Clone(true);
        foreach (var p in op) {
          switch (p.Key) {
            case "op": case "name": break;
            case "sup": format.EnableSuppress = (bool)p.Value; break;
            case "npb": format.EnableNewPageBefore = (bool)p.Value; break;
            case "npa": format.EnableNewPageAfter = (bool)p.Value; break;
            case "keep": format.EnableKeepTogether = (bool)p.Value; break;
            case "blank": format.EnableSuppressIfBlank = (bool)p.Value; break;
            case "under": format.EnableUnderlaySection = (bool)p.Value; break;
            case "bottom": format.EnablePrintAtBottomOfPage = (bool)p.Value; break;
            case "csup": {
              var text = (string)p.Value;
              RequireCondition(text, T("Điều kiện ẩn section", "Section suppress condition"), null);
              if (string.IsNullOrWhiteSpace(text)) format.ConditionFormulas.RemoveFormula(CrSectionAreaFormatConditionFormulaTypeEnum.crSectionAreaConditionFormulaTypeEnableSuppress);
              else format.ConditionFormulas[CrSectionAreaFormatConditionFormulaTypeEnum.crSectionAreaConditionFormulaTypeEnableSuppress] = Condition(text);
              break;
            }
            default: throw new Exception("Unknown section setting: " + p.Key);
          }
        }
        return new Step {
          Do = () => defs.ReportSectionController.SetProperty(FindSection(name), CrReportSectionPropertyEnum.crReportSectionPropertyFormat, format),
          Undo = () => defs.ReportSectionController.SetProperty(FindSection(name), CrReportSectionPropertyEnum.crReportSectionPropertyFormat, old)
        };
      }
      case "addSection": return PlanAddSection(op, touched);
      case "deleteSection": return PlanDeleteSection(op, touched);
      case "picture": return PlanPicture(op, touched, added);
      case "formulaAdd": return PlanFormulaAdd(op, touched);
      case "formulaDelete": return PlanFormulaDelete(op, touched);
      case "formula": {
        var name = (string)op["name"];
        var text = (string)op["text"];
        var error = Check(name, text);
        if (error != null) throw new Exception(error);
        var counted = RunningNaming("{@" + name + "}");
        if (counted != null && UsesTotals(text, new HashSet<string>(StringComparer.OrdinalIgnoreCase)))
          throw new Exception(T("Running total #" + counted + " đang dùng @" + name + " nên công thức này không được dùng tổng hay running total.",
            "Running total #" + counted + " uses @" + name + ", so this formula cannot use summaries or running totals."));
        touched.Formulas.Add(name);
        var was = FindFormula(name).Text ?? "";
        return new Step {
          Do = () => SetFormulaText(name, text),
          Undo = () => SetFormulaText(name, was)
        };
      }
    }
    return PlanData(op, touched, added);
  }

  /// Removes an object. Crystal takes a field's column heading along; returns copies of those.
  List<ISCRReportObject> Remove(string name, Touched touched) {
    var lost = new List<ISCRReportObject>();
    var o = Find(name);
    if (!(o is RasFieldObject)) { defs.ReportObjectController.Remove(o); return lost; }
    if (texts == null) {
      texts = new Dictionary<string, ISCRReportObject>();
      foreach (var t in Texts()) texts[t.Name] = t.Clone(true);
    }
    var before = Texts().Select(t => t.Name).ToList();
    defs.ReportObjectController.Remove(o);
    var after = new HashSet<string>(Texts().Select(t => t.Name));
    foreach (var n in before) if (!after.Contains(n) && texts.ContainsKey(n)) { lost.Add(texts[n]); touched.Objects.Add(n); }
    return lost;
  }
  IEnumerable<ISCRReportObject> Texts() {
    foreach (RasArea area in defs.ReportDefinition.Areas)
      foreach (RasSection s in area.Sections)
        foreach (ISCRReportObject x in s.ReportObjects)
          if (x is RasTextObject) yield return x;
  }

  void AddTo(ISCRReportObject o, string section) {
    var add = new Action(() => defs.ReportObjectController.Add(o.Clone(true), FindSection(section), -1));
    var field = o as RasFieldObject;
    var blank = field == null ? null : BlankFormula(field.DataSource);
    if (blank == null) { add(); return; }
    // Applications often fill empty formulas at run time. Crystal refuses to add a field whose
    // formula has no type yet, so the formula is an empty string just while the field goes in.
    var was = blank.Text ?? "";
    SetFormulaText(blank.Name, "''");
    try { add(); } finally { SetFormulaText(blank.Name, was); }
  }

  /// Formulas that do not compile here: they name a missing field, or need a UFL this machine lacks.
  HashSet<string> Broken() {
    if (broken != null) return broken;
    broken = new HashSet<string>();
    foreach (ISCRField f in data.DataDefinition.FormulaFields)
      if (f.Type == CrFieldValueTypeEnum.crFieldValueTypeUnknownField && !string.IsNullOrWhiteSpace(((FormulaField)f).Text)) broken.Add(f.FormulaForm);
    return broken;
  }
  HashSet<string> broken;

  /// The broken formula an object shows, or null. Crystal cannot save a change to such an object.
  string BrokenFormula(ISCRReportObject o) {
    if (Broken().Count == 0) return null;
    var field = o as RasFieldObject;
    if (field != null) return field.DataSource != null && Broken().Contains(field.DataSource) ? field.DataSource : null;
    var text = o as RasTextObject;
    if (text != null)
      foreach (Paragraph p in text.Paragraphs)
        foreach (ISCRParagraphElement e in p.ParagraphElements) {
          var f = e as ISCRParagraphFieldElement;
          if (f != null && f.DataSource != null && Broken().Contains(f.DataSource)) return f.DataSource;
        }
    return null;
  }
  /// Why an object cannot be removed and added again, or null when it can.
  /// Found by testing: a re-added running total makes the whole report fail to save.
  string WhyFixed(ISCRReportObject o) {
    var field = o as RasFieldObject;
    var text = o as RasTextObject;
    var bad = BrokenFormula(o);
    if (bad != null) return T("Công thức " + bad + " không chạy được trên máy này (thiếu field hoặc thiếu thư viện UFL, ví dụ font barcode), nên Crystal không lưu được thay đổi ở đây. Hãy sửa công thức hoặc cài UFL trước.",
      "Formula " + bad + " does not run on this computer (a missing field, or a missing UFL such as a barcode font library), so Crystal cannot save changes here. Fix the formula or install the UFL first.");
    if (field != null && o.Kind == CrReportObjectKindEnum.crReportObjectKindField)
      return field.DataSource != null && field.DataSource.Contains("{#") ? T("Running total không chuyển section hoặc nhân đôi được.", "A running total cannot be moved to another section or duplicated.") : null;
    if (text != null && o.Kind == CrReportObjectKindEnum.crReportObjectKindText)
      return TextRuns.Read(text).Contains("{#") ? T("Text chứa running total không chuyển section hoặc nhân đôi được.", "A text object holding a running total cannot be moved to another section or duplicated.") : null;
    var drawing = o as ISCRDrawingObject;
    if (drawing != null && (string.IsNullOrEmpty(drawing.EndSectionName) || drawing.EndSectionName == drawing.SectionName)) return null;
    return T("Loại đối tượng này không chuyển section hoặc nhân đôi được.", "This kind of object cannot be moved to another section or duplicated.");
  }
  void RefuseFixed(ISCRReportObject o) {
    var why = WhyFixed(o);
    if (why != null) throw new Exception(why);
  }

  FormulaField BlankFormula(string ds) {
    if (ds == null || !ds.StartsWith("{@")) return null;
    foreach (var f in Formulas())
      if (string.Equals(f.FormulaForm, ds, StringComparison.OrdinalIgnoreCase)) return string.IsNullOrWhiteSpace(f.Text) ? f : null;
    return null;
  }

  void Swap(string name, ISCRReportObject next, string section, string oldSection, ISCRReportObject old, Touched touched) {
    var headings = Remove(name, touched);
    try { AddTo(next, section); }
    catch { AddTo(old, oldSection); throw; }
    finally { foreach (var x in headings) AddTo(x, x.SectionName); }
  }


  Step PlanAdd(Dict op, Touched touched, List<string> added) {
    var section = (string)op["sec"];
    var ds = op.ContainsKey("ds") ? (string)op["ds"] : null;
    ISCRReportObject o;
    if (op.ContainsKey("copy")) {
      o = Find((string)op["copy"]).Clone(true);
    } else if (op.ContainsKey("clip")) {
      o = clips[(int)op["clip"]].Clone(true);
      RequireFields(o);
    } else if (op.ContainsKey("shape")) {
      var box = (string)op["shape"] == "box";
      ISCRDrawingObject d = box
        ? (ISCRDrawingObject)new BoxObjectClass { Kind = CrReportObjectKindEnum.crReportObjectKindBox, FillColor = 0xFFFFFFFF }
        : new LineObjectClass { Kind = CrReportObjectKindEnum.crReportObjectKindLine };
      d.Left = Convert.ToInt32(op["x"]); d.Top = Convert.ToInt32(op["y"]);
      d.Right = Convert.ToInt32(op["x2"]); d.Bottom = Convert.ToInt32(op["y2"]);
      d.LineStyle = CrLineStyleEnum.crLineStyleSingle; d.LineThickness = 20; d.LineColor = 0;
      o = d;
    } else {
      var font = new FontColorClass { Font = new FontClass { Name = "Times New Roman", Size = 11 }, Color = 0 };
      if (ds == null) {
        var paragraph = new ParagraphClass { Alignment = CrAlignmentEnum.crAlignmentLeft, FontColor = font };
        paragraph.ParagraphElements.Add(new ParagraphTextElementClass {
          Text = (string)op["text"], Kind = CrParagraphElementKindEnum.crParagraphElementKindText, FontColor = font
        });
        var t = new TextObjectClass { Kind = CrReportObjectKindEnum.crReportObjectKindText, FontColor = font };
        t.Paragraphs.Add(paragraph);
        o = t;
      } else {
        var source = data.FindFieldByFormulaForm(ds);
        if (source == null) throw new Exception(T("Không tìm thấy field ", "Field not found: ") + ds);
        if (source.FormulaForm.StartsWith("{#")) o = RunningText(source, font);
        else o = new FieldObjectClass {
          Kind = CrReportObjectKindEnum.crReportObjectKindField, DataSource = source.FormulaForm,
          FieldValueType = source.Type == CrFieldValueTypeEnum.crFieldValueTypeUnknownField ? CrFieldValueTypeEnum.crFieldValueTypeStringField : source.Type,
          FontColor = font
        };
      }
      o.Width = Convert.ToInt32(op["w"]); o.Height = Convert.ToInt32(op["h"]);
    }
    if (op.ContainsKey("copy") || op.ContainsKey("clip")) RefuseFixed(o);
    else if (BrokenFormula(o) != null) throw new Exception(WhyFixed(o));
    var i = 1;
    var prefix = op.ContainsKey("shape") ? ((string)op["shape"] == "box" ? "Box" : "Line") : o is RasTextObject ? "Text" : "Field";
    if (op.ContainsKey("copy") || op.ContainsKey("clip")) prefix = o.Name.TrimEnd('0', '1', '2', '3', '4', '5', '6', '7', '8', '9');
    while (defs.ReportDefinition.FindObjectByName(prefix + i) != null) i++;
    var name = prefix + i;
    o.Name = name; o.SectionName = section;
    var drawing = o as ISCRDrawingObject;
    int x = Convert.ToInt32(op["x"]), y = Convert.ToInt32(op["y"]);
    if (drawing != null) { drawing.Right += x - o.Left; drawing.Bottom += y - o.Top; }
    if (drawing != null) drawing.EndSectionName = section;
    o.Left = x; o.Top = y;
    touched.Objects.Add(name);
    added.Add(name);
    // A flat section gives a new object no height, and the report then fails to print. Lines print fine.
    var room = FindSection(section).Height;
    var flat = drawing == null && room == 0;
    if (drawing == null && o.Height == 0) o.Height = flat ? 255 : Math.Min(255, room);
    var step = ShowsRunning(o) ? PlaceRunning(o, section, name) : new Step {
      Do = () => AddTo(o, section),
      // Crystal may tie an existing heading to the new name: it must not leave with the object.
      Undo = () => { foreach (var h in Remove(name, touched)) if (h.Name != name) AddTo(h, h.SectionName); }
    };
    return flat ? Opened(step, section, o.Top + o.Height, touched) : step;
  }
  /** Gives a flat section room around a step, and takes it back on undo. */
  Step Opened(Step step, string section, int height, Touched touched) {
    touched.Sections.Add(section);
    Action<int> size = h => defs.ReportSectionController.SetProperty(FindSection(section), CrReportSectionPropertyEnum.crReportSectionPropertyHeight, h);
    return new Step {
      Do = () => { size(height); try { step.Do(); } catch { size(0); throw; } },
      Undo = () => { step.Undo(); size(0); }
    };
  }

  /// null when the formula compiles, else Crystal's message.
  public string Check(string name, string text) {
    foreach (ISCRField f in data.DataDefinition.FormulaFields) {
      if (f.Name != name) continue;
      var copy = (FormulaField)f.Clone(true);
      copy.Text = text;
      var message = data.FormulaFieldController.Check(copy);
      return string.IsNullOrEmpty(message) ? null : message;
    }
    return CheckText(text);
  }
  /** For text that belongs to no formula yet: a new formula or a condition. */
  string CheckText(string text) {
    if (string.IsNullOrWhiteSpace(text)) return null;
    var message = data.FormulaFieldController.Check(new FormulaFieldClass { Name = "__orca_check", Text = text, Syntax = CrFormulaSyntaxEnum.crFormulaSyntaxCrystal });
    return string.IsNullOrEmpty(message) ? null : message;
  }
  /** A formatting condition, checked with CurrentFieldValue and DefaultAttribute replaced by values of their type. */
  void RequireCondition(string text, string what, RasFieldObject field) {
    if (string.IsNullOrWhiteSpace(text)) return;
    var value = "0";
    if (field != null) {
      var t = field.FieldValueType;
      value = IsNumber(t) ? "0" : t == CrFieldValueTypeEnum.crFieldValueTypeDateField ? "CurrentDate"
        : t == CrFieldValueTypeEnum.crFieldValueTypeDateTimeField ? "CurrentDateTime" : t == CrFieldValueTypeEnum.crFieldValueTypeTimeField ? "CurrentTime"
        : t == CrFieldValueTypeEnum.crFieldValueTypeBooleanField ? "true" : "''";
    }
    var probe = System.Text.RegularExpressions.Regex.Replace(text, @"\bCurrentFieldValue\b", "(" + value + ")", System.Text.RegularExpressions.RegexOptions.IgnoreCase);
    probe = System.Text.RegularExpressions.Regex.Replace(probe, @"\bDefaultAttribute\b", "0", System.Text.RegularExpressions.RegexOptions.IgnoreCase);
    RequireCompiles(probe, what);
  }
  void RequireCompiles(string text, string what) {
    var error = CheckText(text);
    if (error != null) throw new Exception(what + ": " + error);
  }


  // ---- sections ----

  Step PlanAddSection(Dict op, Touched touched) {
    var after = (string)op["after"];
    int index;
    var area = AreaOf(after, out index);
    var areaName = area.Name;
    var height = op.ContainsKey("h") ? Convert.ToInt32(op["h"]) : 300;
    touched.Layout = true;
    RasSection copy = null;
    string name = null;
    return new Step {
      Do = () => {
        var a = FindArea(areaName);
        defs.ReportSectionController.Add(copy == null ? new SectionClass { Height = height, Kind = a.Kind } : copy.Clone(true), a, index + 1);
        var made = (RasSection)FindArea(areaName).Sections[index + 1];
        name = made.Name;
        if (copy == null) copy = made.Clone(true);
        touched.Sections.Add(name);
      },
      Undo = () => RemoveSection(name)
    };
  }

  /// SDK bug: once a section is removed, the next save drops the print options (new page, suppress...)
  /// changed on the other sections, though they still read back as changed. Setting them again keeps them.
  void RemoveSection(string name) {
    var formats = new List<KeyValuePair<string, CrystalDecisions.ReportAppServer.ReportDefModel.SectionFormat>>();
    foreach (RasArea a in defs.ReportDefinition.Areas)
      foreach (RasSection x in a.Sections)
        if (x.Name != name) formats.Add(new KeyValuePair<string, CrystalDecisions.ReportAppServer.ReportDefModel.SectionFormat>(x.Name, x.Format.Clone(true)));
    defs.ReportSectionController.Remove(FindSection(name));
    foreach (var f in formats)
      defs.ReportSectionController.SetProperty(FindSection(f.Key), CrReportSectionPropertyEnum.crReportSectionPropertyFormat, f.Value);
  }

  Step PlanDeleteSection(Dict op, Touched touched) {
    var name = (string)op["name"];
    var s = FindSection(name);
    int index;
    var area = AreaOf(name, out index);
    if (area.Sections.Count < 2) throw new Exception(T("Mỗi vùng phải còn ít nhất một section. Hãy ẩn section này thay vì xóa.", "Each area must keep at least one section. Suppress this section instead of deleting it."));
    if (s.ReportObjects.Count > 0) throw new Exception(T("Section còn " + s.ReportObjects.Count + " đối tượng. Hãy xóa hoặc chuyển chúng đi trước.", "The section still holds " + s.ReportObjects.Count + " object(s). Delete or move them first."));
    foreach (RasArea a in defs.ReportDefinition.Areas)
      foreach (RasSection x in a.Sections)
        foreach (ISCRReportObject o in x.ReportObjects) {
          var d = o as ISCRDrawingObject;
          if (d != null && d.EndSectionName == name) throw new Exception(T("Đường kẻ hoặc khung " + o.Name + " kéo dài tới section này.", "Line or box " + o.Name + " extends into this section."));
        }
    var areaName = area.Name;
    var copy = s.Clone(true);
    touched.Layout = true;
    return new Step {
      Do = () => RemoveSection(name),
      Undo = () => defs.ReportSectionController.Add(copy.Clone(true), FindArea(areaName), index)
    };
  }

  // ---- pictures ----

  Step PlanPicture(Dict op, Touched touched, List<string> added) {
    var section = (string)op["sec"];
    FindSection(section);
    var ext = ((string)op["ext"]).ToLowerInvariant();
    if (!new[] { "png", "jpg", "jpeg", "bmp", "tif", "tiff" }.Contains(ext)) throw new Exception(T("Chỉ chèn được ảnh PNG, JPG, BMP hoặc TIFF.", "Only PNG, JPG, BMP or TIFF pictures can be inserted."));
    var bytes = Convert.FromBase64String((string)op["data"]);
    var file = Path.Combine(Path.GetTempPath(), "orca-rpt-" + Guid.NewGuid().ToString("N") + "." + ext);
    File.WriteAllBytes(file, bytes);
    snapshots.Add(file); // removed when the report closes
    int x = Convert.ToInt32(op["x"]), y = Convert.ToInt32(op["y"]);
    int w = op.ContainsKey("w") ? Convert.ToInt32(op["w"]) : 0, h = op.ContainsKey("h") ? Convert.ToInt32(op["h"]) : 0;
    string name = null;
    // Crystal cannot add a copy of a picture back, so redo imports the file again.
    return new Step {
      Do = () => {
        var p = defs.ReportObjectController.ImportPicture(file, FindSection(section), x, y);
        if (w > 0 && h > 0) {
          var sized = ((ISCRReportObject)p).Clone(true);
          sized.Width = w; sized.Height = h;
          defs.ReportObjectController.Modify(p, sized);
        }
        name = p.Name;
        touched.Objects.Add(name);
        if (!added.Contains(name)) added.Add(name);
      },
      Undo = () => defs.ReportObjectController.Remove(Find(name))
    };
  }

  // ---- formulas ----

  Step PlanFormulaAdd(Dict op, Touched touched) {
    var name = ((string)op["name"]).Trim();
    var text = (string)op["text"] ?? "";
    if (!System.Text.RegularExpressions.Regex.IsMatch(name, "^[A-Za-z_][A-Za-z0-9_]*$"))
      throw new Exception(T("Tên công thức chỉ gồm chữ không dấu, số và dấu _, không bắt đầu bằng số.", "A formula name may hold only unaccented letters, digits and _, and cannot start with a digit."));
    foreach (var f in Formulas())
      if (string.Equals(f.Name, name, StringComparison.OrdinalIgnoreCase)) throw new Exception(T("Đã có công thức tên ", "There is already a formula named ") + f.Name + ".");
    RequireCompiles(text, T("Công thức", "Formula"));
    touched.Formulas.Add(name);
    return new Step {
      Do = () => { data.FormulaFieldController.Add(new FormulaFieldClass { Name = name, Text = text, Syntax = CrFormulaSyntaxEnum.crFormulaSyntaxCrystal }); broken = null; },
      Undo = () => { RemoveFormula(name); broken = null; }
    };
  }
  void RemoveFormula(string name) {
    foreach (ISCRField f in data.DataDefinition.FormulaFields)
      if (f.Name == name) { data.FormulaFieldController.Remove(f); return; }
    throw new Exception(T("Không tìm thấy công thức ", "Formula not found: ") + name);
  }

  Step PlanFormulaDelete(Dict op, Touched touched) {
    var name = (string)op["name"];
    var f = FindFormula(name);
    if (f == null) throw new Exception(T("Không tìm thấy công thức ", "Formula not found: ") + name);
    var total = RunningNaming("{@" + name + "}");
    if (total != null) throw new Exception("Running total #" + total + T(" đang dùng @", " uses @") + name + ".");
    // Crystal would quietly delete every field that shows it.
    // UseCount is only counted when a report opens: a field placed since then is found on the page.
    if (f.UseCount > 0 || AllObjects().Select(ObjectInfo).Any(o => new[] { "ds", "text" }.Any(k => o.ContainsKey(k) && Names((string)o[k], "{@" + name + "}"))))
      throw new Exception(T("Công thức @" + name + " đang được dùng trên report. Hãy xóa các field dùng nó trước.", "Formula @" + name + " is used on the report. Delete the fields that use it first."));
    var form = "{@" + name + "}";
    // Crystal lists a formula that does not compile twice, and removing it is not reliable.
    if (Broken().Contains(f.FormulaForm)) throw new Exception(T("Công thức @" + name + " đang lỗi nên Crystal không xóa được an toàn. Hãy sửa cho đúng (hoặc để trống) rồi xóa.", "Formula @" + name + " has an error, so Crystal cannot delete it safely. Fix it (or empty it), then delete it."));
    foreach (var g in Formulas())
      if (g.Name != name && (g.Text ?? "").IndexOf(form, StringComparison.OrdinalIgnoreCase) >= 0)
        throw new Exception(T("Công thức @" + g.Name + " đang dùng @", "Formula @" + g.Name + " uses @") + name + ".");
    touched.Formulas.Add(name);
    // Other uses (conditions, record selection, sorting) only show when saving, so a trial save decides,
    // and undo returns to the copy saved just before.
    var snapshot = Path.Combine(Path.GetTempPath(), "orca-rpt-" + Guid.NewGuid().ToString("N") + ".rpt");
    var trial = Path.Combine(Path.GetTempPath(), "orca-rpt-" + Guid.NewGuid().ToString("N") + ".rpt");
    snapshots.Add(snapshot);
    snapshots.Add(trial);
    return new Step {
      Do = () => {
        Write(snapshot);
        RemoveFormula(name);
        try {
          if (FindFormula(name) != null) throw new Exception();
          Write(trial);
          if (FindFormula(name) != null) throw new Exception();
        }
        catch {
          Load(snapshot);
          throw new Exception(T("Không xóa được @" + name + ": nó còn được dùng ở chỗ khác (điều kiện định dạng, bộ lọc hoặc sắp xếp).", "Cannot delete @" + name + ": it is still used elsewhere (a formatting condition, a selection formula or a sort)."));
        }
        finally { try { File.Delete(trial); } catch { } }
        broken = null;
      },
      Undo = () => Load(snapshot)
    };
  }

  static void Apply(ISCRReportObject o, Dict props) {
    var text = o as RasTextObject;
    var field = o as RasFieldObject;
    var drawing = o as ISCRDrawingObject;
    foreach (var p in props) {
      var v = p.Value;
      switch (p.Key) {
        case "x": o.Left = Convert.ToInt32(v); break;
        case "y": o.Top = Convert.ToInt32(v); break;
        case "w": o.Width = Convert.ToInt32(v); break;
        case "h": o.Height = Convert.ToInt32(v); break;
        case "x2": drawing.Right = Convert.ToInt32(v); break;
        case "y2": drawing.Bottom = Convert.ToInt32(v); break;
        case "thick": drawing.LineThickness = Convert.ToInt32(v); break;
        case "style": drawing.LineStyle = (CrLineStyleEnum)Convert.ToInt32(v); break;
        case "sup": o.Format.EnableSuppress = (bool)v; break;
        case "rot": {
          if (text == null && field == null) throw new Exception(T("Chỉ text và field mới xoay được.", "Only text objects and fields can be rotated."));
          var angle = Convert.ToInt32(v); // Crystal's own numbers: 0, 1 = 90 degrees, 2 = 270 degrees
          if (angle < 0 || angle > 2) throw new Exception(T("Chỉ xoay được 0°, 90° hoặc 270°.", "Rotation can only be 0°, 90° or 270°."));
          o.Format.TextRotationAngle = (CrTextRotationAngleEnum)angle;
          break;
        }
        case "grow": o.Format.EnableCanGrow = (bool)v; break;
        case "bg": o.Border.BackgroundColor = Color((string)v); break;
        case "bc": o.Border.BorderColor = Color((string)v) == 0xFFFFFFFF ? 0 : Color((string)v); break;
        case "border": {
          var sides = ((IList)v).Cast<object>().Select(x => (CrLineStyleEnum)Convert.ToInt32(x)).ToArray();
          o.Border.LeftLineStyle = sides[0]; o.Border.TopLineStyle = sides[1]; o.Border.RightLineStyle = sides[2]; o.Border.BottomLineStyle = sides[3];
          break;
        }
        case "csup": {
          var list = o.Format.ConditionFormulas;
          if (string.IsNullOrWhiteSpace((string)v)) list.RemoveFormula(CrObjectFormatConditionFormulaTypeEnum.crObjectFormatConditionFormulaTypeEnableSuppress);
          else list[CrObjectFormatConditionFormulaTypeEnum.crObjectFormatConditionFormulaTypeEnableSuppress] = Condition((string)v);
          break;
        }
        case "ccolor": {
          // Crystal keeps this only on fields: on text objects it is dropped when saved.
          if (field == null) throw new Exception(T("Màu theo điều kiện chỉ dùng được cho field.", "A conditional font color works on fields only."));
          var list = field.FontColor.ConditionFormulas;
          if (string.IsNullOrWhiteSpace((string)v)) list.RemoveFormula(CrFontColorConditionFormulaTypeEnum.crFontColorConditionFormulaTypeColor);
          else list[CrFontColorConditionFormulaTypeEnum.crFontColorConditionFormulaTypeColor] = Condition((string)v);
          break;
        }
        case "fmt": SetFormat(field, (Dict)v); break;
        case "text": TextRuns.Write(text, (string)v); break;
        case "al":
          if (text != null) foreach (Paragraph q in text.Paragraphs) q.Alignment = (CrAlignmentEnum)Convert.ToInt32(v);
          else o.Format.HorizontalAlignment = (CrAlignmentEnum)Convert.ToInt32(v);
          break;
        case "color":
          if (drawing != null) drawing.LineColor = Color((string)v);
          else foreach (var f in Fonts(text, field)) f.Color = Color((string)v);
          break;
        case "font": case "size": case "b": case "i": case "u":
          foreach (var f in Fonts(text, field)) SetFont(f.Font, p.Key, v);
          break;
        case "runFont": { // a batch change: only the runs in the old font, and only its name and size
          var w = (Dict)v;
          var from = w.ContainsKey("from") ? ((string)w["from"]).Normalize() : "";
          foreach (var f in Fonts(text, field)) {
            if (f.Font == null || from != "" && !string.Equals((f.Font.Name ?? "").Normalize(), from, StringComparison.OrdinalIgnoreCase)) continue;
            if (w.ContainsKey("name")) f.Font.Name = (string)w["name"];
            if (w.ContainsKey("size")) f.Font.Size = Convert.ToDecimal(w["size"]);
          }
          break;
        }
        default: throw new Exception("Unknown property: " + p.Key);
      }
    }
  }

  static void SetFont(RasFont f, string key, object v) {
    if (f == null) return;
    switch (key) {
      case "font": f.Name = (string)v; break;
      case "size": f.Size = Convert.ToDecimal(v); break;
      case "b": f.Bold = (bool)v; break;
      case "i": f.Italic = (bool)v; break;
      case "u": f.Underline = (bool)v; break;
    }
  }

  static IEnumerable<FontColor> Fonts(RasTextObject text, RasFieldObject field) {
    if (field != null) { yield return field.FontColor; yield break; }
    if (text == null) yield break;
    if (text.FontColor != null) yield return text.FontColor;
    foreach (Paragraph p in text.Paragraphs) {
      if (p.FontColor != null) yield return p.FontColor;
      foreach (ISCRParagraphElement e in p.ParagraphElements) if (e.FontColor != null) yield return e.FontColor;
    }
  }
}

/// Text objects as plain text: one line per paragraph, embedded fields as {table.field}.
/// Writing keeps the style of every run and field that did not change.
static class TextRuns {
  class Atom { public string Text; public ISCRParagraphElement Source; public bool Whole; }

  static string TextOf(ISCRParagraphElement e) {
    var t = e as ISCRParagraphTextElement;
    if (t != null) return t.Text ?? "";
    var f = e as ISCRParagraphFieldElement;
    return f != null ? f.DataSource : "\t";
  }
  static string LineOf(Paragraph p) {
    var sb = new StringBuilder();
    foreach (ISCRParagraphElement e in p.ParagraphElements) sb.Append(TextOf(e));
    return sb.ToString();
  }
  public static string Read(ISCRTextObject o) {
    var lines = new List<string>();
    foreach (Paragraph p in o.Paragraphs) lines.Add(LineOf(p));
    return string.Join("\n", lines);
  }
  /** The distinct formats of its runs, embedded fields included, as [font, size, bold, italic, underline]. */
  public static List<object> Formats(ISCRTextObject o) {
    var all = new List<object>();
    var seen = new HashSet<string>();
    foreach (Paragraph p in o.Paragraphs)
      foreach (ISCRParagraphElement e in p.ParagraphElements) {
        var c = e.FontColor ?? p.FontColor ?? o.FontColor;
        if (c == null || c.Font == null) continue;
        var f = c.Font;
        if (seen.Add(string.Join("|", f.Name, f.Size, f.Bold, f.Italic, f.Underline)))
          all.Add(new object[] { f.Name, f.Size, f.Bold, f.Italic, f.Underline });
      }
    return all;
  }
  public static FontColor FirstFont(ISCRTextObject o) {
    foreach (Paragraph p in o.Paragraphs)
      foreach (ISCRParagraphElement e in p.ParagraphElements)
        if (e.FontColor != null && e.FontColor.Font != null) return e.FontColor;
    return o.FontColor;
  }

  public static void Write(ISCRTextObject o, string text) {
    var lines = text.Replace("\r\n", "\n").Split('\n');
    var old = new List<Paragraph>();
    foreach (Paragraph p in o.Paragraphs) old.Add(p.Clone(true));
    if (old.Count == 0) old.Add(new ParagraphClass { FontColor = o.FontColor });
    var before = old.Select(LineOf).ToArray();
    int head = 0, tail = 0, max = Math.Min(before.Length, lines.Length);
    while (head < max && before[head] == lines[head]) head++;
    while (tail < max - head && before[before.Length - 1 - tail] == lines[lines.Length - 1 - tail]) tail++;
    o.Paragraphs.RemoveAll();
    for (var i = 0; i < lines.Length; i++) {
      Paragraph p;
      if (i < head) p = old[i];
      else if (i >= lines.Length - tail) p = old[old.Count - (lines.Length - i)];
      // Rewriting a line that did not change can leave it without elements (a blank line between two
      // changed ones), and Crystal then crashes while saving.
      else if (old.Count == lines.Length && before[i] == lines[i]) p = old[i];
      else {
        p = old[Math.Min(i, Math.Max(old.Count - tail - 1, 0))].Clone(true);
        WriteLine(p, lines[i], o.FontColor);
      }
      if (p.ParagraphElements.Count == 0) WriteLine(p, "", o.FontColor); // a line kept as it was, see WriteLine
      o.Paragraphs.Add(p);
    }
  }

  static void WriteLine(Paragraph p, string line, FontColor fallback) {
    var old = new List<Atom>();
    foreach (ISCRParagraphElement e in p.ParagraphElements) {
      if (e is ISCRParagraphTextElement) foreach (var c in TextOf(e)) old.Add(new Atom { Text = c.ToString(), Source = e });
      else old.Add(new Atom { Text = TextOf(e), Source = e, Whole = true });
    }
    var joined = string.Concat(old.Select(a => a.Text));
    int head = 0, headChars = 0;
    while (head < old.Count && string.CompareOrdinal(line, headChars, old[head].Text, 0, old[head].Text.Length) == 0) headChars += old[head++].Text.Length;
    int tail = 0, tailChars = 0;
    while (tail < old.Count - head) {
      var a = old[old.Count - 1 - tail];
      var at = line.Length - tailChars - a.Text.Length;
      if (at < headChars || string.CompareOrdinal(line, at, a.Text, 0, a.Text.Length) != 0) break;
      tailChars += a.Text.Length;
      tail++;
    }
    var next = old.Take(head).ToList();
    // New characters take the style of what they replace, else of the character before them.
    var style = old.Skip(head).Take(old.Count - head - tail).FirstOrDefault(a => !a.Whole)
      ?? old.Take(head).LastOrDefault(a => !a.Whole) ?? old.FirstOrDefault(a => !a.Whole);
    var middle = line.Substring(headChars, line.Length - headChars - tailChars);
    var fields = old.Skip(head).Take(old.Count - head - tail).Where(a => a.Whole && a.Text != "\t").ToList();
    for (var i = 0; i < middle.Length; ) {
      var f = fields.FirstOrDefault(a => string.CompareOrdinal(middle, i, a.Text, 0, a.Text.Length) == 0);
      if (f != null) { next.Add(f); i += f.Text.Length; }
      else next.Add(new Atom { Text = middle[i++].ToString(), Source = style == null ? null : style.Source });
    }
    next.AddRange(old.Skip(old.Count - tail));

    var clones = new List<ISCRParagraphElement>();
    for (var i = 0; i < next.Count; ) {
      var a = next[i];
      if (a.Whole) { clones.Add(a.Source.Clone(true)); i++; continue; }
      var sb = new StringBuilder();
      while (i < next.Count && !next[i].Whole && ReferenceEquals(next[i].Source, a.Source)) sb.Append(next[i++].Text);
      var e = a.Source == null
        ? new ParagraphTextElementClass { Kind = CrParagraphElementKindEnum.crParagraphElementKindText, FontColor = p.FontColor ?? fallback }
        : (ISCRParagraphTextElement)a.Source.Clone(true);
      e.Text = sb.ToString();
      clones.Add(e);
    }
    // SDK bug: Crystal crashes while saving a paragraph that has no element, so a blank line keeps an empty one.
    if (clones.Count == 0) {
      var blank = style == null
        ? new ParagraphTextElementClass { Kind = CrParagraphElementKindEnum.crParagraphElementKindText, FontColor = p.FontColor ?? fallback }
        : (ISCRParagraphTextElement)style.Source.Clone(true);
      blank.Text = "";
      clones.Add(blank);
    }
    p.ParagraphElements.RemoveAll();
    foreach (var e in clones) p.ParagraphElements.Add(e);
  }
}
