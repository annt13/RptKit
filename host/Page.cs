// Page setup of the main report: paper, orientation and margins. All sizes in twips.
// Found by testing (save, reopen, export): see the SDK bugs in HANDOFF.md.
using System;
using System.Collections;
using System.Collections.Generic;
using System.Linq;
using System.Text;
using CrystalDecisions.ReportAppServer.Controllers;
using CrystalDecisions.ReportAppServer.ReportDefModel;
using Dict = System.Collections.Generic.Dictionary<string, object>;
using RasSection = CrystalDecisions.ReportAppServer.ReportDefModel.Section;
using RasArea = CrystalDecisions.ReportAppServer.ReportDefModel.ISCRArea;

partial class Doc {
  static readonly Dictionary<string, CrPaperSizeEnum> Papers = new Dictionary<string, CrPaperSizeEnum> {
    { "A3", CrPaperSizeEnum.crPaperSizePaperA3 }, { "A4", CrPaperSizeEnum.crPaperSizePaperA4 },
    { "A5", CrPaperSizeEnum.crPaperSizePaperA5 }, { "Letter", CrPaperSizeEnum.crPaperSizePaperLetter }
  };
  const int MinSide = 1134, MaxSide = 68040; // 2 cm to 120 cm
  const int MinPrint = 567; // at least 1 cm must be left between two margins

  PrintOutputController Output { get { return report.ReportClientDocument.PrintOutputController; } }

  /// The page as the file has it. A "dissociated" report has its own page size, whatever the printer's paper is.
  class PageNow {
    public int Width, Height, Left, Top, Right, Bottom, Paper, Flag;
    public bool Custom;
    public string PaperName, Printer, Driver;
    public int Orient { get { return Custom ? (Width > Height ? 2 : 1) : Flag == 2 ? 2 : 1; } }
  }
  PageNow ReadPage() {
    var o = Output.GetPrintOptions();
    var m = o.PageMargins;
    return new PageNow {
      Left = m.Left, Top = m.Top, Right = m.Right, Bottom = m.Bottom,
      Width = o.PageContentWidth + m.Left + m.Right, Height = o.PageContentHeight + m.Top + m.Bottom,
      Paper = (int)o.PaperSize, Flag = (int)o.PaperOrientation, Custom = o.DissociatePageSizeAndPrinterPaperSize,
      PaperName = o.SavedPaperName ?? "", Driver = o.DriverName ?? "",
      Printer = string.IsNullOrEmpty(o.PrinterName) ? o.SavedPrinterName ?? "" : o.PrinterName
    };
  }

  /// null in a subreport: the paper belongs to the report it is printed in.
  Dict PageInfo() {
    if (scope != null) return null;
    var p = ReadPage();
    var name = p.Custom ? null : Papers.Where(x => (int)x.Value == p.Paper).Select(x => x.Key).FirstOrDefault();
    return new Dict {
      { "paper", p.Custom ? "custom" : name ?? "" },
      // Other paper numbers mean something only to a printer driver.
      { "label", p.PaperName.StartsWith("crPaperSize") ? "" : p.PaperName },
      { "byPrinter", !p.Custom && (p.Paper == 0 || p.Paper > 41) },
      { "w", p.Width }, { "h", p.Height }, { "orient", p.Orient }, { "printer", p.Printer }
    };
  }

  /// Everything a page change must leave alone. Section widths are left out: they follow the page.
  string Layout() {
    var all = new StringBuilder();
    foreach (RasArea a in defs.ReportDefinition.Areas)
      foreach (RasSection s in a.Sections) {
        all.Append(s.Name).Append(' ').Append(s.Height).Append(' ').Append(s.Format.EnableSuppress).Append(s.Format.EnableNewPageBefore)
          .Append(s.Format.EnableNewPageAfter).Append(s.Format.EnableKeepTogether).Append('\n');
        foreach (ISCRReportObject o in s.ReportObjects) {
          all.Append(o.Name).Append(' ').Append(o.Left).Append(',').Append(o.Top).Append(',').Append(o.Width).Append(',').Append(o.Height);
          var line = o as ISCRDrawingObject;
          if (line != null) all.Append(',').Append(line.Right).Append(',').Append(line.Bottom).Append(line.EndSectionName);
          all.Append('\n');
        }
      }
    return all.ToString();
  }

  static int Side(object v) {
    var n = Convert.ToDouble(v);
    if (!(n >= MinSide && n <= MaxSide)) throw new Exception(T("Khổ giấy phải từ 2 đến 120 cm mỗi chiều.", "Each side of the paper must be between 2 and 120 cm."));
    return (int)Math.Round(n);
  }

  /// { paper: "A4"|"A5"|"A3"|"Letter"|"custom" (with w, h), orient: 1|2, margins: [left, top, right, bottom] }
  Step PlanPage(Dict op, Touched touched) {
    if (scope != null) throw new Exception(T("Khổ giấy thuộc report chính. Hãy về report chính để đổi.", "Page setup belongs to the main report. Go to the main report to change it."));
    var was = ReadPage();
    var paper = op.ContainsKey("paper") ? (string)op["paper"] : null;
    var orient = Int(op, "orient", 0);
    if (orient != 0 && orient != 1 && orient != 2) throw new Exception(T("Hướng giấy không hợp lệ.", "Invalid page orientation."));
    if (paper != null && paper != "custom" && !Papers.ContainsKey(paper)) throw new Exception(T("Không có khổ giấy ", "Unknown paper size ") + paper + ".");

    // The page asked for, to check the margins against and to compare with what Crystal saved.
    int width = was.Width, height = was.Height;
    var standard = paper != null && paper != "custom";
    if (paper == "custom") {
      width = Side(op["w"]); height = Side(op["h"]);
    } else if (standard) {
      // Crystal works out the exact size itself; this is only for checking the margins.
      int a = paper == "A3" ? 16838 : paper == "A4" ? 11906 : paper == "A5" ? 8391 : 12240;
      int b = paper == "A3" ? 23811 : paper == "A4" ? 16838 : paper == "A5" ? 11906 : 15840;
      var o = orient != 0 ? orient : was.Orient;
      width = o == 2 ? b : a; height = o == 2 ? a : b;
    } else if (orient != 0 && orient != was.Orient) {
      width = was.Height; height = was.Width;
    }

    var margins = new[] { was.Left, was.Top, was.Right, was.Bottom };
    var newMargins = false;
    if (op.ContainsKey("margins")) {
      var list = ((IList)op["margins"]).Cast<object>().Select(Convert.ToDouble).ToArray();
      if (list.Length != 4 || list.Any(x => !(x >= 0 && x <= MaxSide))) throw new Exception(T("Lề phải là số không âm.", "Margins must be numbers that are not negative."));
      var next = list.Select(x => (int)Math.Round(x)).ToArray();
      newMargins = !next.SequenceEqual(margins);
      margins = next;
    }
    var newSize = standard ? Papers[paper] != (CrPaperSizeEnum)was.Paper || was.Custom || orient != 0 && orient != was.Orient
      : width != was.Width || height != was.Height;
    if (!newSize && !newMargins) return new Step { Do = () => { }, Undo = () => { } };
    if (margins[0] + margins[2] > width - MinPrint) throw new Exception(T("Lề trái và phải quá rộng so với khổ giấy.", "The left and right margins are too wide for the paper."));
    if (margins[1] + margins[3] > height - MinPrint) throw new Exception(T("Lề trên và dưới quá rộng so với khổ giấy.", "The top and bottom margins are too wide for the paper."));

    var layout = "";
    Action change = () => {
      layout = Layout();
      if (newSize) {
        if (paper == "custom") Output.ModifyUserPaperSize(height, width); // height first
        else if (standard || !was.Custom) {
          var next = Output.GetPrintOptions().Clone(true);
          if (standard) {
            next.PaperSize = Papers[paper];
            next.DissociatePageSizeAndPrinterPaperSize = false;
            next.SavedPaperName = paper; // the old name would otherwise stay
          }
          next.PaperOrientation = (CrPaperOrientationEnum)(orient != 0 ? orient : was.Orient);
          Output.ModifyPrintOptions(next);
        } else {
          // With its own page size the orientation flag changes nothing: the two sides are swapped instead.
          // Setting the flag drops the saved printer, so it is only kept in step when there is none.
          if (was.Printer == "") {
            var next = Output.GetPrintOptions().Clone(true);
            next.PaperOrientation = (CrPaperOrientationEnum)orient;
            Output.ModifyPrintOptions(next);
          }
          Output.ModifyUserPaperSize(height, width);
        }
      }
      // Also without new margins: turning a page whose margins are all 0, Crystal adds some of its own.
      var now = ReadPage();
      if (newMargins || now.Left != margins[0] || now.Top != margins[1] || now.Right != margins[2] || now.Bottom != margins[3])
        Output.ModifyPageMargins(margins[0], margins[2], margins[1], margins[3]); // left, right, top, bottom
    };
    // Runs on the saved and reopened copy.
    Action verify = () => {
      var now = ReadPage();
      // A few twips are lost in rounding inside Crystal.
      Func<int, int, bool> near = (x, y) => Math.Abs(x - y) <= 6;
      if (newSize && (!near(now.Width, width) || !near(now.Height, height))) throw new Exception(T("Crystal không giữ được khổ giấy này.", "Crystal did not keep this paper size."));
      if (newMargins && !(near(now.Left, margins[0]) && near(now.Top, margins[1]) && near(now.Right, margins[2]) && near(now.Bottom, margins[3])))
        throw new Exception(T("Crystal không giữ được lề này.", "Crystal did not keep these margins."));
      if (!newMargins && !(near(now.Left, was.Left) && near(now.Top, was.Top) && near(now.Right, was.Right) && near(now.Bottom, was.Bottom)))
        throw new Exception(T("Crystal tự đổi lề khi đổi khổ giấy này.", "Crystal changed the margins by itself when changing this paper size."));
      if ((now.Driver == "DISPLAY") != (was.Driver == "DISPLAY")) throw new Exception(T("Crystal tự đổi tùy chọn No Printer.", "Crystal changed the No Printer option by itself."));
      if (Layout() != layout) throw new Exception(T("Crystal tự dời hoặc đổi cỡ đối tượng khi đổi trang.", "Crystal moved or resized objects by itself when changing the page."));
    };
    return Structural(touched, true, change, verify);
  }
}
