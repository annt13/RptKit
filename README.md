# RptKit: edit Crystal Reports files in Orca

[Tiếng Việt](README.vi.md)

Open and edit `.rpt` files in an Orca editor tab, change many files at once, and let an AI edit reports through MCP.

RptKit is not an SAP product and is not affiliated with SAP. Crystal Reports is a trademark of SAP.

**Requires:** Windows and the SAP Crystal Reports runtime for .NET Framework, 64-bit (13.0.4000).

In the commands below, `<repo>` is the folder you downloaded the source code to.

## Install from GitHub
```
orca plugin install annt13/RptKit
```
Orca prints the access the plugin needs and a command with `--approve`. Read it, then run that command.

## Install from source
Build the interface first (see below), then:
```
orca plugin dev load <repo>\plugin
```

## Building
The interface source is in `<repo>\ui` (React 19, shadcn/ui, Tailwind 4, Vite), **outside** the plugin folder, because Orca counts every file of the plugin folder towards its 50 MB limit.
```
cd <repo>\ui
npm install          # first time only
npm run dev          # rebuild on every save; close and reopen the .rpt tab
npm run build        # build once into plugin\dist\main.js
npm run typecheck    # must report no errors
powershell -File ..\plugin\host\build.ps1   # builds plugin\bin\rpt-host.exe for the tests; the plugin builds its own copy on first use
```
Interface texts are in `ui/src/i18n/` (`vi.ts`, `en.ts`). Messages from the backend use `t(vi, en)` in `src/lang.mjs` and `T(vi, en)` in the host.

## Pages and text
- **Page setup** (Properties column with nothing selected): A4, A5, A3, Letter or a custom size; portrait or landscape; four margins in mm or cm. Objects wider than the printable width are reported, never moved or shrunk.
- **Text rotation** 0°, 90°, 270° for text, fields and column headings.
- **Column headings stay put** when you edit a field. To move a heading with its field, select both and drag.

## Preview
- By default the report prints with **sample data** (1–200 rows) and record selection is ignored.
- **XML file (real):** a file written by `DataSet.WriteXml`, with or without its schema; tables and columns match by name. **Report connection (real):** when every table is SQL/ODBC.
- With real data, record selection, sorting and formulas apply as in the report. **Data & parameters** takes the file, user name, password and parameter values.
- Passwords stay in memory only; real data is never written into the `.rpt`. A PDF is written only when you click Save PDF.

## Batch edit
Click **Batch edit** on the toolbar, choose a folder and conditions, then the changes: find and replace text, change font or size, find and replace in formulas, change the schema file, or set properties by object name.
- **Dry run** does everything except writing and lists what would change in each file.
- **Apply** backs up every file first, reopens the new version to compare it, and skips files that changed after the dry run. A whole run can be **restored** byte for byte.
- Backups are never deleted automatically.

## MCP
```
claude mcp add --scope user crystal-reports -- node <repo>\plugin\mcp\server.mjs --root <report folder>
```
Or in `.mcp.json`: `{ "mcpServers": { "crystal-reports": { "command": "node", "args": ["<repo>\\plugin\\mcp\\server.mjs", "--root", "<report folder>"] } } }`
- Messages are in English; add `--lang vi` or set `RPTKIT_LANG=vi` for Vietnamese.
- You register the server yourself; the plugin does not change your settings.
- 13 tools: list, open, read, find, edit, check a formula, undo/redo, preview a page, save, close, and batch dry run/apply/restore.
- Only files under the `--root` folders are touched. Edits stay in memory until saved.
- Not available: changing database connections, previewing with real data, server names, connection strings, user names, printer names, full schema paths and parameter defaults.

## Backups
Kept in `%LOCALAPPDATA%\OrcaCrystalReport\backups`: the first version of each report and the 9 latest.

## Limitations of the Crystal SDK
- Deleting a subreport, or a group whose header or footer holds one, saves a temporary copy and reads it back first, because the SDK crashes when a subreport that was opened is deleted. It takes longer than other deletions.
- A field whose formula does not compile on this machine (missing field or barcode UFL) is locked, because Crystal cannot save changes there.
- Running total text objects, pictures, subreports and cross-tabs can only move within their section.
- "Place on page" for a running total makes a text object, which takes no number format; use "Place as field" when you need one. A running total cannot be renamed, or deleted while it is used.
- Embedded pictures show as placeholders while editing; the real picture shows in the preview.
- Formulas and parameters cannot be renamed. Only unused formulas can be deleted.
- Conditional font colour works on fields only.
- Only empty sections can be deleted, and each area keeps at least one.
- A group cannot be deleted when that would break a formula.
- Preset value ranges and custom-range groups are read only.
- Changing the schema needs a file on this machine with every column in use. Batch edit and MCP do not change the schema of a report that uses a database connection.
- Changing connections has not been tried against a real SQL Server. Command and stored procedure tables cannot be reconnected. Connection strings with UID/PWD are refused because they would be stored in the report.
- Page setup cannot be changed in a subreport. Changing the paper or orientation makes Crystal forget the saved printer (undo brings it back).
- Some old column headings refuse every change ("The report field type is not valid").
- Saving may make a section slightly taller to fit a new border, and undoing some changes can leave a section taller than before.
- Batch find and replace does not match text in TCVN3 or VNI encodings.
