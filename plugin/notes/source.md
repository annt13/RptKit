# Nguồn dữ liệu: xem trước với dữ liệu thật, kết nối SQL/ODBC

## Tính năng

### Xem trước (thanh công cụ khi đang xem trước)
- Ô **Dữ liệu xem trước**: `Dữ liệu giả` (mặc định, như cũ), `File XML (thật)`, `Kết nối report (thật)` (chỉ khi mọi bảng là SQL/ODBC).
- Nút **Dữ liệu & tham số**: đường dẫn file (hoặc "Chọn file…", tối đa 8 MB), user và mật khẩu từng kết nối, giá trị tham số (gợi ý giá trị mặc định; nhiều giá trị: mỗi dòng một giá trị; khoảng: từ, đến).
- File XML là thứ `DataSet.WriteXml` ghi ra, có hoặc không có schema. Bảng và cột khớp theo tên, gồm cả subreport. Thiếu bảng, thiếu cột đang dùng, sai kiểu: báo bằng tiếng Việt và không in. Cột không dùng tới bị thiếu: để trống và ghi chú.
- Lọc, lọc nhóm, sắp xếp, công thức áp dụng nguyên như report. Không còn dòng nào sau khi lọc: báo rõ.
- Công thức không biên dịch được trên máy này (thiếu UFL…) chỉ được thay bằng tên khi không bộ lọc, nhóm, sắp xếp, tổng hay công thức khác dùng nó, và luôn được liệt kê. Công thức lỗi vì dữ liệu: không in, nêu tên công thức.
- Thanh trạng thái, cột phải và dải ghi chú trên trang nói rõ đang xem dữ liệu nào.

### Tab Dữ liệu → Nguồn dữ liệu
- Mỗi nhóm bảng chung kết nối: kiểu, server/DSN/chuỗi kết nối, provider, database, user.
- **Đổi kết nối / Chuyển sang SQL/ODBC**: ODBC theo tên DSN, ODBC theo chuỗi kết nối (không cần DSN), OLE DB; đăng nhập Windows; đổi cả nhóm hoặc một bảng; tùy chọn kèm subreport. Trong subreport chỉ đổi bảng của subreport đó.
- Trước khi đổi, plugin tự mở kết nối và so tên, kiểu cột. Thiếu bảng hoặc cột thì từ chối kèm danh sách; report không đổi.
- **Về dataset XML**: ô "File schema" như cũ; khi report đang dùng SQL/ODBC, file phải có đủ mọi cột.
- Hoàn tác/làm lại được.

### Riêng tư
- Mật khẩu chỉ nằm trong bộ nhớ (worker và host). Không ghi vào `.rpt`, file, log, dòng lệnh; không trả về giao diện; bị xóa khỏi thông báo lỗi. Khi worker khởi động lại phải nhập lại.
- Chuỗi kết nối chứa `UID=` hoặc `PWD=` bị từ chối vì chuỗi được lưu trong report.
- PDF của bản xem trước nằm trong bộ nhớ, chỉ ghi ra đĩa lúc bấm Lưu PDF. Ảnh trang và file XML tải lên bị xóa ngay sau khi dùng. Đóng xem trước hoặc editor thì host bỏ dữ liệu.
- Bản đang sửa không bao giờ được refresh dữ liệu, nên dữ liệu thật không vào `.rpt`.

## Giới hạn
- Chưa thử với SQL Server: máy này không có. OLE DB được thử qua provider Access (ACE); ODBC qua driver Access.
- "Đăng nhập Windows" và ô Database (với DSN, SQL Server) chưa thử được.
- DSN đã thử bằng một DSN người dùng tạm (đã xóa); bộ test tự động không tạo DSN.
- Bảng là câu lệnh SQL hoặc stored procedure: không đổi kết nối được ở đây.
- Bảng được tìm theo đúng tên bảng trong report; chưa chọn được tên khác hay schema khác.
- OLE DB với file Access có mật khẩu database không đăng nhập được (dùng ODBC).
- DSN không có đăng nhập Windows riêng: cấu hình nằm trong DSN.
- XML không kèm schema không ghi cột trống ở mọi dòng và bảng không có dòng: hãy ghi bằng `XmlWriteMode.WriteSchema`.
- Khi đổi kết nối trong report chính, bảng subreport chỉ đi theo nếu đang dùng đúng cùng kết nối.
- Parameter liên kết subreport do Crystal tự điền.
- Chưa thử trong Orca thật.

## Lỗi và đặc điểm SDK mới gặp
- `SetTableLocation` với túi mới làm được: XML ↔ ODBC (DSN hoặc `Connection String`) ↔ OLE DB; lưu và mở lại vẫn giữ. Mật khẩu đặt qua `ConnectionInfo.Password` không được lưu vào file; user thì có.
- DSN: túi là `DSN` + `UseDSNProperties=false`.
- `RowsetController.CreateCursor(...).RecordCount` trả 0 khi lọc hết, nhưng với report có nhóm thì đếm số nhóm, không phải số dòng. Chỉ dùng để biết "có hay không".
- `ReportDocument.Refresh()` xóa cả giá trị parameter: phải gọi trước khi đặt parameter. Báo cáo lưu kèm dữ liệu (`HasSavedData`) phải refresh, nếu không sẽ in dữ liệu cũ.
- Xuất CSV của Crystal báo "Not enough memory" với một số report (`rpt_ttravien_ngay_2.rpt`, `v_thanhtoanravienngtru_chitiet_nt_.rpt`) dù xuất PDF bình thường. Plugin không dùng CSV; chỉ test dùng.

## API đã kiểm chứng
- `DatabaseController.SetTableLocation(old, new)`; thuộc tính `Database DLL`, `QE_DatabaseType`, `QE_LogonProperties`, `QE_SQLDB`, `SSO Enabled`.
- `SubreportController.GetSubreport(name).DatabaseController`.
- Engine: `Table.SetDataSource(DataTable)`, `Table.ApplyLogOnInfo`, `ParameterFieldDefinition.ApplyCurrentValues`, `IsLinked()`.

## Mã nguồn
`host/Source.cs` (mới), `ui/src/components/RealData.tsx` (mới). Móc nối trong `Data.cs`, `Preview.cs`, `RptHost.cs`, `worker.mjs`, `core.ts`, `report.ts`, `Toolbar.tsx`, `panels/Data.tsx`, `panels/Lists.tsx`, `index.css`. `build.ps1` biên dịch `host/*.cs`.

## Test
```
node test/source.mjs ..\Report 100 0/4        # đến 3/4, chạy song song
node test/ui-source.mjs <copy>/KT_Bangtonghopchungtu.rpt   # cần UI_DEPS
```
`test/data.mjs` và `test/access.ps1` tạo dữ liệu bịa (XML, XSD, Access).

## Kết quả
Máy này, 22/12/2026, tối đa 4 tiến trình nặng cùng lúc.

| Lệnh | Kết quả |
|---|---|
| `source.mjs` 100 report (4 phần) | Không lỗi. 89 in được từ XML (9 bị từ chối vì công thức không chạy với dữ liệu bịa, 1 bị lọc hết, 1 không có bảng); 98 chuyển sang ODBC (1 Access không chứa nổi bảng); 86 giá trị giống hệt nhau giữa XML, ODBC và chuyển về XML |
| `ui-source.mjs` | 31/31 |
| `corpus.mjs` 100 | 100/100 |
| `batch3.mjs` 90 | 90/90 |
| `batch4.mjs` 90 | 90/90, 18 subreport |
| `preview.mjs` 200 (dữ liệu giả) | 197/200; 3 file lỗi y hệt với code trước khi sửa |
| `ui-basic`, `ui-batch12`, `ui-batch3`, `ui-batch4`, `ui-panel`, `ui-theme` | 13, 16, 27, 28, 34, 14 bước, đạt hết |
| `npm run typecheck` | 0 lỗi |

`ui-batch3` cần một ảnh PNG thật làm tham số cuối (ảnh 1×1 tự tạo thì bước chèn ảnh trượt).
