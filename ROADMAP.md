# Lộ trình Phát triển (Project Roadmap — TAHY MEDIA)

Trạng thái hiện tại: **TAHY MEDIA `v2.5.29`** — macOS Apple Silicon (`arm64`) & Windows (`x64`).

---

## Giai đoạn 1 (`v1.0 – v1.5`): Nền tảng Backup 3-2-1, Multi-Drive & Delog ✅
- [x] Giao diện 4 cột Explorer, Verify **XXHash64** (`verify-ledger.json`), Watch Mode, Prevent Sleep & Auto Sleep/Shutdown.
- [x] Google Drive API v3 (OAuth 2.0 + PKCE + Multi-Account + Resumable Upload + Pause/Resume + Báo cáo PDF/TXT).
- [x] Sony S-Log3 / S-Gamut3.Cine Delog LUT (`.cube`) & xuất Proxy MP4 hàng loạt.

## Giai đoạn 2 (`v1.6 – v1.7`): Tab `GỬI KHÁCH`, Cloud 24/7 & Mobile Remote ✅
- [x] Tab `GỬI KHÁCH` phân loại `EVENT | WEDDING | OTHER`, Footer Profiles động, Custom Logo & xuất mã QR độ phân giải cao.
- [x] Triển khai **Cloudflare Worker (`tahy-album-cloud`) + KV** chạy 24/7 (`https://album.tahymedia.com/<slug>`), Quét khuôn mặt tìm ảnh offline/online, chọn ảnh 1 chạm gửi Telegram.
- [x] **Mobile Remote (`port 3847`)**: Lọc ảnh từ iPhone/iPad với bảo mật PIN/Token và thanh trượt 60fps.

## Giai đoạn 3 (`v1.8 – v2.4`): Tab `LỌC ẢNH` Chuẩn Photo Mechanic & AI Apple Vision ✅
- [x] Tách thành 4 tab độc lập (`COPY | LỌC ẢNH | DRIVE | GỬI KHÁCH`), hỗ trợ lọc ảnh cả trên SSD lẫn Google Drive.
- [x] Trích xuất Embedded JPEG `1616×1080` cho Sony `.ARW`, Retina `<canvas>` Loupe 0ms nháy đen, Full-Res `7008×4672` khi Zoom, Quick-Look phím `Space`.
- [x] AI offline **Apple Vision Native (`tahy-vision-cli`)**: nhận diện khuôn mặt, nhắm mắt, out nét, gom cụm cảnh, đồng bộ màu `.xmp`, hiển thị điểm AF Sony & lọc thiết bị EXIF.

## Giai đoạn 4 (`v2.5.x`): Video Delivery, Dual-Pane Drive & Tái cấu trúc Codebase ✅
- [x] Bổ sung tab **Video Thành Phẩm** (ghi chú timestamp gửi Telegram) & **Source Gốc** (áp LUT S-Log3, chọn tải thư mục không nén ZIP) trên Web Gửi Khách.
- [x] Nâng cấp tab `DRIVE`: giao diện 2 khung `AirExplorerDualPane`, duyệt `Được chia sẻ` / `Đánh dấu sao` đủ 100% phân trang, nén upload không sửa file gốc, hộp thoại xử lý trùng tên & bảng `Hàng đợi` chi tiết.
- [x] Kiểm toán & tối ưu codebase (`v2.5.29`): dọn dead code, gom helper trùng lặp, tạo project skills, code-splitting `React.lazy`, tách `types/` theo domain, gộp template Client Gallery dùng chung & mở rộng bộ Unit Tests.
