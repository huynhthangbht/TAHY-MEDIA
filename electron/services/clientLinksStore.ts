import { app } from 'electron';
import fs from 'fs';
import path from 'path';
import { randomBytes } from 'crypto';
import type {
  ClientAlbumCategory,
  ClientAlbumLink,
  ClientVideoNote,
  CoverPositionCoords,
  CoverPositionValue,
  CreateClientLinkInput,
  UpdateClientLinkPatch,
} from '../shared/types';

function normalizeCoverPosition(raw: unknown): CoverPositionCoords | undefined {
  if (raw === 'top') return { x: 50, y: 0 };
  if (raw === 'bottom') return { x: 50, y: 100 };
  if (raw === 'center') return { x: 50, y: 50 };
  if (raw && typeof raw === 'object') {
    const obj = raw as { x?: unknown; y?: unknown };
    const nx = Number(obj.x);
    const ny = Number(obj.y);
    if (Number.isFinite(nx) && Number.isFinite(ny)) {
      return {
        x: Math.round(Math.max(0, Math.min(100, nx))),
        y: Math.round(Math.max(0, Math.min(100, ny))),
      };
    }
  }
  return undefined;
}
import { ensureUniqueAlbumSlug, generateAlbumSlug, sanitizeAlbumSlug } from '../shared/slug';
import { detectAlbumCategoryFromName } from './footerProfilesStore';

function normalizeCategory(raw: unknown, fallbackTitle: string): ClientAlbumCategory {
  if (raw === 'event' || raw === 'wedding' || raw === 'other') return raw;
  return detectAlbumCategoryFromName(fallbackTitle);
}

const STORE_FILENAME = 'client-links.json';
let cachedLinks: ClientAlbumLink[] | null = null;

function storeFilePath(): string {
  return path.join(app.getPath('userData'), STORE_FILENAME);
}

function leafName(raw: string): string {
  const s = (raw || '').trim().replace(/[\\/]+$/, '');
  if (!s) return 'Album';
  if (s.includes('›')) return s.split('›').pop()?.trim() || 'Album';
  const parts = s.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || 'Album';
}

function loadStore(): ClientAlbumLink[] {
  if (cachedLinks) return cachedLinks;
  try {
    const file = storeFilePath();
    if (fs.existsSync(file)) {
      const raw = fs.readFileSync(file, 'utf8');
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        let needsPersist = false;
        const usedSlugs = new Set<string>();
        cachedLinks = parsed
          .filter((x): x is ClientAlbumLink => Boolean(x && typeof x === 'object' && typeof (x as ClientAlbumLink).token === 'string'))
          .map((x) => {
            const createdAt = typeof x.createdAt === 'number' ? x.createdAt : Date.now();
            const existingSlug = typeof x.slug === 'string' ? sanitizeAlbumSlug(x.slug) : '';
            let slug = existingSlug;
            if (!slug || usedSlugs.has(slug)) {
              slug = ensureUniqueAlbumSlug(
                existingSlug || generateAlbumSlug(x.title || 'Album', new Date(createdAt)),
                usedSlugs
              );
              needsPersist = true;
            }
            usedSlugs.add(slug);
            return {
              ...x,
              slug,
              category: normalizeCategory(x.category, x.title || ''),
              sourceType: x.sourceType === 'drive' ? 'drive' : 'ssd',
              watermarkEnabled: Boolean(x.watermarkEnabled),
              allowDownload: Boolean(x.allowDownload),
              allowSelection: x.allowSelection !== false,
              notesEnabled: Boolean(x.notesEnabled),
              isActive: x.isActive !== false,
              settingsVersion: typeof x.settingsVersion === 'number' && x.settingsVersion >= 1 ? x.settingsVersion : 1,
              pickedFiles: Array.isArray(x.pickedFiles) ? x.pickedFiles : [],
              notes: x.notes && typeof x.notes === 'object' ? x.notes : {},
              createdAt,
              updatedAt: typeof x.updatedAt === 'number' ? x.updatedAt : Date.now(),
            };
          });
        if (needsPersist) persistStore();
        return cachedLinks;
      }
    }
  } catch {
    // ignore corrupt file
  }
  cachedLinks = [];
  return cachedLinks;
}

function persistStore(): void {
  if (!cachedLinks) return;
  try {
    const file = storeFilePath();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(cachedLinks, null, 2), 'utf8');
  } catch {
    // ignore write errors
  }
}

export function listClientLinks(): ClientAlbumLink[] {
  return [...loadStore()].sort((a, b) => b.createdAt - a.createdAt);
}

export function getClientLink(token: string): ClientAlbumLink | null {
  const clean = (token || '').trim();
  if (!clean) return null;
  return loadStore().find((l) => l.token === clean) ?? null;
}

export function getClientLinkBySlug(slug: string): ClientAlbumLink | null {
  const clean = sanitizeAlbumSlug(slug);
  if (!clean) return null;
  return loadStore().find((l) => (l.slug || '').toLowerCase() === clean) ?? null;
}

export function isClientLinkExpired(_link: ClientAlbumLink): boolean {
  // v1.7.1: Tất cả link album mở vô thời hạn (chủ studio tự gạt Đang mở / Tạm khóa)
  return false;
}

export function createClientLink(input: CreateClientLinkInput): ClientAlbumLink {
  const list = loadStore();
  let token = randomBytes(6).toString('hex');
  while (list.some((l) => l.token === token)) {
    token = randomBytes(6).toString('hex');
  }
  const now = Date.now();
  const sourceType: 'ssd' | 'drive' = input.sourceType === 'drive' ? 'drive' : 'ssd';
  const derivedTitle =
    sourceType === 'drive'
      ? leafName(input.driveFolderPath || 'Album Google Drive')
      : leafName(input.albumDir || 'Album');
  const title = (input.title || '').trim() || derivedTitle;
  const expiresAt = null;
  const cleanPin = (input.pin || '').replace(/\D/g, '').slice(0, 6);
  const existingSlugs = list.map((l) => l.slug || '').filter(Boolean);
  const rawSlug = (input.slug || '').trim()
    ? sanitizeAlbumSlug(input.slug || '')
    : generateAlbumSlug(title, new Date(now));
  const slug = ensureUniqueAlbumSlug(rawSlug || generateAlbumSlug(title, new Date(now)), existingSlugs);

  const created: ClientAlbumLink = {
    token,
    slug,
    title,
    category: normalizeCategory(input.category, title),
    sourceType,
    albumDir: sourceType === 'ssd' ? (input.albumDir || '').trim() : undefined,
    driveAccountId: sourceType === 'drive' ? (input.driveAccountId || 'primary').trim() : undefined,
    driveFolderId: sourceType === 'drive' ? (input.driveFolderId || '').trim() : undefined,
    driveFolderPath: sourceType === 'drive' ? (input.driveFolderPath || '').trim() : undefined,
    coverPhoto: (input.coverPhoto || '').trim() || undefined,
    coverPosition: normalizeCoverPosition(input.coverPosition) || { x: 50, y: 50 },
    customLogo:
      typeof input.customLogo === 'string' && input.customLogo.trim().startsWith('data:image/')
        ? input.customLogo.trim()
        : undefined,
    customLogoTopbar: Boolean(input.customLogoTopbar),
    watermarkEnabled: Boolean(input.watermarkEnabled),
    allowDownload: input.allowDownload !== false,
    allowSelection: Boolean(input.allowSelection),
    notesEnabled: Boolean(input.notesEnabled),
    faceSearchEnabled: input.faceSearchEnabled !== false,
    pin: /^\d{4,6}$/.test(cleanPin) ? cleanPin : undefined,
    pickLimit: typeof input.pickLimit === 'number' && input.pickLimit > 0 ? Math.floor(input.pickLimit) : 0,
    expiresAt,
    isActive: true,
    settingsVersion: 1,
    pickedFiles: [],
    notes: {},
    submittedAt: null,
    clientName: undefined,
    videoDelivery: input.videoDelivery,
    videoNotes: [],
    pickedSourceClips: [],
    createdAt: now,
    updatedAt: now,
  };

  list.unshift(created);
  persistStore();
  return created;
}

export function updateClientLink(token: string, patch: UpdateClientLinkPatch): ClientAlbumLink | null {
  const list = loadStore();
  const item = list.find((l) => l.token === token);
  if (!item) return null;

  let bumpVersion = false;
  if (typeof patch.title === 'string' && patch.title.trim()) {
    item.title = patch.title.trim();
  }
  if (typeof patch.slug === 'string') {
    const cleaned = sanitizeAlbumSlug(patch.slug);
    if (cleaned && cleaned !== item.slug) {
      const otherSlugs = list.filter((l) => l.token !== token).map((l) => l.slug || '').filter(Boolean);
      item.slug = ensureUniqueAlbumSlug(cleaned, otherSlugs);
    }
  }
  if (
    (patch.category === 'event' || patch.category === 'wedding' || patch.category === 'other') &&
    patch.category !== item.category
  ) {
    item.category = patch.category;
    bumpVersion = true;
  }
  if (typeof patch.albumDir === 'string' && patch.albumDir.trim() && patch.albumDir.trim() !== item.albumDir) {
    item.albumDir = patch.albumDir.trim();
    bumpVersion = true;
  }
  if (typeof patch.driveAccountId === 'string' && patch.driveAccountId.trim()) {
    item.driveAccountId = patch.driveAccountId.trim();
  }
  if (typeof patch.driveFolderId === 'string' && patch.driveFolderId.trim() && patch.driveFolderId.trim() !== item.driveFolderId) {
    item.driveFolderId = patch.driveFolderId.trim();
    bumpVersion = true;
  }
  if (typeof patch.driveFolderPath === 'string' && patch.driveFolderPath.trim()) {
    item.driveFolderPath = patch.driveFolderPath.trim();
  }
  if (typeof patch.coverPhoto === 'string') {
    const nextCover = patch.coverPhoto.trim() || undefined;
    if (nextCover !== item.coverPhoto) {
      item.coverPhoto = nextCover;
      bumpVersion = true;
    }
  }
  if (patch.coverPosition !== undefined) {
    const nextPos = normalizeCoverPosition(patch.coverPosition as CoverPositionValue);
    if (nextPos) {
      const prevPos = normalizeCoverPosition(item.coverPosition) || { x: 50, y: 50 };
      if (nextPos.x !== prevPos.x || nextPos.y !== prevPos.y || typeof item.coverPosition === 'string') {
        item.coverPosition = nextPos;
        bumpVersion = true;
      }
    }
  }
  if (typeof patch.customLogo === 'string') {
    const trimmedLogo = patch.customLogo.trim();
    const nextLogo = trimmedLogo.startsWith('data:image/') ? trimmedLogo : undefined;
    if (nextLogo !== item.customLogo) {
      item.customLogo = nextLogo;
      bumpVersion = true;
    }
  }
  if (typeof patch.customLogoTopbar === 'boolean' && patch.customLogoTopbar !== item.customLogoTopbar) {
    item.customLogoTopbar = patch.customLogoTopbar;
    bumpVersion = true;
  }
  if (typeof patch.faceSearchEnabled === 'boolean') {
    item.faceSearchEnabled = patch.faceSearchEnabled;
  }
  if (typeof patch.faceScannedCount === 'number' && patch.faceScannedCount >= 0) {
    item.faceScannedCount = Math.floor(patch.faceScannedCount);
  }
  if (patch.faceScannedAt !== undefined) {
    item.faceScannedAt = patch.faceScannedAt;
  }
  if (typeof patch.watermarkEnabled === 'boolean' && patch.watermarkEnabled !== item.watermarkEnabled) {
    item.watermarkEnabled = patch.watermarkEnabled;
    bumpVersion = true;
  }
  if (typeof patch.allowDownload === 'boolean') {
    item.allowDownload = patch.allowDownload;
  }
  if (typeof patch.allowSelection === 'boolean') {
    item.allowSelection = patch.allowSelection;
  }
  if (typeof patch.notesEnabled === 'boolean') {
    item.notesEnabled = patch.notesEnabled;
  }
  if (typeof patch.isActive === 'boolean') {
    item.isActive = patch.isActive;
  }
  if (patch.pin !== undefined) {
    const cleanPin = (patch.pin || '').replace(/\D/g, '').slice(0, 6);
    item.pin = /^\d{4,6}$/.test(cleanPin) ? cleanPin : undefined;
  }
  if (typeof patch.pickLimit === 'number' && patch.pickLimit >= 0) {
    item.pickLimit = Math.floor(patch.pickLimit);
  }
  if (patch.expiresDays !== undefined) {
    item.expiresAt = null;
  }
  if (patch.videoDelivery !== undefined) {
    item.videoDelivery = patch.videoDelivery;
    bumpVersion = true;
  }

  if (bumpVersion) {
    item.settingsVersion = (item.settingsVersion || 1) + 1;
  }
  item.updatedAt = Date.now();
  persistStore();
  return { ...item };
}

export function deleteClientLink(token: string): boolean {
  const list = loadStore();
  const idx = list.findIndex((l) => l.token === token);
  if (idx < 0) return false;
  list.splice(idx, 1);
  persistStore();
  return true;
}

export function setClientLinkPick(
  token: string,
  fileId: string,
  fileName: string,
  picked: boolean
): { ok: boolean; totalPicked: number; error?: string } {
  const list = loadStore();
  const item = list.find((l) => l.token === token);
  if (!item) return { ok: false, totalPicked: 0, error: 'Link không tồn tại' };

  const existsIdx = item.pickedFiles.findIndex((f) => f.id === fileId);
  if (picked) {
    if (existsIdx < 0) {
      if (item.pickLimit && item.pickLimit > 0 && item.pickedFiles.length >= item.pickLimit) {
        return {
          ok: false,
          totalPicked: item.pickedFiles.length,
          error: `Bạn đã chọn đủ ${item.pickLimit} ảnh trong gói — hãy bỏ bớt 1 tấm nếu muốn đổi sang ảnh khác!`,
        };
      }
      item.pickedFiles.push({ id: fileId, name: fileName });
    }
  } else if (existsIdx >= 0) {
    item.pickedFiles.splice(existsIdx, 1);
  }

  item.updatedAt = Date.now();
  persistStore();
  return { ok: true, totalPicked: item.pickedFiles.length };
}

export function setClientLinkNote(token: string, fileId: string, note: string): boolean {
  const list = loadStore();
  const item = list.find((l) => l.token === token);
  if (!item) return false;
  const clean = (note || '').trim().slice(0, 240);
  if (!item.notes) item.notes = {};
  if (clean) item.notes[fileId] = clean;
  else delete item.notes[fileId];
  item.updatedAt = Date.now();
  persistStore();
  return true;
}

export function markClientLinkSubmitted(token: string, clientName?: string): ClientAlbumLink | null {
  const list = loadStore();
  const item = list.find((l) => l.token === token);
  if (!item) return null;
  item.submittedAt = Date.now();
  if (clientName && clientName.trim()) item.clientName = clientName.trim();
  item.updatedAt = Date.now();
  persistStore();
  return { ...item };
}

/** Đồng bộ ngược danh sách ảnh khách đã chọn / ghi chú / trạng thái gửi từ Cloudflare KV về máy Mac. */
export function mergeClientLinkPicksFromCloud(
  token: string,
  remote: {
    pickedFiles?: Array<{ id: string; name: string }>;
    notes?: Record<string, string>;
    submittedAt?: number | null;
    clientName?: string;
    updatedAt?: number;
  }
): boolean {
  const list = loadStore();
  const item = list.find((l) => l.token === token);
  if (!item) return false;
  const remoteUpdated = typeof remote.updatedAt === 'number' ? remote.updatedAt : 0;
  // Chỉ cập nhật khi remote mới hơn hoặc có thay đổi picks/submittedAt
  const remotePicks = Array.isArray(remote.pickedFiles) ? remote.pickedFiles : [];
  const remoteNotes = remote.notes && typeof remote.notes === 'object' ? remote.notes : {};
  const remoteSubmitted = typeof remote.submittedAt === 'number' && remote.submittedAt > 0 ? remote.submittedAt : null;

  const samePicks =
    remotePicks.length === item.pickedFiles.length &&
    remotePicks.every((p, idx) => item.pickedFiles[idx]?.id === p.id);
  const sameNotes = JSON.stringify(remoteNotes) === JSON.stringify(item.notes || {});
  const sameSub = (remoteSubmitted ?? null) === (item.submittedAt ?? null);

  if (samePicks && sameNotes && sameSub) return false;
  if (remoteUpdated > 0 && item.updatedAt > remoteUpdated && item.pickedFiles.length > 0 && remotePicks.length === 0) {
    return false;
  }

  item.pickedFiles = remotePicks.map((p) => ({ id: String(p.id), name: String(p.name || p.id) }));
  item.notes = { ...remoteNotes };
  if (remoteSubmitted) item.submittedAt = remoteSubmitted;
  if (remote.clientName && remote.clientName.trim()) item.clientName = remote.clientName.trim();
  item.updatedAt = Math.max(Date.now(), remoteUpdated);
  persistStore();
  return true;
}

// ---------------------------------------------------------------------------
// v2.5.0: Lưu ghi chú sửa Video theo timestamp & danh sách Source Gốc khách chọn
// ---------------------------------------------------------------------------

export function addClientVideoNote(
  token: string,
  note: Omit<ClientVideoNote, 'id' | 'createdAt' | 'resolved'>
): ClientVideoNote | null {
  const list = loadStore();
  const item = list.find((l) => l.token === token);
  if (!item) return null;
  if (!Array.isArray(item.videoNotes)) item.videoNotes = [];
  const created: ClientVideoNote = {
    id: randomBytes(5).toString('hex'),
    videoId: String(note.videoId || ''),
    videoTitle: String(note.videoTitle || ''),
    timeSec: Math.max(0, Math.floor(Number(note.timeSec) || 0)),
    timeLabel: String(note.timeLabel || '00:00'),
    text: String(note.text || '').trim().slice(0, 500),
    authorName: note.authorName ? String(note.authorName).trim().slice(0, 80) : undefined,
    resolved: false,
    createdAt: Date.now(),
  };
  item.videoNotes.push(created);
  item.updatedAt = Date.now();
  persistStore();
  return created;
}

export function toggleClientVideoNoteResolved(
  token: string,
  noteId: string,
  resolved: boolean
): ClientVideoNote[] | null {
  const list = loadStore();
  const item = list.find((l) => l.token === token);
  if (!item) return null;
  if (!Array.isArray(item.videoNotes)) item.videoNotes = [];
  const target = item.videoNotes.find((n) => n.id === noteId);
  if (!target) return null;
  target.resolved = Boolean(resolved);
  item.updatedAt = Date.now();
  persistStore();
  return [...item.videoNotes];
}

export function saveClientSourcePicks(
  token: string,
  clips: Array<{ id: string; name: string }>
): boolean {
  const list = loadStore();
  const item = list.find((l) => l.token === token);
  if (!item) return false;
  item.pickedSourceClips = Array.isArray(clips)
    ? clips.map((c) => ({ id: String(c.id), name: String(c.name || c.id) }))
    : [];
  item.updatedAt = Date.now();
  persistStore();
  return true;
}

export function mergeClientVideoDataFromCloud(
  token: string,
  remoteNotes?: ClientVideoNote[] | null,
  remoteSourcePicks?: Array<{ id: string; name: string }> | null
): boolean {
  const list = loadStore();
  const item = list.find((l) => l.token === token);
  if (!item) return false;
  let changed = false;

  if (Array.isArray(remoteNotes)) {
    const existing = Array.isArray(item.videoNotes) ? item.videoNotes : [];
    const byId = new Map<string, ClientVideoNote>();
    for (const n of existing) byId.set(n.id, { ...n });
    for (const rn of remoteNotes) {
      if (!rn || !rn.id) continue;
      const prev = byId.get(rn.id);
      if (!prev) {
        byId.set(rn.id, { ...rn });
        changed = true;
      } else if (Boolean(prev.resolved) !== Boolean(rn.resolved)) {
        // Giữ trạng thái resolved cục bộ nếu studio đã tick xong, chỉ cập nhật khi remote resolved=true
        if (rn.resolved && !prev.resolved) {
          prev.resolved = true;
          changed = true;
        }
      }
    }
    if (changed) {
      item.videoNotes = Array.from(byId.values()).sort((a, b) => a.createdAt - b.createdAt);
    }
  }

  if (Array.isArray(remoteSourcePicks)) {
    const prev = Array.isArray(item.pickedSourceClips) ? item.pickedSourceClips : [];
    const same =
      prev.length === remoteSourcePicks.length &&
      prev.every((p, i) => remoteSourcePicks[i]?.id === p.id);
    if (!same) {
      item.pickedSourceClips = remoteSourcePicks.map((c) => ({
        id: String(c.id),
        name: String(c.name || c.id),
      }));
      changed = true;
    }
  }

  if (changed) {
    item.updatedAt = Date.now();
    persistStore();
  }
  return changed;
}
