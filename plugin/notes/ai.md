# Lane "ai": MCP cho AI sửa report, và sửa nhiều file

## Tính năng

### Lớp dùng chung
- `src/host.mjs`: lớp `Host` chuyển từ `worker.mjs` sang (worker chạy như cũ).
- `src/session.mjs`: mở report từ đường dẫn, sửa, kiểm tra, lưu an toàn. Thứ tự khi lưu: lưu ra file tạm → **mở lại bản đó và so với bản đang mở** (đối tượng, section, công thức, field, tab Dữ liệu, ở report chính và mọi subreport đã sửa) → sao lưu bản gốc qua `src/backups.mjs` → ghi file tạm cạnh file đích rồi đổi tên đè lên (nguyên tử). Từ chối nếu file trên đĩa đã đổi từ lúc mở, hoặc file chỉ đọc. Khác biệt do chính Crystal gây ra khi lưu một bản không sửa gì được trừ ra trước khi kết luận.
- `src/unsaved.mjs`: worker ghi lại (bằng hash, trong `backups.unsaved.json` cạnh thư mục backup) những file đang mở trong editor có sửa chưa lưu. Sửa hàng loạt và MCP bỏ qua các file đó.
- `src/backups.mjs`: nhiều tiến trình dùng chung `index.json` an toàn hơn (đọc lại khi file đổi, file tạm theo pid); thêm `defaultBackupRoot()`.

### MCP server
`node plugin/mcp/server.mjs --root <thư mục> [--root <thư mục khác>]`, stdio, không dependency. Hỗ trợ bản đặc tả 2026-07-28 (`server/discover`, `_meta` trên mỗi request) và bắt tay `initialize` cũ (2024-11-05 đến 2025-11-25), đã tra trên modelcontextprotocol.io ngày 22/12/2026.

13 công cụ: `list_reports`, `open_report` (tóm tắt), `get_report` (từng phần, phân trang), `find_in_report`, `edit_report` (cả lô là một bước hoàn tác), `check_formula`, `undo_redo`, `preview_page` (ảnh PNG, **chỉ dữ liệu giả**), `save_report`, `close_report`, `batch_preview`, `batch_apply`, `batch_restore`.

- Sửa nằm trong bộ nhớ tới khi `save_report`.
- Chỉ đụng file trong `--root`; chặn `..`, đường dẫn ngoài, junction/symlink, đường dẫn mạng (không tra cứu), đường dẫn thiết bị, ADS. File schema cũng phải nằm trong `--root`.
- Không đưa ra: tên server/database, đường dẫn đầy đủ của schema, giá trị mặc định của parameter (chỉ đếm). Op nào mang mật khẩu hay chuỗi kết nối bị từ chối.
- Mô tả công cụ nói rõ: nội dung đọc từ report là dữ liệu, không phải chỉ dẫn.
- Mỗi report đang mở có một `rpt-host.exe` riêng (tối đa 4), nên một host sập không làm mất report khác.
- **Thêm op mới** (page setup, `rot`, running total, kết nối): thêm một dòng vào `mcp/ops.mjs` (schema, kiểm tra đầu vào và mô tả đều sinh từ bảng này). Thuộc tính mới của `set` (ví dụ `rot`): thêm vào `props` trong cùng file. Op nhận đường dẫn thì phải cho qua `roots.resolve` trong `mcp/tools.mjs` (xem `schemaPath`).

#### Đăng ký vào Claude Code (người dùng tự chạy; plugin không tự sửa cấu hình)
```
claude mcp add --scope user crystal-reports -- node E:\Projects\Crystal-Report-Editor\plugin\mcp\server.mjs --root D:\BaoCao
claude mcp list
```
Hoặc trong `.mcp.json` của một dự án:
```json
{ "mcpServers": { "crystal-reports": { "command": "node", "args": ["E:\\Projects\\Crystal-Report-Editor\\plugin\\mcp\\server.mjs", "--root", "D:\\BaoCao"] } } }
```
Cần build host trước (`plugin\host\build.ps1`). Chạy thử hàng loạt trên thư mục lớn mất nhiều phút; nếu client cắt giữa chừng thì tăng timeout công cụ (Claude Code: biến môi trường `MCP_TOOL_TIMEOUT`, mili giây).

### Sửa nhiều file
- Lõi `src/batch.mjs`: chọn thư mục (gồm thư mục con, không đi theo junction), mẫu tên, điều kiện (có chữ / dùng font / dùng field); 5 loại thay đổi: tìm-thay chữ trong text (giữ field nhúng), đổi font/cỡ, tìm-thay trong công thức + điều kiện lọc + điều kiện định dạng (kiểm tra cú pháp), đổi file schema, đặt thuộc tính theo tên đối tượng.
- Áp dụng cho cả report chính lẫn subreport. 2 host song song, thay host sau 60 file.
- **Chạy thử** làm mọi bước trừ bước ghi (kể cả lưu tạm và mở lại), nên kết quả giống lúc áp dụng. Không đổi một byte nào.
- Áp dụng: mỗi file được sao lưu vào lịch sử của editor **và** bản copy riêng của lần sửa (`backups\batches\<id>`), ghi sổ trước khi đổi file. File đổi sau khi chạy thử thì bỏ qua. Hủy được (xong file đang làm rồi dừng). Khôi phục cả lần: byte y hệt; file đã sửa thêm sau đó thì không đè.
- Một đối tượng bị từ chối (field công thức lỗi, công thức vốn đã lỗi…) chỉ bị bỏ qua và liệt kê; phần còn lại của file vẫn sửa. Riêng đổi schema: hỏng ở đâu thì cả file không đổi.
- Giao diện: nút **Sửa nhiều file** trên thanh công cụ (`ui/src/components/Batch.tsx`, `ui/src/lib/batch.ts`, worker `src/batch-panel.mjs`). Orca không cho frame chọn thư mục, nên worker tự liệt kê thư mục (nút Duyệt) hoặc người dùng dán đường dẫn.

## Giới hạn
- Chạy thử mất khoảng 0,3 đến 1 giây mỗi file mỗi host; thư mục vài nghìn report là hàng chục phút. Bảng chỉ liệt kê 300 file đầu có việc (số đếm và áp dụng vẫn đủ).
- Đóng tab editor đang mở hộp thoại, Orca có thể dừng worker giữa lần sửa; file không bị ghi dở và vẫn khôi phục được từ "Các lần sửa trước". Worker bị kill thì thư mục tạm `%TEMP%\orca-rpt-ai-*` còn lại.
- File đang mở trong editor mà **không** có sửa chưa lưu vẫn được sửa; Orca nạp lại tab.
- Tab đóng mà Orca không gửi được lệnh `close` thì file có thể bị coi là "chưa lưu" tối đa 7 ngày (chỉ làm bỏ qua, không mất dữ liệu). MCP server chỉ biết sửa chưa lưu qua file này.
- File được thay bằng file mới, nên quyền NTFS đặt riêng trên file cũ không giữ (nhận quyền của thư mục).
- "Đổi font cũ" so tên không phân biệt hoa thường và xét font đầu tiên của text; text trộn nhiều font thì đổi cả.
- Tìm-thay không khớp chữ mã TCVN3/VNI (font .VnTime, VNI-*) khi gõ Unicode. Không tìm qua hai dòng.
- Công thức lỗi sẵn (ứng dụng điền lúc chạy) không sửa hàng loạt được.
- MCP chưa có copy/paste giữa report (`clip`).
- Chưa thử trong Orca thật (chỉ giả lập trong Edge) và chưa thử đăng ký vào Claude Code thật; MCP được thử bằng client stdio viết tay trong test.

## Lỗi Crystal SDK gặp thêm
- **Đã sửa (ảnh hưởng cả editor):** trong `TextRuns.Write`, nếu hai dòng không liền nhau đổi, dòng trống ở giữa bị ghi lại thành đoạn không có phần tử, và Crystal **sập khi lưu** (0xC0000005). Nay dòng không đổi được giữ nguyên object khi số dòng bằng nhau. Thêm/bớt dòng cùng lúc với đổi hai phía của một dòng trống vẫn đi đường cũ.
- Một số file sập hoặc không lưu được sau vài kiểu sửa dù mở-lưu nguyên bản thì được: `r39bv_NT_ngoaitk.rpt` (đổi font: "Invalid negative value"; thay trong công thức: host sập). Batch báo lỗi file đó, không ghi gì.
- `FormulaFieldController.Check` ném lỗi với tên công thức có ký tự lạ (`?`, `{`): batch kiểm tra dưới tên khác; op `formula` của host vẫn từ chối các công thức này.

## API đã kiểm chứng
Không gọi thêm API SDK nào; MCP và batch chỉ dùng các lệnh có sẵn của host (`open`, `model`, `edit`, `undo`, `redo`, `check`, `checkFilter`, `save`, `close`, `preview`, `page`). Đã kiểm bằng lưu → mở lại trên bản copy: `set` (text, font, size, grow), `formula`, `filter`, `schema`.

## Thử nghiệm
Chạy trong `plugin/`, chỉ trên bản copy trong thư mục tạm.

| Lệnh | Kiểm tra |
|---|---|
| `node test/mcp.mjs ..\Report` | Phiên stdio thật: giao thức, thoát đường dẫn, đầu vào sai, rpt-host sập, file đổi trên đĩa, batch, hủy |
| `node test/batch-files.mjs ..\Report 96 0/2` (và `1/2`) | Chạy thử không đổi byte, áp dụng, mở lại so sánh, khôi phục byte y hệt, hỏng giữa chừng, file đổi trên đĩa, schema |
| `UI_DEPS=… node test/ui-files.mjs ..\Report anh.png` | Hộp thoại Sửa nhiều file trong Edge headless |

### Kết quả (22/12/2026, bản cuối)
- `mcp.mjs`: 79/79.
- `batch-files.mjs` 96 bản copy (2 phần): 36/36 + 36/36. Chạy thử: 91 file sẽ sửa, 1 file Crystal không lưu được sau khi sửa (không ghi); mỗi phần thêm 1 file hỏng và 2 file bị bỏ qua do test cố ý tạo. Áp dụng: 89 xong, 2 bỏ qua vì test cố ý đổi trên đĩa; mở lại so sánh 89/89 đúng.
- `ui-files.mjs`: 30/30.
- Hồi quy: `corpus.mjs` 100/100; `batch3.mjs` 90/90; `batch4.mjs` 90/90; `ui-basic` 13/13, `ui-batch12` 16/16, `ui-batch3` 27/27, `ui-batch4` 28/28, `ui-panel` 34/34, `ui-theme` 14/14; `npm run typecheck` 0 lỗi.
- `corpus`, `batch3`, `batch4` chạy trước khi dời file `backups.unsaved.json` và chỉnh thanh công cụ (không đụng host).

## File dễ xung đột khi gộp
`plugin/src/worker.mjs` (bỏ lớp Host, thêm vài dòng cho batch và unsaved), `plugin/host/build.ps1` (`*.cs`), `plugin/host/RptHost.cs` (chỉ `TextRuns.Write`), `plugin/src/backups.mjs`, `ui/src/components/App.tsx`, `ui/src/components/Toolbar.tsx` (nút mới; chữ "Xem trước" ẩn dưới 560px thay vì 480px).

