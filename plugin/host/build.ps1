# Builds rpt-host.exe with the C# compiler that ships with Windows: into bin/ for development and the
# tests, or to -Out when the plugin builds it on first use (src/build.mjs).
param([string]$Out)
$ErrorActionPreference = 'Stop'
# Without .EXE here PowerShell starts csc.exe and does not wait for it: a stripped environment has none.
$env:PATHEXT = "$env:PATHEXT;.EXE"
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
if (-not $Out) { $Out = "$root\bin\rpt-host.exe" }
New-Item -ItemType Directory -Force (Split-Path $Out) | Out-Null
& "$env:windir\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /optimize /platform:x64 /target:exe `
  "/out:$Out" /r:System.Web.Extensions.dll $refs "$PSScriptRoot\*.cs"
if ($LASTEXITCODE) { throw 'Build failed' }
"Built $Out ($((Get-Item $Out).Length) bytes)"
