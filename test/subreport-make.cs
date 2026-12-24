// Makes a report for subreport.mjs, from nothing: three plain subreports, one in a group header, two of them linked.
// subreport-make.exe <folder>   Writes <folder>\made.rpt
using System;
using System.IO;
using CrystalDecisions.ReportAppServer.ClientDoc;
using CrystalDecisions.ReportAppServer.Controllers;
using CrystalDecisions.ReportAppServer.DataDefModel;
using CrystalDecisions.ReportAppServer.ReportDefModel;
using ReportDocument = CrystalDecisions.CrystalReports.Engine.ReportDocument;

static class Make {
  static string folder;
  static string In(string name) { return Path.Combine(folder, name); }

  static FontColor Font() { return new FontColorClass { Font = new FontClass { Name = "Times New Roman", Size = 11 }, Color = 0 }; }
  static Section First(ISCDReportClientDocument c, CrAreaSectionKindEnum kind) {
    foreach (Area a in c.ReportDefinition.Areas) if (a.Kind == kind) return a.Sections[0];
    throw new Exception("No area " + kind);
  }
  /// The section, made high enough: Crystal refuses to save one lower than what is in it.
  static Section Tall(ISCDReportClientDocument c, CrAreaSectionKindEnum kind) {
    ((ISCRReportDefController2)c.ReportDefController).ReportSectionController.SetProperty(First(c, kind), CrReportSectionPropertyEnum.crReportSectionPropertyHeight, 1500);
    return First(c, kind);
  }
  static void AddText(ISCDReportClientDocument c, Section s, string name, string text) {
    var font = Font();
    var p = new ParagraphClass { Alignment = CrAlignmentEnum.crAlignmentLeft, FontColor = font };
    p.ParagraphElements.Add(new ParagraphTextElementClass { Text = text, Kind = CrParagraphElementKindEnum.crParagraphElementKindText, FontColor = font });
    var t = new TextObjectClass { Kind = CrReportObjectKindEnum.crReportObjectKindText, FontColor = font, Name = name, Left = 100, Top = 50, Width = 3000, Height = 300 };
    t.Paragraphs.Add(p);
    c.ReportDefController.ReportObjectController.Add(t, s, -1);
  }

  static void Seed() {
    var c = new ReportClientDocumentClass { ReportAppServer = "inproc:multithreaded" }; // plain "inproc:" crashes in New
    c.New();
    object to = folder;
    c.SaveAs("seed.rpt", ref to, 1);
    c.Close();
  }
  static ReportDocument WithTable() {
    var set = new System.Data.DataSet("ds");
    var t = set.Tables.Add("Items");
    t.Columns.Add("Name", typeof(string)); t.Columns.Add("Kind", typeof(string)); t.Columns.Add("Qty", typeof(decimal));
    for (var i = 0; i < 6; i++) t.Rows.Add("Item " + i, "K" + i % 2, i * 1.5m);
    var r = new ReportDocument();
    r.Load(In("seed.rpt"));
    ReportDocument.CreateReportFromDataSet(set, "Items", ref r);
    return r;
  }

  static void Main(string[] args) {
    folder = Path.GetFullPath(args[0]);
    Seed();
    var inner = WithTable();
    AddText(inner.ReportClientDocument, First(inner.ReportClientDocument, CrAreaSectionKindEnum.crAreaSectionKindReportHeader), "Inside", "Inside");
    inner.SaveAs(In("inner.rpt"));
    inner.Close();

    var report = WithTable();
    var c = report.ReportClientDocument;
    var head = Tall(c, CrAreaSectionKindEnum.crAreaSectionKindReportHeader);
    var foot = Tall(c, CrAreaSectionKindEnum.crAreaSectionKindReportFooter);
    AddText(c, head, "Title", "Tiêu đề");
    AddText(c, foot, "Bottom", "Hết");
    c.DataDefController.FormulaFieldController.Add(new FormulaFieldClass { Name = "f1", Text = "1 + 2", Syntax = CrFormulaSyntaxEnum.crFormulaSyntaxCrystal });
    c.DataDefController.GroupController.Add(-1, new GroupClass { ConditionField = c.DataDefController.FindFieldByFormulaForm("{Items.Kind}"), Options = new GroupOptionsClass() });
    var subs = c.SubreportController;
    subs.ImportSubreportEx("one", In("inner.rpt"), head, 100, 500, 4000, 800);
    subs.ImportSubreportEx("two", In("inner.rpt"), head, 4500, 500, 4000, 800);
    subs.ImportSubreportEx("three", In("inner.rpt"), foot, 100, 500, 4000, 800);
    subs.ImportSubreportEx("grouped", In("inner.rpt"), Tall(c, CrAreaSectionKindEnum.crAreaSectionKindGroupHeader), 4500, 0, 4000, 600);
    foreach (var name in new[] { "two", "grouped" }) {
      var links = new SubreportLinksClass();
      links.Add(new SubreportLinkClass { MainReportFieldName = "{Items.Kind}", SubreportFieldName = "{Items.Kind}", LinkedParameterName = "{?Pm-Items.Kind}" });
      subs.SetSubreportLinks(name, links);
    }
    report.SaveAs(In("made.rpt"));
    report.Close();
  }
}
