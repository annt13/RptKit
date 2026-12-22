# Test helper: builds throwaway Access databases with invented rows. One JSON request per line, one answer per line.
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = New-Object Text.UTF8Encoding $false
while ($null -ne ($line = [Console]::In.ReadLine())) {
  try {
    $r = $line | ConvertFrom-Json
    $cs = "Provider=Microsoft.ACE.OLEDB.12.0;Data Source=$($r.path)"
    if ($r.password) { $cs += ";Jet OLEDB:Database Password=$($r.password)" }
    $catalog = New-Object -ComObject ADOX.Catalog
    [void]$catalog.Create($cs)
    $catalog.ActiveConnection.Close()
    $c = New-Object Data.OleDb.OleDbConnection $cs
    $c.Open()
    try {
      foreach ($t in $r.tables) {
        $cmd = $c.CreateCommand()
        $cmd.CommandText = "create table [$($t.name)] (" + (($t.columns | ForEach-Object { "[$($_.name)] $($_.sql)" }) -join ',') + ")"
        [void]$cmd.ExecuteNonQuery()
        foreach ($row in $t.rows) {
          $ins = $c.CreateCommand()
          $used = @(); $values = @()
          for ($i = 0; $i -lt $t.columns.Count; $i++) {
            if ($null -eq $row[$i]) { continue }
            $used += "[$($t.columns[$i].name)]"; $values += '?'
            [void]$ins.Parameters.AddWithValue("p$i", $row[$i])
          }
          $ins.CommandText = "insert into [$($t.name)] (" + ($used -join ',') + ") values (" + ($values -join ',') + ")"
          [void]$ins.ExecuteNonQuery()
        }
      }
    } finally { $c.Close() }
    [Console]::Out.WriteLine('ok')
  } catch { [Console]::Out.WriteLine("error $($_.Exception.Message -replace '\s+', ' ')") }
}
