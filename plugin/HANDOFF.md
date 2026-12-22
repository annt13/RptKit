# Handoff: plugin Crystal Report Editor cho Orca

> **Đợt 4 đã xong** (22/12/2026). Phần "Đợt 4: phạm vi" và "Gợi ý API" bên dưới giữ lại làm lịch sử; API đã kiểm chứng nằm ở mục "Đợt 4 đã làm thế nào". Việc còn để ngỏ: MCP cho AI sửa report.

Bạn tiếp quản một plugin Orca đã chạy được, dùng để sửa file Crystal Reports `.rpt`. Đợt 1–3 đã xong và đã thử trên report thật. Việc của bạn là **đợt 4: dữ liệu và cấu trúc report**. Đọc hết tài liệu này trước khi sửa code: phần "Lỗi của SDK" ghi lại những bẫy đã làm mất dữ liệu.

## Người dùng và ràng buộc

- Người dùng nói tiếng Việt; giao diện và thông báo lỗi cho người dùng viết bằng tiếng Việt. Comment trong code viết tiếng Anh, ngắn, giải thích *vì sao*.
- Ưu tiên của người dùng: **nhẹ, nhanh, dễ dùng**. Không thêm dependency cho worker.
- Giao diện: từ 22/12/2026 người dùng chọn **React + shadcn/ui** (trước đó là TypeScript thuần). Mã nguồn ở `..\ui`, build ra `dist/main.js`; xem "Sửa giao diện" trong `README.md`. Vùng thiết kế vẫn vẽ trực tiếp bằng DOM trong `ui/src/core.ts` để kéo thả không chậm; đừng chuyển phần đó sang React.
- Mục đích: sửa **mẫu có sẵn** (khoảng 4.500 report bệnh viện/nhân sự trong `E:\Projects\Crystal-Report-Editor\Report`), không phải thiết kế report từ đầu. Biểu đồ, cross-tab, tạo report mới: để Crystal Designer làm.
- **MCP (cho AI sửa report) để sau**, đừng làm trong đợt này.
- `Report/` chứa report thật, có thể có dữ liệu bệnh nhân. **Không bao giờ sửa file trong đó**: chỉ thử trên bản copy trong thư mục tạm, và xóa các bản copy khi xong. Không in nội dung report ra log/kết quả test (chỉ đếm, tên file, thông báo lỗi).
- Thư mục là git repo từ 22/12/2026 (người dùng yêu cầu). `.gitignore` chặn `Report/` và mọi file `.rpt`: không bao giờ commit report.

## Plugin đang làm được gì (đợt 1–3)

Kéo thả, đổi cỡ, căn chỉnh, đường gióng, copy/paste giữa các report, sửa text/font/màu, field, công thức (sửa, tạo, xóa, gợi ý khi gõ), định dạng số/ngày, viền, điều kiện ẩn và màu theo điều kiện, tùy chọn in của section, thêm/xóa section, thêm đường kẻ/khung/ảnh, hoàn tác/làm lại, tự sao lưu, xem trước PDF với dữ liệu giả. Chi tiết: `README.md`.

## Đợt 4 đã làm thế nào

- Host: `host/Data.cs` (`partial class Doc`). Giao diện: `ui/src/components/panels/Data.tsx`.
- **Subreport**: `Doc.Bind` trỏ `defs`/`data`/`db` vào report chính hoặc subreport (`scope`). Mọi yêu cầu sửa từ editor đều kèm `scope`, để một thao tác không thể rơi nhầm sang đối tượng cùng tên ở report khác (kể cả sau khi worker khởi động lại). Mỗi `Batch` nhớ `Scope`; hoàn tác sẽ tự chuyển về đúng nơi đã sửa.
- **`Structural(...)`**: dùng cho nhóm, tổng, parameter, schema. Lưu snapshot → sửa → lưu thử → **mở lại bản lưu thử** → so công thức hỏng và đối tượng bị mất → nếu có thì trả về snapshot. Editor nhận `patch.model` (toàn bộ report).
- **Lọc và sắp xếp** nhẹ hơn: Do/Undo trực tiếp, editor nhận `patch.data`.
- Nút thắt tốc độ là Crystal mở file (khoảng 0,1 đến 0,7 giây), không phải code của plugin.

## Đợt 4: phạm vi (đã xong)

Theo thứ tự ưu tiên đề xuất (hỏi người dùng nếu họ muốn đổi):

1. **Điều kiện lọc** (record selection formula, group selection formula): xem, sửa, kiểm tra cú pháp. Dễ nhất, dùng nhiều nhất.
2. **Sắp xếp** (record sort): thêm/xóa/đổi chiều/đổi thứ tự các field sắp xếp.
3. **Nhóm** (group): xem danh sách, thêm/xóa nhóm, đổi field nhóm và chiều sắp xếp. Thêm nhóm sẽ tạo vùng Đầu/Cuối nhóm mới, nên editor phải nhận lại toàn bộ section (`layout` trong patch, xem bên dưới).
4. **Tổng cộng** (summary: Sum/Count/… theo nhóm hoặc toàn report), nếu nhóm làm xong suôn sẻ.
5. **Parameter**: xem, tạo, sửa (tên hiển thị, lời nhắc, kiểu, giá trị mặc định/danh sách), xóa parameter không dùng.
6. **Đổi kết nối database**: xem bảng và vị trí hiện tại; đổi server/database/schema cho mọi bảng. Không lưu mật khẩu vào file trừ khi người dùng chọn.
7. **Subreport**: mở và sửa nội dung bên trong subreport. Rủi ro cao nhất (SDK đã từng sập khi xóa subreport), nên thử nghiệm kỹ trước khi làm giao diện; nếu không ổn định thì báo người dùng thay vì cố.

Giao diện gợi ý: thêm tab **"Dữ liệu"** ở cột phải (hiện có Thuộc tính, Đối tượng, Field, Công thức), chia nhóm bằng `group()` có sẵn trong `editor/main.ts`. Cột phải chỉ rộng 270px.

## Kiến trúc

```
Orca custom editor (editor/main.ts → dist/main.js build từ ..\ui, chạy trong iframe "isolated")
  → orca.plugin.request('rpt.call' | 'rpt.upload' | 'rpt.part')
  → worker (src/worker.mjs, Node trong Orca)
  → bin/rpt-host.exe qua stdin/stdout, mỗi dòng một JSON
  → Crystal SDK (.NET Framework 4, 64-bit, runtime 13.0.x đã cài trên máy)
```

- `host/RptHost.cs`: toàn bộ thao tác với Crystal. Lớp `Doc` giữ một report đang mở. Build: `powershell -ExecutionPolicy Bypass -File host\build.ps1` (dùng `csc.exe` có sẵn trong Windows). Nếu thêm assembly mới của Crystal (ví dụ `CrystalDecisions.ReportAppServer.ClientDoc` đã có), thêm vào danh sách trong `build.ps1`.
- `host/Preview.cs`: xem trước với dữ liệu giả, chạy ở **tiến trình host thứ hai** (worker giữ 2 host: `editing` và `printing`).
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
2. Host: `Doc.Edit` (≈ dòng 447) gọi `Plan(op, touched, added)` (≈ dòng 512) cho từng op. `Plan` **kiểm tra và từ chối trước** (ném `Exception` với thông báo tiếng Việt), rồi trả về `Step { Do, Undo }`. Cả lô là all-or-nothing: op nào lỗi thì các op trước được Undo.
3. `Do` chạy ngay; `Undo`/`Do` chạy lại khi hoàn tác/làm lại. Trong `Do`/`Undo` luôn tìm lại đối tượng theo tên (`Find`, `FindSection`, `FindFormula`, `FindArea`), không giữ tham chiếu cũ: sau `Load(snapshot)` mọi tham chiếu đều chết.
4. Ghi vào `Touched` những gì đã đổi (`Objects`, `Sections`, `Formulas`, `Layout = true` khi thêm/bớt section). `Patch()` (≈ dòng 487) đọc lại đúng những thứ đó và trả về editor. Thêm trường mới vào patch nếu cần (ví dụ danh sách nhóm/sắp xếp/parameter), và cập nhật kiểu `Patch` trong `ui/src/lib/report.ts` cùng hàm `apply()` trong `ui/src/core.ts`.
5. Thông tin chỉ đọc (danh sách nhóm, bộ lọc, kết nối…) nên thêm vào `Model()` (≈ dòng 184) nếu nhỏ, hoặc thành lệnh riêng trong `Program.Handle` (≈ dòng 77) + `Report` trong `report.ts` nếu lớn hoặc chậm.
6. Khi thao tác quá phức tạp để hoàn tác từng bước, dùng mẫu **snapshot**: `Do` lưu report ra file tạm trước rồi mới sửa, `Undo = () => Load(snapshot)`. Xem `PlanFormulaDelete` (≈ dòng 932) và nhánh xóa đối tượng "fixed" trong `Plan`. File tạm phải thêm vào `snapshots` để xóa khi đóng report.

Công thức: **chỉ đọc/ghi qua RAS** (`Formulas()`, `FindFormula`, `SetFormulaText`). Danh sách công thức của engine (`report.DataDefinition.FormulaFields`) không thấy công thức tạo qua RAS. Kiểm tra cú pháp bằng `CheckText` / `RequireCompiles` / `RequireCondition`.

## Lỗi của Crystal SDK đã gặp (đọc kỹ)

Các lỗi này phát hiện được nhờ **lưu rồi mở lại**, không phải nhờ đọc lại trong phiên: SDK thường báo đã đổi nhưng khi lưu thì mất.

- **Xóa subreport** rồi đóng report làm hỏng bộ nhớ, host chết. Hiện đang chặn xóa subreport.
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

## Gợi ý API cho đợt 4 (CHƯA kiểm chứng)

Tên dưới đây là gợi ý để dò, chưa chạy thử. Cách dò nhanh đã dùng: viết một chương trình C# nhỏ dùng reflection để liệt kê thành viên của kiểu (`GetInterfaces()` cho interface), build bằng cùng danh sách tham chiếu như `host/build.ps1`, rồi chạy thử trên bản copy report và **lưu, mở lại** để kiểm tra.

- Lọc: `report.ReportClientDocument.DataDefController.RecordFilterController` (và `GroupFilterController`), có lẽ `SetFormulaText`; hoặc engine `report.RecordSelectionFormula` / `DataDefinition.GroupSelectionFormula`.
- Sắp xếp: `DataDefController.SortController` (`Add`, `Remove`, `Modify`); kiểu `Sort`, `SortField`, `Direction`.
- Nhóm: `DataDefController.GroupController` (`Add(index, Group)`, `Remove`, `Modify`); `Group.ConditionField`. Thêm nhóm sinh vùng Đầu/Cuối nhóm.
- Tổng: `DataDefController.SummaryFieldController`.
- Parameter: `DataDefController.ParameterFieldController`; engine `DataDefinition.ParameterFields`. Model hiện chỉ liệt kê parameter của report chính trong `fields` (kiểu `{?ten}`).
- Database: `ReportClientDocument.DatabaseController` (`ReplaceConnection`, `SetTableLocation`, `GetConnectionInfos`); engine `report.Database.Tables[i].LogOnInfo` / `ApplyLogOnInfo`.
- Subreport: `ReportClientDocument.SubreportController.GetSubreport(name)` trả về tài liệu có `ReportDefController`/`DataDefController` riêng; engine `report.OpenSubreport(name)`. Có thể cho `Doc` làm việc trên một cặp `defs`/`data` khác thay vì của report chính, nhưng lưu vẫn phải qua report chính.

Trong host, `defs` là `ISCRReportDefController2`, `data` là `ISCRDataDefController`, `report.ReportClientDocument` dùng được để lấy các controller khác.

## Thử nghiệm

Mọi test chạy trên bản copy trong thư mục tạm và chỉ in số đếm, tên file, thông báo lỗi.

| Lệnh (chạy trong `plugin/`) | Kiểm tra |
|---|---|
| `node test/corpus.mjs ..\Report 100 0/2` (và `1/2` song song) | Sửa cơ bản, hoàn tác, lưu, mở lại. Kết quả hiện tại: 100/100 |
| `node test/batch3.mjs ..\Report 90 0/3` (và `1/3`, `2/3`) | Thao tác đợt 3. Hiện tại: 90/90 (các dòng "formula delete refused" là đúng) |
| `node test/batch4.mjs ..\Report 90 0/9` (đến `8/9`, khoảng 5 phút khi chạy song song) | Lọc, sắp xếp, nhóm, tổng, parameter, schema, subreport. Hiện tại: 90/90, thêm 59/59 report có subreport ("existing group kept" là từ chối đúng) |
| `node test/preview.mjs ..\Report 200 0/4` | Xem trước hàng loạt. Hiện tại: 197/200 |
| `npm run typecheck` (trong `..\ui`) | Kiểu TypeScript, phải ra 0 lỗi |
| Test giao diện (bên dưới) | Editor thật + worker thật trong Edge headless |

**Test giao diện** (`test/ui-basic.mjs`, `test/ui-panel.mjs` (hai cột bên: đóng mở, kéo rộng, đổi chỗ, tab hẹp), `test/ui-batch12.mjs`, `test/ui-batch3.mjs`, `test/ui-batch4.mjs`): chạy trên bản build `dist/main.js` (chạy `npm run build` trong `..\ui` trước), cần `playwright-core` cài ở một thư mục tạm (`npm i playwright-core`), trỏ `UI_DEPS` tới đó. Nhóm thu gọn ở cột phải có `data-group="<tiêu đề>"`; ô đánh dấu là checkbox của shadcn (tìm bằng `getByRole('checkbox', …)`). Chạy trong một thư mục làm việc tạm (test ghi ảnh chụp màn hình vào thư mục hiện tại), truyền **bản copy** report:
```
UI_DEPS=<thư mục có node_modules> node <plugin>/test/ui-batch3.mjs <copy>/BaoCaoI.rpt Field60 Field73 <ảnh>.png
node <plugin>/test/ui-batch12.mjs <copy>/BaoCaoI.rpt <copy>/r18BV.rpt
node <plugin>/test/ui-basic.mjs <copy>/BaoCaoI.rpt
```
Bản giả lập Orca trong các file này áp dụng đúng giới hạn 64 KiB / 120 tin của Orca. Đừng nới giới hạn đó: lần trước một lỗi chỉ lộ ra trong Orca thật vì bản giả lập quá dễ dãi. Hiện tại cả bốn bộ đều đạt hết (13, 16, 27 và 26 bước). `ui-batch4.mjs` cần một report có cả nhóm lẫn subreport, ví dụ `d_donthuocb_duckhang.rpt`. Trên máy này, bản cài sẵn nằm ở `C:\Users\trung\AppData\Roaming\orca\chat-scratch\4f6c0e50ef730a624ef8d9e2ac1755cf\ui`.

Cho đợt 4, viết `test/batch4.mjs` theo mẫu `test/batch3.mjs`: với mỗi report, áp thao tác → kiểm tra patch → hoàn tác/làm lại → **lưu, mở lại, so sánh** → hoàn tác hết rồi lưu được. Chạy trên ít nhất 90 report, và chạy lại `corpus.mjs` + `batch3.mjs` + ba bộ giao diện để chắc không hỏng gì cũ. Thêm một bộ `test/ui-batch4.mjs` cho giao diện mới.

## Nạp vào Orca

Plugin đã được người dùng duyệt quyền (`trusted-worker`). Sau khi build, chạy:
```
orca plugin dev load E:\Projects\Crystal-Report-Editor\plugin
orca plugin logs local.crystal-report-editor
```
Orca tự nạp lại khi file đổi; người dùng phải đóng tab `.rpt` rồi mở lại. Xem log để bắt lỗi `[frame]` từ editor. Không ghi đè report của người dùng để thử Ctrl+S trong Orca: nhờ người dùng thử trên bản copy.

## Khi xong

- Cập nhật `README.md` (tính năng, giới hạn mới phát hiện) và mục "Lỗi của Crystal SDK" ở trên nếu gặp thêm.
- Xóa mọi bản copy report đã tạo trong thư mục tạm, kể cả thư mục `rptbk-*` (sao lưu do test giao diện tạo) và file `orca-rpt-*` còn sót. Kiểm tra `Report/` không có file nào đổi do bạn.
- Báo người dùng bằng tiếng Việt: làm được gì, kết quả thử (số report đạt), chỗ chưa thử được trong Orca thật, giới hạn còn lại.
