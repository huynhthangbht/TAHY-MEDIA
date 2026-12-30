# CLAUDE.md — TAHY MEDIA

## 1. Dự án
- **App:** TAHY MEDIA (`com.tahy.media`, `v2.5.29`) — Desktop Studio Suite: **4 tab chính** `COPY | LỌC ẢNH | DRIVE | GỬI KHÁCH`, kèm Mobile Remote (`port 3847`) & Cloudflare Worker 24/7 (`album.tahymedia.com`).
- **Theme:** Obsidian Black (`#09090b` / `#121215` / `#18181c`) + TAHY Orange (`#F05A1A`) cho Desktop & Mobile Remote; Clean White (`#FFFFFF`) + nút `☀/🌙` cho Web Gửi Khách.
- **Stack:** Electron 33 + React 18 + Vite 6 + TypeScript + Tailwind CSS + Swift Apple Vision (`tahy-vision-cli`) + Cloudflare Workers/KV.
- **Ngôn ngữ giao tiếp:** Tiếng Việt (ngắn gọn, rõ ràng).

## 2. Lệnh kiểm tra & build
```bash
npm run dev          # Vite + Electron dev (scripts/dev.cjs)
npm run typecheck    # tsc --noEmit (renderer + electron)
npm test             # Unit tests (Vitest)
npm run build        # Build renderer + electron
npm run dist:mac     # Đóng gói macOS .dmg arm64 (release/, --publish never)
npm run dist:win     # Đóng gói Windows .exe x64 (release/, --publish never)
```

## 3. Bản đồ kiến trúc (1 nguồn sự thật)
- `electron/shared/`: Hợp đồng & hàm thuần dùng chung main + renderer (`types.ts`, `ipcChannels.ts`, `mediaExtensions.ts`, `format.ts`, `dates.ts`, `paths.ts`, `driveLink.ts`, `slug.ts`, `cloudStorage.ts`, `report.ts`, `constants.ts`).
- `electron/lib/`: `binaries.ts` (`resolveUnpackedBinary`, `resolveExecutableFfmpeg`, `resolveSipsBin`), `abort`, `concurrency`, `errors`, `exec`, `fsUtils`, `hash`, `jobSlot`, `process`, `progress`, `tempFiles`, `thumbnail`.
- `electron/services/`:
  - **Copy & Watch:** `copyPlan`, `copyVerifyService` (XXHash64), `copyEngineService`, `watchService`, `verifyLedger`, `shotDateCache`.
  - **Lọc ảnh & AI:** `cullingService` (`tahy-cull://`, `.ARW` 1616×1080 + Full-Res 7008×4672), `appleVisionService`, `xmpColorSyncService`, `cullAiCacheStore`, `cullSessionStore`, `cullPresetsStore`, `tasteProfileStore`.
  - **Google Drive:** `googleDrive/{storage,auth,picker,folders,retry,upload,uploadCompressor,transfer,conflicts,driveQueueTracker,cullDrive}.ts` (barrel `googleDriveService.ts`).
  - **Gửi Khách & Cloud 24/7 & Remote:** `clientLinksStore`, `footerProfilesStore`, `faceIndexStore`, `cloudflareCloudService`, `cloudWorkerScript`, `workerVideoSection`, `videoProxyService`, `remoteServerService`, `remoteMobileHtml`, `remoteAdminMobileHtml`, `remoteMediaService`, `remoteDriveAlbum`, `scrubSpriteService`.
  - **Khác:** `lutService`, `packagingService`, `proToolsService`, `reportService`, `studioManagerService`, `telegramService`.
- `src/`:
  - `App.tsx`, `workspace/{CardWorkspace,WorkspaceActionBar,driveUploadFlow,workspaceMenus,shared}.ts`.
  - `components/`: `PhotoCullModal` + `cull/*`, `AirExplorerDualPane`, `DriveFolderBrowser`, `DriveQueuePanel`, `DriveConflictModal`, `ClientLinksTab`, `VideoDeliverySection`, `columns/{Card,Drive,GoogleDrive}Column`, `files/*`, `layout/*`.
  - `lib/`: `driveThumb.ts`, `mediaStore.ts`, `time.ts`, `storage.ts`, `cardAnalysis.ts`, `cullAiEngine.ts`, `cullFaceCheck.ts`, `faceScanner.ts`, `uploadPlan.ts`.

## 4. Quy tắc an toàn & Zero-Regression
- **Không** sửa/xóa file trên thẻ nhớ nguồn, không ghi đè file RAW/JPG/S-Log3 gốc.
- **Google Drive:** xóa CHỈ dùng `trashed: true`; không thêm nút xóa trên Mobile Remote/Client Gallery.
- **Tương thích ngược:** giữ nguyên `window.frameBackup`, `google-oauth-token*.json`, `client-links.json`, `footer-profiles.json`, `photographers.json`, các key `localStorage` (`fb_*`, `tahy_*`).
- **Xác minh bắt buộc:** chạy `npm run typecheck`, `npm test`, `npm run build` + `node --check` cho mọi `<script>` nội tuyến khi sửa `cloudWorkerScript.ts` / `remoteMobileHtml.ts` / `remoteAdminMobileHtml.ts`.
- **An toàn Secret:** tuyệt đối không commit hay lộ `build/google-oauth-client.json`, OAuth/Cloudflare/Telegram tokens.
