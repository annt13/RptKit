// The table name kept after a change of connection. No SQL Server is needed for this rule.
// Built and run by review.mjs together with the host sources.
using System;

static class QualifyTest {
  static int failed;
  static void Is(string expected, string got) {
    if (expected != got) { failed++; Console.WriteLine("expected " + expected + " got " + got); }
  }
  static int Main() {
    Is("Sales.dbo.T", Doc.Qualified("Sales.dbo.T", "T", "Sales", "Sales", true));     // only the server or login changed
    Is("Test.dbo.T", Doc.Qualified("Sales.dbo.T", "T", "sales", "Test", true));       // the database named in it follows
    Is("Other.dbo.T", Doc.Qualified("Other.dbo.T", "T", "Sales", "Test", true));      // another database stays
    Is("Sales.dbo.T", Doc.Qualified("Sales.dbo.T", "T", "Sales", "", true));
    Is("hr.T", Doc.Qualified("hr.T", "T", "Sales", "Test", true));
    Is("T", Doc.Qualified("T", "T", "Sales", "Test", true));
    Is("T", Doc.Qualified("Sales.dbo.T", "T", "Sales", "x", false));                  // Access and Excel
    Is("A.B", Doc.Qualified("A.B", "A.B", "", "", true));                             // a dot inside the table name
    Console.WriteLine(failed == 0 ? "all kept" : failed + " wrong");
    return failed;
  }
}
