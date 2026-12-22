# Thiết lập trang và xoay chữ (lane `page`)

## Tính năng
- **Thiết lập trang** (cột Thuộc tính, khi chưa chọn gì, mục gấp "Thiết lập trang"; tiêu đề ghi sẵn khổ và hướng):
  - Khổ giấy A4, A5, A3, Letter, hoặc Tùy chỉnh (2–120 cm mỗi chiều).
  - Dọc / Ngang.
  - Bốn lề, hiển thị theo mm hoặc cm (nhớ lựa chọn). Sửa một lề thì ba lề kia giữ nguyên từng twip.
  - Cảnh báo khi có đối tượng vượt chiều rộng in được (quá 0,5 mm), kèm nút chọn chúng. **Không dời, không thu nhỏ gì.**
  - Ghi chú khi report nhớ tên máy in, hoặc khi khổ giấy do driver máy in quy định.
  - Mỗi lần đổi là một bước hoàn tác (trả về bản lưu trước đó, nên khôi phục mọi thứ kể cả tên máy in).
- **Xoay chữ** 0° / 90° / 270° cho text, field, tiêu đề cột; chọn nhiều được. Đúng ba giá trị của SDK (`CrTextRotationAngleEnum`).
- Vùng thiết kế vẽ chữ xoay khớp bản in (đã so ảnh PDF với canvas, cả căn trái/phải). Chỉ chữ xoay, ô và viền giữ nguyên, nên đối tượng xoay vẫn có tay kéo đổi cỡ.

## Giới hạn, từ chối
- Subreport: không đổi được khổ giấy/lề ("Hãy về report chính").
- Lề làm vùng in còn dưới 1 cm: từ chối. Gặp thật ở report tem nhỏ khi xoay ngang.
- Host lưu thử rồi mở lại; nếu khổ/lề không giữ được, lề tự đổi, "No Printer" đổi, hay đối tượng/section xê dịch thì trả report về như cũ và báo lý do.
- Một số tiêu đề cột cũ Crystal từ chối mọi thay đổi ("The report field type is not valid", câu của Crystal, tiếng Anh). Chọn nhiều có đối tượng đó thì cả lô bị từ chối. Lỗi này có sẵn với mọi thuộc tính.
- Chưa thử được: máy không có máy in mặc định, hoặc máy in mặc định khác (chỉ thử với "Microsoft Print to PDF", không đổi cài đặt máy của người dùng). Khổ số 0 hoặc số riêng của driver (> 41) có kích thước theo máy in; không đụng vào thì giữ nguyên.
- Chưa thử trong Orca thật.

## Lỗi của SDK phát hiện được (đều bằng lưu rồi mở lại)
1. **Máy in đã lưu bị bỏ** khi đổi mã khổ giấy hoặc hướng (`ModifyPrintOptions`, `ModifyPaperOrientation`). Không gắn lại được máy in chưa cài (`ModifyPrinterName` báo "Invalid printer specified"; đặt `SavedPrinterName` cũng mất). `ModifyUserPaperSize` và `ModifyPageMargins` thì giữ.
2. **Report có khổ riêng** (`DissociatePageSizeAndPrinterPaperSize`): đổi hướng hoặc mã khổ **không đổi kích thước trang**. Muốn xoay phải hoán hai cạnh bằng `ModifyUserPaperSize`; muốn về khổ chuẩn phải đặt `Dissociate = false` cùng lúc.
3. **Lề cả bốn bằng 0, đổi hướng**: Crystal tự thêm lề trái/phải 1800 twip. Host đặt lại lề sau khi đổi.
4. `SavedPaperName` không tự đổi theo khổ mới (vẫn "A4" khi đã là A5). Host ghi tên mới khi chọn khổ chuẩn.
5. **Sửa một field (kể cả `Modify` không đổi gì) làm lần lưu sau đổi X/rộng của một tiêu đề cột liên kết**, trong khi phiên đang mở vẫn đọc ra giá trị cũ. `Modify` lại các text (không đổi gì) sau đó thì giữ được. **Host mới chỉ áp dụng cho thao tác xoay** (`Settle` trong `Page.cs`). Lỗi này vẫn còn với các thao tác khác trên field (font, màu, định dạng, vị trí…): muốn sửa, bỏ điều kiện `rot` ở biến `turns` trong nhánh `set` của `RptHost.cs`, rồi chạy lại `batch3.mjs`.

## API đã kiểm chứng
- `report.ReportClientDocument.PrintOutputController`:
  - `GetPrintOptions()`: `PaperSize`, `PaperOrientation`, `PageMargins`, `PageContentWidth/Height` (trang = nội dung + lề), `DissociatePageSizeAndPrinterPaperSize`, `SavedPaperName`, `SavedPrinterName`, `DriverName` (`DISPLAY` = No Printer).
  - `ModifyPrintOptions(clone)`: đổi khổ chuẩn, hướng.
  - `ModifyUserPaperSize(cao, rộng)`: twip, **cao trước**.
  - `ModifyPageMargins(trái, phải, trên, dưới)`: **thứ tự này**.
- Trang PDF xuất ra đúng bằng kích thước trên; với khổ riêng, cờ hướng không ảnh hưởng.
- Đổi trang không dời hay đổi cỡ đối tượng, không đổi chiều cao section; chỉ bề rộng section theo trang.
- Xoay: `o.Format.TextRotationAngle` rồi `ReportObjectController.Modify`; giữ được sau lưu trên mọi text/field đã thử.

## Giao thức
- `Model().page`: `{ paper: "A4"|"A5"|"A3"|"Letter"|"custom"|"", label, byPrinter, w, h, orient, printer }`, `null` trong subreport.
- Op `{ op: "page", paper?, w?, h?, orient?: 1|2, margins?: [trái, trên, phải, dưới] }` (twip).
- Op `set` nhận thêm `rot`: 0, 1 (90°), 2 (270°).
- `Structural` (`Data.cs`) có thêm tham số tùy chọn `verify`, chạy trên bản đã mở lại.

## Thử nghiệm
Trong `plugin/`:
```
node test/page.mjs ..\Report 100 0/4        # đến 3/4, chạy song song
node test/ui-page.mjs <copy>/v_hoadonvienphi_chitiet.save.rpt   # cần UI_DEPS; report A4 dọc, không nhớ máy in
node test/corpus.mjs ..\Report 100 0/2         # và 1/2
node test/batch3.mjs ..\Report 90 0/3          # đến 2/3
node test/batch4.mjs ..\Report 90 0/9          # đến 8/9
```

### Kết quả (22/12/2026)
| Bộ | Kết quả |
|---|---|
| `npm run typecheck` | 0 lỗi |
| `page.mjs` (100 report) | 100/100; 500 lần đổi trang, 5271 đối tượng xoay, 40 trang in được đo |
| `page.mjs` (22 report khổ lạ hoặc từng lỗi: khổ riêng, khổ driver, nhớ máy in, No Printer) | 22/22; 109 lần đổi trang, 657 đối tượng xoay; từ chối đúng 1 lần đổi hướng ở một report tem (lề quá lớn) |
| `corpus.mjs` | 100/100 |
| `batch3.mjs` | 90/90 (4 lần "formula delete refused" là đúng) |
| `batch4.mjs` | 90/90 |
| `ui-page` / `ui-basic` / `ui-batch12` / `ui-batch3` / `ui-batch4` / `ui-panel` / `ui-theme` | 26 / 13 / 16 / 27 / 28 / 34 / 14 bước, không lỗi |

Một report trong `page.mjs` (`rpt_tim_qdmd_1_d.rpt`) vẫn đạt nhưng xoay cả lô bị Crystal từ chối (tiêu đề cột cũ, xem trên).
