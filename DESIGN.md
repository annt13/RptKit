# Thiết kế giao diện

Skill evon:ui-ux đọc file này trước khi dựng. Sửa tay được; file trái với code thì code thắng.

## Sản phẩm
- Sản phẩm: plugin Orca để mở và sửa file Crystal Reports `.rpt`
- Người dùng: người bảo trì hàng nghìn report có sẵn, không vẽ report mới từ đầu
- Việc chính: chọn đối tượng trên trang rồi sửa chữ, vị trí, định dạng; thêm field; sửa công thức và bộ lọc
- Nền tảng: máy tính, trong một tab của Orca (có khi hẹp)
- Ưu tiên: nhẹ, nhanh, dễ dùng

## Giao diện
- Bố cục: phương án C, hai cột bên. Trái: Field / Đối tượng / Công thức (232px). Phải: Thuộc tính / Dữ liệu (280px). Giữa là trang
- Thanh công cụ (40px) có hoàn tác, chép/dán, thêm, tìm, xem, sửa nhiều file, phím tắt và sáng/tối; định dạng và căn chỉnh đối tượng đang chọn nằm ở cột Thuộc tính. Tab dưới 768px ẩn chép/dán, vừa chiều rộng và phím tắt. Vẫn không đủ chỗ thì thanh xuống dòng thứ hai, không để nút tràn ra ngoài; ô tìm co giãn trước
- Thanh trạng thái (32px): việc vừa xảy ra và đối tượng đang chọn; bám lưới, khung đối tượng, zoom, đổi chỗ cột nằm ở thanh công cụ trên
- Màu: lấy từ biến `--orca-*`; bảng sáng/tối riêng ở `ui/src/index.css` khi người dùng tự chọn nền
- Phong cách: phẳng, viền mảnh, không đổ bóng trừ lớp nổi. Chữ 12px, ô và nút cao 28px, dòng danh sách cách nhau 4px
- Nút đậm: Xem trước, và Áp dụng / Tạo / Lưu. Áp dụng chỉ hiện khi có thay đổi chưa áp dụng
- Nguy hiểm: nền đỏ nhạt, chữ đỏ. Trạng thái chưa áp dụng: chữ cam `--warning`
- Phần gấp ghi tóm tắt giá trị bên phải tiêu đề, để khỏi phải mở ra xem
- Ô chọn dùng `<select>` gốc của trình duyệt: nhanh, quen bàn phím
- Vùng trang vẽ tay trong `ui/src/core.ts`, không chuyển sang React (kéo thả phải mượt)

## Người dùng dặn
- Cả hai cột bên đều phải đóng/mở được và kéo rộng được

## Màn đã dựng
- Màn sửa report: phương án C; có trạng thái đang mở, lỗi, chưa chọn gì, chọn nhiều, subreport, xem trước, tab hẹp
- Cột Thuộc tính khi chưa chọn gì: lời nhắc, mục gấp "Thiết lập trang" (tiêu đề ghi khổ và hướng), phím tắt. Cảnh báo đối tượng vượt chiều rộng in được nằm trên mục gấp. Chọn text/field: hàng "Xoay chữ" 0° / 90° / 270°
- Tab Dữ liệu, theo thứ tự: Điều kiện lọc, Sắp xếp, Nhóm, Tổng cộng, Running total, Parameter, Nguồn dữ liệu, Subreport
- Thanh công cụ khi xem trước: quay lại, chọn dữ liệu (giả / file XML / kết nối report), số dòng hoặc "Dữ liệu & tham số" (popover), làm mới, lưu PDF
- Sửa nhiều file: hộp thoại phủ editor; chọn thư mục và điều kiện, các thay đổi, Chạy thử, bảng kết quả, Áp dụng, các lần sửa trước (đã đổi gì, dung lượng, khôi phục sau bước xem trước, xóa bản sao lưu có hỏi lại); form khóa khi đang chạy; danh sách dài có lọc và chia trang; file bị khóa có Bỏ khóa kèm cảnh báo
