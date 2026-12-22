# Builds bin/rpt-host.exe with the C# compiler that ships with Windows.
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
$gac = "$env:windir\Microsoft.NET\assembly"
$refs = 'CrystalDecisions.CrystalReports.Engine','CrystalDecisions.Shared','CrystalDecisions.ReportAppServer.ClientDoc',
  'CrystalDecisions.ReportAppServer.Controllers','CrystalDecisions.ReportAppServer.DataDefModel',
  'CrystalDecisions.ReportAppServer.ReportDefModel','CrystalDecisions.ReportAppServer.CommonObjectModel' | ForEach-Object {
  $dll = Get-ChildItem "$gac\GAC_64\$_\*\$_.dll","$gac\GAC_MSIL\$_\*\$_.dll" -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $dll) { throw "Missing $_ - install the SAP Crystal Reports runtime (64-bit)." }
  "/r:$($dll.FullName)"
}
# Windows' own PDF reader draws the preview pages.
$refs += 'Foundation','Storage','Data' | ForEach-Object { "/r:$env:windir\System32\WinMetadata\Windows.$_.winmd" }
$refs += Get-ChildItem "$gac\GAC_MSIL\System.Runtime\*\System.Runtime.dll","$gac\GAC_MSIL\System.Runtime.InteropServices.WindowsRuntime\*\*.dll" | ForEach-Object { "/r:$($_.FullName)" }
New-Item -ItemType Directory -Force "$root\bin" | Out-Null
& "$env:windir\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /optimize /platform:x64 /target:exe `
  "/out:$root\bin\rpt-host.exe" /r:System.Web.Extensions.dll $refs "$PSScriptRoot\RptHost.cs" "$PSScriptRoot\Data.cs" "$PSScriptRoot\Preview.cs"
if ($LASTEXITCODE) { throw 'Build failed' }
"Built $root\bin\rpt-host.exe ($((Get-Item "$root\bin\rpt-host.exe").Length) bytes)"
