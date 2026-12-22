# Crystal Report Editor cho Orca

Mở và sửa file `.rpt` ngay trong tab editor của Orca.

**Cần có:** Windows và SAP Crystal Reports runtime for .NET Framework, bản 64-bit (13.0.4000).

## Cài
```
orca plugin dev load E:\Projects\Crystal-Report-Editor\plugin
```
Orca in ra quyền plugin cần và lệnh kèm `--approve`. Đọc rồi chạy lệnh đó.

## Sửa giao diện
Mã nguồn giao diện nằm ở `E:\Projects\Crystal-Report-Editor\ui` (React 19, shadcn/ui, Tailwind 4, Vite), **ngoài** thư mục plugin, vì Orca tính mọi file trong thư mục plugin vào giới hạn 50 MB (riêng `node_modules` đã vượt).
```
cd E:\Projects\Crystal-Report-Editor\ui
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
- `src/backups.mjs`: sao lưu bản trước khi sửa vào `%LOCALAPPDATA%\OrcaCrystalReport\backups`
- `host/RptHost.cs`: gọi Crystal SDK. `host/Data.cs`: lọc, sắp xếp, nhóm, tổng, parameter, schema, subreport. `host/Preview.cs`: xem trước với dữ liệu giả, chạy ở tiến trình riêng. Build lại: `powershell -File host\build.ps1`
- `test/corpus.mjs`: chạy thử trên bản copy của report thật:
  `node test/corpus.mjs ..\Report 200 0/4` (200 file, phần 1 trong 4 phần chạy song song)
- `test/preview.mjs`: thử xem trước hàng loạt, cùng tham số như trên
- `test/ui-basic.mjs`, `test/ui-batch12.mjs`, `test/ui-batch3.mjs`, `test/ui-batch4.mjs`, `test/ui-theme.mjs` (nút sáng/tối), `test/ui-panel.mjs` (hai cột bên): thử giao diện trong Edge headless, cách chạy xem `HANDOFF.md`
- `test/batch3.mjs`: định dạng số/ngày, điều kiện, viền, section, đường kẻ/khung/ảnh, tạo/xóa công thức, cùng tham số như trên
- `test/batch4.mjs`: lọc, sắp xếp, nhóm, tổng, parameter, schema, subreport, cùng tham số như trên

## Hai cột bên
- Cột trái: Field, Đối tượng, Công thức. Cột phải: Thuộc tính, Dữ liệu (thêm Sao lưu khi bấm nút đồng hồ trên thanh công cụ).
- Đóng/mở: nút ở hai đầu thanh công cụ, hoặc Ctrl+Shift+\ (cột Field) và Ctrl+\ (cột Thuộc tính).
- Đổi độ rộng: kéo mép cột; bấm đúp mép để về cỡ gốc; kéo sát vào để đóng. Cột Field từ 200px, cột Thuộc tính từ 264px, tối đa 640px, và trang luôn còn ít nhất 240px.
- Đổi chỗ hai cột: nút mũi tên hai chiều ở thanh trạng thái.
- Lựa chọn được nhớ cho lần mở sau. Tab hẹp dưới 768px thì cột nằm đè lên trang, mỗi lần một cột.

## Tiện ích trên thanh công cụ
- Chép, Dán (vào section đang chọn, không thì về section cũ), Vừa chiều rộng trang, bảng Phím tắt, chuyển sáng/tối (chỉ đổi trong editor, nhớ cho lần sau).

## Tab Dữ liệu
- **Điều kiện lọc**: lọc dòng và lọc nhóm, có kiểm tra cú pháp. Xem trước bỏ qua điều kiện lọc, vì dữ liệu giả không khớp.
- **Sắp xếp**: thêm, bỏ, đổi chiều, đổi thứ tự.
- **Nhóm**: thêm, xóa, đổi field, đổi thứ tự lồng nhau, chiều sắp xếp; nhóm ngày theo tuần, tháng, quý, năm…
- **Tổng cộng**: Sum, Count… ở cuối nhóm hoặc cuối báo cáo, đặt thẳng cột với field chi tiết.
- **Parameter**: tạo, sửa lời nhắc, kiểu, danh sách chọn sẵn; xóa parameter không còn dùng.
- **Nguồn dữ liệu**: xem bảng, đổi file schema XSD/XML cho mọi bảng (cũng là cách nhận cột mới).
- **Subreport**: mở từ danh sách, hoặc bấm đúp vào subreport trên trang; sửa như report thường.

Đổi nhóm, tổng, parameter và schema mất khoảng một giây: host lưu thử rồi mở lại để chắc Crystal giữ được thay đổi, nếu không thì trả report về như cũ và báo lý do.

## Giới hạn do Crystal SDK
- Không xóa được subreport (SDK bị sập); dùng Ẩn thay thế.
- Field có công thức không biên dịch được trên máy này (thiếu field, thiếu UFL barcode) bị khóa, vì Crystal không lưu được thay đổi ở đó.
- Running total, hình, subreport, cross-tab chỉ di chuyển trong section của nó.
- SDK không trả dữ liệu ảnh nhúng: khi sửa chỉ thấy ô giữ chỗ, ảnh thật hiện ở Xem trước. Ảnh vừa chèn trong phiên thì hiện ngay.
- Không đổi tên được công thức (SDK cấm). Tạo công thức mới rồi xóa công thức cũ.
- Chỉ xóa được công thức không còn dùng ở đâu. Công thức đang lỗi cú pháp phải sửa trước khi xóa, vì Crystal xóa chúng không ổn định.
- Màu chữ theo điều kiện chỉ dùng cho field: trên text, Crystal bỏ đi khi lưu.
- Chỉ xóa được section trống, và mỗi vùng phải còn ít nhất một section.
- SDK làm mất tùy chọn in của các section khác sau khi gỡ một section; host áp lại chúng ngay sau đó.
- Không xóa được nhóm, đổi được schema… khi việc đó làm hỏng công thức (ví dụ `Sum({x}, {nhóm})`). Sửa công thức trước.
- Không xóa được nhóm có subreport ở vùng đầu/cuối nhóm (SDK sập khi gỡ subreport).
- Không đổi tên được parameter. Khoảng giá trị chọn sẵn, nhóm theo khoảng tự đặt: chỉ xem, sửa bằng Designer.
- Đổi schema cần file có thật trên máy này và đủ các cột đang dùng. Kết nối SQL/ODBC chỉ xem được: mọi report đã khảo sát đều dùng dataset XML nên phần đó chưa có gì để thử.
- Sắp xếp dòng theo chính field nhóm không hiện trong danh sách và được giữ nguyên: nó không có tác dụng, mà SDK sửa nhầm sang nhóm.
