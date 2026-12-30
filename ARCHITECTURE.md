# Kiến trúc Kỹ thuật (Architecture — TAHY MEDIA v2.5.29)

## 1. Tổng quan Hệ thống

Ứng dụng xây dựng theo mô hình **Electron Multi-Process** (Renderer React/Vite + Main Node.js + Native Helpers `ffmpeg`, `7za`, `sips`, `tahy-vision-cli`) kết hợp **Cloudflare Worker + KV** cho Web Gửi Khách 24/7:

```text
+------------------------------------------------------------------------+
|                Renderer Process (React 18 + Vite + TS)                 |
|  4 Tabs (Code-Split Lazy): COPY • LỌC ẢNH • DRIVE • GỬI KHÁCH          |
+-----------------------------------+------------------------------------+
                                    | IPC (window.frameBackup / Preload)
+-----------------------------------v------------------------------------+
|                      Main Process (Node.js)                            |
|  electron/main.ts • shared/types/* • services/*                        |
+--------+--------------------+--------------------+---------------------+
| Copy   | AI RAW Culling     | Google Drive v3    | Remote & Cloud 24/7 |
| XXHash | rawPreviewService  | OAuth + Pagination | remoteServerService |
| Delog  | appleVisionService | uploadCompressor   | clientGalleryTemplate
| Report | xmpColorSync       | conflicts & queue  | cloudWorkerScript   |
+--------+--------------------+--------------------+---------------------+
```

---

## 2. Các Phân hệ Trọng yếu

### 2.1. Backup 3-2-1 & Delog (`COPY`)
- **Copy & Verify (`copyPlan.ts`, `copyVerifyService.ts`)**: Ghi tạm `.fbpart` nguyên tử, verify **XXHash64** (`xxhash-wasm` + `verify-ledger.json`), hỗ trợ Smart Copy & Watch Mode (`watchService.ts`). Không bao giờ sửa/xóa file trên thẻ nguồn.
- **LUT & Báo cáo (`lutService.ts`, `reportService.ts`, `packagingService.ts`)**: Tự phát hiện Sony S-Log3 qua sidecar XML, áp `.cube` LUT khi xuất proxy & tạo báo cáo PDF/TXT.

### 2.2. AI RAW Culling (`LỌC ẢNH`)
- **Pipeline Ảnh (`rawPreviewService.ts`, `RetinaLoupeCanvas.tsx`)**: Trích xuất đúng Embedded JPEG `1616×1080` từ file `.ARW`/RAW, kết hợp Full-Res decode `7008×4672` khi Zoom và preload toàn thư mục.
- **AI Offline (`appleVisionService.ts`, `cullAiEngine.ts`, `xmpColorSyncService.ts`)**: Chạy `tahy-vision-cli` trên Apple Neural Engine + MediaPipe offline để đánh giá độ nét, nhắm mắt, gom cụm cảnh, đồng bộ màu `.xmp` Lightroom.

### 2.3. Multi-Drive Transfer (`DRIVE`)
- **Google Drive v3 (`electron/services/googleDrive/*`)**: Hỗ trợ không giới hạn tài khoản OAuth 2.0 + PKCE, phân trang đầy đủ (`nextPageToken`), duyệt `My Drive` / `Được chia sẻ` / `Đánh dấu sao`.
- **Nén, Trùng tên & Hàng đợi**: `uploadCompressor.ts` nén ảnh/video ra thư mục tạm trước khi upload (giữ nguyên file gốc); `conflicts.ts` xử lý trùng tên/thư mục; `driveQueueTracker.ts` điều phối pause/resume/cancel từng file; xóa chỉ dùng `trashed: true`.

### 2.4. Web Gửi Khách & Mobile Remote (`GỬI KHÁCH`)
- **Template Dùng Chung (`clientGalleryTemplate.ts`)**: Một nguồn duy nhất sinh HTML/CSS/JS cho cả **Cloudflare Worker (`cloudWorkerScript.ts`)** lẫn **Local Tunnel (`remoteMobileHtml.ts`)**, gồm Photo Grid, Lightbox, Quét khuôn mặt, Video Thành Phẩm & Source Gốc (LUT S-Log3).
- **Mobile Remote (`remoteServerService.ts`, `remoteAdminMobileHtml.ts`)**: HTTP server cổng `3847`, xác thực PIN + Token/Cookie, chống cache iOS trên HTML nhưng cache dài hạn cho ảnh preview.

---

## 3. Quy tắc An toàn & Kiểm chứng

Xem chi tiết tại [`CLAUDE.md`](./CLAUDE.md), [`AGENTS.md`](./AGENTS.md) và 2 project skills trong `.agents/skills/`.
