---
name: tahy-release-mac
description: Standard verification, build, inline script syntax check, and macOS Apple Silicon DMG packaging & install workflow for TAHY MEDIA. Use when verifying changes or building/installing a new macOS release.
---

# TAHY MEDIA — Verification & macOS Release Workflow

## 1. Standard Verification (Run After Any Code Change)
```bash
cd "/Users/aht/Downloads/TAHY-MEDIA-1.1.0 2"
npm run typecheck && npm test && npm run build
```
- `npm run typecheck`: Checks both Renderer (`tsconfig.json`) and Electron (`tsconfig.electron.json`).
- `npm test`: Runs Vitest suite (including `tests/workerSyntax.test.ts` which validates all inline `<script>` blocks in Cloudflare Worker, Local Client Gallery, and Mobile Remote HTML).
- `npm run build`: Builds Vite renderer (`dist/`) and Electron main (`dist-electron/`).

## 2. Fast macOS Apple Silicon Packaging & Install (DMG)
Use `--dir` + `hdiutil` APFS (avoids slow electron-builder DMG steps) when the user asks to package/install:
```bash
cd "/Users/aht/Downloads/TAHY-MEDIA-1.1.0 2"
VER=$(node -p "require('./package.json').version")
npm run typecheck && npm test && npm run build
npx electron-builder --mac --arm64 --dir --publish never
rm -f "release/TAHY MEDIA-${VER}-arm64.dmg"
hdiutil create -volname "TAHY MEDIA ${VER}" -srcfolder "release/mac-arm64/TAHY MEDIA.app" -ov -format UDZO -fs APFS "release/TAHY MEDIA-${VER}-arm64.dmg"
```
To install directly to `/Applications`:
```bash
osascript -e 'tell application "TAHY MEDIA" to quit' 2>/dev/null || true
sleep 1
rm -rf "/Applications/TAHY MEDIA.app"
cp -R "release/mac-arm64/TAHY MEDIA.app" "/Applications/TAHY MEDIA.app"
```

## 3. Version Sync Checklist (When Bumping Version)
Keep version string synchronized across:
- `package.json` (`version`)
- `src/components/layout/TopStatusBar.tsx`
- `electron/services/cloudWorkerScript.ts` (header, `/health`, footer)
- `electron/services/clientGalleryTemplate.ts` (if hardcoded)
- `electron/services/remoteAdminMobileHtml.ts`

## 4. Notion Release Sync (After Every New Build / Packaging)
Sau mỗi lần đóng gói bản mới thành công, tự động đồng bộ lên trang Notion **TAHY MEDIA — App Hub** (`https://app.notion.com/p/44619e0b3bdf809ab939f51e141e41e4`):
1. **Thêm 1 dòng mới vào bảng `Nhật Ký Phiên Bản`** (`collection://44619e0b-3bdf-80e3-9b5a-000bfe93c1a6`) với các cột:
   - `Version`: phiên bản mới (ví dụ `v2.5.30`)
   - `Ngày`: ngày phát hành
   - `Git Tag`: tên Git tag tương ứng
   - `Thay đổi chính`: tóm tắt các điểm sửa/tính năng mới
   - `Trạng thái`: trạng thái bản phát hành
2. **Cập nhật bảng `Bảng Theo Dõi Lỗi & Ý Tưởng`** (`collection://44619e0b-3bdf-8076-b4c9-000b39c60e85`): chuyển cột `Trạng thái` của các thẻ lỗi / tính năng đã sửa trong bản này sang `✅ Đã xong`.
