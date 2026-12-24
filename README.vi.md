# RptKit: sửa file Crystal Reports trong Orca

[English](README.md)

Mở và sửa file `.rpt` ngay trong tab editor của Orca; sửa hàng loạt nhiều file; cho AI sửa report qua MCP.

RptKit không phải sản phẩm của SAP và không liên kết với SAP. Crystal Reports là nhãn hiệu của SAP.

**Cần có:** Windows và SAP Crystal Reports runtime for .NET Framework, bản 64-bit (13.0.4000).

Trong các lệnh dưới đây, `<repo>` là thư mục bạn tải mã nguồn này về.

## Cài từ GitHub
```
orca plugin install annt13/RptKit
```
Orca in ra quyền plugin cần và lệnh kèm `--approve`. Đọc rồi chạy lệnh đó.

## Cài từ mã nguồn
```
orca plugin dev load <repo>\plugin
```
Orca in ra quyền plugin cần và lệnh kèm `--approve`. Đọc rồi chạy lệnh đó.

## Sửa giao diện
Mã nguồn giao diện nằm ở `<repo>\ui` (React 19, shadcn/ui, Tailwind 4, Vite), **ngoài** thư mục plugin, vì Orca tính mọi file trong thư mục plugin vào giới hạn 50 MB (riêng `node_modules` đã vượt).
```
cd <repo>\ui
npm install          # lần đầu
npm run dev          # build lại mỗi khi lưu file; Orca tự nạp lại, đóng rồi mở lại tab .rpt
npm run build        # build một lần ra plugin\dist\main.js
npm run typecheck    # kiểm tra kiểu, phải ra 0 lỗi
```
- `src/core.ts`: trạng thái, vùng thiết kế (vẽ trực tiếp bằng DOM cho kéo thả nhanh) và mọi lệnh sửa. React vẽ lại khi `emit()`.
- `src/components/Toolbar.tsx`, `StatusBar.tsx`, `Side.tsx`, `panels/*.tsx`: thanh công cụ, thanh trạng thái, hai cột bên và các tab. Quyết định giao diện: `../DESIGN.md`.
- `src/components/ui/`: component shadcn/ui. `src/index.css`: màu shadcn lấy từ biến `--orca-*`, nên theo chế độ sáng/tối của Orca.
- `src/lib/report.ts`: nói chuyện với worker. `src/lib/complete.ts`: gợi ý khi gõ công thức.

## Cấu trúc
- `dist/main.js`: giao diện đã build (React + shadcn/ui). **Đừng sửa tay**: mã nguồn ở `..\ui`, xem mục "Sửa giao diện"
- `editor/main.ts`: chỉ một dòng import `dist/main.js`. Orca chỉ dựng trang editor quanh file `.ts`; trỏ thẳng `entry` vào file `.js` thì Orca hiện nó như văn bản
- `src/worker.mjs`: chuyển lệnh giữa giao diện và Crystal
- `src/host.mjs`: một tiến trình `rpt-host.exe`, dùng chung cho editor, sửa hàng loạt và MCP
- `src/session.mjs`: mở report từ đường dẫn, sửa, kiểm tra và lưu an toàn (MCP, sửa hàng loạt)
- `src/batch.mjs`, `src/batch-panel.mjs`: sửa nhiều file. `src/unsaved.mjs`: nhớ file nào đang có sửa chưa lưu trong editor
- `mcp/`: MCP server
- `src/backups.mjs`: sao lưu bản trước khi sửa vào `%LOCALAPPDATA%\OrcaCrystalReport\backups`
- `host/RptHost.cs`: gọi Crystal SDK. `host/Data.cs`: lọc, sắp xếp, nhóm, tổng, parameter, schema, subreport. `host/Running.cs`: running total. `host/Page.cs`: thiết lập trang. `host/Source.cs`: kết nối SQL/ODBC và xem trước với dữ liệu thật. `host/Preview.cs`: xem trước, chạy ở tiến trình riêng. Plugin tự biên dịch mọi `host/*.cs` ở lần dùng đầu và sau mỗi lần mã nguồn đổi (`src/build.mjs`). Bản `bin\` cho test: `powershell -ExecutionPolicy Bypass -File host\build.ps1`
- `test/corpus.mjs`: chạy thử trên bản copy của report thật:
  `node test/corpus.mjs ..\Report 200 0/4` (200 file, phần 1 trong 4 phần chạy song song)
- `test/preview.mjs`: thử xem trước hàng loạt, cùng tham số như trên
- `test/ui-basic.mjs`, `test/ui-batch12.mjs`, `test/ui-batch3.mjs`, `test/ui-batch4.mjs`, `test/ui-theme.mjs` (nút sáng/tối), `test/ui-panel.mjs` (hai cột bên): thử giao diện trong Edge headless, cách chạy xem `HANDOFF.md`
- `test/batch3.mjs`: định dạng số/ngày, điều kiện, viền, section, đường kẻ/khung/ảnh, tạo/xóa công thức, cùng tham số như trên
- `test/pick.mjs`: hộp thoại chọn file schema của Windows (hiện trên màn hình vài giây), không cần tham số
- `test/batch4.mjs`: lọc, sắp xếp, nhóm, tổng, parameter, schema, subreport, cùng tham số như trên
- Các bộ còn lại (running total, trang, nguồn dữ liệu, sửa nhiều file, MCP…): xem bảng trong `HANDOFF.md`

## Trang và chữ
- **Thiết lập trang** (cột Thuộc tính khi chưa chọn gì): khổ A4, A5, A3, Letter hoặc tùy chỉnh (2–120 cm mỗi chiều); dọc/ngang; bốn lề theo mm hoặc cm. Đối tượng vượt chiều rộng in được thì được cảnh báo, không bị dời hay thu nhỏ.
- **Xoay chữ** 0°, 90°, 270° cho text, field và tiêu đề cột, chọn nhiều được.
- **Tiêu đề cột đứng yên** khi sửa field (Crystal vốn tự kéo tiêu đề theo). Muốn tiêu đề đi theo field thì chọn cả hai rồi kéo.

## Xem trước
- Mặc định in bằng **dữ liệu giả** (1–200 dòng), bỏ qua điều kiện lọc.
- **File XML (thật)**: file do `DataSet.WriteXml` ghi ra, có hoặc không kèm schema. Bảng và cột khớp theo tên, gồm cả subreport. **Kết nối report (thật)**: khi mọi bảng là SQL/ODBC.
- Với dữ liệu thật, điều kiện lọc, sắp xếp và công thức áp dụng nguyên như report; nút **Dữ liệu & tham số** nhập file, user/mật khẩu và giá trị parameter.
- Mật khẩu chỉ nằm trong bộ nhớ; dữ liệu thật không bao giờ được ghi vào `.rpt`. PDF chỉ ghi ra đĩa khi bấm Lưu PDF.

## Sửa nhiều file
Nút **Sửa nhiều file** trên thanh công cụ: chọn thư mục (gồm thư mục con), mẫu tên và điều kiện (có chữ, dùng font, dùng field), rồi chọn thay đổi: tìm–thay chữ, đổi font/cỡ, tìm–thay trong công thức và điều kiện, đổi file schema, đặt thuộc tính theo tên đối tượng.
- **Chạy thử** làm mọi bước trừ bước ghi và liệt kê từng file sẽ đổi gì. Danh sách dài chia trang 300 file, lọc theo tên và trạng thái; đang chạy thì form bị khóa.
- **Đổi font, cỡ** chỉ đổi đoạn chữ dùng font cũ (đậm, nghiêng và đoạn khác giữ nguyên); để trống font cũ thì đổi cỡ mọi đoạn, chạy thử báo đối tượng nào đang trộn cỡ.
- **Tìm–thay trong công thức** sửa công thức, điều kiện lọc, điều kiện ẩn, màu theo điều kiện, điều kiện running total. Chỗ khác có chữ cần tìm (sắp xếp, nhóm, điều kiện định dạng khác, SQL…) được liệt kê, không sửa.
- **Áp dụng**: mỗi file được sao lưu trước; bản mới được mở lại để so rồi mới thay file cũ; file đã đổi sau khi chạy thử thì bỏ qua. **Khôi phục** cả lần sửa trả lại đúng từng byte, sau bước xem lần đó đã đổi gì và bao nhiêu file sẽ khôi phục.
- **Bản sao lưu** không tự xóa; danh sách lần sửa trước ghi dung lượng và cho xóa từng lần (có hỏi lại).
- File bị coi là đang sửa dở trong một tab đã mất (Orca đóng đột ngột) có nút **Bỏ khóa**, kèm cảnh báo: nếu tab còn mở, lần lưu của nó ghi đè kết quả.
- **Đổi file schema**: `include`/`import` chỉ được trỏ tới file cùng thư mục hoặc thư mục con.

## MCP cho AI sửa report
```
claude mcp add --scope user crystal-reports -- node <repo>\plugin\mcp\server.mjs --root <thư mục report>
```
Hoặc trong `.mcp.json`: `{ "mcpServers": { "crystal-reports": { "command": "node", "args": ["<repo>\\plugin\\mcp\\server.mjs", "--root", "<thư mục report>"] } } }`
- MCP trả lời bằng tiếng Anh; thêm `--lang vi` (hoặc đặt `RPTKIT_LANG=vi`) để dùng tiếng Việt.
- Người dùng tự đăng ký; plugin không sửa cấu hình. Thư mục lớn chạy thử lâu: tăng `MCP_TOOL_TIMEOUT` (mili giây).
- 13 công cụ: liệt kê, mở, đọc, tìm, sửa (một lần gọi là một bước hoàn tác), kiểm tra công thức, hoàn tác/làm lại, xem trước một trang, lưu, đóng, chạy thử/áp dụng/khôi phục hàng loạt. Sửa được cả thiết lập trang, xoay chữ và running total.
- Chỉ đụng file trong các thư mục `--root`. Sửa nằm trong bộ nhớ tới khi lưu.
- **Không có**: đổi kết nối database, xem trước bằng dữ liệu thật, tên server/DSN/chuỗi kết nối/database/user, tên máy in, đường dẫn đầy đủ của schema, giá trị mặc định của parameter. Op mang mật khẩu bị từ chối.

## Hai cột bên
- Cột trái: Field, Đối tượng, Công thức. Cột phải: Thuộc tính, Dữ liệu (thêm Sao lưu khi bấm nút đồng hồ trên thanh công cụ).
- Đóng/mở: nút ở hai đầu thanh công cụ, hoặc Ctrl+Shift+\ (cột Field) và Ctrl+\ (cột Thuộc tính).
- Đổi độ rộng: kéo mép cột; bấm đúp mép để về cỡ gốc; kéo sát vào để đóng. Cột Field từ 200px, cột Thuộc tính từ 264px, tối đa 640px, và trang luôn còn ít nhất 240px.
- Đổi chỗ hai cột: nút mũi tên hai chiều ở thanh công cụ.
- Lựa chọn được nhớ cho lần mở sau. Tab hẹp dưới 768px thì cột nằm đè lên trang, mỗi lần một cột.

## Tiện ích trên thanh công cụ
- Chép, Dán (vào section đang chọn, không thì về section cũ), Vừa chiều rộng trang, bảng Phím tắt, chuyển sáng/tối và tiếng Việt/Anh (chỉ đổi trong editor, nhớ cho lần sau).

## Tab Dữ liệu
- **Điều kiện lọc**: lọc dòng và lọc nhóm, có kiểm tra cú pháp. Xem trước bỏ qua điều kiện lọc, vì dữ liệu giả không khớp.
- **Sắp xếp**: thêm, bỏ, đổi chiều, đổi thứ tự.
- **Running total**: tạo, sửa, xóa; Sum, Count, đếm không trùng, trung bình, lớn nhất, nhỏ nhất; tính mọi dòng, khi field đổi, khi đổi nhóm hoặc theo công thức; đặt lại tương tự. **Đặt lên trang** tạo ô chữ `{#tên}`; **Đặt dạng field** tạo công thức `rt_tên` trả về running total rồi đặt field của nó, để định dạng số/ngày được.
- **Nhóm**: thêm, xóa, đổi field, đổi thứ tự lồng nhau, chiều sắp xếp; nhóm ngày theo tuần, tháng, quý, năm…
- **Tổng cộng**: Sum, Count… ở cuối nhóm hoặc cuối báo cáo, đặt thẳng cột với field chi tiết.
- **Parameter**: tạo, sửa lời nhắc, kiểu, danh sách chọn sẵn; xóa parameter không còn dùng.
- **Nguồn dữ liệu**: xem bảng và kết nối; đổi file schema XSD/XML bằng **Chọn file…** hoặc dán đường dẫn (cũng là cách nhận cột mới); chuyển sang hoặc đổi kết nối SQL/ODBC (DSN, chuỗi kết nối, OLE DB; đăng nhập Windows; cả nhóm hoặc một bảng). Plugin mở kết nối và so tên, kiểu cột trước khi đổi; thiếu thì từ chối kèm danh sách.
- **Subreport**: mở từ danh sách, hoặc bấm đúp vào subreport trên trang; sửa như report thường.

Đổi nhóm, tổng, parameter và schema mất khoảng một giây: host lưu thử rồi mở lại để chắc Crystal giữ được thay đổi, nếu không thì trả report về như cũ và báo lý do.

## Giới hạn do Crystal SDK
- Xóa subreport, hoặc nhóm có subreport ở vùng đầu/cuối, phải lưu ra bản tạm rồi mở lại trước, vì SDK sập khi xóa subreport từng được mở. Thao tác này lâu hơn các lần xóa khác.
- Field có công thức không biên dịch được trên máy này (thiếu field, thiếu UFL barcode) bị khóa, vì Crystal không lưu được thay đổi ở đó.
- Ô chữ running total, hình, subreport, cross-tab chỉ di chuyển trong section của nó.
- Crystal không lưu được field object running total mới, nên "Đặt lên trang" là ô chữ (không định dạng số được); dùng "Đặt dạng field" khi cần định dạng. Không đổi tên được running total; xóa bị từ chối khi còn chỗ dùng, hoặc khi nhóm đang xóa được nó dùng.
- SDK không trả dữ liệu ảnh nhúng: khi sửa chỉ thấy ô giữ chỗ, ảnh thật hiện ở Xem trước. Ảnh vừa chèn trong phiên thì hiện ngay.
- Không đổi tên được công thức (SDK cấm). Tạo công thức mới rồi xóa công thức cũ.
- Chỉ xóa được công thức không còn dùng ở đâu. Công thức đang lỗi cú pháp phải sửa trước khi xóa, vì Crystal xóa chúng không ổn định.
- Màu chữ theo điều kiện chỉ dùng cho field: trên text, Crystal bỏ đi khi lưu.
- Chỉ xóa được section trống, và mỗi vùng phải còn ít nhất một section.
- SDK làm mất tùy chọn in của các section khác sau khi gỡ một section; host áp lại chúng ngay sau đó.
- Không xóa được nhóm, đổi được schema… khi việc đó làm hỏng công thức (ví dụ `Sum({x}, {nhóm})`). Sửa công thức trước.
- Không đổi tên được parameter. Khoảng giá trị chọn sẵn, nhóm theo khoảng tự đặt: chỉ xem, sửa bằng Designer.
- Đổi schema cần file có thật trên máy này và đủ các cột đang dùng (chuyển từ SQL/ODBC về XML cần đủ mọi cột). Sửa hàng loạt và MCP không đổi schema của report đang dùng kết nối database.
- Chưa thử với SQL Server thật: OLE DB và ODBC mới thử qua Access. Khi chỉ đổi server, database hay đăng nhập, bảng giữ nguyên database và schema đã ghi trong report (database trùng tên cũ thì đổi theo); Access và Excel không có schema nên dùng tên bảng. Quy tắc này mới được thử riêng, chưa chạy trên SQL Server. Bảng là câu lệnh SQL hay stored procedure thì không đổi kết nối được. Chuỗi kết nối chứa UID/PWD bị từ chối vì được lưu trong report.
- Thiết lập trang không đổi được trong subreport. Đổi khổ có sẵn hoặc hướng giấy làm Crystal bỏ máy in đã nhớ (hoàn tác lấy lại được). Khổ do driver máy in quy định có thể khác giữa các máy.
- Một số tiêu đề cột cũ Crystal từ chối mọi thay đổi ("The report field type is not valid").
- Lần lưu đầu sau khi sửa field chậm thêm khoảng 0,5 giây (một lần mỗi report), các lần sau thêm 30–100 ms: đó là phần giữ tiêu đề cột.
- Khi lưu, Crystal có thể nới section cho vừa viền mới thêm, chỉ thấy sau khi mở lại. Field vừa thêm được Crystal điền định dạng mặc định lúc lưu.
- Hoàn tác việc thêm đối tượng, chèn ảnh, chuyển section có thể để section cao hơn trước. Gặp ở một report (`rpt_ds_cls_bs_th.rpt`): hoàn tác xóa field rồi lưu, một section cao từ 332 lên 675 twip và đường kẻ trong đó dài ra.
- Sửa nhiều file: khoảng 0,3–1 giây mỗi file; tìm–thay không khớp chữ mã TCVN3/VNI; công thức vốn đã lỗi không sửa được; MCP chưa chép/dán giữa report.
- Sắp xếp dòng theo chính field nhóm không hiện trong danh sách và được giữ nguyên: nó không có tác dụng, mà SDK sửa nhầm sang nhóm.
