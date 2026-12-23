# Handoff: plugin Crystal Report Editor cho Orca

Bạn tiếp quản một plugin Orca đã chạy được, dùng để sửa file Crystal Reports `.rpt`. Đợt 1–4 đã xong; ngày 22/12/2026 bốn nhánh làm song song được gộp lại: **MCP và sửa hàng loạt**, **dữ liệu thật và kết nối SQL/ODBC**, **running total**, **thiết lập trang và xoay chữ**. Đọc hết tài liệu này trước khi sửa code: phần "Lỗi của SDK" ghi lại những bẫy đã làm mất dữ liệu.

## Người dùng và ràng buộc

- Người dùng nói tiếng Việt; giao diện và thông báo lỗi cho người dùng viết bằng tiếng Việt. Comment trong code viết tiếng Anh, ngắn, giải thích *vì sao*.
- Ưu tiên của người dùng: **nhẹ, nhanh, dễ dùng**. Không thêm dependency cho worker.
- Giao diện: từ 22/12/2026 người dùng chọn **React + shadcn/ui** (trước đó là TypeScript thuần). Mã nguồn ở `..\ui`, build ra `dist/main.js`; xem "Sửa giao diện" trong `README.md`. Vùng thiết kế vẫn vẽ trực tiếp bằng DOM trong `ui/src/core.ts` để kéo thả không chậm; đừng chuyển phần đó sang React.
- Mục đích: sửa **mẫu có sẵn** (khoảng 4.500 report bệnh viện/nhân sự trong `E:\Projects\Crystal-Report-Editor\Report`), không phải thiết kế report từ đầu. Biểu đồ, cross-tab, tạo report mới: để Crystal Designer làm.
- MCP không được đưa ra: thông tin kết nối (server, DSN, chuỗi kết nối, database, user), mật khẩu, dữ liệu thật, giá trị mặc định của parameter. Đổi kết nối và xem trước bằng dữ liệu thật chỉ làm trong editor.
- `Report/` chứa report thật, có thể có dữ liệu bệnh nhân. **Không bao giờ sửa file trong đó**: chỉ thử trên bản copy trong thư mục tạm, và xóa các bản copy khi xong. Không in nội dung report ra log/kết quả test (chỉ đếm, tên file, thông báo lỗi).
- Thư mục là git repo từ 22/12/2026 (người dùng yêu cầu). `.gitignore` chặn `Report/` và mọi file `.rpt`: không bao giờ commit report.

## Plugin đang làm được gì

Kéo thả, đổi cỡ, căn chỉnh, đường gióng, copy/paste giữa các report, sửa text/font/màu, xoay chữ, field, công thức, định dạng số/ngày, viền, điều kiện ẩn và màu theo điều kiện, section, đường kẻ/khung/ảnh, hoàn tác/làm lại, tự sao lưu; tab Dữ liệu (lọc, sắp xếp, nhóm, tổng, running total, parameter, nguồn dữ liệu, subreport); thiết lập trang; xem trước PDF với dữ liệu giả, file XML hoặc kết nối của report; sửa nhiều file; MCP server. Chi tiết và giới hạn: `README.md`.

## Cách làm của từng phần

- Host là một `partial class Doc` chia theo file: `RptHost.cs` (giao thức, đối tượng, section, công thức, `TextRuns`), `Data.cs` (tab Dữ liệu), `Running.cs`, `Page.cs`, `Source.cs`, `Headings.cs` (giữ tiêu đề cột); `Preview.cs` in xem trước.
- **Subreport**: `Doc.Bind` trỏ `defs`/`data`/`db` vào report chính hoặc subreport (`scope`). Mọi yêu cầu sửa đều kèm `scope`. Mỗi `Batch` nhớ `Scope`; hoàn tác tự chuyển về đúng nơi.
- **`Structural(touched, keepObjects, change, verify)`**: snapshot → sửa → lưu thử → **mở lại** → so công thức hỏng, đối tượng bị mất, chạy `verify` → sai thì trả về snapshot. Dùng cho nhóm, tổng, parameter, schema, kết nối, running total, thiết lập trang.
- **Running total**: tạo/sửa qua `CheckedRunning` (so lại cài đặt sau khi mở lại, các running total khác không được đổi). Đặt lên trang có hai cách: ô chữ `{#tên}` (`PlaceRunning`), hoặc công thức `rt_tên` = `{#tên}` rồi đặt field của nó (giao diện ghép `formulaAdd` + `add` trong một lô, host không cần op riêng). Đã đo: đúng từng dòng và đúng lúc đặt lại theo nhóm, ở chi tiết và cuối nhóm.
- **Trang**: `PlanPage` đổi qua `PrintOutputController`, `verify` kiểm khổ, lề, "No Printer" và không đối tượng nào xê dịch.
- **Nguồn dữ liệu**: `PlanConnect` mở kết nối và so cột trước khi đổi. Mật khẩu chỉ ở bộ nhớ (worker `logins`, host), bị `Scrub` khỏi thông báo. In dữ liệu thật trên bản đã lưu ở tiến trình `printing`; bản đang sửa không bao giờ refresh.
- **Lưu an toàn** (MCP, sửa hàng loạt, `src/session.mjs`): lưu tạm → mở lại, so đối tượng, section, công thức, field, trang (khổ, lề), tab Dữ liệu (gồm running total) ở mọi nơi đã sửa → sao lưu gốc → ghi cạnh file đích rồi đổi tên đè (nguyên tử). Từ chối nếu file trên đĩa đã đổi hoặc chỉ đọc. Khác biệt Crystal tự gây ra khi lưu bản không sửa được trừ ra.
- `src/unsaved.mjs`: worker ghi (bằng hash, `backups.unsaved.json` cạnh thư mục backup) file đang có sửa chưa lưu; MCP và sửa hàng loạt bỏ qua chúng.
- **MCP** (`mcp/`): stdio, không dependency, bản đặc tả 2026-07-28 (`server/discover`) và bắt tay `initialize` cũ. **Thêm op mới**: một dòng trong `mcp/ops.mjs` (schema, kiểm tra và mô tả đều sinh từ đó); op nhận đường dẫn phải qua `roots.resolve`. `safeData` liệt kê từng trường được phép (đừng đổi sang `...t`); `hideSources` trong `session.mjs` xóa tên server/database/user khỏi thông báo lỗi.
- **Sửa hàng loạt** (`src/batch.mjs`): 2 host song song, thay host sau 60 file; chạy thử làm mọi bước trừ ghi; sổ ghi trước khi đổi file (`backups\batches\<id>`). Một đối tượng bị từ chối chỉ bị bỏ qua; riêng đổi schema thì cả file không đổi. Đổi font/cỡ dùng `set` với `runFont {from, name, size}` (chỉ đoạn khớp; model có `runs` khi một đối tượng trộn định dạng). Lệnh host `places` (`host/FieldPlaces.cs`) liệt kê mọi chỗ chứa công thức hoặc tên field, cho điều kiện "dùng field", ghi chú chỗ không sửa được, và để bản in thật không thay một công thức đang được tính toán dùng. **Thêm loại nơi mới thì thêm ở đó.** Sổ ghi lỗi sau khi file đã thay thì chỉ là cảnh báo, không bao giờ báo file đó lỗi.
- **Thư mục tạm** `orca-rpt-*` mang file dấu ghi PID; lần khởi động sau chỉ xóa thư mục có dấu của plugin và tiến trình đã mất.
- **Schema**: .NET tự tải `include`/`import` kể cả khi `XmlResolver=null`; `RequireLocalSchema` chặn trước.

## Kiến trúc

```
Orca custom editor (editor/main.ts → dist/main.js build từ ..\ui, chạy trong iframe "isolated")
  → orca.plugin.request('rpt.call' | 'rpt.upload' | 'rpt.part')
  → worker (src/worker.mjs, Node trong Orca)
  → bin/rpt-host.exe qua stdin/stdout, mỗi dòng một JSON
  → Crystal SDK (.NET Framework 4, 64-bit, runtime 13.0.x đã cài trên máy)
```

- `host/*.cs`: toàn bộ thao tác với Crystal. Lớp `Doc` giữ một report đang mở. Build: `powershell -ExecutionPolicy Bypass -File host\build.ps1` (dùng `csc.exe` có sẵn trong Windows). Nếu thêm assembly mới của Crystal (ví dụ `CrystalDecisions.ReportAppServer.ClientDoc` đã có), thêm vào danh sách trong `build.ps1`.
- `host/Preview.cs`: xem trước, chạy ở **tiến trình host thứ hai** (worker giữ 2 host: `editing` và `printing`).
- `src/worker.mjs`: chuyển lệnh, chia nhỏ dữ liệu lớn, sao lưu (`src/backups.mjs`).
- `ui/src/lib/report.ts`: lớp `Report` nói chuyện với worker (hàng đợi tuần tự, tự đồng bộ bytes về Orca sau mỗi sửa để Ctrl+S lưu được). Kiểu dữ liệu `Obj`, `Section`, `Patch`, `Model`, `Fmt`.
- `ui/src/core.ts`: trạng thái (`state`), vùng thiết kế, chuột/phím và mọi lệnh (`edit`, `slowEdit`, `apply`…). Sau khi đổi trạng thái thì gọi `emit()` để React vẽ lại thanh công cụ, thanh trạng thái và hai cột bên. Độ rộng, đóng/mở, trái/phải của hai cột nằm ở `panels` (nhớ trong `localStorage`).
- `ui/src/components/`: thanh công cụ, thanh trạng thái (`StatusBar.tsx`), hai cột bên (`Side.tsx`), các tab (`panels/Props.tsx`, `Lists.tsx`, `Data.tsx`), component dùng chung (`common.tsx`) và shadcn/ui (`ui/`). CSS: `ui/src/index.css`.
- Giới hạn của Orca đã gặp khi đổi sang React: chỉ import được `orca` và file tương đối (không có bundler), `entry` phải là `.ts` (file `.js` bị hiện như văn bản), và cả thư mục plugin tối đa 50 MB (nên `node_modules` nằm ở `..\ui`).

### Giới hạn của Orca cần nhớ
- Editor gửi sang worker **tối đa 64 KiB mỗi tin** và 120 tin / 10 giây; worker trả về tối đa 1 MiB. `Report.raw()` đã tự nén và chia nhỏ khi tham số lớn hơn 15.000 ký tự, nên cứ gửi qua `report.edit(ops)` hay `this.call(...)` là được.
- Kiểu dữ liệu tham khảo: `.orca/types/` (tự sinh, không sửa).

### Cách một thao tác sửa chạy (làm theo mẫu này)
1. Editor gọi `edit([{ op: '...', ... }])` (`ui/src/core.ts`).
2. Host: `Doc.Edit` gọi `Plan(op, touched, added)` cho từng op. `Plan` **kiểm tra và từ chối trước** (ném `Exception` với thông báo tiếng Việt), rồi trả về `Step { Do, Undo }`. Cả lô là all-or-nothing: op nào lỗi thì các op trước được Undo.
3. `Do` chạy ngay; `Undo`/`Do` chạy lại khi hoàn tác/làm lại. Trong `Do`/`Undo` luôn tìm lại đối tượng theo tên (`Find`, `FindSection`, `FindFormula`, `FindArea`), không giữ tham chiếu cũ: sau `Load(snapshot)` mọi tham chiếu đều chết.
4. Ghi vào `Touched` những gì đã đổi (`Objects`, `Sections`, `Formulas`, `Layout = true` khi thêm/bớt section). `Patch()` đọc lại đúng những thứ đó và trả về editor. Thêm trường mới vào patch nếu cần (ví dụ danh sách nhóm/sắp xếp/parameter), và cập nhật kiểu `Patch` trong `ui/src/lib/report.ts` cùng hàm `apply()` trong `ui/src/core.ts`.
5. Thông tin chỉ đọc (danh sách nhóm, bộ lọc, kết nối…) nên thêm vào `Model()` nếu nhỏ, hoặc thành lệnh riêng trong `Program.Handle` + `Report` trong `report.ts` nếu lớn hoặc chậm.
6. Khi thao tác quá phức tạp để hoàn tác từng bước, dùng mẫu **snapshot**: `Do` lưu report ra file tạm trước rồi mới sửa, `Undo = () => Load(snapshot)`. Xem `PlanFormulaDelete` và nhánh xóa đối tượng "fixed" trong `Plan`. File tạm phải thêm vào `snapshots` để xóa khi đóng report.

Công thức: **chỉ đọc/ghi qua RAS** (`Formulas()`, `FindFormula`, `SetFormulaText`). Danh sách công thức của engine (`report.DataDefinition.FormulaFields`) không thấy công thức tạo qua RAS. Kiểm tra cú pháp bằng `CheckText` / `RequireCompiles` / `RequireCondition`.

## Lỗi của Crystal SDK đã gặp (đọc kỹ)

Các lỗi này phát hiện được nhờ **lưu rồi mở lại**, không phải nhờ đọc lại trong phiên: SDK thường báo đã đổi nhưng khi lưu thì mất.

- **Xóa subreport** rồi đóng report làm hỏng bộ nhớ, host chết. Hiện đang chặn xóa subreport.
- **Đoạn văn không có phần tử** trong text làm Crystal **sập khi lưu** (0xC0000005): gặp ở mọi dòng trống. `TextRuns` luôn để một phần tử text rỗng.
- **`UseCount` chỉ được đếm khi mở file**: công thức hay running total vừa được dùng trong phiên vẫn báo 0 (xóa công thức thì Crystal lặng lẽ xóa luôn field), vừa bỏ dùng vẫn báo đang dùng. `PlanFormulaDelete` tìm thêm trên trang; xóa running total thì mở lại rồi mới xem.
- Đối tượng cao 0 (thêm vào section cao 0) làm report **không in được**. Host nới section và cho đối tượng cao 255; đường kẻ thì không sao.
- **Field object gắn với running total không lưu được**: `Add`/`AddByName` chạy xong nhưng `SaveAs` ném "No error."; `ResultFieldController.Add` ném "Catastrophic failure".
- **Gán công thức điều kiện của running total bằng `string` làm chết tiến trình** (AccessViolation trong `SaveAs`). Crystal lại *trả về* chuỗi khi đọc, nên phải bọc thành `ConditionFormulaClass` (`WrapConditions`).
- Đổi mã khổ giấy hoặc hướng làm **mất máy in đã lưu** và không gắn lại được; đổi lề hoặc khổ tùy chỉnh thì giữ. Report có khổ riêng: đổi hướng không đổi kích thước, phải hoán hai cạnh. Lề bằng 0 mà đổi hướng thì Crystal tự thêm lề 1800. `SavedPaperName` không tự đổi.
- **Sửa một field làm tiêu đề cột bị đổi X/rộng**, theo hai cách: sau khi `Modify` (font, màu, viền…), lần lưu sau mới ghi giá trị sai trong khi phiên vẫn đọc giá trị cũ; còn đổi X/rộng của field thì Crystal dời tiêu đề ngay trong phiên, patch và undo không biết. Đã xử lý, xem "Giữ nguyên tiêu đề cột".
- `ReportObjectController.Remove` một field vừa thêm hoặc nhân đôi có thể kéo theo một tiêu đề cột có sẵn. Undo giữ lại tiêu đề đó.
- Một số ít text (gặp 1/398 report): `Modify` không đổi gì cũng làm cả report không lưu được. Vì vậy phải thử trước trên bản sao.
- `ReportDocument.Refresh()` xóa giá trị parameter: gọi trước khi đặt parameter. Report lưu kèm dữ liệu phải refresh, nếu không in dữ liệu cũ. `RecordCount` của rowset đếm số nhóm khi có nhóm. Xuất CSV của Crystal hết bộ nhớ với vài report (chỉ test dùng CSV). Mật khẩu đặt qua `ConnectionInfo.Password` không được lưu vào file, user thì có.
- Một số file sập hoặc không lưu được sau vài kiểu sửa dù mở–lưu nguyên bản thì được (`r39bv_NT_ngoaitk.rpt`: đổi font, thay trong công thức). Một số tiêu đề cột cũ từ chối mọi thay đổi ("The report field type is not valid").
- **Gỡ một section** làm lần lưu sau mất tùy chọn in (sang trang, ẩn…) đã đổi ở **section khác**. Đã khắc phục trong `RemoveSection` (áp lại định dạng mọi section). Thêm/xóa nhóm có thể dính lỗi tương tự: kiểm tra.
- **Lưu thất bại** làm Crystal bỏ các sửa đang chờ, và lần lưu sau "thành công" mà thiếu chúng. Vì vậy `Doc.Failed` chặn lưu tiếp; editor đọc lại bản tốt gần nhất.
- **Xóa công thức đang dùng** làm Crystal âm thầm xóa field dùng nó, hoặc report không lưu được ("Field is in use"). Đã chặn và lưu thử trước khi xác nhận.
- **Công thức lỗi cú pháp** được liệt kê hai lần và xóa không ổn định.
- Thêm lại một running total đã xóa làm cả report không lưu được; không thêm lại được bản copy của ảnh ("picture data is missing").
- `FormulaFieldController.Modify` không cho đổi tên công thức.
- Điều kiện màu chữ trên **text** bị bỏ khi lưu (chỉ field giữ được).
- `CurrentFieldValue` chỉ hợp lệ trong công thức định dạng, nên khi kiểm tra phải thay bằng giá trị cùng kiểu (`RequireCondition`).
- Field vừa thêm trong phiên có thể đổi vài giá trị mặc định (ký hiệu phân cách) sau khi xóa và thêm lại. Vô hại; test đã bỏ qua.
- **Bộ lọc** nhận mọi chuỗi, kể cả sai cú pháp: phải tự kiểm tra (`CheckFilter`). `GetFormulaText` và engine viết lại nội dung, bỏ comment; đọc bằng `FreeEditingText`.
- **Xóa parameter đang dùng trong bộ lọc** làm report không lưu được, trong khi `UseCount` báo 0. Không đổi tên parameter được bằng `Modify`.
- **Sắp xếp trùng field nhóm**: SDK tìm sort theo field, nên xóa/đổi sort dòng đó lại đổi sort của nhóm và **đảo thứ tự nhóm**. `RecordSortPlaces` bỏ qua chúng.
- `FindFieldByFormulaForm` không tìm thấy `GroupName ({…})` nhưng đặt field với chuỗi đó thì được.
- `FormulaFieldController.Check` ném lỗi với công thức có tên chứa ký tự lạ (report cũ có thật): kiểm tra dưới tên khác.
- `SetTableLocation` với túi `QE_LogonProperties` cũ có khi báo "incorrect log on parameters": luôn tạo túi mới. File đích phải tồn tại. `ModifyTableConnectionInfo` không báo lỗi nhưng không đổi gì.
- `PrintOptions.PageContentHeight` của engine ném NullReference nếu đọc sau một số lệnh RAS: `Model()` đọc nó đầu tiên.
- `GetSubreportNames` liệt kê cả subreport sót lại không nằm trên trang nào; Crystal bỏ chúng khi lưu. Lấy tên từ đối tượng subreport.
- `UseCount` của công thức được đếm lại khi mở file, nên có thể lệch trước/sau khi lưu.
- Có report Crystal không mở được (ví dụ `v_bangkethutructiep_loai_khoasan_theongay.rpt`, `bcnxtkc.rpt`): đó là lỗi sẵn trong file, không phải của plugin.

## API đã kiểm chứng (lưu rồi mở lại)

Cách dò: chương trình C# nhỏ dùng reflection, build cùng tham chiếu như `host/build.ps1`, chạy trên bản copy rồi **lưu, mở lại**. Trong host, `defs` là `ISCRReportDefController2`, `data` là `ISCRDataDefController`.

- Lọc, sắp xếp, nhóm, tổng, parameter: `RecordFilterController`/`GroupFilterController.SetFormulaText`, `SortController`, `GroupController`, `SummaryFieldController`, `ParameterFieldController`.
- Running total: `RunningTotalFieldController.Add`, `Modify(cũ, mới)` (cùng tên), `Remove`; `RunningTotalFieldClass` (`SummarizedField`, `Operation`, `Evaluate/ResetConditionType`, `Evaluate/ResetCondition`: field là `ISCRField`, nhóm là `Group`, công thức là `ConditionFormulaClass`).
- Database: `DatabaseController.SetTableLocation(cũ, mới)` với túi mới (`Database DLL`, `QE_DatabaseType`, `QE_LogonProperties`, `QE_SQLDB`, `SSO Enabled`), XML ↔ ODBC ↔ OLE DB; DSN: `DSN` + `UseDSNProperties=false`. Subreport: `SubreportController.GetSubreport(name).DatabaseController`.
- In: `Table.SetDataSource`, `Table.ApplyLogOnInfo`, `ParameterFieldDefinition.ApplyCurrentValues`, `IsLinked()`.
- Trang: `PrintOutputController.GetPrintOptions`, `ModifyPrintOptions`, `ModifyUserPaperSize(cao, rộng)`, `ModifyPageMargins(trái, phải, trên, dưới)`. Xoay: `Format.TextRotationAngle` (0, 1 = 90°, 2 = 270°).

Giao thức thêm: `Model().page` = `{ paper, label, byPrinter, w, h, orient, printer }` (`null` trong subreport); op `page` `{ paper?, w?, h?, orient?, margins?: [trái, trên, phải, dưới] }`; `set` nhận `rot`; op `connect`, `runningAdd`, `runningEdit`, `runningDelete`; lệnh `preview` nhận `source` (`xml`/`db`), `previewInfo`, `previewClose`.

## Giữ nguyên tiêu đề cột (`host/Headings.cs`)

Sửa một field làm Crystal tự đổi X/rộng của tiêu đề cột (mất dữ liệu thầm lặng), kể cả text thường mà SDK không báo liên kết nào.

- **Quy tắc cho mọi mã mới: lưu report đang mở phải gọi `Write(path)` (hoặc `Save`), không gọi `report.SaveAs`.** Hai `SaveAs` còn lại đều nằm trong `Headings.cs`: của chính `Write`, và lần lưu thử trên một `ReportDocument` riêng (`TryOut`).
- Trước mỗi lần lưu (lưu, xem trước, bản lưu cho undo, lưu thử): nếu field/công thức đã bị đụng tới thì `Modify` lại mọi text trong report chính hoặc subreport đó, không đổi gì (khoảng 0,23 ms mỗi text).
- Lần đầu trong mỗi report, thử trước trên bản sao; text nào làm hỏng việc lưu thì tìm bằng chia đôi và bỏ qua.
- Sau mỗi lô sửa, undo, redo: text không phải đích của lô mà bị dời hoặc đổi cỡ được đặt lại chỗ cũ (`Hold`; vị trí cố ý đổi phải đánh dấu bằng `Expect`).

## Thử nghiệm

Mọi test chạy trên bản copy trong thư mục tạm và chỉ in số đếm, tên file, thông báo lỗi. Chạy trong `plugin/`; chạy song song tối đa 5 tiến trình Crystal nặng.

| Lệnh | Kiểm tra |
|---|---|
| `node test/corpus.mjs ..\Report 100 0/2` (và `1/2`) | Sửa cơ bản, hoàn tác, lưu, mở lại |
| `node test/batch3.mjs ..\Report 90 0/3` (đến `2/3`) | Định dạng, điều kiện, viền, section, hình, công thức ("formula delete refused" là đúng) |
| `node test/batch4.mjs ..\Report 90 0/9` (đến `8/9`) | Lọc, sắp xếp, nhóm, tổng, parameter, schema, subreport |
| `node test/page.mjs ..\Report 100 0/4` | Thiết lập trang, xoay chữ |
| `node test/running.mjs ..\Report 100 0/4` | Running total, giá trị in ra (tự build `running-values.cs`), cả field công thức |
| `node test/source.mjs ..\Report 100 0/4` | Dữ liệu XML, ODBC/OLE DB qua Access (`data.mjs`, `access.ps1` tạo dữ liệu bịa) |
| `node test/batch-files.mjs ..\Report 96 0/2` (và `1/2`) | Sửa nhiều file: chạy thử, áp dụng, khôi phục |
| `node test/review.mjs ..\Report` (thêm tên mục để chạy riêng) | Hồi quy cho các lỗi review tìm thấy; `INSPECT=<rpt-host.exe>` để chấm bản cũ. `qualify.cs` thử quy tắc giữ schema |
| `node test/headings.mjs <thư mục copy> 120 0/4` (đến `3/4`; `RESULTS=<thư mục>` để chạy tiếp khi bị ngắt) | Sửa field không làm đổi tiêu đề cột, so sau khi lưu và mở lại |
| `node test/mcp.mjs ..\Report` | Phiên stdio thật, thoát đường dẫn, lộ thông tin kết nối |
| `node test/preview.mjs ..\Report 200 0/4` | Xem trước hàng loạt |
| `node test/blank.mjs ..\Report 50` | Dòng trống trong text |
| `node test/flat.mjs ..\Report 40` | Thêm vào section cao 0; lệnh đóng |
| `npm run typecheck` (trong `..\ui`) | Kiểu TypeScript |

**Test giao diện** (`test/ui-*.mjs`): chạy trên `dist/main.js` (chạy `npm run build` trong `..\ui` trước), cần `playwright-core` ở một thư mục tạm, trỏ `UI_DEPS` tới đó (trên máy này: `C:\Users\trung\AppData\Roaming\orca\chat-scratch\4f6c0e50ef730a624ef8d9e2ac1755cf\ui`). Chạy trong thư mục tạm (test ghi ảnh vào đó), truyền **bản copy**:
```
ui-basic <BaoCaoI>              ui-batch12 <BaoCaoI> <r18BV>
ui-batch3 <BaoCaoI> Field60 Field73 <ảnh PNG thật>
ui-batch4 <d_donthuocb_duckhang> ui-running <d_donthuocb_duckhang>    ui-narrow <d_donthuocb_duckhang>
ui-panel <BaoCaoI>              ui-theme <BaoCaoI>
ui-page <v_hoadonvienphi_chitiet.save>   (A4 dọc, không nhớ máy in)
ui-source <KT_Bangtonghopchungtu>        ui-files <thư mục Report> <ảnh.png>
```
Bản giả lập Orca trong các file này áp đúng giới hạn 64 KiB / 120 tin. Đừng nới: lần trước một lỗi chỉ lộ ra trong Orca thật vì giả lập quá dễ dãi. Nhóm thu gọn có `data-group="<tiêu đề>"`; ô đánh dấu là checkbox shadcn.

### Kết quả hiện tại

**Chưa chạy đủ bộ test trên mã cuối (23/12/2026).** Người dùng quyết định dừng các lượt chạy dài. **Trước khi tin vào sửa hàng loạt cho cả thư mục, chạy lại đủ các bộ**, nhất là `batch-files`, `batch3`, `batch4`, `headings`.

Trên mã cuối (merge commit 114b3bf, sau khi gộp bản giữ tiêu đề cột):

- `typecheck` 0 lỗi; build host và giao diện được.
- 1 report có chữ trộn font (228 đối tượng, 11 đối tượng trộn): đổi font và vị trí một field, đổi font theo từng đoạn, đổi hướng giấy, thêm running total; hoàn tác hết, làm lại, lưu, mở lại và so mọi đối tượng: đạt 6/6.
- 1 report (252 đối tượng): mở, sửa, lưu, đóng qua MCP server đạt; editor trong Edge headless hiện được, một sửa lưu được, không lỗi console.
- **Không bộ test nào trong bảng trên được chạy trên mã này.**

Các lượt trước đó, trên mã cũ hơn:

| Mã | Đã chạy |
|---|---|
| Sau khi sửa review, chưa có bản giữ tiêu đề cột (cf72a44, mã như deba160) | `batch4` 90/90; `source` 100 report không lỗi; `ui-files` 43/43 |
| f991ed8 (chỉ đổi: lỗi của `places` thành ghi chú) | kiểm tra ngắn trên 2 report: 10/10. `running` bị cắt giữa chừng. `review.mjs` chỉ chạy từng mục lúc sửa (43 kiểm tra), chưa chạy cả file; trên 74dc857 các mục B1, S1, S2, S3, M1, M2: 17 sai, 5 đạt |
| Nhánh `annt13/rpt-page` (không có các sửa sau review) | `corpus` 100/100 và `headings` 119/120 (bản cũ 99/120), cả hai trên bản còn đoạn trả chiều cao section. `batch3` **83/90** trên bản đó: 7 lỗi "Invalid section height" do đoạn đã bỏ, **bỏ xong chỉ thử lại 1 trong 7 (đạt)**. `batch4` chỉ 2/9 phần (20/20); `page` chưa phần nào xong; `ui-*` chưa chạy |

M7 (bản in thật không thay công thức đang được tính toán dùng) chưa thử riêng.

Các số dưới đây là của bản gộp trước review.
Chạy ngày 23/12/2026 trên nhánh gộp `annt13/rpt-integrate` tại 74dc857 (chưa có các sửa sau review và bản giữ tiêu đề cột):

- `npm run typecheck`: 0 lỗi.
- `corpus` 100/100; `batch3` 90/90; `batch4` 90/90.
- `page` 100/100 (500 lần đổi trang, 5.271 đối tượng xoay); 1 report bị từ chối xoay vì tiêu đề cũ ("The report field type is not valid").
- `running` 100/100; giá trị in ra: 53 report đúng cả 11 loại, 35 không in được trên dữ liệu biết trước (chưa kiểm), 12 không đủ field.
- `source` 100 report, không có lỗi (in được từ XML 89, chuyển sang ODBC 98).
- `preview` 197/200 (3 file lỗi do công thức, bằng mốc trước khi gộp).
- `batch-files` 96 file, 2 nửa đều 36/36; `mcp` 97/97.
- `blank` 50: 47 report đạt mọi trường hợp, 1 bị từ chối mọi thay đổi, 2 không có text thường. `flat` 40: 31 đạt, 7 không có section cao 0, 1 vốn không in được, 1 không mở được; lệnh đóng tới được host.
- Giao diện: `ui-basic` 13/13, `ui-batch12` 16/16, `ui-batch3` 27/27, `ui-batch4` 28/28, `ui-running` 25/25, `ui-narrow` 40/40, `ui-panel` 34/34, `ui-theme` 14/14, `ui-page` 26/26, `ui-source` 31/31, `ui-files` 30/30.

Chưa thử: Orca thật; đăng ký MCP trong Claude Code thật; SQL Server thật, đăng nhập Windows, ô database của DSN; máy không có máy in mặc định hoặc máy in mặc định khác; giá trị running total trong subreport.

### Chưa thử
- Chưa thử trong Orca thật (chỉ giả lập trong Edge), chưa đăng ký MCP vào Claude Code thật.
- SQL Server thật, đăng nhập Windows, ô Database với DSN; DSN chỉ thử tay một lần.
- Máy không có máy in mặc định hoặc máy in mặc định khác.
- Giá trị running total trong subreport.

## Nạp vào Orca

Plugin đã được người dùng duyệt quyền (`trusted-worker`). Sau khi build, chạy:
```
orca plugin dev load E:\Projects\Crystal-Report-Editor\plugin
orca plugin logs local.crystal-report-editor
```
Orca tự nạp lại khi file đổi; người dùng phải đóng tab `.rpt` rồi mở lại. Xem log để bắt lỗi `[frame]` từ editor. Không ghi đè report của người dùng để thử Ctrl+S trong Orca: nhờ người dùng thử trên bản copy.

## Khi xong

- Cập nhật `README.md` (tính năng, giới hạn mới phát hiện), `DESIGN.md` (màn hình) và mục "Lỗi của Crystal SDK" ở trên nếu gặp thêm.
- Xóa mọi bản copy report đã tạo trong thư mục tạm, kể cả thư mục `rptbk-*` (sao lưu do test giao diện tạo) và file `orca-rpt-*` còn sót. Kiểm tra `Report/` không có file nào đổi do bạn.
- Báo người dùng bằng tiếng Việt: làm được gì, kết quả thử (số report đạt), chỗ chưa thử được trong Orca thật, giới hạn còn lại.
