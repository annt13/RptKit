# RptKit

[Tiếng Việt](README.vi.md)

Edit Crystal Reports (`.rpt`) files right inside Orca, without opening the Crystal Reports Designer.

RptKit is not an SAP product and is not affiliated with SAP. Crystal Reports is a trademark of SAP.

## Features

- **Visual design:** drag, resize and edit text; add text, lines, boxes and pictures.
- **Data:** formulas, record selection, sorting, groups, summaries, running totals, parameters, subreports, changing the schema file or the SQL/ODBC connection.
- **Preview:** with sample data, an XML file or the report's connection; save as PDF.
- **Batch edit:** dry run first, a backup of every file, and a whole run can be restored.
- **MCP server:** lets an AI read and edit reports in the folders you allow.
- **English and Vietnamese** interface.

## Requirements

- Windows
- Orca 1.4.248 or later
- SAP Crystal Reports runtime for .NET Framework, 64-bit (13.0.4000)

The plugin contains no executable. On first use it compiles its own host program from `host/*.cs` with the C# compiler that ships with Windows, into `%LOCALAPPDATA%\RptKit`, so the first report takes a few seconds longer to open.

## Install

```
orca plugin install annt13/RptKit
```

Orca prints the access the plugin needs and a command with `--approve`. Read it, run that command, then open a `.rpt` file.

The plugin runs code with the access of your Windows account. Keep a copy of your report before trying it for the first time.

## Documentation

- [Usage, MCP and limitations](plugin/README.md)
- [Design decisions](DESIGN.md) (Vietnamese)

## Development

| Folder | Contents |
|---|---|
| `ui/` | Interface source (React, Tailwind, Vite) |
| `plugin/` | The plugin: worker, MCP server, the program that calls the Crystal SDK (`host/`), tests |

```
cd ui
npm install
npm run build
cd ..
powershell -File plugin\host\build.ps1
orca plugin dev load plugin
```

The `release` branch and the `vX.Y.Z` tags hold the contents of `plugin/` with the built files; Orca installs from them.

## License

[MIT](LICENSE)
