---
name: tahy-safety-architecture
description: Safety guardrails, architecture map, and zero-regression rules for TAHY MEDIA (Electron + React + TypeScript + Cloudflare Worker). Use before modifying any code in this repository.
---

# TAHY MEDIA — Safety Guardrails & Architecture Map

## Non-Negotiable Safety Rules (NEVER Violate)
1. **Source Media Protection**: NEVER modify, rename, or delete files on source SD/CFexpress cards or original S-Log3/RAW footage.
2. **Google Drive Trash Only**: Any Drive deletion MUST use soft delete (`trashed: true`), NEVER permanent `files.delete`.
3. **No Delete UI on Remote/Client**: NEVER add file deletion controls to Mobile Remote (`port 3847`) or Client Gallery (`album.tahymedia.com` / Local Tunnel).
4. **No Secret Leaks**: NEVER log, hardcode, or expose Telegram Bot Tokens, Cloudflare API Tokens, OAuth tokens, or `build/google-oauth-client.json` to renderer/client HTML/JS.
5. **Backward Compatibility**: Preserve `window.frameBackup` IPC method signatures, `userData` JSON files (`client-links.json`, `footer-profiles.json`, `photographers.json`, `google-oauth-token*.json`), and `localStorage` keys (`fb_*`, `tahy_*`).
6. **Theme & Brand Rules**:
   - Desktop & Mobile Remote: Obsidian Black (`#09090b` / `#121215` / `#18181c`) + TAHY Orange (`#F05A1A`).
   - Client Gallery: Clean White Light Mode (`#FFFFFF`) default + Light/Dark toggle; brand logo auto-mapped (`EVENT` → `TAHY MEDIA`, `WEDDING` → `TAHY WEDDING`, `OTHER` → `TAHY STUDIO`, or album Custom Logo).

## Architecture Map (v2.5.29)
- **Renderer (`src/`)**:
  - `App.tsx`: 4 tabs (`COPY` | `LỌC ẢNH` | `DRIVE` | `GỬI KHÁCH`).
  - `workspace/CardWorkspace.tsx`: `COPY` tab (XXHash64 3-2-1 backup, Ổ 1/Ổ 2, Delog S-Log3, Smart Copy).
  - `components/PhotoCullModal.tsx` + `components/cull/*`: `LỌC ẢNH` tab (Retina Canvas Loupe, Apple Vision `tahy-vision-cli`, AI Color Sync, Presets, EXIF filter).
  - `components/AirExplorerDualPane.tsx`, `DriveFolderBrowser.tsx`, `DriveQueuePanel.tsx`: `DRIVE` tab (Dual-pane transfer, upload compression, conflict dialog, queue pause/cancel, Shared/Starred).
  - `components/ClientLinksTab.tsx`: `GỬI KHÁCH` tab (Event/Wedding/Other, Cloud 24/7, QR modal, Video & Source Gốc settings).
- **Electron Main (`electron/`)**:
  - `main.ts` & `preload.ts`: IPC bridge (`window.frameBackup`).
  - `shared/types.ts` (barrel) + `shared/types/*`: Shared TypeScript contracts.
  - `services/googleDrive/*`: OAuth, full-pagination listing, resumable transfer, `uploadCompressor.ts`, `conflicts.ts`, `driveQueueTracker.ts`.
  - `services/clientGalleryTemplate.ts`: Single source of truth for Client Gallery HTML/CSS/JS (used by both `cloudWorkerScript.ts` and `remoteMobileHtml.ts`).
  - `services/remoteServerService.ts` + `remoteAdminMobileHtml.ts`: Mobile Remote (`port 3847`) & Local Client Tunnel.
  - `services/rawPreviewService.ts`, `appleVisionService.ts`, `xmpColorSyncService.ts`, `videoProxyService.ts`.
