// Prints a report, by default with made-up data: then no database is used and no real records are read or shown.
// Real data (a DataSet file or the report's connection) is printed by Source.cs, with filters and formulas as they are.
// Runs in its own process, on a saved copy, so nothing here can touch the report being edited.
using System;
using System.Collections.Generic;
using System.Data;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using System.Threading;
using CrystalDecisions.CrystalReports.Engine;
using CrystalDecisions.Shared;
using Windows.Data.Pdf;
using Windows.Foundation;
using Windows.Storage.Streams;
using Dict = System.Collections.Generic.Dictionary<string, object>;

class Preview {
  readonly PdfDocument pdf;
  readonly List<string> replaced = new List<string>();
  readonly byte[] printed;
  readonly Dict extra = new Dict(); // what a real-data preview has to say about it

  public Preview(Dict request) {
    var path = (string)request["path"];
    if (request.ContainsKey("source")) {
      printed = Doc.PrintReal(path, request, extra);
      pdf = Open(printed);
      return;
    }
    var rows = (int)request["rows"];
    var report = new ReportDocument();
    try {
      report.Load(path);
      var all = new List<ReportDocument> { report };
      foreach (ReportDocument s in report.Subreports) all.Add(s);
      // Made-up rows would not pass the report's own filters, and the preview would be empty.
      if (!string.IsNullOrEmpty(report.RecordSelectionFormula)) report.RecordSelectionFormula = "";
      if (!string.IsNullOrEmpty(report.DataDefinition.GroupSelectionFormula)) report.DataDefinition.GroupSelectionFormula = "";
      foreach (var r in all) {
        Fill(r, rows);
        foreach (FormulaFieldDefinition f in r.DataDefinition.FormulaFields)
          if (f.ValueType == FieldValueType.UnknownField && !string.IsNullOrWhiteSpace(f.Text)) Replace(f);
      }
      foreach (ParameterFieldDefinition p in report.DataDefinition.ParameterFields)
        if (string.IsNullOrEmpty(p.ReportName)) report.SetParameterValue(p.Name, Sample(p));
      byte[] bytes = null;
      for (var attempt = 0; bytes == null; attempt++)
        try { bytes = Export(report); } catch (Exception e) { if (attempt >= 40 || !ReplaceNamed(all, e)) throw; }
      printed = bytes;
      pdf = Open(bytes);
    } finally {
      try { report.Close(); report.Dispose(); } catch { }
    }
  }

  public Dict Info() {
    var info = new Dict { { "pages", (int)pdf.PageCount }, { "replaced", replaced } };
    foreach (var p in extra) info[p.Key] = p.Value;
    return info;
  }
  /** Written only when the person saves it, so real data does not sit on disk. */
  public void Pdf(string path) { File.WriteAllBytes(path, printed); }

  static byte[] Export(ReportDocument report) {
    using (var s = report.ExportToStream(ExportFormatType.PortableDocFormat))
    using (var m = new MemoryStream()) { s.CopyTo(m); return m.ToArray(); }
  }

  // ---- sample data ----

  static void Fill(ReportDocument r, int rows) {
    foreach (Table t in r.Database.Tables) {
      var data = new DataTable(t.Name);
      foreach (DatabaseFieldDefinition f in t.Fields)
        if (!data.Columns.Contains(f.Name)) data.Columns.Add(f.Name, TypeOf(f.ValueType));
      for (var i = 0; i < rows; i++)
        data.Rows.Add(data.Columns.Cast<DataColumn>().Select(c => Value(c, i)).ToArray());
      t.SetDataSource(data);
    }
  }

  internal static Type TypeOf(FieldValueType v) {
    switch (v) {
      case FieldValueType.StringField: case FieldValueType.TransientMemoField: case FieldValueType.PersistentMemoField: return typeof(string);
      case FieldValueType.BooleanField: return typeof(bool);
      case FieldValueType.DateField: case FieldValueType.DateTimeField: case FieldValueType.TimeField: return typeof(DateTime);
      case FieldValueType.CurrencyField: return typeof(decimal);
      case FieldValueType.Int32sField: return typeof(int);
      case FieldValueType.Int16sField: return typeof(short);
      case FieldValueType.BlobField: case FieldValueType.BitmapField: case FieldValueType.PictureField: return typeof(byte[]);
      default: return typeof(double);
    }
  }

  static object Value(DataColumn c, int i) {
    if (c.DataType == typeof(string)) return c.ColumnName + " " + (i + 1);
    if (c.DataType == typeof(DateTime)) return DateTime.Today.AddDays(-i);
    if (c.DataType == typeof(bool)) return i % 2 == 0;
    if (c.DataType == typeof(byte[])) return new byte[0];
    return Convert.ChangeType(i + 1, c.DataType);
  }

  static object Sample(ParameterFieldDefinition p) {
    switch (p.ParameterValueKind) {
      case ParameterValueKind.StringParameter: return p.Name;
      case ParameterValueKind.BooleanParameter: return true;
      case ParameterValueKind.DateParameter: case ParameterValueKind.DateTimeParameter: case ParameterValueKind.TimeParameter: return DateTime.Today;
      default: return 1;
    }
  }

  // ---- formulas that cannot run on sample data (split, val, missing UFL) show their name instead ----

  void Replace(FormulaFieldDefinition f) {
    string text;
    switch (f.ValueType) {
      case FieldValueType.NumberField: text = "0"; break;
      case FieldValueType.CurrencyField: text = "CCur(0)"; break;
      case FieldValueType.BooleanField: text = "True"; break;
      case FieldValueType.DateField: text = "CurrentDate"; break;
      case FieldValueType.TimeField: text = "CurrentTime"; break;
      case FieldValueType.DateTimeField: text = "CurrentDateTime"; break;
      default: text = "'" + f.Name.Replace("'", "") + "'"; break;
    }
    try { f.Text = text; } catch { return; }
    if (!replaced.Contains(f.Name)) replaced.Add(f.Name);
  }

  bool ReplaceNamed(List<ReportDocument> all, Exception e) {
    while (e.InnerException != null) e = e.InnerException;
    var m = Regex.Match(e.Message, @"Error in formula\s+(.+?):");
    if (!m.Success || replaced.Contains(m.Groups[1].Value.Trim())) return false;
    var before = replaced.Count;
    foreach (var r in all)
      foreach (FormulaFieldDefinition f in r.DataDefinition.FormulaFields)
        if (f.Name == m.Groups[1].Value.Trim()) Replace(f);
    return replaced.Count > before;
  }

  // ---- PDF pages through the reader built into Windows ----

  static void Wait(IAsyncInfo o) {
    while (o.Status == AsyncStatus.Started) Thread.Sleep(1);
    if (o.Status != AsyncStatus.Completed) throw o.ErrorCode ?? new Exception("Cancelled");
  }

  static PdfDocument Open(byte[] bytes) {
    var stream = new InMemoryRandomAccessStream();
    var writer = new DataWriter(stream.GetOutputStreamAt(0));
    writer.WriteBytes(bytes);
    Wait(writer.StoreAsync());
    var load = PdfDocument.LoadFromStreamAsync(stream);
    Wait(load);
    return load.GetResults();
  }

  public void Page(int index, int width, string path) {
    using (var page = pdf.GetPage((uint)index)) {
      var image = new InMemoryRandomAccessStream();
      Wait(page.RenderToStreamAsync(image, new PdfPageRenderOptions { DestinationWidth = (uint)width }));
      var reader = new DataReader(image.GetInputStreamAt(0));
      Wait(reader.LoadAsync((uint)image.Size));
      var bytes = new byte[image.Size];
      reader.ReadBytes(bytes);
      File.WriteAllBytes(path, bytes);
    }
  }
}
