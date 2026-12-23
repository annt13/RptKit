// Every place of a report that can hold formula text or name a field, for the batch: what to search
// before saying a file has no match, and what a preview must not treat as display only.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;
using CrystalDecisions.ReportAppServer.ClientDoc;
using CrystalDecisions.ReportAppServer.DataDefModel;
using CrystalDecisions.ReportAppServer.ReportDefModel;
using Dict = System.Collections.Generic.Dictionary<string, object>;
using RasSection = CrystalDecisions.ReportAppServer.ReportDefModel.ISCRSection;
using RasArea = CrystalDecisions.ReportAppServer.ReportDefModel.ISCRArea;
using RasFieldObject = CrystalDecisions.ReportAppServer.ReportDefModel.ISCRFieldObject;
using RasTextObject = CrystalDecisions.ReportAppServer.ReportDefModel.ISCRTextObject;
using Group = CrystalDecisions.ReportAppServer.DataDefModel.Group;

partial class Doc {
  /// `edit`: the batch rewrites it (formulas, filters, suppress and font colour conditions, running total
  /// conditions). `computes`: something is worked out from it, so it is more than what the page shows.
  public List<object> FieldPlaces() {
    var list = new List<object>();
    Action<string, string, bool, bool> add = (label, text, edit, computes) => {
      if (!string.IsNullOrWhiteSpace(text)) list.Add(new Dict { { "label", label }, { "text", text }, { "edit", edit }, { "computes", computes } });
    };
    Action<string, string> fixedText = (label, text) => add(label, text, false, true);

    var def = data.DataDefinition;
    foreach (var f in Formulas()) add("Công thức @" + f.Name, f.Text, true, true);
    add("Lọc dòng", FilterText(def.RecordFilter), true, true);
    add("Lọc nhóm", FilterText(def.GroupFilter), true, true);

    foreach (RasArea area in defs.ReportDefinition.Areas) {
      var a = area;
      Conditions<CrSectionAreaFormatConditionFormulaTypeEnum>(t => Text(a.Format.ConditionFormulas[t]), "Điều kiện {0} của vùng " + a.Name, null, add);
      foreach (RasSection section in area.Sections) {
        var s = section;
        Conditions<CrSectionAreaFormatConditionFormulaTypeEnum>(t => Text(s.Format.ConditionFormulas[t]), "Điều kiện {0} của section " + s.Name, "EnableSuppress", add);
      }
    }

    foreach (var item in AllObjects()) {
      var o = item;
      var name = o.Name;
      if (o.Format != null) {
        Conditions<CrObjectFormatConditionFormulaTypeEnum>(t => Text(o.Format.ConditionFormulas[t]), "Điều kiện {0} của " + name, "EnableSuppress", add);
        fixedText("Liên kết (hyperlink) của " + name, o.Format.HyperlinkText);
        fixedText("Chú thích nổi (tooltip) của " + name, o.Format.ToolTipText);
      }
      if (o.Border != null) Conditions<CrBorderConditionFormulaTypeEnum>(t => Text(o.Border.ConditionFormulas[t]), "Điều kiện viền {0} của " + name, null, add);
      var field = o as RasFieldObject;
      var text = o as RasTextObject;
      var sub = o as ISCRSubreportObject;
      var picture = o as ISCRPictureObject;
      if (field != null) {
        add("Field " + name, field.DataSource, false, false);
        FontConditions(field.FontColor, name, "Color", add);
        var format = field.FieldFormat;
        if (format != null) {
          if (format.CommonFormat != null) Conditions<CrCommonFieldFormatConditionFormulaTypeEnum>(t => Text(format.CommonFormat.ConditionFormulas[t]), "Điều kiện định dạng {0} của " + name, null, add);
          if (format.NumericFormat != null) Conditions<CrNumericFieldFormatConditionFormulaTypeEnum>(t => Text(format.NumericFormat.ConditionFormulas[t]), "Điều kiện định dạng số {0} của " + name, null, add);
          if (format.DateFormat != null) Conditions<CrDateFieldFormatConditionFormulaTypeEnum>(t => Text(format.DateFormat.ConditionFormulas[t]), "Điều kiện định dạng ngày {0} của " + name, null, add);
          if (format.TimeFormat != null) Conditions<CrTimeFieldFormatConditionFormulaTypeEnum>(t => Text(format.TimeFormat.ConditionFormulas[t]), "Điều kiện định dạng giờ {0} của " + name, null, add);
          if (format.DateTimeFormat != null) Conditions<CrDateTimeFieldFormatConditionFormulaTypeEnum>(t => Text(format.DateTimeFormat.ConditionFormulas[t]), "Điều kiện định dạng ngày giờ {0} của " + name, null, add);
          if (format.BooleanFormat != null) Conditions<CrBooleanFieldFormatConditionFormulaTypeEnum>(t => Text(format.BooleanFormat.ConditionFormulas[t]), "Điều kiện định dạng đúng/sai {0} của " + name, null, add);
        }
      }
      if (text != null) {
        // Only the embedded fields: typed text is not a formula.
        add("Field nhúng trong " + name, string.Join(" ", Regex.Matches(TextRuns.Read(text), @"\{[^{}]*\}").Cast<Match>().Select(m => m.Value)), false, false);
        FontConditions(text.FontColor, name, null, add);
        foreach (Paragraph p in text.Paragraphs) {
          FontConditions(p.FontColor, name, null, add);
          foreach (ISCRParagraphElement e in p.ParagraphElements) FontConditions(e.FontColor, name, null, add);
        }
      }
      if (sub != null && sub.SubreportLinks != null)
        foreach (SubreportLink l in sub.SubreportLinks) fixedText("Liên kết subreport " + sub.SubreportName, l.MainReportFieldName + " " + l.SubreportFieldName);
      if (picture != null) fixedText("Đường dẫn hình của " + name, Text(picture.GraphicLocationFormula));
    }

    foreach (ISCRSort s in def.Sorts) {
      if (s.SortField != null) fixedText("Sắp xếp", s.SortField.FormulaForm);
      var top = s as ISCRTopNSort;
      if (top != null) Conditions<CrTopNConditionFormulaTypeEnum>(t => { var c = top.ConditionFormulas[t]; return c == null ? "" : c.Text; }, "Điều kiện Top N {0}", null, add);
    }
    foreach (Group g in def.Groups) {
      var options = g.Options;
      fixedText("Nhóm", g.ConditionField.FormulaForm);
      if (options != null) Conditions<CrGroupOptionsConditionFormulaTypeEnum>(t => { var c = options.ConditionFormulas[t]; return c == null ? "" : c.Text; }, "Công thức {0} của nhóm " + g.ConditionField.FormulaForm, null, add);
    }
    foreach (ISCRField f in def.SummaryFields) fixedText("Tổng cộng", f.FormulaForm);
    foreach (var r in RunningTotals()) {
      var label = "Running total #" + r.Name;
      foreach (var f in new[] { r.SummarizedField, r.SecondarySummarizedField }) if (f != null) fixedText(label, f.FormulaForm);
      foreach (var pair in new[] { Tuple.Create(" (điều kiện tính)", r.EvaluateCondition), Tuple.Create(" (điều kiện đặt lại)", r.ResetCondition) }) {
        var c = pair.Item2;
        if (ConditionText(c) != "") add(label + pair.Item1, ConditionText(c), true, true);
        else if (c is ISCRField) fixedText(label + pair.Item1, ((ISCRField)c).FormulaForm);
        else if (c is ISCRGroup && ((ISCRGroup)c).ConditionField != null) fixedText(label + pair.Item1, ((ISCRGroup)c).ConditionField.FormulaForm);
      }
    }

    foreach (var t in db.Database.Tables.Cast<ISCRTable>()) {
      var command = t as ISCRCommandTable;
      if (command != null) fixedText("Câu lệnh SQL của bảng " + t.Alias, command.CommandText);
    }
    // Some reports cannot answer these; the rest of the list still holds.
    try {
      var engine = scope == null ? report.DataDefinition : report.Subreports[scope].DataDefinition;
      foreach (CrystalDecisions.CrystalReports.Engine.SQLExpressionFieldDefinition f in engine.SQLExpressionFields) fixedText("Biểu thức SQL %" + f.Name, f.Text);
    } catch (Exception) { }
    try {
      if (scope == null)
        foreach (CustomFunction f in report.ReportClientDocument.CustomFunctionController.GetCustomFunctions()) fixedText("Hàm tự viết " + f.Name, f.Text);
    } catch (Exception) { }
    return list;
  }

  static void FontConditions(FontColor font, string name, string editable, Action<string, string, bool, bool> add) {
    if (font == null) return;
    Conditions<CrFontColorConditionFormulaTypeEnum>(t => Text(font.ConditionFormulas[t]), "Điều kiện chữ {0} của " + name, editable, add);
  }

  /** `editable`: the one kind of condition the batch can write back. */
  static void Conditions<T>(Func<T, string> read, string label, string editable, Action<string, string, bool, bool> add) {
    foreach (T type in Enum.GetValues(typeof(T))) {
      string text;
      try { text = read(type); } catch (Exception) { continue; } // not every kind applies to every object
      if (string.IsNullOrWhiteSpace(text)) continue;
      var kind = Regex.Replace(type.ToString(), "^cr.*?ConditionFormulaType", "");
      var edit = kind == editable;
      // The ones the editor shows get its own words.
      var name = edit && kind == "EnableSuppress" ? label.Replace("{0}", "ẩn") : edit ? label.Replace("chữ {0}", "màu chữ") : label.Replace("{0}", kind);
      add(name, text, edit, true);
    }
  }
}
