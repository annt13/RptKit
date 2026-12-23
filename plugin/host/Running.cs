// Running totals: list, create, change, delete and place them.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using CrystalDecisions.ReportAppServer.DataDefModel;
using CrystalDecisions.ReportAppServer.ReportDefModel;
using Dict = System.Collections.Generic.Dictionary<string, object>;
using Group = CrystalDecisions.ReportAppServer.DataDefModel.Group;

partial class Doc {
  IEnumerable<RunningTotalField> RunningTotals() {
    foreach (ISCRField f in data.DataDefinition.RunningTotalFields) yield return (RunningTotalField)f;
  }
  RunningTotalField FindRunning(string name) {
    var r = RunningTotals().FirstOrDefault(x => x.Name == name);
    if (r == null) throw new Exception(T("Không tìm thấy running total #", "Running total not found: #") + name + ".");
    return r;
  }

  // ---- reading ----

  /// t: CrRunningTotalConditionEnum (never/every record, field, group, formula).
  Dict ConditionInfo(CrRunningTotalConditionEnum type, object what) {
    var d = new Dict { { "t", (int)type } };
    if (type == CrRunningTotalConditionEnum.crRunningTotalConditionOnChangeOfField) d["ds"] = what is ISCRField ? ((ISCRField)what).FormulaForm : "";
    else if (type == CrRunningTotalConditionEnum.crRunningTotalConditionOnChangeOfGroup) d["group"] = GroupNumber(what as ISCRGroup);
    else if (type == CrRunningTotalConditionEnum.crRunningTotalConditionOnFormula) d["formula"] = ConditionText(what);
    return d;
  }
  /** Crystal reads a condition formula back as a string; one set here is a ConditionFormula until saved. */
  static string ConditionText(object c) { return c as string ?? (c is ConditionFormula ? ((ConditionFormula)c).Text ?? "" : ""); }
  int GroupNumber(ISCRGroup g) {
    if (g == null || g.ConditionField == null) return -1;
    var groups = data.DataDefinition.Groups;
    for (var i = 0; i < groups.Count; i++)
      if (string.Equals(groups[i].ConditionField.FormulaForm, g.ConditionField.FormulaForm, StringComparison.OrdinalIgnoreCase)) return i;
    return -1;
  }
  Dict RunningInfo(RunningTotalField r) {
    return new Dict {
      { "name", r.Name }, { "ds", r.SummarizedField == null ? "" : r.SummarizedField.FormulaForm }, { "how", (int)r.Operation },
      { "eval", ConditionInfo(r.EvaluateConditionType, r.EvaluateCondition) }, { "reset", ConditionInfo(r.ResetConditionType, r.ResetCondition) }
    };
  }
  List<object> RunningList() { return RunningTotals().Select(r => (object)RunningInfo(r)).ToList(); }
  /** What a running total's settings name, for Usage(). */
  IEnumerable<string> RunningUsage() {
    foreach (var r in RunningTotals()) {
      if (r.SummarizedField != null) yield return r.SummarizedField.FormulaForm;
      if (r.SecondarySummarizedField != null) yield return r.SecondarySummarizedField.FormulaForm;
      foreach (var c in new[] { r.EvaluateCondition, r.ResetCondition }) {
        if (ConditionText(c) != "") yield return ConditionText(c);
        else if (c is ISCRField) yield return ((ISCRField)c).FormulaForm;
        else if (c is ISCRGroup && ((ISCRGroup)c).ConditionField != null) yield return ((ISCRGroup)c).ConditionField.FormulaForm;
      }
    }
  }
  /** The first running total that names this field, formula or parameter. */
  string RunningNaming(string form) {
    foreach (var r in RunningTotals()) {
      var named = new List<object> { r.SummarizedField, r.SecondarySummarizedField, r.EvaluateCondition, r.ResetCondition };
      if (named.Any(c => Names(c is ISCRField ? ((ISCRField)c).FormulaForm : ConditionText(c), form))) return r.Name;
    }
    return null;
  }
  /** Crystal drops or changes a running total's condition without a word when its group goes. */
  void RequireGroupFree(int index) {
    foreach (var r in RunningTotals())
      foreach (var c in new[] { r.EvaluateCondition, r.ResetCondition })
        if (c is ISCRGroup && GroupNumber((ISCRGroup)c) == index)
          throw new Exception(T("Running total #" + r.Name + " đang tính theo nhóm này. Hãy sửa hoặc xóa running total đó trước.", "Running total #" + r.Name + " is based on this group. Edit or delete that running total first."));
  }

  // ---- changes ----

  static readonly CrSummaryOperationEnum[] Totalling = { CrSummaryOperationEnum.crSummaryOperationSum, CrSummaryOperationEnum.crSummaryOperationAverage };
  static readonly CrSummaryOperationEnum[] Ordering = { CrSummaryOperationEnum.crSummaryOperationMaximum, CrSummaryOperationEnum.crSummaryOperationMinimum };
  static readonly CrSummaryOperationEnum[] Counting = { CrSummaryOperationEnum.crSummaryOperationCount, CrSummaryOperationEnum.crSummaryOperationDistinctCount };

  ISCRField RequireSummarized(string ds, CrSummaryOperationEnum how) {
    var f = RequireField(ds);
    var form = f.FormulaForm;
    if (form.StartsWith("{?") || form.StartsWith("{#")) throw new Exception(T("Running total chỉ tính trên field dữ liệu hoặc công thức.", "A running total can only summarize database fields or formulas."));
    if (form.StartsWith("{@") && UsesTotals("{@" + form.Substring(2), new HashSet<string>(StringComparer.OrdinalIgnoreCase)))
      throw new Exception(T("Công thức " + form + " được tính lúc in (dùng tổng, running total…) nên không làm running total trên nó được.", "Formula " + form + " is evaluated while printing (it uses summaries, running totals…), so it cannot be summarized by a running total."));
    if (Totalling.Contains(how) && !IsNumber(f.Type)) throw new Exception(T("Chỉ tính tổng hoặc trung bình được với field kiểu số.", "Only number fields can be summed or averaged."));
    if (Ordering.Contains(how) && !(IsNumber(f.Type) || IsDate(f.Type) || f.Type == CrFieldValueTypeEnum.crFieldValueTypeTimeField || f.Type == CrFieldValueTypeEnum.crFieldValueTypeStringField))
      throw new Exception(T("Lớn nhất, nhỏ nhất chỉ dùng được với số, ngày, giờ hoặc chữ.", "Maximum and minimum work only on numbers, dates, times or text."));
    if (!data.SummaryFieldController.CanSummarizeOn(f)) throw new Exception(T("Không tính được trên " + form + ".", "Cannot summarize " + form + "."));
    return f;
  }

  /** Checks a condition now; the returned action puts it on a running total, finding its field or group again then. */
  Action<RunningTotalField> RunningCondition(Dict c, bool reset, string self) {
    var type = (CrRunningTotalConditionEnum)Convert.ToInt32(c["t"]);
    var what = reset ? T("Đặt lại", "Reset") : T("Tính", "Evaluate");
    Func<object> find = () => null;
    switch (type) {
      case CrRunningTotalConditionEnum.crRunningTotalConditionNoCondition: break;
      case CrRunningTotalConditionEnum.crRunningTotalConditionOnChangeOfField: {
        if (!c.ContainsKey("ds") || string.IsNullOrEmpty((string)c["ds"])) throw new Exception(what + T(" khi field đổi: hãy chọn field.", " on change of field: choose a field."));
        var ds = RequireField((string)c["ds"]).FormulaForm;
        if (ds.StartsWith("{?") || ds.StartsWith("{#")) throw new Exception(what + T(" khi field đổi: hãy chọn field dữ liệu hoặc công thức.", " on change of field: choose a database field or a formula."));
        find = () => RequireField(ds);
        break;
      }
      case CrRunningTotalConditionEnum.crRunningTotalConditionOnChangeOfGroup: {
        var i = Int(c, "group", -1);
        if (i < 0 || i >= data.DataDefinition.Groups.Count) throw new Exception(what + T(" khi đổi nhóm: hãy chọn một nhóm của report.", " on change of group: choose a group of the report."));
        find = () => data.DataDefinition.Groups[i];
        break;
      }
      case CrRunningTotalConditionEnum.crRunningTotalConditionOnFormula: {
        var text = c.ContainsKey("formula") ? (string)c["formula"] ?? "" : "";
        var error = string.IsNullOrWhiteSpace(text) ? T("Hãy nhập công thức.", "Enter a formula.") : CheckText(text)
          ?? (CheckText("if (" + text.TrimEnd().TrimEnd(';') + "\n) then 1 else 0") == null ? null : T("Công thức phải cho kết quả đúng hoặc sai, ví dụ: {Table.SoTien} > 0", "The formula must give true or false, for example: {Table.Amount} > 0"));
        if (error == null && Names(text, "{#" + self + "}")) error = T("Công thức không được dùng chính running total này.", "The formula cannot use this running total itself.");
        if (error != null) throw new Exception(T("Công thức " + what.ToLowerInvariant(), what + " formula") + ": " + error);
        find = () => Condition(text);
        break;
      }
      default: throw new Exception("Unknown condition: " + c["t"]);
    }
    return r => {
      if (reset) { r.ResetConditionType = type; r.ResetCondition = find(); }
      else { r.EvaluateConditionType = type; r.EvaluateCondition = find(); }
    };
  }

  /// SDK bug: saving a running total whose condition formula was handed over as a string kills the process
  /// (access violation). Strings are what Crystal itself returns, so every one is wrapped before going back.
  void WrapConditions(RunningTotalField r) {
    if (r.EvaluateCondition is string) r.EvaluateCondition = Wrapped(r.EvaluateConditionType, (string)r.EvaluateCondition);
    if (r.ResetCondition is string) r.ResetCondition = Wrapped(r.ResetConditionType, (string)r.ResetCondition);
  }
  object Wrapped(CrRunningTotalConditionEnum type, string text) {
    if (type != CrRunningTotalConditionEnum.crRunningTotalConditionOnFormula) return null;
    var condition = Condition(text);
    // The string does not say its syntax; the one it compiles in is the one it was written in.
    if (CheckText(text) != null && string.IsNullOrEmpty(data.FormulaFieldController.Check(new FormulaFieldClass { Name = "__orca_check", Text = text, Syntax = CrFormulaSyntaxEnum.crFormulaSyntaxBasic })))
      condition.Syntax = CrFormulaSyntaxEnum.crFormulaSyntaxBasic;
    return condition;
  }

  /// A change to the definitions, tried out, saved, read back and compared before it counts.
  Step CheckedRunning(Touched touched, string name, Action change, Func<RunningTotalField, bool> right) {
    var step = Structural(touched, true, change);
    return new Step {
      Do = () => {
        var before = RunningTotals().Where(r => r.Name != name).Select(Describe).ToList();
        step.Do();
        var now = RunningTotals().FirstOrDefault(r => r.Name == name);
        if (right(now) && before.SequenceEqual(RunningTotals().Where(r => r.Name != name).Select(Describe))) return;
        step.Undo();
        throw new Exception(T("Crystal không lưu đúng running total #" + name + ", nên report được giữ như cũ.", "Crystal did not save running total #" + name + " correctly, so the report was left as it was."));
      },
      Undo = step.Undo
    };
  }
  string Describe(RunningTotalField r) {
    return new System.Web.Script.Serialization.JavaScriptSerializer().Serialize(RunningInfo(r));
  }

  Step PlanRunning(Dict op, Touched touched) {
    var kind = (string)op["op"];
    var name = ((string)op["name"] ?? "").Trim();
    if (kind == "runningDelete") {
      var form = FindRunning(name).FormulaForm;
      var inUse = form + T(" đang được dùng trên report. Hãy xóa các field, công thức và điều kiện dùng nó trước.", " is used on the report. Delete the fields, formulas and conditions that use it first.");
      if (Names(Usage(), form)) throw new Exception(inUse);
      return CheckedRunning(touched, name, () => {
        // Some uses (conditions Usage() does not read) only show in the count, which is right in a report just opened.
        var fresh = TempReport();
        Save(fresh);
        Load(fresh);
        if (FindRunning(name).UseCount > 0) throw new Exception(inUse);
        data.RunningTotalFieldController.Remove(FindRunning(name));
      }, now => now == null);
    }
    var add = kind == "runningAdd";
    RunningTotalField old = null;
    if (add) {
      if (!Regex.IsMatch(name, "^[A-Za-z_][A-Za-z0-9_]*$")) throw new Exception(T("Tên running total chỉ gồm chữ không dấu, số và dấu _, không bắt đầu bằng số.", "A running total name may hold only unaccented letters, digits and _, and cannot start with a digit."));
      if (RunningTotals().Any(x => string.Equals(x.Name, name, StringComparison.OrdinalIgnoreCase))) throw new Exception(T("Đã có running total tên ", "There is already a running total named ") + name + ".");
    } else old = FindRunning(name);

    // Only what was sent changes; an old running total keeps the rest exactly as it was.
    var how = op.ContainsKey("how") ? (CrSummaryOperationEnum)Convert.ToInt32(op["how"]) : add ? CrSummaryOperationEnum.crSummaryOperationSum : old.Operation;
    var newSource = add || op.ContainsKey("ds") && (old.SummarizedField == null || (string)op["ds"] != old.SummarizedField.FormulaForm);
    var newHow = add || how != old.Operation;
    if (newHow && !Totalling.Contains(how) && !Ordering.Contains(how) && !Counting.Contains(how)) throw new Exception(T("Không hỗ trợ phép tính này.", "This summary operation is not supported."));
    string ds = null;
    if (newSource || newHow) ds = RequireSummarized(newSource ? (string)op["ds"] : old.SummarizedField.FormulaForm, how).FormulaForm;
    var evaluate = op.ContainsKey("eval") ? RunningCondition((Dict)op["eval"], false, name) : null;
    var reset = op.ContainsKey("reset") ? RunningCondition((Dict)op["reset"], true, name) : null;

    Dict wanted = null;
    return CheckedRunning(touched, name, () => {
      var next = add ? new RunningTotalFieldClass { Name = name } : (RunningTotalField)FindRunning(name).Clone(true);
      if (ds != null) next.SummarizedField = RequireField(ds);
      next.Operation = how;
      if (evaluate != null) evaluate(next);
      if (reset != null) reset(next);
      WrapConditions(next);
      wanted = RunningInfo(next);
      if (add) data.RunningTotalFieldController.Add(next);
      else data.RunningTotalFieldController.Modify(FindRunning(name), next);
    }, now => now != null && Describe(now) == new System.Web.Script.Serialization.JavaScriptSerializer().Serialize(wanted));
  }

  // ---- on the page ----

  /// SDK bug: a field object showing a running total can be added by no API, the report then fails
  /// to save ("No error."). A text object holding the running total saves and prints the same value.
  static ISCRReportObject RunningText(ISCRField f, FontColor font) {
    var paragraph = new ParagraphClass {
      Alignment = IsNumber(f.Type) ? CrAlignmentEnum.crAlignmentRight : CrAlignmentEnum.crAlignmentLeft, FontColor = font
    };
    paragraph.ParagraphElements.Add(new ParagraphFieldElementClass {
      DataSource = f.FormulaForm, Kind = CrParagraphElementKindEnum.crParagraphElementKindField, FontColor = font
    });
    var text = new TextObjectClass { Kind = CrReportObjectKindEnum.crReportObjectKindText, FontColor = font };
    text.Paragraphs.Add(paragraph);
    return text;
  }
  static bool ShowsRunning(ISCRReportObject o) {
    var text = o as ISCRTextObject;
    return text != null && TextRuns.Read(text).Contains("{#");
  }
  /// Tried with a save, and taken back by returning to the copy saved before rather than by removing it.
  Step PlaceRunning(ISCRReportObject o, string section, string name) {
    string snapshot = null;
    return new Step {
      Do = () => {
        snapshot = TempReport();
        Save(snapshot);
        var trial = TempReport();
        try {
          AddTo(o, section);
          Write(trial);
          Find(name);
        } catch (Exception e) {
          Load(snapshot);
          throw new Exception(Reason(e));
        } finally { try { File.Delete(trial); } catch { } }
      },
      Undo = () => Load(snapshot)
    };
  }
}
