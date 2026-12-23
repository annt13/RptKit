// Filters, sorting, groups, summaries, parameters, data source and subreports.
using System;
using System.Collections;
using System.Collections.Generic;
using System.Data;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Xml;
using CrystalDecisions.ReportAppServer.ClientDoc;
using CrystalDecisions.ReportAppServer.Controllers;
using CrystalDecisions.ReportAppServer.DataDefModel;
using CrystalDecisions.ReportAppServer.ReportDefModel;
using DataSet = System.Data.DataSet;
using Group = CrystalDecisions.ReportAppServer.DataDefModel.Group;
using Dict = System.Collections.Generic.Dictionary<string, object>;
using RasSection = CrystalDecisions.ReportAppServer.ReportDefModel.Section;
using RasArea = CrystalDecisions.ReportAppServer.ReportDefModel.ISCRArea;
using ReportDocument = CrystalDecisions.CrystalReports.Engine.ReportDocument;
using RasFieldObject = CrystalDecisions.ReportAppServer.ReportDefModel.ISCRFieldObject;
using RasTextObject = CrystalDecisions.ReportAppServer.ReportDefModel.ISCRTextObject;

partial class Doc {
  /** The subreport being edited, or null for the report itself. */
  string scope;
  ISCRDatabaseController db;

  void Bind(ReportDocument r, string name) {
    var client = r.ReportClientDocument;
    if (name == null) {
      defs = (ISCRReportDefController2)client.ReportDefController;
      data = (ISCRDataDefController)client.DataDefController;
      db = (ISCRDatabaseController)client.DatabaseController;
    } else {
      if (!SubreportNames(r).Contains(name)) throw new Exception(T("Không tìm thấy subreport ", "Subreport not found: ") + name + ".");
      var sub = client.SubreportController.GetSubreport(name);
      defs = (ISCRReportDefController2)sub.ReportDefController;
      data = (ISCRDataDefController)sub.DataDefController;
      db = (ISCRDatabaseController)sub.DatabaseController;
    }
    scope = name;
    broken = null;
  }
  static List<string> SubreportNames(ReportDocument r) {
    return r.ReportClientDocument.SubreportController.GetSubreportNames().Cast<string>().ToList();
  }
  /// Every request names the report or subreport it is about, so one meant for a subreport
  /// can never land on an object of the same name in the main report.
  public void Use(string name) {
    if (string.IsNullOrEmpty(name)) name = null;
    if (name != scope) { texts = null; Bind(report, name); }
  }

  IEnumerable<ISCRReportObject> AllObjects() {
    foreach (RasArea area in defs.ReportDefinition.Areas)
      foreach (RasSection s in area.Sections)
        foreach (ISCRReportObject o in s.ReportObjects) yield return o;
  }

  // ---- reading ----

  static string TypeName(CrFieldValueTypeEnum t) { return t.ToString().Replace("crFieldValueType", "").Replace("Field", ""); }

  List<object> Fields() {
    var list = new List<object>();
    foreach (ISCRTable t in db.Database.Tables)
      foreach (ISCRField f in t.DataFields) list.Add(new Dict { { "ds", f.FormulaForm }, { "type", TypeName(f.Type) } });
    foreach (var p in Parameters()) list.Add(new Dict { { "ds", p.FormulaForm }, { "type", TypeName(p.Type) } });
    foreach (var r in RunningTotals()) list.Add(new Dict { { "ds", r.FormulaForm }, { "type", TypeName(r.Type) } });
    return list;
  }
  /** The main report also lists the parameters of its subreports; those are left out. */
  IEnumerable<ParameterField> Parameters() {
    foreach (ParameterField p in data.DataDefinition.ParameterFields)
      if (scope != null || string.IsNullOrEmpty(p.ReportName)) yield return p;
  }
  ParameterField FindParameter(string name) {
    var p = Parameters().FirstOrDefault(x => x.Name == name);
    if (p == null) throw new Exception(T("Không tìm thấy parameter ", "Parameter not found: ") + name + ".");
    return p;
  }

  /// The text as it was typed: the controllers' GetFormulaText rewrites it and drops comments.
  static string FilterText(Filter f) {
    if (f == null) return "";
    return string.IsNullOrEmpty(f.FreeEditingText) ? f.ComputeText() ?? "" : f.FreeEditingText;
  }

  Dict DataInfo() {
    var def = data.DataDefinition;
    int count = def.Groups.Count;
    var groups = new List<object>();
    for (var i = 0; i < count; i++) {
      var g = def.Groups[i];
      var d = new Dict {
        { "ds", g.ConditionField.FormulaForm }, { "type", TypeName(g.ConditionField.Type) },
        { "dir", i < def.Sorts.Count ? (int)def.Sorts[i].Direction : 0 }, { "secs", GroupSections(i).Select(s => s.Name).ToList() }
      };
      var date = g.Options as ISCRDateGroupOptions;
      if (date != null) d["date"] = (int)date.DateCondition;
      if (g.Options is ISCRSpecifiedGroupOptions) d["custom"] = true;
      groups.Add(d);
    }
    var tables = new List<object>();
    foreach (ISCRTable t in db.Database.Tables) {
      var a = t.ConnectionInfo.Attributes;
      tables.Add(new Dict { { "name", t.Name }, { "alias", t.Alias }, { "fields", t.DataFields.Count }, { "kind", Text(a, "QE_DatabaseType") }, { "xml", IsXml(t) },
        { "at", IsXml(t) ? SchemaPath(t) : HidePasswords(string.Join(" · ", new[] { Text(a, "QE_ServerDescription"), Text(a, "QE_DatabaseName") }.Where(x => x != ""))) }, { "conn", Connection(t) } });
    }
    return new Dict {
      { "filter", FilterText(def.RecordFilter) }, { "groupFilter", FilterText(def.GroupFilter) },
      { "groups", groups }, { "sorts", RecordSorts().Select(s => new Dict { { "ds", s.Key }, { "dir", s.Value } }).ToList() },
      { "params", Parameters().Select(ParameterInfo).ToList() }, { "tables", tables }, { "running", RunningList() },
      // Not GetSubreportNames: it also lists leftovers that are on no page, which Crystal drops when it saves.
      { "subs", AllObjects().OfType<ISCRSubreportObject>().Select(o => o.SubreportName).Distinct().ToList() }
    };
  }

  static string Text(PropertyBag bag, string key) { var v = bag == null ? null : bag[key]; return v == null ? "" : v.ToString(); }

  /// Sections of a group: its headers, then its footers. Headers run outside in, footers inside out.
  List<RasSection> GroupSections(int index) {
    var heads = new List<RasArea>();
    var foots = new List<RasArea>();
    foreach (RasArea a in defs.ReportDefinition.Areas) {
      if (a.Kind == CrAreaSectionKindEnum.crAreaSectionKindGroupHeader) heads.Add(a);
      if (a.Kind == CrAreaSectionKindEnum.crAreaSectionKindGroupFooter) foots.Add(a);
    }
    var list = new List<RasSection>();
    if (index < heads.Count) foreach (RasSection s in heads[index].Sections) list.Add(s);
    if (index < foots.Count) foreach (RasSection s in foots[foots.Count - 1 - index].Sections) list.Add(s);
    return list;
  }

  // ---- changes that are hard to take back one by one ----

  string TempReport() {
    var f = Path.Combine(Path.GetTempPath(), "orca-rpt-" + Guid.NewGuid().ToString("N") + ".rpt");
    snapshots.Add(f);
    return f;
  }

  /// Makes a change, saves it and reads it back before calling it done. The SDK often accepts a change
  /// and only fails, or quietly drops something, when saving. Undo returns to the copy saved before.
  Step Structural(Touched touched, bool keepObjects, Action change, Action verify = null) {
    touched.Full = true;
    string snapshot = null;
    return new Step {
      Do = () => {
        snapshot = TempReport();
        Save(snapshot);
        var trial = TempReport();
        try {
          var bad = BadFormulas();
          var before = AllObjects().Select(o => o.Name).ToList();
          var places = Places();
          change();
          Hold(places);
          unsettled.Add(scope ?? "");
          Write(trial);
          Load(trial);
          if (verify != null) verify();
          var worse = BadFormulas().Except(bad).ToList();
          if (worse.Count > 0) throw new Exception(T("Công thức sẽ bị hỏng: ", "Formulas would break: ") + Some(worse.Select(n => "@" + n)) + T(". Hãy sửa công thức trước.", ". Fix the formulas first."));
          if (keepObjects) {
            var now = new HashSet<string>(AllObjects().Select(o => o.Name));
            var lost = before.Where(n => !now.Contains(n)).ToList();
            if (lost.Count > 0) throw new Exception(T("Crystal sẽ xóa " + lost.Count + " đối tượng trên report: ", "Crystal would delete " + lost.Count + " object(s) from the report: ") + Some(lost) + ".");
          }
        } catch (Exception e) {
          Load(snapshot);
          throw new Exception(Reason(e));
        }
      },
      Undo = () => Load(snapshot)
    };
  }
  static string Some(IEnumerable<string> names) {
    var all = names.ToList();
    return string.Join(", ", all.Take(5)) + (all.Count > 5 ? T(" và " + (all.Count - 5) + " mục khác", " and " + (all.Count - 5) + " more") : "");
  }
  /** Crystal's message without the name of our temporary file. */
  static string Reason(Exception e) {
    while (e.InnerException != null) e = e.InnerException;
    var lines = e.Message.Split('\n').Select(x => x.Trim()).Where(x => x != "" && !x.StartsWith("Error in File ")).ToList();
    return lines.Count == 0 ? T("Crystal không lưu được report sau thay đổi này.", "Crystal cannot save the report after this change.") : string.Join("\n", lines);
  }
  HashSet<string> BadFormulas() {
    // Checked under a plain name: Crystal throws on some names that old reports do have.
    return new HashSet<string>(Formulas().Where(f => !string.IsNullOrWhiteSpace(f.Text) && !string.IsNullOrEmpty(
      data.FormulaFieldController.Check(new FormulaFieldClass { Name = "__orca_check", Text = f.Text, Syntax = f.Syntax }))).Select(f => f.Name));
  }

  /// Every place that can name a field, as one text to search in.
  string Usage() {
    var all = new StringBuilder();
    Action<string> put = s => { if (!string.IsNullOrEmpty(s)) all.Append(s).Append('\n'); };
    foreach (var o in AllObjects()) {
      var d = ObjectInfo(o);
      foreach (var key in new[] { "ds", "text", "csup", "ccolor" }) if (d.ContainsKey(key)) put((string)d[key]);
      var sub = o as ISCRSubreportObject;
      if (sub != null && sub.SubreportLinks != null) foreach (SubreportLink l in sub.SubreportLinks) put(l.MainReportFieldName);
    }
    foreach (Dict s in AllSections()) if (s.ContainsKey("csup")) put((string)s["csup"]);
    foreach (var f in Formulas()) put(f.Text);
    var def = data.DataDefinition;
    put(FilterText(def.RecordFilter));
    put(FilterText(def.GroupFilter));
    foreach (ISCRSort s in def.Sorts) if (s.SortField != null) put(s.SortField.FormulaForm);
    foreach (Group g in def.Groups) put(g.ConditionField.FormulaForm);
    foreach (ISCRField f in def.SummaryFields) put(f.FormulaForm);
    foreach (var s in RunningUsage()) put(s);
    return all.ToString();
  }

  ISCRField RequireField(string ds) {
    var f = string.IsNullOrEmpty(ds) ? null : data.FindFieldByFormulaForm(ds);
    if (f == null) throw new Exception(T("Không tìm thấy field ", "Field not found: ") + ds + ".");
    return f;
  }

  Step PlanData(Dict op, Touched touched, List<string> added) {
    switch ((string)op["op"]) {
      case "filter": return PlanFilter(op, touched);
      case "sorts": return PlanSorts(op, touched);
      case "groupAdd": return PlanGroupAdd(op, touched);
      case "groupEdit": return PlanGroupEdit(op, touched);
      case "groupMove": {
        int from = GroupIndex(op), to = Convert.ToInt32(op["to"]);
        if (to < 0 || to >= data.DataDefinition.Groups.Count) throw new Exception(T("Không chuyển nhóm tới đó được.", "The group cannot be moved there."));
        return Structural(touched, true, () => data.GroupController.Move(data.DataDefinition.Groups[from], to));
      }
      case "groupDelete": {
        var index = GroupIndex(op);
        // SDK bug: removing a subreport corrupts memory, and these sections go with the group.
        if (GroupSections(index).SelectMany(s => s.ReportObjects.Cast<ISCRReportObject>()).Any(o => o.Kind == CrReportObjectKindEnum.crReportObjectKindSubreport))
          throw new Exception(T("Vùng đầu/cuối của nhóm này có subreport, Crystal SDK sẽ bị lỗi khi xóa. Hãy chuyển subreport đi bằng Crystal Designer trước.", "This group's header or footer holds a subreport, and the Crystal SDK fails when deleting it. Move the subreport in Crystal Designer first."));
        RequireGroupFree(index);
        return Structural(touched, false, () => data.GroupController.Remove(data.DataDefinition.Groups[index]));
      }
      case "summary": return PlanSummary(op, touched, added);
      case "paramAdd": case "paramEdit": return PlanParameter(op, touched);
      case "paramDelete": return PlanParameterDelete(op, touched);
      case "schema": return PlanSchema(op, touched);
      case "connect": return PlanConnect(op, touched);
      case "runningAdd": case "runningEdit": case "runningDelete": return PlanRunning(op, touched);
      case "page": return PlanPage(op, touched);
    }
    throw new Exception("Unknown edit: " + op["op"]);
  }

  // ---- filters ----

  static readonly RegexOptions Loose = RegexOptions.IgnoreCase | RegexOptions.CultureInvariant;
  /// null when the text works as a record filter (or group filter), else why not. Crystal itself accepts anything here.
  public string CheckFilter(string text, bool group) {
    if (string.IsNullOrWhiteSpace(text)) return null;
    var error = CheckText(text);
    if (error != null) return error;
    if (CheckText("if (" + text.TrimEnd().TrimEnd(';') + "\n) then 1 else 0") != null) return T("Điều kiện lọc phải cho kết quả đúng hoặc sai, ví dụ: {Table.SoTien} > 0", "A selection formula must give true or false, for example: {Table.Amount} > 0");
    if (!group && UsesTotals(text, new HashSet<string>(StringComparer.OrdinalIgnoreCase)))
      return T("Bộ lọc dòng chạy trước khi tính tổng nên không dùng được Sum, Count… hoặc running total. Hãy dùng bộ lọc nhóm.", "Record selection runs before summaries, so it cannot use Sum, Count… or running totals. Use group selection.");
    return null;
  }
  /** Also looks inside the formulas the text uses. */
  bool UsesTotals(string text, HashSet<string> seen) {
    var code = Regex.Replace(text, @"'[^'\r\n]*'|""[^""\r\n]*""|//[^\r\n]*", " ");
    // Maximum({?p}) and the like read a parameter, not records.
    if (Regex.IsMatch(code, @"\b(Sum|Average|Count|DistinctCount|Maximum|Minimum|Median|Mode|StdDev|Variance|PopStdDev|PopVariance|NthLargest|NthSmallest|PthPercentile)\s*\([^)?]*\{(?!\?)|\{#|\bWhilePrintingRecords\b|\bPageNumber\b", Loose)) return true;
    foreach (Match m in Regex.Matches(code, @"\{@([^}]+)\}")) {
      if (!seen.Add(m.Groups[1].Value)) continue;
      var f = Formulas().FirstOrDefault(x => string.Equals(x.Name, m.Groups[1].Value, StringComparison.OrdinalIgnoreCase));
      if (f != null && UsesTotals(f.Text ?? "", seen)) return true;
    }
    return false;
  }
  Step PlanFilter(Dict op, Touched touched) {
    var group = op.ContainsKey("group") && (bool)op["group"];
    var text = (string)op["text"] ?? "";
    if (string.IsNullOrWhiteSpace(text)) text = "";
    var error = CheckFilter(text, group);
    if (error != null) throw new Exception((group ? T("Lọc nhóm: ", "Group selection: ") : T("Lọc dòng: ", "Record selection: ")) + error);
    var was = FilterText(group ? data.DataDefinition.GroupFilter : data.DataDefinition.RecordFilter);
    touched.Data = true;
    Action<string> set = t => (group ? data.GroupFilterController : data.RecordFilterController).SetFormulaText(t);
    return new Step { Do = () => set(text), Undo = () => set(was) };
  }

  // ---- sorting ----

  /// Crystal keeps one sort for each group first, then the sorts of the records.
  /// Some reports also sort records by a group's own field, which does nothing. SDK bug: Crystal looks sorts
  /// up by field, so changing such a sort changes the group's and even reorders the groups. They are left alone.
  List<int> RecordSortPlaces() {
    var def = data.DataDefinition;
    var grouped = GroupedFields();
    return Enumerable.Range(0, def.Sorts.Count).Where(i => i >= def.Groups.Count && !grouped.Contains(def.Sorts[i].SortField.FormulaForm)).ToList();
  }
  HashSet<string> GroupedFields() {
    return new HashSet<string>(data.DataDefinition.Groups.Cast<Group>().Select(g => g.ConditionField.FormulaForm), StringComparer.OrdinalIgnoreCase);
  }
  List<KeyValuePair<string, int>> RecordSorts() {
    var sorts = data.DataDefinition.Sorts;
    return RecordSortPlaces().Select(i => new KeyValuePair<string, int>(sorts[i].SortField.FormulaForm, (int)sorts[i].Direction)).ToList();
  }
  void SetSorts(List<KeyValuePair<string, int>> list) {
    var sorts = data.DataDefinition.Sorts;
    foreach (var i in RecordSortPlaces().AsEnumerable().Reverse())
      if (!list.Any(s => s.Key == sorts[i].SortField.FormulaForm)) data.SortController.Remove(sorts[i]);
    for (var n = 0; n < list.Count; n++) {
      if (!RecordSortPlaces().Any(i => sorts[i].SortField.FormulaForm == list[n].Key))
        data.SortController.Add(-1, new SortClass { SortField = RequireField(list[n].Key), Direction = (CrSortDirectionEnum)list[n].Value });
      var places = RecordSortPlaces();
      var at = places.First(i => sorts[i].SortField.FormulaForm == list[n].Key);
      if (at != places[n]) data.SortController.Move(sorts[at], places[n]);
      var sort = sorts[RecordSortPlaces()[n]];
      if ((int)sort.Direction != list[n].Value) data.SortController.ModifySortDirection(sort, (CrSortDirectionEnum)list[n].Value);
    }
  }
  Step PlanSorts(Dict op, Touched touched) {
    var list = new List<KeyValuePair<string, int>>();
    var was = RecordSorts();
    var grouped = GroupedFields();
    foreach (Dict s in (IList)op["list"]) {
      var f = RequireField((string)s["ds"]);
      if (list.Any(x => x.Key == f.FormulaForm)) throw new Exception(T("Đã sắp xếp theo " + f.FormulaForm + " rồi.", "Records are already sorted by " + f.FormulaForm + "."));
      if (grouped.Contains(f.FormulaForm)) throw new Exception(f.FormulaForm + T(" đang là field nhóm. Hãy đổi chiều sắp xếp ở phần Nhóm.", " is a group field. Change its sort direction under Groups."));
      if (!data.SortController.CanSortOn(f)) throw new Exception(T("Không sắp xếp theo " + f.FormulaForm + " được.", "Cannot sort on " + f.FormulaForm + "."));
      list.Add(new KeyValuePair<string, int>(f.FormulaForm, Convert.ToInt32(s["dir"])));
    }
    touched.Data = true;
    return new Step {
      Do = () => { try { SetSorts(list); } catch { SetSorts(was); throw; } },
      Undo = () => SetSorts(was)
    };
  }

  // ---- groups ----

  int GroupIndex(Dict op) {
    var i = Convert.ToInt32(op["index"]);
    if (i < 0 || i >= data.DataDefinition.Groups.Count) throw new Exception(T("Không tìm thấy nhóm này.", "Group not found."));
    return i;
  }
  ISCRField RequireGroupable(string ds, int except) {
    var f = RequireField(ds);
    var groups = data.DataDefinition.Groups;
    for (var i = 0; i < groups.Count; i++)
      if (i != except && string.Equals(groups[i].ConditionField.FormulaForm, f.FormulaForm, StringComparison.OrdinalIgnoreCase)) throw new Exception(T("Đã có nhóm theo ", "There is already a group on ") + f.FormulaForm + ".");
    if (!data.GroupController.CanGroupOn(f)) throw new Exception(T("Không nhóm theo " + f.FormulaForm + " được.", "Cannot group on " + f.FormulaForm + "."));
    return f;
  }
  static ISCRGroupOptions GroupOptions(ISCRField f, int date) {
    if (!IsDate(f.Type)) return new GroupOptionsClass();
    return new DateGroupOptionsClass { DateCondition = (CrDateConditionEnum)date };
  }
  static int Int(Dict op, string key, int other) { return op.ContainsKey(key) && op[key] != null ? Convert.ToInt32(op[key]) : other; }

  Step PlanGroupAdd(Dict op, Touched touched) {
    var ds = RequireGroupable((string)op["ds"], -1).FormulaForm;
    int count = data.DataDefinition.Groups.Count, at = Math.Max(0, Math.Min(count, Int(op, "at", count)));
    int dir = Int(op, "dir", 0), date = Int(op, "date", 0);
    return Structural(touched, true, () => {
      // A record sort on the same field would be in the way; the group sorts by it anyway.
      var sorts = RecordSorts();
      if (sorts.RemoveAll(s => string.Equals(s.Key, ds, StringComparison.OrdinalIgnoreCase)) > 0) SetSorts(sorts);
      var f = RequireField(ds);
      data.GroupController.Add(at, new GroupClass { ConditionField = f, Options = GroupOptions(f, date) });
      if (dir != 0) data.SortController.ModifySortDirection(data.DataDefinition.Sorts[at], (CrSortDirectionEnum)dir);
      AddGroupName(at);
    });
  }
  /// Shows the group's value in its new header, as the Designer does.
  void AddGroupName(int index) {
    var name = "GroupName (" + data.DataDefinition.Groups[index].ConditionField.FormulaForm + ")";
    var head = GroupSections(index)[0];
    var o = NewField(name, CrFieldValueTypeEnum.crFieldValueTypeStringField, "Field");
    o.FontColor.Font.Bold = true;
    o.Left = 60; o.Top = 0; o.Width = 3600; o.Height = Math.Min(255, Math.Max(head.Height, 15)); o.SectionName = head.Name;
    AddTo(o, head.Name);
  }
  FieldObjectClass NewField(string ds, CrFieldValueTypeEnum type, string prefix) {
    var i = 1;
    while (defs.ReportDefinition.FindObjectByName(prefix + i) != null) i++;
    return new FieldObjectClass {
      Kind = CrReportObjectKindEnum.crReportObjectKindField, DataSource = ds, FieldValueType = type, Name = prefix + i,
      FontColor = new FontColorClass { Font = new FontClass { Name = "Times New Roman", Size = 11 }, Color = 0 }
    };
  }

  Step PlanGroupEdit(Dict op, Touched touched) {
    var index = GroupIndex(op);
    var ds = op.ContainsKey("ds") ? RequireGroupable((string)op["ds"], index).FormulaForm : null;
    var date = Int(op, "date", -1);
    var dir = Int(op, "dir", -1);
    if (date >= 0 && ds == null && !(data.DataDefinition.Groups[index].Options is ISCRDateGroupOptions)) throw new Exception(T("Nhóm này không theo ngày.", "This group is not on a date."));
    return Structural(touched, true, () => {
      if (ds != null || date >= 0) {
        var old = data.DataDefinition.Groups[index];
        var next = old.Clone(true);
        if (ds != null) {
          var sorts = RecordSorts();
          if (sorts.RemoveAll(s => string.Equals(s.Key, ds, StringComparison.OrdinalIgnoreCase)) > 0) SetSorts(sorts);
          old = data.DataDefinition.Groups[index];
          next.ConditionField = RequireField(ds);
          next.Options = GroupOptions(next.ConditionField, Math.Max(date, 0));
        } else ((ISCRDateGroupOptions)next.Options).DateCondition = (CrDateConditionEnum)date;
        data.GroupController.Modify(old, next);
      }
      if (dir >= 0) data.SortController.ModifySortDirection(data.DataDefinition.Sorts[index], (CrSortDirectionEnum)dir);
    });
  }

  // ---- summaries ----

  Step PlanSummary(Dict op, Touched touched, List<string> added) {
    var ds = RequireField((string)op["ds"]).FormulaForm;
    var how = (CrSummaryOperationEnum)Convert.ToInt32(op["how"]);
    var group = Int(op, "group", -1);
    if (group >= data.DataDefinition.Groups.Count) throw new Exception(T("Không tìm thấy nhóm này.", "Group not found."));
    var source = RequireField(ds);
    if ((how == CrSummaryOperationEnum.crSummaryOperationSum || how == CrSummaryOperationEnum.crSummaryOperationAverage) && !IsNumber(source.Type))
      throw new Exception(T("Chỉ tính tổng hoặc trung bình được với field kiểu số.", "Only number fields can be summed or averaged."));
    if (!data.SummaryFieldController.CanSummarizeOn(source)) throw new Exception(T("Không tính tổng trên " + ds + " được.", "Cannot summarize " + ds + "."));
    return Structural(touched, true, () => {
      var before = new HashSet<string>(AllObjects().Select(o => o.Name));
      var g = group < 0 ? null : data.DataDefinition.Groups[group];
      var made = data.DataDefinition.SummaryFields.Cast<ISCRField>().OfType<SummaryField>().FirstOrDefault(s =>
        s.Operation == how && s.SecondGroup == null && !s.IsPercentageSummary && s.SummarizedField != null && s.SummarizedField.FormulaForm == ds &&
        (g == null ? s.Group == null : s.Group != null && s.Group.ConditionField.FormulaForm == g.ConditionField.FormulaForm));
      ISCRReportObject shown;
      if (made == null) {
        var next = new SummaryFieldClass { SummarizedField = RequireField(ds), Operation = how };
        if (g != null) next.Group = g;
        data.SummaryFieldController.Add(-1, next); // also puts a field at the left edge of the footer
        shown = AllObjects().FirstOrDefault(o => !before.Contains(o.Name));
        if (shown == null) throw new Exception(T("Crystal không đặt được field tổng lên report.", "Crystal could not place the summary field on the report."));
      } else {
        var foot = g == null ? FirstOf(CrAreaSectionKindEnum.crAreaSectionKindReportFooter)
          : GroupSections(group).First(s => s.Kind == CrAreaSectionKindEnum.crAreaSectionKindGroupFooter);
        var o = NewField(made.FormulaForm, made.Type, "Field");
        o.Left = 0; o.Top = 0; o.Width = 1800; o.Height = Math.Min(255, Math.Max(15, foot.Height)); o.SectionName = foot.Name;
        AddTo(o, foot.Name);
        shown = Find(o.Name);
      }
      AlignWithColumn(shown, ds);
      added.Clear();
      added.Add(shown.Name);
    });
  }
  RasSection FirstOf(CrAreaSectionKindEnum kind) {
    foreach (RasArea a in defs.ReportDefinition.Areas) if (a.Kind == kind) return a.Sections[0];
    throw new Exception(T("Report không có vùng cuối báo cáo.", "The report has no report footer."));
  }
  /// A total stands under its column and looks like it.
  void AlignWithColumn(ISCRReportObject total, string ds) {
    foreach (RasArea a in defs.ReportDefinition.Areas) {
      if (a.Kind != CrAreaSectionKindEnum.crAreaSectionKindDetail) continue;
      foreach (RasSection s in a.Sections)
        foreach (ISCRReportObject o in s.ReportObjects) {
          var column = o as RasFieldObject;
          if (column == null || column.DataSource != ds) continue;
          var next = (ISCRFieldObject)total.Clone(true);
          next.Left = o.Left; next.Width = o.Width;
          next.FontColor = column.FontColor.Clone(true);
          next.FontColor.ConditionFormulas.RemoveFormula(CrFontColorConditionFormulaTypeEnum.crFontColorConditionFormulaTypeColor);
          next.Format.HorizontalAlignment = o.Format.HorizontalAlignment;
          if (column.FieldValueType == next.FieldValueType || IsNumber(column.FieldValueType) && IsNumber(next.FieldValueType)) next.FieldFormat = column.FieldFormat.Clone(true);
          defs.ReportObjectController.Modify(total, next);
          return;
        }
    }
  }

  // ---- parameters ----

  static bool IsLink(ParameterField p) { return p.Name.StartsWith("Pm-"); }
  Dict ParameterInfo(ParameterField p) {
    var values = new List<object>();
    var locked = false;
    foreach (ISCRValue v in p.DefaultValues) {
      var one = v as ISCRParameterFieldDiscreteValue;
      if (one == null) { locked = true; continue; }
      values.Add(new Dict { { "v", ValueText(one.Value, p.Type) }, { "d", one.Description ?? "" } });
    }
    return new Dict {
      { "name", p.Name }, { "vt", (int)p.Type }, { "prompt", p.Description ?? "" }, { "multi", p.AllowMultiValue }, { "range", (int)p.ValueRangeKind },
      { "custom", p.AllowCustomCurrentValues }, { "optional", p.IsOptionalPrompt }, { "values", values }, { "ranges", locked },
      { "fixed", scope != null || IsLink(p) ? T("Parameter liên kết với report chính, chỉ xem được ở đây.", "This parameter is linked to the main report and is read-only here.")
        : p.ParameterType != CrParameterFieldTypeEnum.crParameterFieldTypeReportParameter ? T("Parameter của nguồn dữ liệu, chỉ xem được.", "This parameter belongs to the data source and is read-only.") : null }
    };
  }
  static string ValueText(object v, CrFieldValueTypeEnum type) {
    if (v == null) return "";
    if (v is DateTime) return ((DateTime)v).ToString(type == CrFieldValueTypeEnum.crFieldValueTypeDateField ? "yyyy-MM-dd" : type == CrFieldValueTypeEnum.crFieldValueTypeTimeField ? "HH:mm:ss" : "yyyy-MM-dd HH:mm:ss", CultureInfo.InvariantCulture);
    if (v is bool) return (bool)v ? "true" : "false";
    return Convert.ToString(v, CultureInfo.InvariantCulture);
  }
  static object ParseValue(string s, CrFieldValueTypeEnum type) {
    if (type == CrFieldValueTypeEnum.crFieldValueTypeStringField) return s;
    s = s.Trim();
    if (IsNumber(type)) {
      double n;
      if (double.TryParse(s, NumberStyles.AllowLeadingSign | NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture, out n)) return n;
      throw new Exception("\"" + s + T("\" không phải số. Viết dạng 1234.5", "\" is not a number. Write it like 1234.5"));
    }
    if (type == CrFieldValueTypeEnum.crFieldValueTypeBooleanField) {
      if (s == "true" || s == "false") return s == "true";
      throw new Exception(T("Giá trị đúng/sai phải là true hoặc false.", "A boolean value must be true or false."));
    }
    DateTime d;
    if (DateTime.TryParseExact(s, new[] { "yyyy-MM-dd", "yyyy-MM-dd HH:mm", "yyyy-MM-dd HH:mm:ss", "dd/MM/yyyy", "dd/MM/yyyy HH:mm", "dd/MM/yyyy HH:mm:ss" }, CultureInfo.InvariantCulture, DateTimeStyles.None, out d)) return d;
    throw new Exception("\"" + s + T("\" không phải ngày. Viết dạng 31/12/2024 hoặc 2024-12-31", "\" is not a date. Write it like 31/12/2024 or 2024-12-31"));
  }

  Step PlanParameter(Dict op, Touched touched) {
    var add = (string)op["op"] == "paramAdd";
    var name = ((string)op["name"] ?? "").Trim();
    if (scope != null) throw new Exception(T("Hãy về report chính để tạo hoặc sửa parameter.", "Go to the main report to create or edit a parameter."));
    ParameterField next;
    if (add) {
      if (!Regex.IsMatch(name, "^[A-Za-z_][A-Za-z0-9_]*$")) throw new Exception(T("Tên parameter chỉ gồm chữ không dấu, số và dấu _, không bắt đầu bằng số.", "A parameter name may hold only unaccented letters, digits and _, and cannot start with a digit."));
      if (Parameters().Any(p => string.Equals(p.Name, name, StringComparison.OrdinalIgnoreCase))) throw new Exception(T("Đã có parameter tên ", "There is already a parameter named ") + name + ".");
      next = new ParameterFieldClass {
        Name = name, Type = CrFieldValueTypeEnum.crFieldValueTypeStringField, ParameterType = CrParameterFieldTypeEnum.crParameterFieldTypeReportParameter,
        ValueRangeKind = CrParameterValueRangeKindEnum.crParameterValueRangeKindDiscrete, AllowCustomCurrentValues = true
      };
    } else {
      var old = FindParameter(name);
      if (old.ParameterType != CrParameterFieldTypeEnum.crParameterFieldTypeReportParameter) throw new Exception(T("Parameter của nguồn dữ liệu, chỉ xem được.", "This parameter belongs to the data source and is read-only."));
      next = (ParameterField)old.Clone(true);
    }
    var type = (CrFieldValueTypeEnum)Int(op, "vt", (int)next.Type);
    if (!data.ParameterFieldController.IsValidType(type)) throw new Exception(T("Crystal không có parameter kiểu này.", "Crystal has no parameter of this type."));
    if (type != next.Type) {
      next.Type = type;
      next.DefaultValues.RemoveAll(); // the old values are of the old type
    }
    if (op.ContainsKey("prompt")) next.Description = (string)op["prompt"] ?? "";
    if (op.ContainsKey("multi")) next.AllowMultiValue = (bool)op["multi"];
    if (op.ContainsKey("custom")) next.AllowCustomCurrentValues = (bool)op["custom"];
    if (op.ContainsKey("optional")) next.IsOptionalPrompt = (bool)op["optional"];
    if (op.ContainsKey("range")) next.ValueRangeKind = (CrParameterValueRangeKindEnum)Convert.ToInt32(op["range"]);
    if (op.ContainsKey("values")) {
      next.DefaultValues.RemoveAll();
      foreach (Dict v in (IList)op["values"])
        next.DefaultValues.Add(new ParameterFieldDiscreteValueClass { Value = ParseValue((string)v["v"], type), Description = v.ContainsKey("d") ? (string)v["d"] ?? "" : "" });
    }
    return Structural(touched, true, () => {
      if (add) data.ParameterFieldController.Add((ParameterField)next.Clone(true));
      else data.ParameterFieldController.Modify(FindParameter(name), (ParameterField)next.Clone(true));
    });
  }
  Step PlanParameterDelete(Dict op, Touched touched) {
    var name = (string)op["name"];
    if (scope != null) throw new Exception(T("Hãy về report chính để xóa parameter.", "Go to the main report to delete a parameter."));
    var p = FindParameter(name);
    if (p.ParameterType != CrParameterFieldTypeEnum.crParameterFieldTypeReportParameter) throw new Exception(T("Parameter của nguồn dữ liệu, không xóa được.", "This parameter belongs to the data source and cannot be deleted."));
    // The SDK's own use count misses filters, and a report whose filter names a missing parameter cannot be saved.
    foreach (var f in Formulas())
      if (Names(f.Text, p.FormulaForm)) throw new Exception(T("Công thức @" + f.Name + " đang dùng {?", "Formula @" + f.Name + " uses {?") + name + "}.");
    if (Names(FilterText(data.DataDefinition.RecordFilter), p.FormulaForm) || Names(FilterText(data.DataDefinition.GroupFilter), p.FormulaForm))
      throw new Exception(T("Điều kiện lọc đang dùng {?", "A selection formula uses {?") + name + "}.");
    if (Names(Usage(), p.FormulaForm)) throw new Exception("{?" + name + T("} đang được dùng trên report (field, text, điều kiện hoặc liên kết subreport).", "} is used on the report (a field, text object, condition or subreport link)."));
    return Structural(touched, true, () => data.ParameterFieldController.Remove(FindParameter(name)));
  }
  static bool Names(string text, string form) { return (text ?? "").IndexOf(form, StringComparison.OrdinalIgnoreCase) >= 0; }

  // ---- data source ----

  static bool IsXml(ISCRTable t) { return Text(t.ConnectionInfo.Attributes, "Database DLL").ToLowerInvariant() == "crdb_adoplus.dll"; }
  static readonly string[] PathKeys = { "File Path ", "XML File Path" };
  static string SchemaPath(ISCRTable t) {
    var bag = t.ConnectionInfo.Attributes["QE_LogonProperties"] as PropertyBag;
    if (bag == null) return "";
    var ids = bag.PropertyIDs.Cast<string>().ToList();
    return PathKeys.Where(ids.Contains).Select(k => Text(bag, k)).FirstOrDefault(v => v != "") ?? "";
  }

  class SchemaRefused : Exception { public SchemaRefused(string m) : base(m) { } }

  /**
   * .NET follows a schema's include, import and redefine by itself, to any address, whatever resolver the
   * reader has. So only files in the schema's own folder or below it may be named, and each is checked too.
   */
  static void RequireLocalSchema(string path) {
    var safe = new XmlReaderSettings { DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null };
    var root = Path.GetDirectoryName(Path.GetFullPath(path)).TrimEnd('\\') + "\\";
    var files = new List<string> { Path.GetFullPath(path) };
    for (var i = 0; i < files.Count; i++) {
      var here = Path.GetDirectoryName(files[i]);
      // Opened as a stream, so that the name is never taken for a web address.
      using (var stream = File.OpenRead(files[i]))
      using (var r = XmlReader.Create(stream, safe))
        while (r.Read()) {
          if (r.NodeType != XmlNodeType.Element || !r.NamespaceURI.EndsWith("XMLSchema")) continue;
          if (r.LocalName != "include" && r.LocalName != "import" && r.LocalName != "redefine") continue;
          var to = (r.GetAttribute("schemaLocation") ?? "").Trim();
          if (to == "") continue;
          var refused = T("File schema trỏ sang \"" + to + "\". Chỉ được trỏ tới file nằm cùng thư mục hoặc thư mục con của nó.",
            "The schema file points to \"" + to + "\". It may only point to files in its own folder or below it.");
          // No web or drive address, and nothing escaped: what is checked must be what is opened.
          if (to.IndexOfAny(new[] { ':', '%' }) >= 0 || to[0] == '/' || to[0] == '\\') throw new SchemaRefused(refused);
          var next = Path.GetFullPath(Path.Combine(here, to.Replace('/', '\\')));
          if (!next.StartsWith(root, StringComparison.OrdinalIgnoreCase)) throw new SchemaRefused(refused);
          if (!File.Exists(next)) continue;
          // A link inside the folder may lead anywhere.
          for (var at = next; at.Length > root.Length; at = Path.GetDirectoryName(at))
            if ((File.GetAttributes(at) & FileAttributes.ReparsePoint) != 0) throw new SchemaRefused(refused);
          if (!files.Contains(next, StringComparer.OrdinalIgnoreCase)) files.Add(next);
          if (files.Count > 50) throw new SchemaRefused(T("File schema trỏ tới quá nhiều file.", "The schema file points to too many files."));
        }
    }
  }

  static DataSet ReadSchema(string path) {
    var set = new DataSet();
    var safe = new XmlReaderSettings { DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null };
    try {
      RequireLocalSchema(path);
      using (var r = XmlReader.Create(path, safe)) set.ReadXmlSchema(r);
      if (set.Tables.Count == 0) using (var r = XmlReader.Create(path, safe)) set.InferXmlSchema(r, null);
    } catch (Exception e) { throw new Exception(T("Không đọc được file schema: ", "Could not read the schema file: ") + e.Message); }
    if (set.Tables.Count == 0) throw new Exception(T("File này không có bảng nào.", "This file has no tables."));
    return set;
  }

  /// Points every table at another XSD or XML file, which also brings in its new columns. It is also the way
  /// back from SQL/ODBC: then every column has to be in the file, and subreports can come along.
  Step PlanSchema(Dict op, Touched touched) {
    var path = ((string)op["path"] ?? "").Trim().Trim('"').Trim();
    var ext = path == "" ? "" : Path.GetExtension(path).ToLowerInvariant();
    if (ext != ".xsd" && ext != ".xml") throw new Exception(T("Hãy nhập đường dẫn đầy đủ tới file .xsd hoặc .xml.", "Enter the full path of an .xsd or .xml file."));
    if (!Path.IsPathRooted(path) || !File.Exists(path)) throw new Exception(T("Không tìm thấy file ", "File not found: ") + path);
    var places = Places(op.ContainsKey("subs") && (bool)op["subs"]);
    var back = places.Any(p => !IsXml(p.Table));
    if (!back) places = Places(false); // a new schema for dataset tables stays within what is being edited
    if (places.Count == 0) throw new Exception(T("Report không có bảng nào.", "The report has no tables."));
    var schema = ReadSchema(path);
    var names = new List<KeyValuePair<Place, string>>(); // table -> table in the file
    var usage = Usage();
    foreach (var p in places) {
      var t = p.Table;
      var next = schema.Tables.Contains(t.Name) ? schema.Tables[t.Name] : places.Count == 1 && schema.Tables.Count == 1 ? schema.Tables[0] : null;
      if (next == null) throw new Exception(T("File schema không có bảng " + Label(p) + ". File có: ", "The schema file has no table " + Label(p) + ". The file has: ") + Some(schema.Tables.Cast<DataTable>().Select(x => x.TableName)) + ".");
      var lost = t.DataFields.Cast<ISCRField>().Where(f => !next.Columns.Contains(f.Name) && (!IsXml(t) || Names(usage, f.FormulaForm))).Select(f => f.Name).ToList();
      if (lost.Count > 0) throw new Exception((IsXml(t) ? T("File schema thiếu cột đang dùng trên report: ", "The schema file is missing columns used on the report: ")
        : T("File schema thiếu cột của bảng " + Label(p) + ": ", "The schema file is missing columns of table " + Label(p) + ": ")) + Some(lost) + ".");
      names.Add(new KeyValuePair<Place, string>(p, next.TableName));
    }
    var connection = "{" + Guid.NewGuid() + "}";
    return Structural(touched, true, () => {
      foreach (var pair in names) {
        var old = Live(pair.Key);
        var next = old.Clone(true);
        // A new bag: with the old one some reports fail with "incorrect log on parameters".
        var bag = new PropertyBagClass();
        bag.Add(PathKeys[0], path);
        bag.Add("Internal Connection ID", connection);
        if (IsXml(old)) next.ConnectionInfo.Attributes["QE_LogonProperties"] = bag;
        else {
          next.ConnectionInfo.Attributes = Attributes("crdb_adoplus.dll", "ADO.NET (XML)", bag, "", false);
          next.ConnectionInfo.UserName = "";
          next.ConnectionInfo.Password = "";
          next.QualifiedName = next.Name; // a file has no database or schema
        }
        if (next.Name != pair.Value) { next.Name = pair.Value; next.QualifiedName = pair.Value; }
        Controller(pair.Key.Sub).SetTableLocation(old, next);
      }
    });
  }
}
