// Keeping column headings where they are through a save.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using CrystalDecisions.ReportAppServer.Controllers;
using CrystalDecisions.ReportAppServer.ReportDefModel;
using ReportDocument = CrystalDecisions.CrystalReports.Engine.ReportDocument;
using RasFieldObject = CrystalDecisions.ReportAppServer.ReportDefModel.ISCRFieldObject;
using RasArea = CrystalDecisions.ReportAppServer.ReportDefModel.ISCRArea;
using RasSection = CrystalDecisions.ReportAppServer.ReportDefModel.Section;

/// Two SDK behaviours move headings on their own. Moving or resizing a field moves the heading tied to it at
/// once, without the editor knowing, and undo does not bring it back: Hold puts it back. And, saving may rewrite the place and width of a column heading tied to it,
/// while the open report still shows the old ones. Many of those headings are plain text objects that the SDK
/// reports no link for. Modifying a text again, unchanged, just before saving keeps what is on screen.
partial class Doc {
  /** Scopes ("" is the main report) with fields changed since their texts were last modified. */
  readonly HashSet<string> unsettled = new HashSet<string>();
  /** Scopes already tried out, and their texts (scope, new line, name) that Crystal cannot take back. */
  readonly HashSet<string> tried = new HashSet<string>();
  readonly HashSet<string> poisonous = new HashSet<string>();
  /** The report as it was opened, to try things on. */
  byte[] original;

  /// Call after every step: a later step of the same batch may already save.
  void Watch(Touched t) {
    if (unsettled.Contains(scope ?? "")) return;
    if (t.Full || t.Formulas.Count > 0 || t.Objects.Any(n => { var o = defs.ReportDefinition.FindObjectByName(n); return o == null || o is RasFieldObject; }))
      unsettled.Add(scope ?? "");
  }

  /// Every save of the open report goes through here.
  void Write(string path) {
    foreach (var s in unsettled) {
      var controller = Definition(report, s);
      var names = TextNames(controller);
      if (names.Count == 0) continue;
      if (tried.Add(s)) TryOut(s, names);
      foreach (var name in names)
        if (!poisonous.Contains(s + "\n" + name)) Again(controller, name);
    }
    unsettled.Clear();
    report.SaveAs(path);
  }

  static ISCRReportDefController2 Definition(ReportDocument r, string s) {
    var client = r.ReportClientDocument;
    return (ISCRReportDefController2)(s == "" ? client.ReportDefController : client.SubreportController.GetSubreport(s).ReportDefController);
  }

  static List<string> TextNames(ISCRReportDefController2 controller) {
    var names = new List<string>();
    foreach (RasArea area in controller.ReportDefinition.Areas)
      foreach (RasSection s in area.Sections)
        foreach (ISCRReportObject o in s.ReportObjects)
          if (o is ISCRTextObject) names.Add(o.Name);
    return names;
  }

  static void Again(ISCRReportDefController2 controller, string name) {
    var text = controller.ReportDefinition.FindObjectByName(name);
    try { controller.ReportObjectController.Modify(text, text.Clone(true)); } catch { } // a few headings refuse any change
  }

  /// A few texts make the whole report unsavable once modified, unchanged or not, and there is no way back.
  /// So each text is first tried on a copy of the report as opened; halving finds the bad ones.
  void TryOut(string s, List<string> names) {
    var copy = TempReport();
    var trial = TempReport();
    try {
      File.WriteAllBytes(copy, original);
      Func<List<string>, bool> saves = list => {
        var r = new ReportDocument();
        try {
          r.Load(copy);
          var controller = Definition(r, s);
          foreach (var n in list) if (controller.ReportDefinition.FindObjectByName(n) != null) Again(controller, n);
          r.SaveAs(trial);
          return true;
        } catch { return false; } finally { Free(r); }
      };
      Action<List<string>> search = null;
      search = list => {
        if (saves(list)) return;
        if (list.Count == 1) { poisonous.Add(s + "\n" + list[0]); return; }
        search(list.Take(list.Count / 2).ToList());
        search(list.Skip(list.Count / 2).ToList());
      };
      // A report that does not save even untouched tells nothing about its texts.
      if (!saves(names) && saves(new List<string>())) search(names);
    } catch { } finally {
      try { File.Delete(copy); File.Delete(trial); } catch { }
    }
  }

  // ---- places of texts ----

  /** Where every text should be once the running batch is done. */
  Dictionary<string, int[]> wanted;

  static int[] Place(ISCRReportObject o) { return new[] { o.Left, o.Top, o.Width, o.Height }; }

  Dictionary<string, int[]> Places() {
    var all = new Dictionary<string, int[]>();
    foreach (var o in AllObjects()) if (o is ISCRTextObject) all[o.Name] = Place(o);
    return all;
  }

  /// A step that places a text itself says so here.
  void Expect(ISCRReportObject o) { if (wanted != null && o is ISCRTextObject) wanted[o.Name] = Place(o); }

  void Hold(Dictionary<string, int[]> places) {
    var s = scope ?? "";
    foreach (var was in places) {
      var o = defs.ReportDefinition.FindObjectByName(was.Key);
      if (o == null || Place(o).SequenceEqual(was.Value)) continue;
      if (tried.Add(s)) TryOut(s, TextNames(defs));
      if (poisonous.Contains(s + "\n" + was.Key)) continue;
      var next = o.Clone(true);
      next.Left = was.Value[0]; next.Top = was.Value[1]; next.Width = was.Value[2]; next.Height = was.Value[3];
      try { defs.ReportObjectController.Modify(o, next); } catch { } // a few headings refuse any change
    }
  }

  // ---- section heights ----

  /// Crystal makes a section taller when an object is put beyond it, and taking the object away leaves it so.
  Dictionary<string, int> Heights() {
    var all = new Dictionary<string, int>();
    foreach (RasArea area in defs.ReportDefinition.Areas)
      foreach (RasSection s in area.Sections) all[s.Name] = s.Height;
    return all;
  }

  void Restore(Dictionary<string, int> heights, Touched touched) {
    foreach (var was in heights) {
      var s = defs.ReportDefinition.FindSectionByName(was.Key);
      if (s == null || s.Height == was.Value) continue;
      try { defs.ReportSectionController.SetProperty(s, CrReportSectionPropertyEnum.crReportSectionPropertyHeight, was.Value); } catch { continue; }
      touched.Sections.Add(was.Key);
    }
  }
}
