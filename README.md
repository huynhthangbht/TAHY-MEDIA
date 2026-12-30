# TAHY MEDIA — Studio Backup 3-2-1, AI RAW Culling, Multi-Drive & Client Gallery

[![Version v2.5.29](https://img.shields.io/badge/Release-v2.5.29%20(macOS%20arm64%20%2B%20Win)-F05A1A)](#)

Ứng dụng Desktop chuẩn studio chuyên nghiệp (**macOS Apple Silicon `arm64` & Windows x64**, Electron + React + TypeScript + Cloudflare Worker `tahy-album-cloud`), quản lý trọn bộ quy trình sản xuất ảnh & video qua **4 tab chính**:

> **`COPY (Backup 3-2-1 & Delog)` · `LỌC ẢNH (AI RAW Culling)` · `DRIVE (Multi-Drive Transfer)` · `GỬI KHÁCH (Cloud 24/7 & Video)`**

---

## Tính năng Cốt lõi (`v2.5.29`)

1. **Tab `COPY` — Backup 3-2-1 chuẩn studio & Delog S-Log3:**
   - Luồng 4 cột liên thông (`Thẻ nhớ` → `Ổ 1` → `Ổ 2` → `Google Drive`), hỗ trợ nhiều thẻ chạy Song song / Xếp hàng.
   - Verify **XXHash64** từng file (`verify-ledger.json`), Smart Copy (tự bỏ qua file đã chép), ghi tạm nguyên tử `.fbpart`, không bao giờ sửa/xóa thẻ nguồn.
   - Tự động nhận diện clip Sony S-Log3 / S-Gamut3.Cine, áp `.cube` LUT cho thumbnail & xuất hàng loạt Proxy MP4 (`00_DELOG`).
   - Báo cáo `_00_BACKUP_REPORT.pdf` + `.txt` + 2 thumbnail đầu/cuối, Prevent Sleep & Auto Sleep/Shutdown.

2. **Tab `LỌC ẢNH` — AI RAW Culling chuẩn Photo Mechanic:**
   - Trích xuất Embedded JPEG `1616×1080` siêu tốc cho Sony `.ARW` & các định dạng RAW, kết hợp Retina `<canvas>` Loupe 0ms nháy đen & Full-Res `7008×4672` khi Zoom.
   - AI offline 100% qua **Apple Vision Native (`tahy-vision-cli`)** & **MediaPipe**: nhận diện khuôn mặt, nhắm mắt, out nét, nhóm cảnh tương tự, `★ AI chọn / AI đề xuất`, điểm lấy nét AF Sony, lọc EXIF thiết bị, đồng bộ màu `.xmp` Lightroom.
   - Hỗ trợ lọc ảnh trực tiếp từ **SSD cục bộ** hoặc **Google Drive**.

3. **Tab `DRIVE` — Multi-Drive Dual-Pane & Hàng đợi thông minh:**
   - Không giới hạn tài khoản Google Drive (OAuth 2.0 + PKCE), hỗ trợ duyệt `My Drive`, `Được chia sẻ`, `Đánh dấu sao` với phân trang đủ 100% file/thư mục.
   - Giao diện 2 khung `AirExplorerDualPane` (Local ↔ Drive, Drive ↔ Drive), nén ảnh/video trước khi upload không đụng file gốc (`uploadCompressor.ts`), hộp thoại xử lý trùng tên (`conflicts.ts`), bảng `Hàng đợi` tạm dừng/hủy từng file.
   - Báo cáo Telegram chi tiết mọi tác vụ Drive; xóa trên Drive chỉ chuyển vào Thùng rác (`trashed: true`).

4. **Tab `GỬI KHÁCH` — Web Khách Hàng Cloud 24/7 & Video Delivery:**
   - Deploy **Cloudflare Worker (`tahy-album-cloud`) + KV** chạy 24/7 ngay cả khi tắt máy Mac (`https://album.tahymedia.com/<slug>`), kèm Local Tunnel dự phòng cho album SSD.
   - Hỗ trợ **Hình ảnh** (Justified Grid tải sẵn 100%, Full-Size Zoom, Quét khuôn mặt tìm ảnh, Chọn ảnh 1 chạm gửi Telegram, tải gốc) và **Video** (tab `Video Thành Phẩm` ghi chú timestamp + tab `Source Gốc` áp LUT S-Log3 & chọn tải thư mục).
   - Tự động gắn nhận diện thương hiệu (`TAHY MEDIA` / `TAHY WEDDING` / `TAHY STUDIO` / Custom Logo) và xuất ảnh QR Code độ phân giải cao.

5. **Mobile Remote (`port 3847`):**
   - Điều khiển & lọc ảnh trực tiếp trên iPhone/iPad với bảo mật PIN + Token/Cookie, thanh trượt 60fps.

---

## Lệnh phát triển & Kiểm chứng

```bash
npm run dev          # Chạy Vite + Electron dev
npm run typecheck    # Kiểm tra TypeScript (renderer + electron)
npm test             # Chạy bộ unit test (Vitest)
npm run build        # Build production (dist/ + dist-electron/)
npm run dist:mac     # Đóng gói macOS .dmg (arm64)
npm run dist:win     # Đóng gói Windows .exe (x64)
```

Xem thêm: [ARCHITECTURE.md](./ARCHITECTURE.md) · [ROADMAP.md](./ROADMAP.md) · [CLAUDE.md](./CLAUDE.md) · [AGENTS.md](./AGENTS.md).
