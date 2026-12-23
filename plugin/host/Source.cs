// Where a report's data comes from: SQL/ODBC connections, and previews printed with real data.
// Passwords live only in memory: never in the .rpt, a file, a message or an answer.
using System;
using System.Collections;
using System.Collections.Generic;
using System.Data;
using System.Data.Common;
using System.Data.Odbc;
using System.Data.OleDb;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using System.Xml;
using CrystalDecisions.CrystalReports.Engine;
using CrystalDecisions.ReportAppServer.Controllers;
using CrystalDecisions.ReportAppServer.DataDefModel;
using CrystalDecisions.Shared;
using DataSet = System.Data.DataSet;
using Dict = System.Collections.Generic.Dictionary<string, object>;
using RasSubreport = CrystalDecisions.ReportAppServer.ReportDefModel.ISCRSubreportObject;
using ReportDocument = CrystalDecisions.CrystalReports.Engine.ReportDocument;
using DbTable = System.Data.DataTable;
using EngineTable = CrystalDecisions.CrystalReports.Engine.Table;

partial class Doc {
  // ---- what a table is connected to ----

  static PropertyBag Logon(ISCRTable t) { return t.ConnectionInfo.Attributes["QE_LogonProperties"] as PropertyBag; }
  static string Get(PropertyBag bag, string key) {
    if (bag == null || !bag.PropertyIDs.Cast<string>().Contains(key, StringComparer.OrdinalIgnoreCase)) return "";
    return Text(bag, key);
  }
  /** A connection string may carry a password someone typed into it: it never leaves the host. */
  static string HidePasswords(string s) { return Regex.Replace(s ?? "", @"\b(PWD|Password)\s*=\s*(\{[^}]*\}|[^;]*)", "$1=***", RegexOptions.IgnoreCase); }

  /// How a table is connected, without anything secret. `key` is the same for tables that share a connection.
  static Dict Connection(ISCRTable t) {
    var a = t.ConnectionInfo.Attributes;
    var dll = Text(a, "Database DLL").ToLowerInvariant();
    var bag = Logon(t);
    string type = "other", provider = "", server = "", database = "";
    var windows = false;
    if (dll == "crdb_adoplus.dll") { type = "xml"; server = SchemaPath(t); }
    else if (dll == "crdb_odbc.dll") {
      var text = Get(bag, "Connection String");
      var dsn = Get(bag, "DSN");
      if (text != "") { type = "string"; server = HidePasswords(text); windows = Regex.IsMatch(text, @"Trusted_Connection\s*=\s*(yes|true)", RegexOptions.IgnoreCase); }
      else { type = "dsn"; server = dsn != "" ? dsn : Text(a, "QE_ServerDescription"); }
      database = Get(bag, "Database");
    } else if (dll == "crdb_ado.dll") {
      type = "oledb";
      provider = Get(bag, "Provider");
      server = Get(bag, "Data Source");
      database = Get(bag, "Initial Catalog");
      var trusted = Get(bag, "Integrated Security").ToLowerInvariant();
      windows = trusted == "sspi" || trusted == "true" || trusted == "yes";
    }
    if (type == "other") server = Text(a, "QE_ServerDescription");
    if (database == "") database = Text(a, "QE_DatabaseName");
    var user = type == "xml" ? "" : t.ConnectionInfo.UserName ?? "";
    var key = type == "xml" ? "xml|" + server : string.Join("|", type, provider, server, database, user);
    return new Dict { { "type", type }, { "provider", provider }, { "server", server }, { "database", database }, { "user", user }, { "windows", windows }, { "key", key } };
  }

  // ---- the tables of the report and its subreports ----

  class Place {
    public string Sub; // null for the report itself
    public string Alias, Name;
    public ISCRTable Table;
  }
  ISCRDatabaseController Controller(string sub) {
    var client = report.ReportClientDocument;
    return sub == scope ? db : sub == null ? (ISCRDatabaseController)client.DatabaseController
      : (ISCRDatabaseController)client.SubreportController.GetSubreport(sub).DatabaseController;
  }
  /** `subs` also covers the subreports, which only the report itself can do. */
  List<Place> Places(bool subs) {
    var names = new List<string> { scope };
    if (subs && scope == null) names.AddRange(AllObjects().OfType<RasSubreport>().Select(o => o.SubreportName).Distinct());
    var list = new List<Place>();
    foreach (var sub in names)
      foreach (ISCRTable t in Controller(sub).Database.Tables) list.Add(new Place { Sub = sub, Alias = t.Alias, Name = t.Name, Table = t });
    return list;
  }
  static string Label(Place p) { return p.Sub == null ? p.Name : p.Name + " (subreport " + p.Sub + ")"; }
  ISCRTable Live(Place p) { return Controller(p.Sub).Database.Tables.Cast<ISCRTable>().First(t => t.Alias == p.Alias); }

  // ---- changing the connection ----

  class Target {
    public string Type, Provider, Server, Database, User, Password;
    public bool Windows;
  }
  static string Str(Dict op, string key) { return op.ContainsKey(key) && op[key] != null ? ((string)op[key]).Trim() : ""; }
  static Target ReadTarget(Dict op) {
    var t = new Target {
      Type = Str(op, "type"), Provider = Str(op, "provider"), Server = Str(op, "server"), Database = Str(op, "database"), User = Str(op, "user"),
      Password = op.ContainsKey("password") ? (string)op["password"] ?? "" : "", Windows = op.ContainsKey("windows") && (bool)op["windows"]
    };
    if (t.Type != "dsn" && t.Type != "string" && t.Type != "oledb") throw new Exception(T("Kiểu kết nối không hỗ trợ.", "Unsupported connection type."));
    if (t.Server == "") throw new Exception(t.Type == "dsn" ? T("Hãy nhập tên DSN.", "Enter the DSN name.") : t.Type == "string" ? T("Hãy nhập chuỗi kết nối.", "Enter the connection string.") : T("Hãy nhập server.", "Enter the server."));
    if (t.Type == "string") {
      // The string is saved inside the report, so nothing secret may be in it.
      if (Regex.IsMatch(t.Server, @"(^|;)\s*(PWD|Password|UID|User ID)\s*=", RegexOptions.IgnoreCase))
        throw new Exception(T("Đừng ghi UID hoặc PWD trong chuỗi kết nối vì chuỗi được lưu vào file report. Hãy nhập ở ô User và Mật khẩu.", "Do not put UID or PWD in the connection string, because the string is saved in the report file. Enter them in the User and Password boxes."));
      t.Server = t.Server.TrimEnd(';');
    }
    if (t.Type == "oledb" && t.Provider == "") t.Provider = "SQLOLEDB";
    if (t.Type == "dsn" && t.Windows) throw new Exception(T("Cách đăng nhập của DSN nằm trong chính DSN. Hãy bỏ chọn đăng nhập Windows và để trống user.", "A DSN holds its own sign-in method. Clear Windows authentication and leave the user empty."));
    if (t.Windows) { t.User = ""; t.Password = ""; }
    return t;
  }
  static string OdbcText(Target t) {
    var s = t.Server;
    if (t.Database != "" && !Regex.IsMatch(s, @"(^|;)\s*Database\s*=", RegexOptions.IgnoreCase)) s += ";DATABASE=" + t.Database;
    if (t.Windows) s += ";Trusted_Connection=Yes";
    return s;
  }

  static DbConnection Connect(Target t) {
    DbConnection c;
    if (t.Type == "oledb") {
      var b = new OleDbConnectionStringBuilder { Provider = t.Provider };
      b.DataSource = t.Server;
      if (t.Database != "") b["Initial Catalog"] = t.Database;
      if (t.Windows) b["Integrated Security"] = "SSPI";
      if (t.User != "") b["User ID"] = t.User;
      if (t.Password != "") b["Password"] = t.Password;
      if (t.Provider.IndexOf("SQL", StringComparison.OrdinalIgnoreCase) >= 0) b["Connect Timeout"] = 15;
      c = new OleDbConnection(b.ConnectionString);
    } else {
      var b = t.Type == "dsn" ? new OdbcConnectionStringBuilder() : new OdbcConnectionStringBuilder(OdbcText(t));
      if (t.Type == "dsn") {
        b.Dsn = t.Server;
        if (t.Database != "") b["DATABASE"] = t.Database;
      }
      if (t.User != "") b["UID"] = t.User;
      if (t.Password != "") b["PWD"] = t.Password;
      c = new OdbcConnection(b.ConnectionString) { ConnectionTimeout = 15 };
    }
    try { c.Open(); } catch { c.Dispose(); throw; }
    return c;
  }

  /** The columns of a table in the database, or null when it has none of that name. */
  static Dictionary<string, Type> Columns(DbConnection c, string qualified, string name) {
    // The table's own name may hold dots, so only what precedes it is split.
    var parts = qualified == name ? new List<string>() : qualified.Substring(0, qualified.Length - name.Length - 1).Split('.').Select(Unquoted).ToList();
    parts.Add(name);
    if (parts.Any(x => x.IndexOfAny(new[] { '[', ']', '"' }) >= 0)) return null;
    // An empty part (database..table) stays empty, unquoted.
    Func<string, string, string> quote = (open, close) => string.Join(".", parts.Select(x => x == "" ? "" : open + x + close));
    foreach (var quoted in new[] { quote("[", "]"), quote("\"", "\"") }) {
      try {
        using (var cmd = c.CreateCommand()) {
          cmd.CommandText = "SELECT * FROM " + quoted + " WHERE 1=0";
          cmd.CommandTimeout = 30;
          using (var r = cmd.ExecuteReader()) {
            var all = new Dictionary<string, Type>(StringComparer.OrdinalIgnoreCase);
            for (var i = 0; i < r.FieldCount; i++) all[r.GetName(i)] = r.GetFieldType(i);
            return all;
          }
        }
      } catch (DbException) { }
    }
    return null;
  }

  static string Category(CrFieldValueTypeEnum t) {
    if (IsNumber(t)) return T("số", "number");
    if (IsDate(t) || t == CrFieldValueTypeEnum.crFieldValueTypeTimeField) return T("ngày giờ", "date/time");
    if (t == CrFieldValueTypeEnum.crFieldValueTypeBooleanField) return T("đúng/sai", "boolean");
    if (t == CrFieldValueTypeEnum.crFieldValueTypeStringField || t == CrFieldValueTypeEnum.crFieldValueTypeTransientMemoField || t == CrFieldValueTypeEnum.crFieldValueTypePersistentMemoField) return T("chữ", "text");
    return T("dữ liệu nhị phân", "binary data");
  }
  static string Category(Type t) {
    if (t == typeof(string) || t == typeof(Guid)) return T("chữ", "text");
    if (t == typeof(bool)) return T("đúng/sai", "boolean");
    if (t == typeof(DateTime) || t == typeof(TimeSpan) || t == typeof(DateTimeOffset)) return T("ngày giờ", "date/time");
    if (t == typeof(byte[])) return T("dữ liệu nhị phân", "binary data");
    return T("số", "number");
  }

  /**
   * The name a table is asked for after a change of server, database or login: its database and schema
   * stay, so it is never quietly read from another schema that has a table of the same name. A database
   * named in it follows the change. Access and Excel (`schemas` false) have no such parts.
   */
  public static string Qualified(string qualified, string name, string oldDatabase, string newDatabase, bool schemas) {
    if (!schemas || qualified == null || !qualified.EndsWith("." + name, StringComparison.OrdinalIgnoreCase)) return name;
    var parts = qualified.Substring(0, qualified.Length - name.Length - 1).Split('.');
    if (parts.Length == 2 && newDatabase != "" && string.Equals(Unquoted(parts[0]), oldDatabase, StringComparison.OrdinalIgnoreCase)) parts[0] = newDatabase;
    return string.Join(".", parts) + "." + name;
  }
  static string Unquoted(string part) { return part.Trim('[', ']', '"', '`'); }
  static bool HasSchemas(DbConnection c) {
    var odbc = c as OdbcConnection;
    var driver = odbc != null ? odbc.Driver : ((OleDbConnection)c).Provider;
    return !Regex.IsMatch(driver ?? "", "ACEODBC|odbcjt32|Jet\\.|\\.ACE\\.", RegexOptions.IgnoreCase);
  }

  /// Opens the database and compares it with the tables before anything in the report changes.
  /// Returns the name to use for each table.
  List<string> RequireMatch(Target target, List<Place> places) {
    var problems = new List<string>();
    var names = new List<string>();
    try {
      using (var c = Connect(target))
        foreach (var p in places) {
          var qualified = Qualified(p.Table.QualifiedName, p.Name, (string)Connection(p.Table)["database"], target.Database, HasSchemas(c));
          names.Add(qualified);
          var columns = Columns(c, qualified, p.Name);
          if (columns == null) { problems.Add(T("Không có bảng ", "No table ") + (qualified == p.Name ? "" : qualified + ": ") + Label(p) + T(" (hoặc không được đọc bảng này).", " (or no permission to read it).")); continue; }
          var missing = new List<string>();
          var different = new List<string>();
          foreach (ISCRField f in p.Table.DataFields) {
            Type type;
            if (!columns.TryGetValue(f.Name, out type)) missing.Add(f.Name);
            else if (Category(f.Type) != Category(type)) different.Add(f.Name + " (report: " + Category(f.Type) + T(", nguồn: ", ", source: ") + Category(type) + ")");
          }
          if (missing.Count > 0) problems.Add(T("Bảng " + Label(p) + " thiếu cột: ", "Table " + Label(p) + " is missing columns: ") + Some(missing) + ".");
          if (different.Count > 0) problems.Add(T("Bảng " + Label(p) + " khác kiểu cột: ", "Table " + Label(p) + " has columns of another type: ") + Some(different) + ".");
        }
    } catch (Exception e) {
      throw new Exception(T("Không kết nối được: ", "Could not connect: ") + Scrub(e.Message, target.Password));
    }
    if (problems.Count > 0) throw new Exception(string.Join("\n", problems.Take(6)) + (problems.Count > 6 ? T("\n… và " + (problems.Count - 6) + " lỗi khác", "\n… and " + (problems.Count - 6) + " more errors") : ""));
    return names;
  }
  static string Scrub(string message, string password) {
    message = HidePasswords(message);
    return string.IsNullOrEmpty(password) ? message : message.Replace(password, "***");
  }

  static PropertyBag Bag(params object[] pairs) {
    var bag = new PropertyBagClass();
    for (var i = 0; i < pairs.Length; i += 2) bag.Add((string)pairs[i], pairs[i + 1]);
    return bag;
  }
  static PropertyBag Attributes(string dll, string type, PropertyBag logon, string database, bool sql) {
    // Always a new bag: with the old one some reports fail with "incorrect log on parameters".
    var a = Bag("Database DLL", dll, "QE_DatabaseType", type, "QE_LogonProperties", logon, "QE_SQLDB", sql, "SSO Enabled", false);
    if (database != "") a.Add("QE_DatabaseName", database);
    return a;
  }
  static PropertyBag Attributes(Target t) {
    if (t.Type == "oledb") {
      var bag = Bag("Provider", t.Provider, "Data Source", t.Server);
      if (t.Database != "") bag.Add("Initial Catalog", t.Database);
      if (t.Windows) bag.Add("Integrated Security", "SSPI");
      return Attributes("crdb_ado.dll", "OLE DB (ADO)", bag, t.Database, true);
    }
    var logon = t.Type == "dsn" ? Bag("DSN", t.Server, "UseDSNProperties", false) : Bag("Connection String", OdbcText(t), "UseDSNProperties", false);
    if (t.Type == "dsn" && t.Database != "") logon.Add("Database", t.Database);
    return Attributes("crdb_odbc.dll", "ODBC (RDO)", logon, t.Database, true);
  }

  /// The tables an edit is about: those on one connection, or one of them.
  List<Place> Chosen(Dict op) {
    var key = Str(op, "key");
    var alias = Str(op, "alias");
    var places = Places(op.ContainsKey("subs") && (bool)op["subs"])
      .Where(p => (string)Connection(p.Table)["key"] == key && (alias == "" || p.Sub == scope && p.Alias == alias)).ToList();
    if (places.Count == 0) throw new Exception(T("Không còn bảng nào dùng kết nối này.", "No table uses this connection any more."));
    var odd = places.FirstOrDefault(p => p.Table is ISCRCommandTable || p.Table is ISCRProcedure);
    if (odd != null) throw new Exception(T("Bảng " + Label(odd) + " là câu lệnh SQL hoặc stored procedure; hãy đổi bằng Crystal Designer.", "Table " + Label(odd) + " is a SQL command or stored procedure; change it in Crystal Designer."));
    return places;
  }

  /** The key of the connection the last edit made, so the worker knows what the password belongs to. */
  string connected;

  Step PlanConnect(Dict op, Touched touched) {
    var target = ReadTarget(op);
    var places = Chosen(op);
    var names = RequireMatch(target, places);
    var step = Structural(touched, true, () => {
      try {
        for (var i = 0; i < places.Count; i++) {
          var p = places[i];
          var old = Live(p);
          var next = old.Clone(true);
          var c = next.ConnectionInfo;
          c.Attributes = Attributes(target);
          c.Kind = CrConnectionInfoKindEnum.crConnectionInfoKindCRQE;
          c.UserName = target.User;
          c.Password = target.Password;
          next.QualifiedName = names[i];
          Controller(p.Sub).SetTableLocation(old, next);
        }
        connected = (string)Connection(Live(places[0]))["key"];
      } catch (Exception e) {
        while (e.InnerException != null) e = e.InnerException;
        throw new Exception(T("Crystal không đổi được kết nối: ", "Crystal could not change the connection: ") + Scrub(e.Message, target.Password));
      }
    });
    return step;
  }

  // ---- printing with real data ----

  /// Loads a saved copy and prints it with its real data. Nothing here ever saves the report.
  public static byte[] PrintReal(string path, Dict request, Dict info) {
    var from = (string)request["source"];
    var passwords = new List<string>();
    List<Source> sources;
    string computed; // everything something is worked out from
    var doc = new Doc(path);
    try { sources = doc.Sources(); computed = doc.computedUnread ? null : doc.computedFrom; } finally { doc.Close(); }

    var report = new ReportDocument();
    try {
      report.Load(path);
      var all = Engines(report);
      var notes = new List<string>();
      var rows = -1;
      if (from == "xml") rows = FillFromFile(all, sources, (string)request["file"], notes);
      else if (from == "db") LogOn(report, all, sources, request.ContainsKey("logins") ? (Dict)request["logins"] : new Dict(), passwords);
      else throw new Exception(T("Nguồn dữ liệu không hỗ trợ.", "Unsupported data source."));
      SetParameters(report, request.ContainsKey("params") ? (IList)request["params"] : new object[0]);

      var replaced = new List<string>();
      byte[] bytes = null;
      for (var attempt = 0; bytes == null; attempt++)
        try {
          // Only nothing or something: with groups Crystal counts the groups, not the records.
          // Subreports may still have something to print when the report itself has no records.
          if (Count(report) == 0 && all.Count == 1) throw new EmptyException(rows == 0 ? T("Nguồn dữ liệu không có dòng nào.", "The data source has no records.")
            : T("Không còn dòng nào sau khi lọc: điều kiện lọc của report (với các tham số đã nhập) loại hết dữ liệu", "No records are left after selection: the report's selection formulas (with the parameters entered) remove all the data")
              + (rows > 0 ? T(" (file có " + rows + " dòng).", " (the file has " + rows + " records).") : "."));
          using (var s = report.ExportToStream(ExportFormatType.PortableDocFormat))
          using (var m = new MemoryStream()) { s.CopyTo(m); bytes = m.ToArray(); }
          if (request.ContainsKey("csv")) // for the tests only; the worker never asks for it
            // Crystal's CSV export runs out of memory on some reports that print fine.
            try {
              using (var s = report.ExportToStream(ExportFormatType.CharacterSeparatedValues))
              using (var f = File.Create((string)request["csv"])) s.CopyTo(f);
            } catch (Exception) { info["csvFailed"] = true; }
        } catch (EmptyException) { throw; } catch (Exception e) {
          if (attempt >= 40 || !ReplaceUnavailable(all, e, replaced, computed)) throw new Exception(Failure(e));
        }
      info["replaced"] = replaced;
      if (all.Count > 1 && Count(report) == 0) notes.Add(rows == 0 ? T("Report chính không có dòng nào.", "The main report has no records.") : T("Không còn dòng nào sau khi lọc ở report chính.", "No records are left after selection in the main report."));
      info["notes"] = notes;
      return bytes;
    } catch (Exception e) {
      var message = e.Message;
      foreach (var p in passwords) message = Scrub(message, p);
      throw new Exception(message);
    } finally { Free(report); }
  }
  class EmptyException : Exception { public EmptyException(string m) : base(m) { } }

  static List<ReportDocument> Engines(ReportDocument report) {
    var all = new List<ReportDocument> { report };
    foreach (ReportDocument s in report.Subreports) all.Add(s);
    return all;
  }
  static string SubOf(ReportDocument report, ReportDocument r) { return r == report ? null : r.Name; }

  class Source {
    public string Sub, Alias, Name;
    public Dict Connection;
    public HashSet<string> Needed; // columns something on the report reads
  }
  string computedFrom = "";
  bool computedUnread;
  /** Read on a document of its own: the RAS calls here can leave the engine unable to answer. */
  List<Source> Sources() {
    var names = new List<string> { null };
    names.AddRange(AllObjects().OfType<RasSubreport>().Select(o => o.SubreportName).Distinct().ToList());
    var list = new List<Source>();
    foreach (var sub in names) {
      Use(sub);
      var usage = Usage();
      // Unreadable for this report: then no formula of it is replaced with a stand-in, and printing goes on.
      try { foreach (Dict p in FieldPlaces()) if ((bool)p["computes"]) computedFrom += (string)p["text"] + "\n"; }
      catch (Exception) { computedUnread = true; }
      var links = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
      foreach (ISCRTableLink l in db.Database.TableLinks) {
        foreach (var f in l.SourceFieldNames.Cast<string>()) links.Add(l.SourceTableAlias + "." + f);
        foreach (var f in l.TargetFieldNames.Cast<string>()) links.Add(l.TargetTableAlias + "." + f);
      }
      foreach (ISCRTable t in db.Database.Tables)
        list.Add(new Source {
          Sub = sub, Alias = t.Alias, Name = t.Name, Connection = Connection(t),
          Needed = new HashSet<string>(t.DataFields.Cast<ISCRField>()
            .Where(f => f.UseCount > 0 || Names(usage, f.FormulaForm) || links.Contains(t.Alias + "." + f.Name)).Select(f => f.Name), StringComparer.OrdinalIgnoreCase)
        });
    }
    return list;
  }

  /// What the editor asks before printing with real data: parameters and connections.
  public static Dict PrintInfo(string path) {
    List<Source> sources;
    var doc = new Doc(path);
    try { sources = doc.Sources(); } finally { doc.Close(); }
    var report = new ReportDocument();
    try {
      report.Load(path);
      var list = new List<object>();
      foreach (ParameterFieldDefinition p in report.DataDefinition.ParameterFields) {
        if (p.IsLinked()) continue;
        var values = new List<object>();
        foreach (var v in p.DefaultValues) {
          var one = v as ParameterDiscreteValue;
          if (one != null) values.Add(new Dict { { "v", Value(one.Value, p.ParameterValueKind) }, { "d", one.Description ?? "" } });
        }
        list.Add(new Dict {
          { "name", p.Name }, { "sub", string.IsNullOrEmpty(p.ReportName) ? null : p.ReportName }, { "prompt", p.PromptText ?? "" },
          { "kind", p.ParameterValueKind.ToString().Replace("Parameter", "") }, { "multi", p.EnableAllowMultipleValue },
          { "range", p.DiscreteOrRangeKind.ToString() }, { "optional", p.IsOptionalPrompt }, { "values", values.Take(500).ToList() }
        });
      }
      var connections = sources.Where(s => (string)s.Connection["type"] != "xml")
        .GroupBy(s => (string)s.Connection["key"]).Select(g => g.First().Connection).ToList();
      return new Dict {
        { "params", list }, { "connections", connections }, { "db", sources.Count > 0 && sources.All(s => (string)s.Connection["type"] != "xml") },
        { "tables", sources.Select(s => s.Sub == null ? s.Name : s.Name + " (" + s.Sub + ")").ToList() }, { "savedData", report.HasSavedData }
      };
    } finally { Free(report); }
  }

  static string Value(object v, ParameterValueKind kind) {
    if (v == null) return "";
    if (v is DateTime) return ((DateTime)v).ToString(kind == ParameterValueKind.DateParameter ? "yyyy-MM-dd" : kind == ParameterValueKind.TimeParameter ? "HH:mm:ss" : "yyyy-MM-dd HH:mm:ss", CultureInfo.InvariantCulture);
    if (v is bool) return (bool)v ? "true" : "false";
    return Convert.ToString(v, CultureInfo.InvariantCulture);
  }
  static object ParameterValue(string s, ParameterValueKind kind, string name) {
    if (kind == ParameterValueKind.StringParameter) return s;
    var type = kind == ParameterValueKind.BooleanParameter ? CrFieldValueTypeEnum.crFieldValueTypeBooleanField
      : kind == ParameterValueKind.NumberParameter || kind == ParameterValueKind.CurrencyParameter ? CrFieldValueTypeEnum.crFieldValueTypeNumberField
      : CrFieldValueTypeEnum.crFieldValueTypeDateTimeField;
    if (s.Trim() == "") throw new Exception(T("Hãy nhập giá trị cho tham số ", "Enter a value for parameter ") + name + ".");
    DateTime time;
    if (kind == ParameterValueKind.TimeParameter && DateTime.TryParseExact(s.Trim(), new[] { "H:mm", "H:mm:ss" }, CultureInfo.InvariantCulture, DateTimeStyles.NoCurrentDateDefault, out time)) return time;
    try { return ParseValue(s, type); } catch (Exception e) { throw new Exception(T("Tham số ", "Parameter ") + name + ": " + e.Message); }
  }

  /// Values come as [{name, sub, values: [{v} or {from, to}]}].
  static void SetParameters(ReportDocument report, IList given) {
    foreach (ParameterFieldDefinition p in report.DataDefinition.ParameterFields) {
      if (p.IsLinked()) continue;
      var sub = string.IsNullOrEmpty(p.ReportName) ? null : p.ReportName;
      var mine = given.Cast<Dict>().FirstOrDefault(g => (string)g["name"] == p.Name && (g.ContainsKey("sub") ? (string)g["sub"] : null) == sub);
      var values = mine == null ? null : (IList)mine["values"];
      var values2 = new ParameterValues();
      if (values != null)
        foreach (Dict v in values) {
          if (v.ContainsKey("v")) values2.Add(new ParameterDiscreteValue { Value = ParameterValue((string)v["v"], p.ParameterValueKind, p.Name) });
          else {
            string low = Str(v, "from"), high = Str(v, "to");
            if (low == "" && high == "") throw new Exception(T("Hãy nhập khoảng giá trị cho tham số ", "Enter a value range for parameter ") + p.Name + ".");
            var range = new ParameterRangeValue {
              LowerBoundType = low == "" ? RangeBoundType.NoBound : RangeBoundType.BoundInclusive,
              UpperBoundType = high == "" ? RangeBoundType.NoBound : RangeBoundType.BoundInclusive
            };
            if (low != "") range.StartValue = ParameterValue(low, p.ParameterValueKind, p.Name);
            if (high != "") range.EndValue = ParameterValue(high, p.ParameterValueKind, p.Name);
            values2.Add(range);
          }
        }
      if (values2.Count == 0) {
        if (p.IsOptionalPrompt) continue;
        throw new Exception(T("Hãy nhập giá trị cho tham số ", "Enter a value for parameter ") + p.Name + ".");
      }
      p.ApplyCurrentValues(values2);
    }
  }

  static int Count(ReportDocument report) {
    var client = report.ReportClientDocument;
    var tables = ((ISCRDataDefController)client.DataDefController).Database.Tables;
    if (tables.Count == 0 || tables[0].DataFields.Count == 0) return -1;
    var fields = new FieldsClass();
    fields.Add(tables[0].DataFields[0]);
    return client.RowsetController.CreateCursor(new GroupPathClass(), new RowsetMetaDataClass { DataFields = fields }, 1).RecordCount;
  }

  static string Failure(Exception e) {
    while (e.InnerException != null) e = e.InnerException;
    var message = Reason(e);
    if (message.IndexOf("logon failed", StringComparison.OrdinalIgnoreCase) >= 0 || message.IndexOf("log on parameters", StringComparison.OrdinalIgnoreCase) >= 0)
      return T("Không đăng nhập được cơ sở dữ liệu: kiểm tra user, mật khẩu và server.\n", "Database logon failed: check the user, password and server.\n") + message;
    var m = Regex.Match(message, @"Error in formula\s+<?(.+?)>?\s*[:.]", RegexOptions.IgnoreCase);
    if (m.Success) return T("Công thức " + m.Groups[1].Value + " của report không chạy được với dữ liệu này, nên không in được.\n",
      "The report's formula " + m.Groups[1].Value + " does not run with this data, so it cannot be printed.\n") + message;
    return T("Crystal không in được với dữ liệu này:\n", "Crystal cannot print with this data:\n") + message;
  }

  /// A formula that does not compile on this machine (a missing UFL, say) can show its name instead,
  /// but only when nothing computes with it; the editor lists every one that was replaced.
  static bool ReplaceUnavailable(List<ReportDocument> all, Exception e, List<string> replaced, string computed) {
    while (e.InnerException != null) e = e.InnerException;
    var m = Regex.Match(e.Message, @"Error in formula\s+<?(.+?)>?\s*[:.]", RegexOptions.IgnoreCase);
    if (!m.Success) return false;
    var name = m.Groups[1].Value.Trim().TrimStart('@');
    if (replaced.Contains(name)) return false;
    var form = "{@" + name + "}";
    // Running totals, hide and format conditions, links: a made-up value there changes what prints.
    if (computed == null || Names(computed, form)) return false;
    var done = false;
    foreach (var r in all) {
      var def = r.DataDefinition;
      if (Names(r.RecordSelectionFormula, form) || Names(def.GroupSelectionFormula, form)) return false;
      if (def.FormulaFields.Cast<FormulaFieldDefinition>().Any(f => Names(f.Text, form))) return false;
      if (def.Groups.Cast<CrystalDecisions.CrystalReports.Engine.Group>().Any(g => g.ConditionField.FormulaName == form)) return false;
      if (def.SortFields.Cast<CrystalDecisions.CrystalReports.Engine.SortField>().Any(s => s.Field != null && s.Field.FormulaName == form)) return false;
      if (def.SummaryFields.Cast<SummaryFieldDefinition>().Any(s => Names(s.FormulaName, form))) return false;
    }
    foreach (var r in all)
      foreach (FormulaFieldDefinition f in r.DataDefinition.FormulaFields)
        if (f.Name == name && f.ValueType == FieldValueType.UnknownField) {
          try { f.Text = "'" + name.Replace("'", "") + "'"; done = true; } catch { }
        }
    if (done) replaced.Add(name);
    return done;
  }

  // ---- data from a DataSet file ----

  static DataSet ReadData(string path) {
    path = (path ?? "").Trim().Trim('"').Trim();
    if (path == "" || !Path.IsPathRooted(path) || !File.Exists(path)) throw new Exception(T("Không tìm thấy file dữ liệu ", "Data file not found: ") + path);
    var set = new DataSet { EnforceConstraints = false };
    var safe = new XmlReaderSettings { DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null };
    try {
      RequireLocalSchema(path); // a schema written inside the data file can name other files too
      using (var r = XmlReader.Create(path, safe)) set.ReadXml(r, XmlReadMode.Auto);
    }
    // The parser's message can quote the data, so only the place is passed on.
    catch (XmlException e) { throw new Exception(T("File dữ liệu không phải XML hợp lệ (dòng " + e.LineNumber + ", cột " + e.LinePosition + ").", "The data file is not valid XML (line " + e.LineNumber + ", column " + e.LinePosition + ").")); }
    catch (IOException e) { throw new Exception(T("Không đọc được file dữ liệu: ", "Could not read the data file: ") + e.Message); }
    catch (SchemaRefused) { throw; }
    catch (Exception e) {
      throw new Exception(T("Không đọc được file dữ liệu này (" + e.GetType().Name + "). Cần XML do DataSet.WriteXml ghi ra.", "Could not read this data file (" + e.GetType().Name + "). It must be XML written by DataSet.WriteXml."));
    }
    if (set.Tables.Count == 0) throw new Exception(T("File này không có bảng nào.", "This file has no tables."));
    return set;
  }

  /** Gives every table of the report and its subreports its rows. Returns the rows of the report's own tables. */
  static int FillFromFile(List<ReportDocument> all, List<Source> sources, string path, List<string> notes) {
    var set = ReadData(path);
    var problems = new List<string>();
    var made = new List<Tuple<EngineTable, DbTable>>();
    var rows = 0;
    foreach (var r in all) {
      var sub = SubOf(all[0], r);
      foreach (EngineTable t in r.Database.Tables) {
        var info = sources.FirstOrDefault(s => s.Sub == sub && s.Alias == t.Name);
        var name = info == null ? t.Name : info.Name;
        var where = sub == null ? name : name + " (subreport " + sub + ")";
        var from = set.Tables.Contains(name) ? set.Tables[name] : set.Tables.Contains(t.Name) ? set.Tables[t.Name] : null;
        if (from == null && set.Tables.Count == 1 && all.Count == 1 && r.Database.Tables.Count == 1) {
          from = set.Tables[0];
          notes.Add(T("Bảng " + where + " lấy dữ liệu từ bảng " + from.TableName + " của file.", "Table " + where + " takes its data from table " + from.TableName + " of the file."));
        }
        if (from == null) {
          problems.Add(T("Thiếu bảng ", "Missing table ") + where + ".");
          continue;
        }
        var data = new DbTable(t.Name);
        var missing = new List<string>();
        var unused = new List<string>();
        var bad = new List<string>();
        var columns = new List<Tuple<DataColumn, DataColumn>>();
        foreach (DatabaseFieldDefinition f in t.Fields) {
          if (data.Columns.Contains(f.Name)) continue;
          var column = data.Columns.Add(f.Name, TypeOf(f.ValueType));
          var source = from.Columns[f.Name];
          if (source != null) columns.Add(Tuple.Create(column, source));
          else if (info == null || info.Needed.Contains(f.Name)) missing.Add(f.Name);
          else unused.Add(f.Name);
        }
        var values = new object[data.Columns.Count];
        var wrong = new int[data.Columns.Count];
        foreach (DataRow row in from.Rows) {
          if (row.RowState == DataRowState.Deleted) continue;
          for (var i = 0; i < values.Length; i++) values[i] = DBNull.Value;
          foreach (var c in columns)
            if (!TryValue(row[c.Item2], c.Item1.DataType, out values[c.Item1.Ordinal])) wrong[c.Item1.Ordinal]++;
          data.Rows.Add(values);
        }
        foreach (var c in columns)
          if (wrong[c.Item1.Ordinal] > 0) bad.Add(c.Item1.ColumnName + " (" + wrong[c.Item1.Ordinal] + T(" giá trị không phải ", " values that are not ") + Kind(c.Item1.DataType) + ")");
        if (missing.Count > 0) problems.Add(T("Bảng " + where + " thiếu cột đang dùng: ", "Table " + where + " is missing columns in use: ") + Some(missing) + ".");
        if (bad.Count > 0) problems.Add(T("Bảng " + where + " sai kiểu ở cột: ", "Table " + where + " has wrong types in columns: ") + Some(bad) + ".");
        if (unused.Count > 0) notes.Add(T("Bảng " + where + " thiếu " + unused.Count + " cột không dùng tới, để trống.", "Table " + where + " lacks " + unused.Count + " unused column(s), left empty."));
        if (sub == null) rows = Math.Max(rows, data.Rows.Count);
        made.Add(Tuple.Create(t, data));
      }
    }
    if (problems.Count > 0)
      throw new Exception(T("File dữ liệu không khớp với report:\n", "The data file does not match the report:\n") + string.Join("\n", problems.Take(8))
        + (problems.Count > 8 ? T("\n… và " + (problems.Count - 8) + " lỗi khác", "\n… and " + (problems.Count - 8) + " more errors") : "")
        + T("\nFile có các bảng: ", "\nTables in the file: ") + Some(set.Tables.Cast<DbTable>().Select(x => x.TableName))
        + T(". Bảng không có dòng nào, hoặc cột trống ở mọi dòng, chỉ có trong file khi ghi kèm schema (XmlWriteMode.WriteSchema).", ". A table without rows, or a column empty in every row, is only in the file when written with its schema (XmlWriteMode.WriteSchema)."));
    foreach (var m in made) m.Item1.SetDataSource(m.Item2);
    return rows;
  }

  static Type TypeOf(FieldValueType v) { return Preview.TypeOf(v); }
  static string Kind(Type t) { return t == typeof(DateTime) ? T("ngày giờ", "date/time") : t == typeof(bool) ? T("đúng/sai", "boolean") : t == typeof(byte[]) ? "base64" : T("số hợp lệ", "valid numbers"); }

  /// Without a schema in the file every value arrives as text.
  static bool TryValue(object value, Type type, out object result) {
    result = DBNull.Value;
    if (value == null || value == DBNull.Value) return true;
    var text = value as string;
    if (type == typeof(string)) { result = text ?? System.Convert.ToString(value, CultureInfo.InvariantCulture); return true; }
    if (text != null && text.Trim() == "") return true;
    try {
      if (type == typeof(DateTime)) {
        if (value is DateTime) result = value;
        else if (value is TimeSpan) result = new DateTime(1899, 12, 30).Add((TimeSpan)value);
        else if (value is DateTimeOffset) result = ((DateTimeOffset)value).DateTime;
        else {
          text = text.Trim();
          DateTime d;
          DateTimeOffset o;
          if (text.StartsWith("PT")) result = new DateTime(1899, 12, 30).Add(XmlConvert.ToTimeSpan(text));
          // The clock time as written: a time zone in the file must not move the date.
          else if (Regex.IsMatch(text, @"^\d{4}-\d{2}-\d{2}") && DateTimeOffset.TryParse(text, CultureInfo.InvariantCulture, DateTimeStyles.None, out o)) result = o.DateTime;
          else if (DateTime.TryParseExact(text, new[] { "dd/MM/yyyy", "dd/MM/yyyy HH:mm", "dd/MM/yyyy HH:mm:ss", "H:mm", "H:mm:ss" }, CultureInfo.InvariantCulture, DateTimeStyles.None, out d)) result = d;
          else return false;
        }
      } else if (type == typeof(bool)) {
        if (text == null) result = System.Convert.ToBoolean(value);
        else {
          var s = text.Trim().ToLowerInvariant();
          if (s != "true" && s != "false" && s != "1" && s != "0") return false;
          result = s == "true" || s == "1";
        }
      } else if (type == typeof(byte[])) {
        result = value as byte[] ?? System.Convert.FromBase64String(text);
      } else if (text != null) {
        // No thousands separators: "1,5" must not quietly become 15.
        var number = double.Parse(text.Trim(), NumberStyles.Float, CultureInfo.InvariantCulture);
        if (type == typeof(decimal)) result = decimal.Parse(text.Trim(), NumberStyles.Float, CultureInfo.InvariantCulture);
        else if (type == typeof(double)) result = number;
        else {
          if (number != Math.Floor(number)) return false;
          result = System.Convert.ChangeType(number, type, CultureInfo.InvariantCulture);
        }
      } else result = System.Convert.ChangeType(value, type, CultureInfo.InvariantCulture);
      return true;
    } catch (Exception) { result = DBNull.Value; return false; }
  }

  // ---- data from the report's own connection ----

  static void LogOn(ReportDocument report, List<ReportDocument> all, List<Source> sources, Dict logins, List<string> passwords) {
    if (sources.Count == 0 || sources.Any(s => (string)s.Connection["type"] == "xml"))
      throw new Exception(T("Report có bảng dataset (XML), không có kết nối SQL/ODBC cho mọi bảng. Hãy dùng file XML, hoặc đổi kết nối ở tab Dữ liệu.", "The report has dataset (XML) tables, so not every table has a SQL/ODBC connection. Use an XML file, or change the connection on the Data tab."));
    // Saved rows inside the report would be printed instead of the database's. Also clears parameters, so this comes first.
    if (report.HasSavedData) report.Refresh();
    foreach (var r in all) {
      var sub = SubOf(report, r);
      foreach (EngineTable t in r.Database.Tables) {
        var info = sources.FirstOrDefault(s => s.Sub == sub && s.Alias == t.Name);
        if (info == null) continue;
        object given;
        if (!logins.TryGetValue((string)info.Connection["key"], out given)) continue;
        var login = (Dict)given;
        var on = t.LogOnInfo;
        var user = Str(login, "user");
        var password = login.ContainsKey("password") ? (string)login["password"] ?? "" : "";
        if (user == "" && password == "") continue; // Windows sign-in, or nothing to add to what the report says
        if (password != "") passwords.Add(password);
        if (user != "") on.ConnectionInfo.UserID = user;
        on.ConnectionInfo.Password = password;
        t.ApplyLogOnInfo(on);
      }
    }
  }
}
