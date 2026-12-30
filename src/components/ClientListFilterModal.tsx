import { Check, ClipboardList, Copy, FolderPlus, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { isSidecarFile } from '../lib/sidecar';
import type { FileEntry } from '../types/framebackup';

export interface ClientMatchResult {
  rawCodes: string[];
  matchedFiles: FileEntry[];
  /** File sidecar `.xmp` đi kèm với các file khớp (tự copy kèm khi xuất thư mục riêng). */
  sidecarFiles: FileEntry[];
  missingCodes: string[];
}

function stripKnownExtension(code: string): string {
  return code.replace(/\.(jpg|jpeg|png|webp|heic|heif|tif|tiff|arw|cr2|cr3|nef|raf|dng|rw2|mp4|mov|mxf|mts|avi|mkv|xmp|xml)$/i, '');
}

function stemOfName(name: string): string {
  return name.replace(/\.[^.]+$/, '');
}

/** Tách & so khớp thông minh danh sách mã khách gửi với các file trên Ổ 1. */
export function matchClientCodes(
  inputText: string,
  allFiles: FileEntry[],
  matchTrailingDigits: boolean
): ClientMatchResult {
  const tokens = inputText
    .split(/[,;\n\r\t\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  // Loại bỏ mã trùng (giữ nguyên thứ tự người dùng dán, không phân biệt hoa/thường)
  const seen = new Set<string>();
  const rawCodes: string[] = [];
  for (const t of tokens) {
    const clean = stripKnownExtension(t);
    const key = clean.toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    rawCodes.push(clean);
  }

  const candidates = allFiles.filter((f) => !f.isDirectory && !isSidecarFile(f));
  const xmpByStem = new Map<string, FileEntry>();
  for (const f of allFiles) {
    if (!f.isDirectory && f.extension.toLowerCase() === '.xmp') {
      xmpByStem.set(stemOfName(f.name).toLowerCase(), f);
    }
  }

  const matchedMap = new Map<string, FileEntry>();
  const missingCodes: string[] = [];

  for (const code of rawCodes) {
    const codeLower = code.toLowerCase();
    const isShortDigits = matchTrailingDigits && /^\d{3,6}$/.test(codeLower);
    const codeNum = isShortDigits ? Number(codeLower) : -1;

    // 1. Ưu tiên khớp chính xác stem (hoặc tên đầy đủ)
    let hits = candidates.filter((f) => {
      const stem = stemOfName(f.name).toLowerCase();
      return stem === codeLower || f.name.toLowerCase() === codeLower;
    });

    // 2. Nếu chưa khớp và mã chỉ là chuỗi số ngắn => khớp phần đuôi số của tên file (vd 7565 -> AHT07565)
    if (hits.length === 0 && isShortDigits) {
      hits = candidates.filter((f) => {
        const stem = stemOfName(f.name).toLowerCase();
        if (stem.endsWith(codeLower)) return true;
        const m = /(\d+)$/.exec(stem);
        return Boolean(m && Number(m[1]) === codeNum);
      });
    }

    if (hits.length > 0) {
      for (const h of hits) matchedMap.set(h.fullPath, h);
    } else {
      missingCodes.push(code);
    }
  }

  const matchedFiles = Array.from(matchedMap.values());
  const sidecarMap = new Map<string, FileEntry>();
  for (const f of matchedFiles) {
    const xmp = xmpByStem.get(stemOfName(f.name).toLowerCase());
    if (xmp) sidecarMap.set(xmp.fullPath, xmp);
  }

  return {
    rawCodes,
    matchedFiles,
    sidecarFiles: Array.from(sidecarMap.values()),
    missingCodes,
  };
}

interface ClientListFilterModalProps {
  open: boolean;
  dirPath: string;
  files: FileEntry[];
  onClose: () => void;
  onSelectOnDrive1: (matchedPaths: string[], sidecarPaths: string[], codeCount: number) => void;
  onCopyToFolder: (matchedPaths: string[], sidecarPaths: string[], folderName: string) => void;
}

/** Modal Lọc file theo danh sách tên/mã khách gửi (dán từ Zalo/Excel/tin nhắn). */
export function ClientListFilterModal({
  open,
  dirPath,
  files,
  onClose,
  onSelectOnDrive1,
  onCopyToFolder,
}: ClientListFilterModalProps) {
  const [text, setText] = useState('');
  const [matchTrailingDigits, setMatchTrailingDigits] = useState(true);
  const [copiedMissing, setCopiedMissing] = useState(false);
  const [copyMode, setCopyMode] = useState(false);
  const [targetFolder, setTargetFolder] = useState('03_SELECTS_Khach');

  const result = useMemo(
    () => matchClientCodes(text, files, matchTrailingDigits),
    [text, files, matchTrailingDigits]
  );

  if (!open) return null;

  const handleCopyMissing = async () => {
    if (result.missingCodes.length === 0) return;
    await navigator.clipboard?.writeText(result.missingCodes.join('\n')).catch(() => {});
    setCopiedMissing(true);
    setTimeout(() => setCopiedMissing(false), 1800);
  };

  const matchedPaths = result.matchedFiles.map((f) => f.fullPath);
  const sidecarPaths = result.sidecarFiles.map((f) => f.fullPath);

  return (
    <div
      className="fixed inset-0 z-[115] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl rounded-2xl bg-[#121215] border border-white/[0.08] shadow-2xl shadow-black/85 overflow-hidden flex flex-col max-h-[88vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 bg-[#09090b] border-b border-white/[0.08] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <ClipboardList className="w-4 h-4 text-[#F05A1A] shrink-0" />
            <div className="min-w-0">
              <div className="text-[13.5px] font-bold text-white">Lọc file theo danh sách mã khách gửi</div>
              <div className="text-[11px] text-zinc-400 truncate">Đang quét: {dirPath || '(chưa mở thư mục)'}</div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg bg-[#18181c] hover:bg-white/[0.1] border border-white/[0.08] text-zinc-300"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3 overflow-y-auto">
          <textarea
            autoFocus
            rows={5}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Dán danh sách khách gửi, vd: AHT07565, AHT07568, 7571... (cách nhau bằng dấu phẩy, dấu chấm phẩy, khoảng trắng hoặc xuống dòng)"
            className="w-full rounded-xl bg-[#18181c] border border-white/[0.08] focus:border-orange-500/70 px-3 py-2.5 text-[12px] font-mono text-zinc-100 outline-none resize-y"
          />

          <label className="inline-flex items-center gap-2 text-[11.5px] text-zinc-300 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={matchTrailingDigits}
              onChange={(e) => setMatchTrailingDigits(e.target.checked)}
              className="accent-orange-500 w-3.5 h-3.5"
            />
            <span>Khớp theo số đuôi (vd 7565 → AHT07565)</span>
          </label>

          {/* Kết quả đối chiếu real-time */}
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-xl bg-[#18181c] border border-white/[0.08] px-3 py-2">
              <div className="text-[10.5px] text-zinc-400">Tổng mã nhập</div>
              <div className="text-lg font-extrabold text-zinc-100 tabular-nums">{result.rawCodes.length}</div>
            </div>
            <div className="rounded-xl bg-emerald-950/25 border border-emerald-500/40 px-3 py-2">
              <div className="text-[10.5px] text-emerald-200/80">Khớp file</div>
              <div className="text-lg font-extrabold text-emerald-300 tabular-nums">
                {result.matchedFiles.length}
                {result.sidecarFiles.length > 0 && (
                  <span className="text-[10px] font-semibold text-emerald-200/70 ml-1">+{result.sidecarFiles.length} XMP</span>
                )}
              </div>
            </div>
            <div className="rounded-xl bg-red-950/20 border border-red-500/35 px-3 py-2">
              <div className="text-[10.5px] text-red-200/80">Không tìm thấy</div>
              <div className="text-lg font-extrabold text-red-300 tabular-nums">{result.missingCodes.length}</div>
            </div>
          </div>

          {result.missingCodes.length > 0 && (
            <div className="rounded-xl bg-red-950/20 border border-red-500/35 p-2.5 space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-red-200">
                <span>Danh sách {result.missingCodes.length} mã không tìm thấy:</span>
                <button
                  type="button"
                  onClick={() => void handleCopyMissing()}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-red-500/20 hover:bg-red-500/30 border border-red-400/40 text-red-100 text-[10.5px]"
                >
                  {copiedMissing ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                  {copiedMissing ? 'Đã copy!' : 'Copy danh sách mã thiếu'}
                </button>
              </div>
              <div className="text-[11px] font-mono text-red-200/85 break-words max-h-20 overflow-y-auto">
                {result.missingCodes.join(', ')}
              </div>
            </div>
          )}

          {copyMode && (
            <div className="rounded-xl bg-[#0c1b1e] border border-orange-500/40 p-3 flex items-center gap-2">
              <input
                type="text"
                value={targetFolder}
                onChange={(e) => setTargetFolder(e.target.value.replace(/[<>:"/\\|?*]/g, ''))}
                placeholder="Tên thư mục con (vd: 03_SELECTS_Khach)"
                className="flex-1 h-8 rounded-lg bg-[#081416] border border-[#1e3a40] px-2.5 text-[12px] text-white outline-none"
              />
              <button
                type="button"
                disabled={result.matchedFiles.length === 0 || !targetFolder.trim()}
                onClick={() => {
                  onCopyToFolder(matchedPaths, sidecarPaths, targetFolder.trim());
                  onClose();
                }}
                className="h-8 px-3 rounded-lg bg-[#E84F0E] hover:bg-orange-500 disabled:opacity-40 text-white text-[11.5px] font-bold shrink-0"
              >
                Bắt đầu Copy
              </button>
            </div>
          )}
        </div>

        <div className="px-4 py-3 bg-[#09090b] border-t border-white/[0.08] flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onClose}
            className="h-9 px-3 rounded-lg bg-[#18181c] hover:bg-white/[0.1] border border-white/[0.08] text-zinc-200 text-[12px] font-semibold"
          >
            Đóng
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={result.matchedFiles.length === 0}
              onClick={() => setCopyMode((v) => !v)}
              className="h-9 px-3 inline-flex items-center gap-1.5 rounded-lg bg-[#18181c] hover:bg-white/[0.1] disabled:opacity-40 border border-white/[0.12] text-zinc-100 text-[12px] font-bold transition"
            >
              <FolderPlus className="w-4 h-4 text-orange-400" />
              Copy ra thư mục riêng...
            </button>
            <button
              type="button"
              disabled={result.matchedFiles.length === 0}
              onClick={() => {
                onSelectOnDrive1(matchedPaths, sidecarPaths, result.matchedFiles.length);
                onClose();
              }}
              className="h-9 px-4 inline-flex items-center gap-1.5 rounded-lg bg-[#F05A1A] hover:bg-orange-500 disabled:opacity-40 text-white text-[12px] font-bold shadow-md transition"
            >
              <Check className="w-4 h-4" />
              Chọn {result.matchedFiles.length} file trên Ổ 1
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
