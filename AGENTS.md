# AGENTS.md — TAHY MEDIA

Hướng dẫn chung cho mọi AI coding agent (Antigravity, Claude Code, Codex, Cursor) làm việc trên repo này.
Chi tiết kiến trúc & lệnh build nằm tại [`CLAUDE.md`](./CLAUDE.md).

## Nguyên tắc cốt lõi
1. **An toàn dữ liệu là ưu tiên số 1:** Không ghi lên thẻ nhớ nguồn; không ghi đè file gốc RAW/JPG/S-Log3; xóa trên Google Drive CHỈ dùng `trashed: true`; không thêm nút xóa trên Mobile Remote / Client Gallery; giữ nguyên verify **XXHash64** (ổ cứng) và **MD5** (Google Drive).
2. **Một nguồn sự thật:**
   - Hợp đồng IPC: `electron/shared/types.ts` và `electron/shared/ipcChannels.ts`.
   - Danh sách đuôi file media & sidecar: `electron/shared/mediaExtensions.ts`.
   - Binary & hệ thống tệp (main): `electron/lib/binaries.ts` (`resolveExecutableFfmpeg`, `resolveSipsBin`), `electron/lib/fsUtils.ts`, `electron/lib/concurrency.ts`.
   - Helper dùng chung renderer: `src/lib/driveThumb.ts`, `src/lib/mediaStore.ts`, `src/lib/time.ts`.
3. **Kiểm tra trước khi báo xong:** Chạy `npm run typecheck`, `npm test`, `npm run build` pass (exit code `0`); nếu sửa template HTML/Worker phải chạy `node --check` trên toàn bộ khối `<script>` trích xuất.
4. **An toàn Git & Secret:** Không tự ý `git push`; tuyệt đối không commit hay làm lộ `build/google-oauth-client.json`, `credentials.json`, OAuth token, Cloudflare API token hay Telegram bot token.
