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
5. **Sửa field làm tiêu đề cột bị đổi X/rộng** (mất dữ liệu thầm lặng). Đã sửa cho mọi thao tác, xem mục "Giữ nguyên tiêu đề cột" bên dưới. Có hai cơ chế:
   - Sau khi `Modify` một field (đổi font, màu, viền…), **lần lưu sau** ghi lại X/rộng của tiêu đề, trong khi phiên đang mở vẫn đọc ra giá trị cũ. Phần lớn tiêu đề bị ảnh hưởng là text thường (kind 2) ở page header, SDK không báo liên kết nào.
   - Đổi X/rộng của field thì Crystal **dời tiêu đề ngay trong phiên**, editor không được báo (patch không có nó) và undo không trả về.
6. `ReportObjectController.Remove` một field vừa thêm/nhân đôi có thể **kéo theo một tiêu đề cột có sẵn** (Crystal gắn nó với tên mới). Undo của add/nhân đôi giờ giữ lại.
7. Một số ít text: `Modify` không đổi gì cũng làm **cả report không lưu được** (gặp 1/398 report). Phải thử trước trên bản sao.

## Giữ nguyên tiêu đề cột (`host/Headings.cs`)
- **Trước mỗi lần lưu** (lưu, xem trước, bản lưu cho undo, lưu thử): nếu có field đã bị sửa/thêm/xóa thì `Modify` lại mọi text (không đổi gì). Đo trên 398 report, 12.228 text: so từng thuộc tính sâu không thấy gì đổi, khoảng 0,23 ms mỗi text. Thao tác kéo thả không tốn thêm.
- Lần đầu trong mỗi report, thử trước trên bản sao của file lúc mở (mở, `Modify`, lưu); text nào làm hỏng việc lưu thì tìm bằng chia đôi và bỏ qua.
- **Sau mỗi lô sửa, undo, redo**: text nào không phải đích của lô mà bị dời/đổi cỡ thì đặt lại chỗ cũ.
- Subreport: xử lý theo từng subreport đã sửa.
- Khi ghép: mọi lệnh lưu report đang mở phải gọi `Write(path)`, không gọi `report.SaveAs`. Trên `annt13/rpt-integrate` (74dc857), `PlaceRunning` trong `Running.cs` còn `report.SaveAs(trial)`.

### Kiểm tra cuối (bản cuối)
Một report lớn (24 MB, 56 đối tượng) và một report thường (16 KB, 41 đối tượng): đổi font, kéo một field, lưu, mở lại: không tiêu đề nào đổi (cả bản cũ lẫn mới, hai report này vốn không bị).

| | font: sửa / lưu lần đầu | kéo: sửa / lưu lần đầu |
|---|---|---|
| Lớn, cũ → mới | 8 → 8 ms / 163 → 211 ms | 1 → 1 ms / 233 → 163 ms |
| Thường, cũ → mới | 32 → 22 ms / 130 → 417 ms | 1 → 2 ms / 91 → 475 ms |

### Các bộ test khác: **bị dừng theo quyết định của người dùng, không phải đạt toàn bộ**
| Bộ | Đã chạy xong | Ghi chú |
|---|---|---|
| `corpus.mjs` | 100/100 đạt | bản còn đoạn trả chiều cao; chưa chạy lại |
| `batch3.mjs` | 90 report, 83 đạt, 7 lỗi | lỗi do đoạn trả chiều cao; bỏ xong chỉ thử lại 1 trong 7 report (đạt), **6 report còn lại và cả bộ chưa chạy lại** |
| `batch4.mjs` | chỉ 2/9 phần: 20/20 đạt | 7 phần bị cắt |
| `page.mjs` | chưa phần nào xong | |
| `ui-*.mjs` | chưa chạy | UI không đổi |
| `headings.mjs` | 120 report: cũ 21 lỗi (20 hỏng tiêu đề), mới 1 lỗi | trước khi bỏ đoạn trả chiều cao; chưa chạy lại |

### Còn lại, chưa sửa
- Một report (`rpt_ds_cls_bs_th.rpt`): sau khi undo xóa field, màn hình đúng nhưng lúc lưu Crystal nới một section từ 332 lên 675 twip và kéo dài đường kẻ trong đó. Bản cũ cũng vậy.
- Khi lưu, Crystal nới section cho vừa viền mới thêm; editor chỉ thấy sau khi mở lại.
- Field vừa thêm: định dạng mặc định Crystal điền lúc lưu, màn hình chưa có.
- Undo thêm đối tượng, chèn ảnh, chuyển section có thể để section cao hơn trước (Crystal tự nới, có sẵn từ bản cũ). Đã thử trả lại chiều cao khi undo nhưng làm report không lưu được sau "undo hết" ("Invalid section height", 7/90 report của `batch3.mjs`), nên đã bỏ.
- Người dùng muốn tiêu đề đi theo field thì phải chọn cả hai (trước đây Crystal tự kéo theo nhưng editor không hiện).

### Đo trước/sau
Bảng dưới đo trên bản **còn** đoạn trả chiều cao section (sau đó đã bỏ); chưa chạy lại trên bản cuối. Đoạn đã bỏ chỉ liên quan chiều cao section, phép so của `headings.mjs` vốn cho qua section cao hơn.
`headings.mjs` trên 120 report (gồm mọi report đã biết bị ảnh hưởng; không phải mẫu ngẫu nhiên):

| | Bản cũ (d58816c) | Bản mới |
|---|---|---|
| Report đạt | 99/120 | 119/120 |
| Report có text/tiêu đề cột bị hỏng | 20 | 0 |

Bản cũ, số report hỏng theo thao tác: font, cỡ chữ, màu, viền, điều kiện 19; vị trí, độ rộng 20; định dạng số/ngày 15; sửa xen kẽ lưu 20; kéo cả field lẫn tiêu đề 6; kéo một field, chuyển section, nhân đôi 1. Thêm, xóa, ảnh, công thức: không thấy text nào hỏng.

Thời gian (4 report lớn, 144–339 đối tượng, bản cũ → mới):

| Thao tác | Cũ | Mới |
|---|---|---|
| Kéo một field | 0–1 ms | 1–3 ms |
| Đổi font mọi field | 7–24 ms | 8–26 ms |
| Lưu lần đầu sau khi sửa field | 0,19–2,5 s | 0,69–3,1 s (thêm 0,5–0,6 s, một lần mỗi report) |
| Các lần lưu sau | 82–152 ms | 154–224 ms |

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
# Tiêu đề cột: thư mục bản sao; RESULTS giữ kết quả từng report để chạy tiếp khi bị ngắt
RESULTS=<thư mục> node test/headings.mjs <thư mục copy> 120 0/4    # đến 3/4
```

### Kết quả lần trước (22/12/2026, d58816c, trước thay đổi về tiêu đề cột)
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
