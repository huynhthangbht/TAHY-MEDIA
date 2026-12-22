# Lộ trình Triển khai (Project Roadmap)

Trạng thái hiện tại: **Phiên bản `v1.9.0`** — Windows (`.exe` x64) & macOS Apple Silicon (`.dmg` `arm64`).

---

## Phase 0 – Phase 5: Nền tảng & Phát hành v1.0.5 ✅
- [x] Thiết kế & xây dựng ứng dụng Electron + React + TypeScript + TailwindCSS 4 cột.
- [x] Date Guard (EXIF / Video atom / mtime + Quay xuyên đêm), Copy & Verify XXHash64, Watch Mode, Safe Eject.
- [x] Media Inspector (2 Thumbnail đầu/cuối + Báo cáo), đóng gói `7zip-bin`, Google Drive API v3 Resumable Upload.
- [x] Prevent Sleep + Auto Sleep/Shutdown tùy chỉnh 1–120 phút, bộ icon FrameBackup (FB), GitHub Actions CI.

---

## v1.2 – v1.3: Explorer Navigation, Hiệu năng & Nhiều thẻ ✅
- [x] Ảo hóa danh sách (~60fps), mở thẻ tức thì + đọc ngày chụp ngầm (`shot-date-cache.json`).
- [x] Thanh điều hướng Explorer (Lùi/Tiến/Lên, thanh địa chỉ sổ thư mục con, cây thư mục, menu chuột phải, Ctrl+C/Ctrl+V/F2/F5).
- [x] Sổ verify (`verify-ledger.json`), báo cáo 4 ô PDF + TXT, nhiều tab thẻ chạy song song / xếp hàng.

---

## v1.4.0: Google Picker, Kiểu xem Media, Ổ 2 ➔ Drive & Tối ưu Upload ✅
- [x] Google Drive scope `drive.file` + **Google Picker**, tự nhận thẻ cắm/rút (`driveWatcher.ts`), cảnh báo ổ đám mây ảo.
- [x] 5 kiểu xem (Icons / Tiles / List / Details), thumbnail cache, nhóm & lọc theo máy quay, Preview pane.
- [x] Tối ưu Upload Drive **32/64 MB chunk + 3 luồng song song + cache danh sách thư mục**.
- [x] Upload từ **Ổ 2 ➔ Drive** (cả thư mục hoặc chọn/kéo file lẻ, đồng bộ `Có nén | Không nén`, kèm Báo cáo PDF & 2 Thumbnail), nút F5 cột Drive.
- [x] Bộ Unit Test tự động (Vitest) + Build macOS Apple Silicon (`arm64`).

---

## v1.6.0: Link Drive bất kỳ, Tải không nén & Sao lưu 2 Tài khoản Drive↔Drive ✅
- [x] Phân tích mọi dạng link Google Drive (thư mục, file đơn lẻ, Docs/Sheets/Slides, `?id=...`).
- [x] Tải file/thư mục từ bất kỳ link Google Drive nào về máy **không nén** (hỗ trợ cả HTTP công khai & OAuth + đối chiếu MD5).
- [x] Copy trực tiếp từ link bất kỳ sang Drive của bạn **không tải về ổ cứng** (`files.copy` server-side).
- [x] Hỗ trợ đăng nhập **2 tài khoản Google Drive song song** (`primary` & `secondary`) kèm tùy chọn quyền `drive.file` / `drive`.
- [x] Sao lưu trực tiếp **Drive 1 ↔ Drive 2** không tốn ổ cứng (ưu tiên server-side `files.copy`, tự fallback sang RAM Stream Pipe nếu file chưa share chéo).
- [x] Giao diện `DriveTransferModal` (`⇄ Link / 2 Drive` ở Cột 4) + nút tải nhanh `↓` từng file trên Cột 4.

---

## v1.7.0: Không giới hạn Drive, Share link mở quyền xem, Pause/Resume & Huy hiệu 3-2-1 ✅
- [x] Không giới hạn tài khoản Google Drive (thêm/xóa/đặt tên tự do, lưu token riêng từng tài khoản).
- [x] Share link & bật/tắt quyền xem trực tiếp trong app (`DriveShareModal`: `Ai có liên kết đều xem được`, chia sẻ theo email, thu hồi quyền, tự copy link).
- [x] Pause / Resume & lưu phiên Resumable Upload xuống `userData/drive-upload-sessions.json` (tự khôi phục đúng vị trí byte qua `queryResumableOffset`, giữ phiên tối đa 6 ngày).
- [x] Huy hiệu **"An toàn để format thẻ"** chuẩn 3-2-1 trên Cột 1 (dựa trên `verify-ledger.json`: Ổ 1 XXHash64 + Ổ 2 XXHash64 + Google Drive MD5).

---

## v1.8.0: Lọc ảnh RAW siêu mượt & Xuất .xmp chuẩn Lightroom ✅
- [x] Trích xuất trực tiếp **JPEG preview lớn nhúng sẵn** bên trong file RAW (Sony ARW, Canon CR2/CR3, Nikon NEF, Fujifilm RAF, DNG, ORF, RW2, PEF, SRW) — không giải mã lại cảm biến nên cực nhẹ RAM/CPU.
- [x] Prefetch 2 ảnh kế tiếp & 1 ảnh trước + cache ổ cứng (`userData/cull-previews/`) + giới hạn 40 ảnh trong RAM.
- [x] Giao diện `PhotoCullModal` mở từ nút **`★ Lọc ảnh RAW`** ở **Ổ 1**: phím tắt kiểu Lightroom (`←/→`, `1–5`, `P`, `X`, `U`, `6–9`, `Space` zoom 220% soi nét).
- [x] Tự động đọc & ghi file **`.xmp` sidecar chuẩn Adobe** (giữ nguyên thông số chỉnh màu `crs:*` nếu đã có) để Lightroom nhận sẵn số sao & màu.
- [x] Copy nhanh ảnh đã lọc (+ `.xmp` + `.jpg` cặp đôi) sang thư mục `01_SELECTS`.

---

## v1.9.0: Sony S-Log3 / S-Gamut3.Cine Delog LUT (.cube) & Proxy MP4 ✅
- [x] Chọn file `.cube` bất kỳ (như Sony `SLog3SGamut3.CineToLC-709.cube`) — tự lưu trong `userData/lut-config.json`.
- [x] Tự nhận diện clip Sony S-Log3 / S-Gamut3.Cine qua file XML sidecar (`*M01.XML` / `*.XML`).
- [x] Tự áp bộ lọc `lut3d` lên **thumbnail video & báo cáo Drive** (không đụng chạm file quay gốc).
- [x] Xuất hàng loạt **Proxy MP4 nhẹ (720p / 1080p)** đã delog vào thư mục `00_PROXY` (`LutDelogModal`).
