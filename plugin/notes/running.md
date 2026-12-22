# Running total

Mã: `host/Running.cs` (`partial class Doc`), `ui/src/components/panels/Running.tsx`. Giao diện: nhóm "Running total" ở tab Dữ liệu, ngay dưới "Tổng cộng".

## Làm được
- Liệt kê running total của report chính và subreport, kèm cài đặt.
- Tạo, sửa, xóa (chỉ xóa được khi không còn gì dùng). Hoàn tác, làm lại.
- Phép tính: Sum, Count, DistinctCount, Average, Maximum, Minimum. Sum và Average chỉ cho field số; Max và Min cho số, ngày, giờ, chữ. Running total cũ dùng phép khác (StdDev…) được giữ nguyên.
- Tính: mọi dòng, khi field đổi, khi đổi nhóm, theo công thức. Đặt lại: không bao giờ, khi field đổi, khi đổi nhóm, theo công thức. Công thức được kiểm tra cú pháp và phải cho kết quả đúng/sai.
- Chỉ gửi phần đã đổi, phần còn lại của running total cũ giữ nguyên.
- `{#tên}` hiện trong danh sách Field (kéo thả được) và có nút "Đặt lên trang" (không chọn gì thì đặt vào section Chi tiết nếu section đó cao từ 255 twip, nếu không thì theo cách chọn chỗ chung của editor).
- `Usage()` tính cả field được cộng, field/nhóm/công thức của điều kiện Tính và Đặt lại.

## Giới hạn và từ chối
- **Đặt lên trang là một ô chữ chứa `{#tên}`, không phải field object.** SDK không lưu được field object running total mới bằng bất kỳ cách nào (xem dưới). Hệ quả: đổi được font, màu, căn lề, viền như ô chữ; không có phần định dạng số (Crystal dùng định dạng mặc định, ví dụ Sum ra `1.00`, Count ra `1`). Field `{#…}` đã có sẵn trong report giữ nguyên.
- Ô chữ đó không chuyển section và không nhân đôi được (giữ nguyên lớp bảo vệ cũ). Xóa rồi đặt lại.
- Không đổi tên được: SDK bắt tên cũ và mới phải giống nhau.
- Xóa bị từ chối khi trên report, công thức, điều kiện hay running total khác còn dùng `{#tên}`.
- Xóa nhóm bị từ chối khi có running total tính hoặc đặt lại theo nhóm đó. Đổi field nhóm hay đổi thứ tự nhóm thì running total đi theo nhóm.
- Xóa công thức mà running total đang dùng: từ chối. Sửa công thức đó thành công thức có tổng: từ chối.
- Không chạy running total trên parameter, running total khác, hoặc công thức tính lúc in.

## Lỗi SDK mới gặp (đưa vào HANDOFF.md)
1. **Field object gắn với running total không lưu được.** `ReportObjectController.Add` và `AddByName` chạy xong nhưng `SaveAs` ném "No error."; `ResultFieldController.Add` ném "Catastrophic failure". Kể cả thêm field thứ hai cho running total đã có. Cách thay thế: `TextObject` có `ParagraphFieldElement { DataSource = "{#tên}" }`: lưu, xóa, thêm lại đều được.
2. **Gán công thức điều kiện bằng `string` làm chết tiến trình** (AccessViolationException trong `SaveAs`), cả `Add` lẫn `Modify`. Crystal lại *trả về* chuỗi khi đọc, nên chỉ cần clone một running total có sẵn điều kiện công thức rồi `Modify` phần khác cũng chết. Phải gán `ConditionFormulaClass { Text, Syntax }` (xem `WrapConditions`). `FormulaField` hay `FilterClass` thì lưu ra công thức rỗng.
3. `UseCount` của running total chỉ được đếm lại khi mở file: xóa field xong vẫn báo đang dùng. Vì vậy lúc xóa, host lưu, mở lại rồi mới xem `UseCount`.

## Lỗi có sẵn của plugin, phát hiện khi test (chưa sửa)
- Thêm bất kỳ đối tượng nào (text, field, running total) vào một section đang **cao 0** thì đối tượng cao 0 (`ui/src/core.ts`, hàm `add`: `min(255, chiều cao section)`), lưu được nhưng report **không in được** ("Page header or footer longer than a page"). Chỉ xảy ra khi người dùng tự chọn section cao 0 rồi thêm.
- `Report.close()` gửi `args: {}` thay vì chuỗi, worker báo "[object Object]" is not valid JSON, nên lệnh đóng không tới host (host tự đóng report cũ nhất khi quá 8).

## API đã kiểm chứng (lưu rồi mở lại)
- `DataDefController.RunningTotalFieldController`: `Add(RunningTotalField)`, `Modify(cũ, mới)` (cùng tên), `Remove`.
- `RunningTotalFieldClass`: `Name`, `SummarizedField` (ISCRField), `Operation`, `EvaluateConditionType`/`EvaluateCondition`, `ResetConditionType`/`ResetCondition`.
- Giá trị điều kiện: field là `ISCRField`, nhóm là `Group` trong `data.DataDefinition.Groups`, công thức là `ConditionFormulaClass`.

## Test
```
node test/running.mjs ..\Report 100 0/4        (đến 3/4)
node test/ui-running.mjs <bản copy>\d_donthuocb_duckhang.rpt     (cần UI_DEPS, chạy trong thư mục tạm)
```
`test/running.mjs` tự build `test/running-values.cs`: in report với dữ liệu biết trước (12 dòng), xuất XML rồi so từng dòng với giá trị tính lại, cho 11 loại (gồm đặt lại theo nhóm). Giá trị chưa được kiểm trong subreport.

Kết quả (2026-12-22):
- `running.mjs`: 100/100 report đạt, 0 bỏ qua (3 shard 34+33+33). Sửa thử 72 running total có sẵn (21 có điều kiện công thức được giữ), tạo 264, 22 subreport.
- Giá trị: 53 report đúng cả 11 loại, 0 sai; 35 report không in được trên dữ liệu biết trước (thiếu bộ nhớ, "Error in File…", số dòng in khác dự kiến) nên chưa kiểm; 12 report không có đủ field số + chữ hoặc section Chi tiết.
- In đối chiếu trên 100 report (bản gốc và bản thêm nhóm + 11 running total): cả hai in được 68, cả hai không in được 20, bỏ qua 12, không report nào in được mà thành không.
- `ui-running.mjs`: 25/25.
- Hồi quy: `corpus.mjs` 100/100, `batch3.mjs` 90/90, `batch4.mjs` 90/90; `ui-basic` 13/13, `ui-panel` 34/34, `ui-theme` 14/14, `ui-batch12` 16/16, `ui-batch3` 27/27, `ui-batch4` 28/28. `npm run typecheck` 0 lỗi.
