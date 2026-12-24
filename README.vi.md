# RptKit

[English](README.md)

Sửa file Crystal Reports (`.rpt`) ngay trong Orca, không cần mở Crystal Reports Designer.

RptKit không phải sản phẩm của SAP và không liên kết với SAP. Crystal Reports là nhãn hiệu của SAP.

## Làm được gì

- **Thiết kế trực quan:** kéo thả, đổi cỡ, sửa chữ; thêm text, đường kẻ, khung, hình.
- **Dữ liệu:** công thức, điều kiện lọc, sắp xếp, nhóm, tổng cộng, running total, parameter, subreport, đổi file schema hoặc kết nối SQL/ODBC.
- **Xem trước:** bằng dữ liệu giả, file XML hoặc kết nối của report; lưu ra PDF.
- **Sửa nhiều file:** chạy thử trước, sao lưu từng file, khôi phục được cả lần sửa.
- **MCP server:** cho AI đọc và sửa report trong những thư mục bạn cho phép.

Giao diện có tiếng Việt và tiếng Anh, đổi bằng nút **VI/EN** trên thanh công cụ.

## Yêu cầu

- Windows
- Orca 1.4.248 trở lên
- SAP Crystal Reports runtime for .NET Framework, bản 64-bit (13.0.4000)

Plugin không chứa file thực thi. Lần dùng đầu nó tự biên dịch chương trình host từ `host/*.cs` bằng trình biên dịch C# có sẵn trong Windows, vào `%LOCALAPPDATA%\RptKit`, nên report đầu tiên mở lâu hơn vài giây.

## Cài

```
orca plugin install annt13/RptKit
```

Orca in ra quyền plugin cần và lệnh kèm `--approve`. Đọc rồi chạy lệnh đó, sau đó mở một file `.rpt`.

Plugin chạy mã với quyền tài khoản Windows của bạn. Nên giữ một bản sao của report trước khi thử lần đầu.

## Tài liệu

- [Cách dùng, MCP và các giới hạn](plugin/README.vi.md)
- [Quyết định giao diện](DESIGN.md)

## Phát triển

| Thư mục | Nội dung |
|---|---|
| `ui/` | Mã nguồn giao diện (React, Tailwind, Vite) |
| `plugin/` | Plugin: worker, MCP server, chương trình gọi Crystal SDK (`host/`), test |

```
cd ui
npm install
npm run build
cd ..
powershell -File plugin\host\build.ps1
orca plugin dev load plugin
```

Nhánh `release` và các tag `vX.Y.Z` chứa nội dung `plugin/` kèm file đã build; Orca cài từ đó.

## Giấy phép

[MIT](LICENSE)
