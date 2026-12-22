// Prints a report over known rows and writes what Crystal computed, as XML. Test helper only.
// values.exe <report.rpt> <rows> <out.xml>   Row i: numbers i % 7 + 1, texts "<column> <i / 4>" so that values repeat.
using System;
using System.Data;
using System.Linq;
using CrystalDecisions.CrystalReports.Engine;
using CrystalDecisions.Shared;

class Values {
  static int Main(string[] a) {
    var report = new ReportDocument();
    try {
      report.Load(a[0]);
      report.RecordSelectionFormula = "";
      report.DataDefinition.GroupSelectionFormula = "";
      foreach (Table t in report.Database.Tables) {
        var data = new DataTable(t.Name);
        foreach (DatabaseFieldDefinition f in t.Fields)
          if (!data.Columns.Contains(f.Name)) data.Columns.Add(f.Name, TypeOf(f.ValueType));
        for (var i = 0; i < int.Parse(a[1]); i++) data.Rows.Add(data.Columns.Cast<DataColumn>().Select(c => Value(c, i)).ToArray());
        t.SetDataSource(data);
      }
      // Every record and every group has to be printed for its values to be read.
      foreach (Section s in report.ReportDefinition.Sections) { s.SectionFormat.EnableSuppress = false; s.SectionFormat.EnableSuppressIfBlank = false; }
      foreach (ParameterFieldDefinition p in report.DataDefinition.ParameterFields)
        if (string.IsNullOrEmpty(p.ReportName)) report.SetParameterValue(p.Name, p.ParameterValueKind == ParameterValueKind.StringParameter ? (object)"a" : p.ParameterValueKind == ParameterValueKind.BooleanParameter ? (object)true
          : p.ParameterValueKind == ParameterValueKind.DateParameter || p.ParameterValueKind == ParameterValueKind.DateTimeParameter || p.ParameterValueKind == ParameterValueKind.TimeParameter ? (object)DateTime.Today : 1);
      report.ExportToDisk(ExportFormatType.Xml, a[2]);
      return 0;
    } catch (Exception e) {
      while (e.InnerException != null) e = e.InnerException;
      Console.WriteLine(e.Message.Trim());
      return 1;
    } finally { report.Close(); report.Dispose(); }
  }
  static Type TypeOf(FieldValueType v) {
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
    if (c.DataType == typeof(string)) return c.ColumnName + " " + (i / 4);
    if (c.DataType == typeof(DateTime)) return new DateTime(2024, 1, 1).AddDays(i / 4);
    if (c.DataType == typeof(bool)) return i % 2 == 0;
    if (c.DataType == typeof(byte[])) return new byte[0];
    return Convert.ChangeType(i % 7 + 1, c.DataType);
  }
}
