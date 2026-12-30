/**
 * TAHY MEDIA v2.5.0 — Module CÁCH LY HOÀN TOÀN tạo HTML/CSS/JS cho:
 * 1) 🎬 Video Thành Phẩm (Click-to-Play Facade, YouTube IFrame Player API + Ghi chú sửa theo mốc giây kiểu Frame.io, Drive /preview)
 * 2) 📁 Source Gốc (Lưới xem trước 720p mượt, Lightbox phát trực tiếp + ‹/›, chọn ♥ báo Telegram, tải file gốc & tải tuần tự)
 *
 * QUY TẮC KHÓA CỨNG:
 * - Nếu album KHÔNG có Video Thành Phẩm và KHÔNG có Source Gốc -> trả về chuỗi rỗng hoàn toàn,
 *   KHÔNG thêm 1 dòng CSS/HTML/JS nào vào các album chỉ có Hình ảnh cũ!
 */

export interface VideoDeliveryRenderPayload {
  token: string;
  photoCount: number;
  hasPhotoSource?: boolean;
  enableDeliverables?: boolean;
  enableSource?: boolean;
  deliverables: Array<{
    id: string;
    title: string;
    aspect: 'auto' | '16:9' | '9:16';
    watchType: 'youtube' | 'drive';
    youtubeId?: string;
    driveFileId?: string;
    downloadDriveFileId?: string;
    thumbnailUrl?: string;
  }>;
  allowVideoDownload: boolean;
  allowVideoNotes: boolean;
  sourceDriveFolderId?: string;
  sourceClips: Array<{
    fileId: string;
    name: string;
    sizeBytes: number;
    durationSec?: number;
    thumbnailLink?: string;
    previewFileId?: string;
    previewThumbUrl?: string;
  }>;
  allowSourceDownload: boolean;
  allowSourceSelection: boolean;
}

export interface VideoDeliveryRenderedParts {
  hasAny: boolean;
  css: string;
  heroBtnHtml: string;
  bodyHtml: string;
  script: string;
}

export function buildVideoDeliveryParts(payload: VideoDeliveryRenderPayload): VideoDeliveryRenderedParts {
  const rawDeliverables = Array.isArray(payload.deliverables) ? payload.deliverables : [];
  const rawSourceClips = Array.isArray(payload.sourceClips) ? payload.sourceClips : [];
  const deliverables = payload.enableDeliverables === false ? [] : rawDeliverables;
  const sourceClips = payload.enableSource === false ? [] : rawSourceClips;
  const hasDeliv = deliverables.length > 0;
  const hasSource = sourceClips.length > 0;
  if (!hasDeliv && !hasSource) {
    return { hasAny: false, css: '', heroBtnHtml: '', bodyHtml: '', script: '' };
  }

  const hasPhotos = (payload.photoCount || 0) > 0 || Boolean(payload.hasPhotoSource);
  const hasBothVideoTypes = hasDeliv && hasSource;

  const safeDataJson = JSON.stringify({
    token: payload.token,
    photoCount: payload.photoCount || 0,
    hasPhotos,
    deliverables,
    allowVideoDownload: payload.allowVideoDownload !== false,
    allowVideoNotes: Boolean(payload.allowVideoNotes),
    sourceDriveFolderId: payload.sourceDriveFolderId || '',
    sourceClips,
    allowSourceDownload: payload.allowSourceDownload !== false,
    allowSourceSelection: Boolean(payload.allowSourceSelection),
  }).replace(/</g, '\\u003c');

  const css = `
  /* === v2.5.8 Isolated Video Delivery & Source Grid (thanh tab nằm gọn dưới Hero, KHÔNG sticky đè lên ảnh) === */
  .vd-tabs-wrap{position:relative;z-index:2;background:var(--card);border-bottom:1px solid var(--border);padding:12px 16px;display:flex;justify-content:center;gap:10px;flex-wrap:wrap;}
  .vd-tab{height:38px;padding:0 18px;border-radius:999px;border:1px solid var(--border);background:var(--card);color:var(--text);font-size:13.5px;font-weight:800;cursor:pointer;display:inline-flex;align-items:center;gap:7px;transition:all .15s;}
  .vd-tab.active{background:#F05A1A;border-color:#F05A1A;color:#fff;box-shadow:0 4px 14px rgba(240,90,26,.28);}
  .vd-subtabs{display:flex;justify-content:center;gap:8px;flex-wrap:wrap;padding:16px 18px 0;max-width:1360px;margin:0 auto;}
  .vd-subtab{height:34px;padding:0 15px;border-radius:10px;border:1px solid var(--border);background:var(--card);color:var(--text);font-size:12.5px;font-weight:700;cursor:pointer;display:inline-flex;align-items:center;gap:6px;transition:all .15s;}
  .vd-subtab.active{background:rgba(240,90,26,.14);border-color:#F05A1A;color:#F05A1A;}
  .vd-video-area{display:none;}
  .vd-video-area.show{display:block;}
  body.vd-on-video .hdr-actions,body.vd-on-video .subbar,body.vd-on-video #faceResultBar{display:none!important;}
  .vd-sec{max-width:1360px;margin:0 auto;padding:24px 18px 36px;display:none;}
  .vd-sec.show{display:block;}
  .vd-list{display:flex;flex-direction:column;gap:28px;}
  .vd-card{border-radius:18px;border:1px solid var(--border);background:var(--card);overflow:hidden;box-shadow:0 8px 28px rgba(0,0,0,.06);}
  .vd-head{padding:14px 18px;border-bottom:1px solid var(--border);display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;}
  .vd-title{font-size:16px;font-weight:800;color:var(--text);}
  .vd-stage{position:relative;width:100%;background:#09090b;display:flex;align-items:center;justify-content:center;overflow:hidden;}
  .vd-stage.ratio-16-9{aspect-ratio:16/9;}
  .vd-stage.ratio-9-16{max-width:440px;margin:0 auto;aspect-ratio:9/16;}
  .vd-facade{position:absolute;inset:0;width:100%;height:100%;cursor:pointer;display:flex;align-items:center;justify-content:center;background:#09090b;}
  .vd-facade img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:.86;}
  .vd-play-btn{position:relative;z-index:2;width:72px;height:72px;border-radius:999px;background:#F05A1A;color:#fff;border:3px solid rgba(255,255,255,.85);display:flex;align-items:center;justify-content:center;box-shadow:0 10px 30px rgba(0,0,0,.45);transition:transform .15s;}
  .vd-facade:hover .vd-play-btn{transform:scale(1.08);}
  .vd-iframe-host{position:absolute;inset:0;width:100%;height:100%;}
  .vd-iframe-host iframe{width:100%;height:100%;border:0;display:block;}
  .vd-notes-box{padding:16px 18px;border-top:1px solid var(--border);background:var(--sub);display:flex;flex-direction:column;gap:12px;}
  .vd-note-form{display:flex;gap:8px;flex-wrap:wrap;align-items:center;}
  .vd-time-in{width:76px;height:38px;border-radius:10px;border:1px solid var(--border);background:var(--card);color:#F05A1A;font-family:monospace;font-weight:800;font-size:13px;text-align:center;outline:none;}
  .vd-text-in{flex:1;min-width:180px;height:38px;padding:0 12px;border-radius:10px;border:1px solid var(--border);background:var(--card);color:var(--text);font-size:13px;outline:none;}
  .vd-note-list{display:flex;flex-direction:column;gap:8px;}
  .vd-note-item{display:flex;align-items:flex-start;gap:10px;padding:9px 12px;border-radius:12px;background:var(--card);border:1px solid var(--border);font-size:13px;}
  .vd-ts-badge{padding:3px 9px;border-radius:8px;background:rgba(240,90,26,.14);border:1px solid rgba(240,90,26,.45);color:#F05A1A;font-family:monospace;font-weight:800;font-size:12px;cursor:pointer;flex-shrink:0;}
  .vd-ts-badge:hover{background:#F05A1A;color:#fff;}
  .vd-done-badge{padding:2px 8px;border-radius:999px;background:rgba(16,185,129,.15);border:1px solid rgba(16,185,129,.45);color:#10b981;font-size:11px;font-weight:700;flex-shrink:0;}
  .vd-draft-badge{padding:2px 8px;border-radius:999px;background:rgba(240,90,26,.14);border:1px solid rgba(240,90,26,.4);color:#F05A1A;font-size:11px;font-weight:700;flex-shrink:0;}
  .vd-sent-badge{padding:2px 8px;border-radius:999px;background:rgba(16,185,129,.12);border:1px solid rgba(16,185,129,.35);color:#10b981;font-size:11px;font-weight:700;flex-shrink:0;}
  .vd-mini-act{padding:3px 8px;border-radius:7px;border:1px solid var(--border);background:var(--sub);color:var(--text);font-size:11px;font-weight:700;cursor:pointer;flex-shrink:0;}
  .vd-mini-act:hover{border-color:#F05A1A;color:#F05A1A;}
  .vd-batch-bar{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding-top:4px;}
  /* Source Grid */
  .src-bar{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:16px;}
  .src-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:14px;}
  .src-tile{border-radius:14px;overflow:hidden;border:1px solid var(--border);background:var(--card);display:flex;flex-direction:column;transition:transform .15s,border-color .15s;}
  .src-tile.picked{border-color:#F05A1A;box-shadow:0 0 0 2px rgba(240,90,26,.35);}
  .src-thumb{position:relative;aspect-ratio:16/9;background:#09090b;cursor:pointer;overflow:hidden;display:flex;align-items:center;justify-content:center;}
  .src-thumb img{width:100%;height:100%;object-fit:cover;display:block;}
  .src-play-mini{position:absolute;width:40px;height:40px;border-radius:999px;background:rgba(240,90,26,.9);color:#fff;display:flex;align-items:center;justify-content:center;box-shadow:0 4px 14px rgba(0,0,0,.45);}
  .src-dur{position:absolute;bottom:6px;right:6px;padding:2px 6px;border-radius:6px;background:rgba(0,0,0,.78);color:#fff;font-family:monospace;font-size:11px;font-weight:700;}
  .src-meta{padding:9px 10px;display:flex;align-items:center;justify-content:space-between;gap:6px;}
  .src-name{font-size:12px;font-weight:700;color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
  .src-sub{font-size:10.5px;color:var(--muted);}
  .src-lb{position:fixed;inset:0;z-index:95;background:rgba(0,0,0,.92);display:none;flex-direction:column;}
  .src-lb.show{display:flex;}
  .src-lb-top{padding:12px 16px;display:flex;align-items:center;justify-content:space-between;gap:10px;color:#fff;border-bottom:1px solid rgba(255,255,255,.1);}
  .src-lb-body{position:relative;flex:1;min-height:0;display:flex;align-items:center;justify-content:center;padding:14px;}
  .src-lb-frame{width:100%;height:100%;max-width:1280px;max-height:82vh;border:0;border-radius:12px;background:#000;}
  .src-dl-menu{position:relative;display:inline-block;}
  .src-dl-pop{position:absolute;right:0;top:calc(100% + 6px);width:290px;border-radius:14px;background:var(--card);border:1px solid var(--border);box-shadow:0 14px 36px rgba(0,0,0,.22);padding:8px;display:none;flex-direction:column;gap:6px;z-index:40;}
  .src-dl-pop.show{display:flex;}
  .src-tile.dl-checked{border-color:#F05A1A;box-shadow:0 0 0 2.5px #F05A1A,0 8px 22px rgba(240,90,26,.24);}
  .src-chk{position:absolute;top:8px;left:8px;z-index:5;width:28px;height:28px;border-radius:8px;border:2px solid rgba(255,255,255,.9);background:rgba(17,24,39,.62);backdrop-filter:blur(6px);color:#fff;font-size:14px;font-weight:900;display:none;align-items:center;justify-content:center;cursor:pointer;}
  body.src-dl-mode .src-chk{display:flex;}
  body.src-dl-mode .src-play-mini{opacity:.35;}
  .src-tile.dl-checked .src-chk{background:#F05A1A;border-color:#fb923c;}
  .src-dl-bar{position:fixed;left:50%;bottom:calc(16px + env(safe-area-inset-bottom));transform:translateX(-50%);z-index:46;display:none;align-items:center;gap:8px;flex-wrap:wrap;justify-content:center;padding:10px 14px;border-radius:16px;background:var(--card);border:1.5px solid #F05A1A;box-shadow:0 12px 34px rgba(0,0,0,.35);max-width:95vw;}
  .src-dl-bar.show{display:flex;}
  `;

  const heroBtnHtml = `<button type="button" class="hero-cta" id="btnHeroWatchFilm" style="margin-top:0;background:rgba(240,90,26,.92);border-color:#fb923c;">▶ Xem Video</button>`;

  // v2.5.2: 2 Tầng Tab chuẩn:
  // - Tầng 1 (khi có cả Ảnh + Video): [📷 Hình ảnh | 🎬 Video]
  // - Tầng 2 (bên trong khu vực Video, CHỈ hiện khi bật CẢ 2 Video + Source Gốc): [🎬 Video | 📁 Source Gốc]
  const totalVideoCount = deliverables.length + sourceClips.length;
  const mainTabsHtml = hasPhotos
    ? `<div class="vd-tabs-wrap" id="vdTabsBar">
        <button type="button" class="vd-tab" data-vdmain="photo">📷 Hình ảnh${payload.photoCount > 0 ? ` (${payload.photoCount})` : ''}</button>
        <button type="button" class="vd-tab" data-vdmain="video">🎬 Video${totalVideoCount > 0 ? ` (${totalVideoCount})` : ''}</button>
      </div>`
    : '';

  const subTabsHtml = hasBothVideoTypes
    ? `<div class="vd-subtabs" id="vdSubTabsBar">
        <button type="button" class="vd-subtab" data-vdsub="deliverables">🎬 Video Thành Phẩm (${deliverables.length})</button>
        <button type="button" class="vd-subtab" data-vdsub="source">📁 Source Gốc (${sourceClips.length})</button>
      </div>`
    : '';

  const bodyHtml = `
  ${mainTabsHtml}
  <div class="vd-video-area" id="vdVideoArea">
  ${subTabsHtml}
  ${hasDeliv ? `<section class="vd-sec" id="vdVideoSec"><div class="vd-list" id="vdVideoList"></div></section>` : ''}
  ${
    hasSource
      ? `<section class="vd-sec" id="vdSourceSec">
          <div class="src-bar">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <b style="font-size:15px;">📁 Kho Source Gốc (${sourceClips.length} clip)</b>
              <span id="srcSeqStatus" style="font-size:12px;color:#F05A1A;font-weight:700;"></span>
              <button type="button" class="btn" id="srcSeqStop" style="display:none;height:36px;padding:0 14px;font-size:12.5px;font-weight:700;">⏹ Hủy</button>
            </div>
            <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
              ${
                payload.allowSourceSelection
                  ? `<button type="button" class="btn btn-orange" id="srcSendPicksBtn" style="height:40px;padding:0 16px;font-size:13px;">♥ Gửi clip đã chọn (<span id="srcPickCnt">0</span>)</button>`
                  : ''
              }
              ${
                payload.allowSourceDownload
                  ? `<button type="button" class="btn" id="srcSelectDlModeBtn" style="height:44px;padding:0 16px;font-size:13.5px;font-weight:700;white-space:nowrap;">✓ Chọn tải</button>
                    <div class="src-dl-menu">
                      <button type="button" class="btn btn-orange" id="srcDlAllBtn" style="height:44px;padding:0 20px;font-size:14px;font-weight:800;box-shadow:0 4px 14px rgba(240,90,26,.28);">⬇ Tải tất cả ▾</button>
                      <div class="src-dl-pop" id="srcDlPop">
                        <button type="button" class="btn btn-orange" id="srcDlSeqBtn" style="height:40px;justify-content:flex-start;padding:0 12px;font-size:12.5px;">⚡ Tải tất cả vào thư mục (không nén ZIP)</button>
                        ${
                          payload.sourceDriveFolderId
                            ? `<a class="btn" href="https://drive.google.com/drive/folders/${encodeURIComponent(payload.sourceDriveFolderId)}" target="_blank" rel="noopener noreferrer" style="height:38px;justify-content:flex-start;padding:0 12px;font-size:12px;text-decoration:none;">📁 Mở thư mục gốc Google Drive</a>`
                            : ''
                        }
                      </div>
                    </div>`
                  : ''
              }
            </div>
          </div>
          <div class="src-grid" id="vdSourceGrid"></div>
          ${
            payload.allowSourceDownload
              ? `<div class="src-dl-bar" id="srcDlSelBar">
                  <span id="srcDlSelCount" style="font-size:13px;font-weight:800;color:var(--text);">Đã chọn 0 / ${sourceClips.length} clip</span>
                  <button type="button" class="btn" id="srcDlSelAllBtn" style="height:36px;padding:0 12px;font-size:12.5px;">Chọn tất cả</button>
                  <button type="button" class="btn" id="srcDlSelNoneBtn" style="height:36px;padding:0 12px;font-size:12.5px;">Bỏ chọn</button>
                  <button type="button" class="btn btn-orange" id="srcDlSelRunBtn" disabled style="height:38px;padding:0 16px;font-size:13px;font-weight:800;">↓ Tải đã chọn (0)</button>
                  <button type="button" class="btn" id="srcDlSelExitBtn" style="height:36px;padding:0 12px;font-size:12.5px;">Xong</button>
                </div>`
              : ''
          }
        </section>
        <div class="src-lb" id="srcLightbox">
          <div class="src-lb-top">
            <div style="min-width:0;display:flex;align-items:center;gap:10px;">
              <b id="srcLbTitle" style="font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">--</b>
              <span id="srcLbMeta" style="font-size:12px;color:#a1a1aa;"></span>
            </div>
            <div style="display:flex;align-items:center;gap:8px;">
              ${payload.allowSourceSelection ? `<button type="button" class="btn" id="srcLbPick" style="height:34px;padding:0 12px;font-size:12px;background:#27272a;color:#fff;border-color:rgba(255,255,255,.2);">🤍 Chọn</button>` : ''}
              ${payload.allowSourceDownload ? `<a class="btn btn-orange" id="srcLbDl" href="#" style="height:34px;padding:0 12px;font-size:12px;text-decoration:none;">↓ Tải source này</a>` : ''}
              <button type="button" class="btn" id="srcLbClose" style="height:34px;padding:0 12px;font-size:12px;background:#27272a;color:#fff;border-color:rgba(255,255,255,.2);">✕ Đóng</button>
            </div>
          </div>
          <div class="src-lb-body">
            <button type="button" class="lb-side lb-prev" id="srcLbPrev">‹</button>
            <iframe id="srcLbFrame" class="src-lb-frame" allow="autoplay; fullscreen" allowfullscreen></iframe>
            <button type="button" class="lb-side lb-next" id="srcLbNext">›</button>
          </div>
        </div>`
      : ''
  }
  </div>`;

  const script = `<script>
(function(){
  const VD = ${safeDataJson};
  if (!VD || (!VD.deliverables.length && !VD.sourceClips.length)) return;
  const tok = encodeURIComponent(VD.token);
  const ytPlayers = {};
  let ytApiLoaded = false;
  let ytApiReady = false;
  const ytQueue = [];

  function fmtSec(sec){
    const s = Math.max(0, Math.floor(Number(sec)||0));
    const m = Math.floor(s/60), r = s%60;
    return String(m).padStart(2,'0') + ':' + String(r).padStart(2,'0');
  }
  function parseTimeStr(str){
    const parts = String(str||'0:00').trim().split(':').map(Number);
    if (parts.length === 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) return Math.max(0, parts[0]*60 + parts[1]);
    if (parts.length === 3 && parts.every(Number.isFinite)) return Math.max(0, parts[0]*3600 + parts[1]*60 + parts[2]);
    return Math.max(0, Number(str)||0);
  }
  function fmtBytes(b){
    if (!b || b<=0) return '';
    if (b >= 1073741824) return (b/1073741824).toFixed(2)+' GB';
    return (b/1048576).toFixed(1)+' MB';
  }
  function esc(s){ return String(s||'').replace(/[&<>"]/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])); }

  function ensureYtApi(cb){
    if (ytApiReady && window.YT && window.YT.Player) { cb(); return; }
    ytQueue.push(cb);
    if (!ytApiLoaded) {
      ytApiLoaded = true;
      const prev = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = function(){
        ytApiReady = true;
        if (typeof prev === 'function') prev();
        while (ytQueue.length) { const fn = ytQueue.shift(); try { fn(); } catch(_){} }
      };
      const sc = document.createElement('script');
      sc.src = 'https://www.youtube.com/iframe_api';
      document.head.appendChild(sc);
    }
  }

  // v2.5.1: Main Tab (Video / Hình ảnh) + Smart Sub-Tab (chỉ hiện khi bật cả Video Thành Phẩm & Source Gốc)
  const photoAnchor = document.getElementById('albumAnchor');
  const vdVideoArea = document.getElementById('vdVideoArea');
  const vdVideoSec = document.getElementById('vdVideoSec');
  const vdSourceSec = document.getElementById('vdSourceSec');
  const mainTabBtns = Array.from(document.querySelectorAll('.vd-tab[data-vdmain]'));
  const subTabBtns = Array.from(document.querySelectorAll('.vd-subtab[data-vdsub]'));

  let activeSub = VD.deliverables.length ? 'deliverables' : 'source';
  function setVdSub(sub){
    activeSub = sub;
    subTabBtns.forEach(b => b.classList.toggle('active', b.getAttribute('data-vdsub') === sub));
    if (vdVideoSec) vdVideoSec.classList.toggle('show', sub === 'deliverables');
    if (vdSourceSec) vdSourceSec.classList.toggle('show', sub === 'source');
  }
  function setVdMain(main){
    mainTabBtns.forEach(b => b.classList.toggle('active', b.getAttribute('data-vdmain') === main));
    if (vdVideoArea) vdVideoArea.classList.toggle('show', main === 'video');
    if (photoAnchor) photoAnchor.style.display = (main === 'photo') ? '' : 'none';
    document.body.classList.toggle('vd-on-video', main === 'video');
    if (main === 'video') setVdSub(activeSub);
  }
  mainTabBtns.forEach(b => b.addEventListener('click', () => setVdMain(b.getAttribute('data-vdmain'))));
  subTabBtns.forEach(b => b.addEventListener('click', () => setVdSub(b.getAttribute('data-vdsub'))));
  setVdSub(activeSub);
  setVdMain(VD.hasPhotos ? 'photo' : 'video');

  const heroScroll = document.getElementById('btnHeroScroll');
  if (heroScroll && VD.hasPhotos) {
    heroScroll.addEventListener('click', () => setVdMain('photo'));
  }

  // v2.5.4: Đặt z-index & pointer-events rõ ràng để không bị lớp phủ nào chặn thao tác click
  const heroWatch = document.getElementById('btnHeroWatchFilm');
  if (heroWatch) {
    heroWatch.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      setVdSub(VD.deliverables.length ? 'deliverables' : 'source');
      setVdMain('video');
      const target = document.getElementById('vdTabsBar') || vdVideoArea;
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }

  // === 1) VIDEO THÀNH PHẨM + GOM GHI CHÚ SỬA GỬI 1 LẦN (v2.5.5) ===
  let allNotes = [];
  const draftNotesByVid = {};
  function draftStorageKey(vidId){ return 'tahy_vnotes_draft_' + VD.token + '_' + vidId; }
  function loadDraftsFor(vidId){
    try {
      const raw = localStorage.getItem(draftStorageKey(vidId));
      const parsed = raw ? JSON.parse(raw) : [];
      draftNotesByVid[vidId] = Array.isArray(parsed) ? parsed : [];
    } catch(_) { draftNotesByVid[vidId] = []; }
  }
  function saveDraftsFor(vidId){
    try { localStorage.setItem(draftStorageKey(vidId), JSON.stringify(draftNotesByVid[vidId] || [])); } catch(_){}
  }
  async function loadVideoNotes(){
    try {
      const r = await fetch('/api/client/' + tok + '/video-notes');
      if (r.ok) {
        const d = await r.json();
        if (Array.isArray(d.notes)) { allNotes = d.notes; renderAllNoteLists(); }
      }
    } catch(_){}
  }

  function renderNoteListFor(vidId){
    const box = document.getElementById('vdNotes_' + vidId);
    const batchBar = document.getElementById('vdBatchBar_' + vidId);
    const batchBtn = document.getElementById('vdSendBatch_' + vidId);
    const drafts = (draftNotesByVid[vidId] || []).slice().sort((a,b) => (a.timeSec||0) - (b.timeSec||0));
    const sent = allNotes.filter(n => n.videoId === vidId).sort((a,b) => (a.timeSec||0) - (b.timeSec||0));

    if (batchBar && batchBtn) {
      batchBar.style.display = drafts.length > 0 ? 'flex' : 'none';
      batchBtn.textContent = '📨 Gửi toàn bộ ghi chú chỉnh sửa (' + drafts.length + ')';
    }
    if (!box) return;
    if (!drafts.length && !sent.length) {
      box.innerHTML = '<div style="font-size:12px;color:var(--muted);">Chưa có ghi chú chỉnh sửa nào cho video này. Bạn có thể thêm nhiều mốc rồi bấm gửi 1 lần.</div>';
      return;
    }

    const draftHtml = drafts.map(n =>
      '<div class="vd-note-item" style="border-color:rgba(240,90,26,.4);">' +
        '<button type="button" class="vd-ts-badge" data-seek-vid="' + esc(vidId) + '" data-seek-sec="' + Number(n.timeSec||0) + '">' + esc(n.timeLabel || fmtSec(n.timeSec)) + '</button>' +
        '<div style="flex:1;min-width:0;line-height:1.45;">' + esc(n.text) + '</div>' +
        '<span class="vd-draft-badge">Chưa gửi</span>' +
        '<button type="button" class="vd-mini-act" data-edit-draft="' + esc(n.id) + '" data-vid="' + esc(vidId) + '">Sửa</button>' +
        '<button type="button" class="vd-mini-act" data-del-draft="' + esc(n.id) + '" data-vid="' + esc(vidId) + '">Xóa</button>' +
      '</div>'
    ).join('');

    const sentHtml = sent.map(n =>
      '<div class="vd-note-item">' +
        '<button type="button" class="vd-ts-badge" data-seek-vid="' + esc(vidId) + '" data-seek-sec="' + Number(n.timeSec||0) + '">' + esc(n.timeLabel || fmtSec(n.timeSec)) + '</button>' +
        '<div style="flex:1;min-width:0;line-height:1.45;">' + esc(n.text) + '</div>' +
        (n.resolved ? '<span class="vd-done-badge">✓ Đã sửa</span>' : '<span class="vd-sent-badge">✓ Đã gửi Studio</span>') +
      '</div>'
    ).join('');

    box.innerHTML = draftHtml + sentHtml;

    box.querySelectorAll('[data-seek-vid]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-seek-vid');
        const sec = Number(btn.getAttribute('data-seek-sec')||0);
        const pl = ytPlayers[id];
        if (pl && typeof pl.seekTo === 'function') {
          pl.seekTo(sec, true);
          pl.playVideo();
        }
      });
    });
    box.querySelectorAll('[data-del-draft]').forEach(btn => {
      btn.addEventListener('click', () => {
        const did = btn.getAttribute('data-del-draft');
        const vId = btn.getAttribute('data-vid');
        draftNotesByVid[vId] = (draftNotesByVid[vId] || []).filter(x => x.id !== did);
        saveDraftsFor(vId);
        renderNoteListFor(vId);
      });
    });
    box.querySelectorAll('[data-edit-draft]').forEach(btn => {
      btn.addEventListener('click', () => {
        const did = btn.getAttribute('data-edit-draft');
        const vId = btn.getAttribute('data-vid');
        const target = (draftNotesByVid[vId] || []).find(x => x.id === did);
        if (!target) return;
        const tsEl = document.getElementById('vdTsIn_' + vId);
        const txtEl = document.getElementById('vdTxtIn_' + vId);
        if (tsEl) tsEl.value = target.timeLabel || fmtSec(target.timeSec);
        if (txtEl) { txtEl.value = target.text; txtEl.focus(); }
        draftNotesByVid[vId] = (draftNotesByVid[vId] || []).filter(x => x.id !== did);
        saveDraftsFor(vId);
        renderNoteListFor(vId);
      });
    });
  }
  function renderAllNoteLists(){
    VD.deliverables.forEach(v => renderNoteListFor(v.id));
  }

  const videoListEl = document.getElementById('vdVideoList');
  if (videoListEl && VD.deliverables.length) {
    videoListEl.innerHTML = VD.deliverables.map(v => {
      const ratioCls = v.aspect === '9:16' ? 'ratio-9-16' : 'ratio-16-9';
      const thumb = v.thumbnailUrl || (v.youtubeId ? ('https://i.ytimg.com/vi/' + encodeURIComponent(v.youtubeId) + '/hqdefault.jpg') : (v.driveFileId ? ('https://drive.google.com/thumbnail?id=' + encodeURIComponent(v.driveFileId) + '&sz=w1200') : ''));
      const dlFileId = v.downloadDriveFileId || (v.watchType === 'drive' ? v.driveFileId : '');
      const dlHtml = (VD.allowVideoDownload && dlFileId)
        ? '<a class="btn btn-orange" href="/api/client/' + tok + '/drive-file/' + encodeURIComponent(dlFileId) + '?download=1" style="height:36px;padding:0 14px;font-size:12.5px;text-decoration:none;">⬇ Tải video gốc</a>'
        : '';
      const notesHtml = VD.allowVideoNotes
        ? '<div class="vd-notes-box">' +
            '<div class="vd-note-form">' +
              (v.watchType === 'youtube'
                ? '<button type="button" class="btn" id="vdCapBtn_' + esc(v.id) + '" style="height:38px;padding:0 12px;font-size:12px;font-weight:700;">💬 Chấm mốc <span id="vdCurTs_' + esc(v.id) + '">00:00</span></button>'
                : '') +
              '<input type="text" class="vd-time-in" id="vdTsIn_' + esc(v.id) + '" value="00:00" placeholder="01:24" title="Mốc thời gian (MM:SS)" />' +
              '<input type="text" class="vd-text-in" id="vdTxtIn_' + esc(v.id) + '" maxlength="300" placeholder="Nhập nội dung cần chỉnh sửa tại mốc giây này..." />' +
              '<button type="button" class="btn" id="vdAddDraft_' + esc(v.id) + '" style="height:38px;padding:0 14px;font-size:12.5px;font-weight:700;">+ Thêm ghi chú</button>' +
            '</div>' +
            '<div class="vd-note-list" id="vdNotes_' + esc(v.id) + '"></div>' +
            '<div class="vd-batch-bar" id="vdBatchBar_' + esc(v.id) + '" style="display:none;">' +
              '<span id="vdBatchMsg_' + esc(v.id) + '" style="font-size:12px;color:var(--muted);">Gom nhiều mốc rồi bấm gửi 1 lần về Studio</span>' +
              '<button type="button" class="btn btn-orange" id="vdSendBatch_' + esc(v.id) + '" style="height:40px;padding:0 18px;font-size:13px;font-weight:800;">📨 Gửi toàn bộ ghi chú chỉnh sửa (0)</button>' +
            '</div>' +
          '</div>'
        : '';
      return '<div class="vd-card">' +
        '<div class="vd-head"><div class="vd-title">🎬 ' + esc(v.title || 'Video Thành Phẩm') + '</div>' + dlHtml + '</div>' +
        '<div class="vd-stage ' + ratioCls + '">' +
          '<div class="vd-facade" id="vdFacade_' + esc(v.id) + '">' +
            (thumb ? '<img src="' + esc(thumb) + '" alt="' + esc(v.title) + '" />' : '') +
            '<div class="vd-play-btn"><svg viewBox="0 0 24 24" width="30" height="30" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg></div>' +
          '</div>' +
          '<div class="vd-iframe-host" id="vdHost_' + esc(v.id) + '" style="display:none;"></div>' +
        '</div>' +
        notesHtml +
      '</div>';
    }).join('');

    VD.deliverables.forEach(v => {
      const facade = document.getElementById('vdFacade_' + v.id);
      const host = document.getElementById('vdHost_' + v.id);
      if (facade && host) {
        facade.addEventListener('click', () => {
          facade.style.display = 'none';
          host.style.display = 'block';
          if (v.watchType === 'youtube' && v.youtubeId) {
            const inner = document.createElement('div');
            inner.id = 'ytPlayer_' + v.id;
            inner.style.width = '100%';
            inner.style.height = '100%';
            host.appendChild(inner);
            ensureYtApi(() => {
              const pl = new window.YT.Player(inner.id, {
                host: 'https://www.youtube-nocookie.com',
                videoId: v.youtubeId,
                playerVars: { autoplay: 1, rel: 0, modestbranding: 1, playsinline: 1 },
                events: {
                  onReady: () => {
                    ytPlayers[v.id] = pl;
                    setInterval(() => {
                      try {
                        const t = pl.getCurrentTime ? pl.getCurrentTime() : 0;
                        const lbl = document.getElementById('vdCurTs_' + v.id);
                        if (lbl) lbl.textContent = fmtSec(t);
                      } catch(_){}
                    }, 500);
                  }
                }
              });
            });
          } else if (v.driveFileId) {
            host.innerHTML = '<iframe src="https://drive.google.com/file/d/' + encodeURIComponent(v.driveFileId) + '/preview" allow="autoplay; fullscreen" allowfullscreen></iframe>';
          }
        });
      }

      const capBtn = document.getElementById('vdCapBtn_' + v.id);
      const tsIn = document.getElementById('vdTsIn_' + v.id);
      const txtIn = document.getElementById('vdTxtIn_' + v.id);
      const addDraftBtn = document.getElementById('vdAddDraft_' + v.id);
      const sendBatchBtn = document.getElementById('vdSendBatch_' + v.id);
      loadDraftsFor(v.id);

      if (capBtn && tsIn && txtIn) {
        capBtn.addEventListener('click', () => {
          const pl = ytPlayers[v.id];
          if (pl && typeof pl.getCurrentTime === 'function') {
            try { pl.pauseVideo(); } catch(_){}
            tsIn.value = fmtSec(pl.getCurrentTime());
          }
          txtIn.focus();
        });
      }

      if (addDraftBtn && tsIn && txtIn) {
        const addDraft = () => {
          const text = txtIn.value.trim();
          if (!text) { txtIn.focus(); return; }
          const timeSec = parseTimeStr(tsIn.value);
          const timeLabel = fmtSec(timeSec);
          if (!Array.isArray(draftNotesByVid[v.id])) draftNotesByVid[v.id] = [];
          draftNotesByVid[v.id].push({
            id: 'dr_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6),
            timeSec,
            timeLabel,
            text,
          });
          saveDraftsFor(v.id);
          txtIn.value = '';
          renderNoteListFor(v.id);
        };
        addDraftBtn.addEventListener('click', addDraft);
        txtIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') addDraft(); });
      }

      if (sendBatchBtn) {
        sendBatchBtn.addEventListener('click', async () => {
          const drafts = (draftNotesByVid[v.id] || []).slice().sort((a,b) => (a.timeSec||0) - (b.timeSec||0));
          if (!drafts.length) return;
          sendBatchBtn.disabled = true;
          try {
            const r = await fetch('/api/client/' + tok + '/video-notes-batch', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                videoId: v.id,
                videoTitle: v.title || 'Video',
                notes: drafts.map(d => ({ timeSec: d.timeSec, timeLabel: d.timeLabel, text: d.text })),
              }),
            });
            if (r.ok) {
              const d = await r.json();
              if (Array.isArray(d.notes)) allNotes = d.notes;
              draftNotesByVid[v.id] = [];
              saveDraftsFor(v.id);
              renderNoteListFor(v.id);
              if (typeof window.toast === 'function') {
                window.toast('✓ Đã gửi ' + drafts.length + ' ghi chú chỉnh sửa đến TAHY MEDIA!');
              }
            }
          } finally {
            sendBatchBtn.disabled = false;
          }
        });
      }
    });
    renderAllNoteLists();
    loadVideoNotes();
  }

  // === 2) KHO SOURCE GỐC (LƯỚI 720P + LIGHTBOX + CHỌN + TẢI TUẦN TỰ) ===
  const srcGridEl = document.getElementById('vdSourceGrid');
  const pickedClips = new Set();
  const dlSelectedClipIds = new Set();
  let srcDlSelectMode = false;
  let curLbIdx = -1;
  let seqCancel = false;

  function updatePickBadge(){
    const el = document.getElementById('srcPickCnt');
    if (el) el.textContent = String(pickedClips.size);
  }

  function updateSrcDlSelBar(){
    const bar = document.getElementById('srcDlSelBar');
    const cntEl = document.getElementById('srcDlSelCount');
    const runBtn = document.getElementById('srcDlSelRunBtn');
    const modeBtn = document.getElementById('srcSelectDlModeBtn');
    document.body.classList.toggle('src-dl-mode', srcDlSelectMode);
    if (modeBtn) {
      modeBtn.classList.toggle('btn-orange', srcDlSelectMode);
      modeBtn.textContent = srcDlSelectMode ? '✕ Hủy chọn tải' : '✓ Chọn tải';
    }
    if (bar) bar.classList.toggle('show', srcDlSelectMode);
    const n = dlSelectedClipIds.size;
    let totalBytes = 0;
    VD.sourceClips.forEach(c => { if (dlSelectedClipIds.has(c.fileId)) totalBytes += (c.sizeBytes || 0); });
    if (cntEl) {
      cntEl.textContent = 'Đã chọn ' + n + ' / ' + VD.sourceClips.length + ' clip' + (totalBytes > 0 ? (' · ' + fmtBytes(totalBytes)) : '');
    }
    if (runBtn) {
      runBtn.disabled = n === 0;
      runBtn.style.opacity = n === 0 ? '0.45' : '1';
      runBtn.textContent = '↓ Tải đã chọn (' + n + ')';
    }
  }

  function renderSourceGrid(){
    if (!srcGridEl) return;
    srcGridEl.innerHTML = VD.sourceClips.map((c, idx) => {
      const thumb = c.previewThumbUrl || (c.previewFileId ? ('https://drive.google.com/thumbnail?id=' + encodeURIComponent(c.previewFileId) + '&sz=w600') : (c.thumbnailLink || ('https://drive.google.com/thumbnail?id=' + encodeURIComponent(c.fileId) + '&sz=w600')));
      const isPicked = pickedClips.has(c.name);
      const isDlChecked = srcDlSelectMode && dlSelectedClipIds.has(c.fileId);
      return '<div class="src-tile ' + (isPicked ? 'picked ' : '') + (isDlChecked ? 'dl-checked' : '') + '" data-tile-idx="' + idx + '">' +
        '<div class="src-thumb" data-open-clip="' + idx + '">' +
          '<button type="button" class="src-chk" data-chk-id="' + esc(c.fileId) + '">' + (isDlChecked ? '✓' : '') + '</button>' +
          '<img src="' + esc(thumb) + '" alt="' + esc(c.name) + '" loading="lazy" />' +
          '<div class="src-play-mini"><svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg></div>' +
          (c.durationSec ? '<span class="src-dur">' + fmtSec(c.durationSec) + '</span>' : '') +
        '</div>' +
        '<div class="src-meta">' +
          '<div style="min-width:0;flex:1;"><div class="src-name" title="' + esc(c.name) + '">' + esc(c.name) + '</div><div class="src-sub">' + fmtBytes(c.sizeBytes) + (c.previewFileId ? ' · 720p' : '') + '</div></div>' +
          '<div style="display:flex;gap:4px;flex-shrink:0;">' +
            (VD.allowSourceSelection ? '<button type="button" class="btn" data-pick-clip="' + esc(c.name) + '" style="height:30px;padding:0 8px;font-size:12px;">' + (isPicked ? '❤️' : '🤍') + '</button>' : '') +
            (VD.allowSourceDownload ? '<a class="btn" href="/api/client/' + tok + '/drive-file/' + encodeURIComponent(c.fileId) + '?download=1" style="height:30px;padding:0 8px;font-size:12px;text-decoration:none;" title="Tải source gốc">⬇</a>' : '') +
          '</div>' +
        '</div>' +
      '</div>';
    }).join('');

    const toggleDlClip = (fileId) => {
      if (dlSelectedClipIds.has(fileId)) dlSelectedClipIds.delete(fileId);
      else dlSelectedClipIds.add(fileId);
      updateSrcDlSelBar();
      renderSourceGrid();
    };

    srcGridEl.querySelectorAll('[data-chk-id]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleDlClip(btn.getAttribute('data-chk-id'));
      });
    });
    srcGridEl.querySelectorAll('[data-open-clip]').forEach(el => {
      el.addEventListener('click', () => {
        const idx = Number(el.getAttribute('data-open-clip'));
        if (srcDlSelectMode) {
          const clip = VD.sourceClips[idx];
          if (clip) toggleDlClip(clip.fileId);
          return;
        }
        openSourceLightbox(idx);
      });
    });
    srcGridEl.querySelectorAll('[data-pick-clip]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const nm = btn.getAttribute('data-pick-clip');
        if (pickedClips.has(nm)) pickedClips.delete(nm); else pickedClips.add(nm);
        updatePickBadge();
        renderSourceGrid();
      });
    });
  }

  function openSourceLightbox(idx){
    if (idx < 0 || idx >= VD.sourceClips.length) return;
    curLbIdx = idx;
    const c = VD.sourceClips[idx];
    const lb = document.getElementById('srcLightbox');
    const fr = document.getElementById('srcLbFrame');
    const ti = document.getElementById('srcLbTitle');
    const mt = document.getElementById('srcLbMeta');
    const dl = document.getElementById('srcLbDl');
    const pk = document.getElementById('srcLbPick');
    if (!lb || !fr) return;
    const playId = c.previewFileId || c.fileId;
    fr.src = 'https://drive.google.com/file/d/' + encodeURIComponent(playId) + '/preview';
    if (ti) ti.textContent = c.name;
    if (mt) mt.textContent = (idx + 1) + '/' + VD.sourceClips.length + (c.sizeBytes ? ' · ' + fmtBytes(c.sizeBytes) : '');
    if (dl) dl.href = '/api/client/' + tok + '/drive-file/' + encodeURIComponent(c.fileId) + '?download=1';
    if (pk) pk.textContent = pickedClips.has(c.name) ? '❤️ Đã chọn' : '🤍 Chọn';
    lb.classList.add('show');
  }

  function closeSourceLightbox(){
    const lb = document.getElementById('srcLightbox');
    const fr = document.getElementById('srcLbFrame');
    if (lb) lb.classList.remove('show');
    if (fr) fr.src = 'about:blank';
  }

  if (VD.sourceClips.length) {
    renderSourceGrid();
    const cl = document.getElementById('srcLbClose');
    if (cl) cl.addEventListener('click', closeSourceLightbox);
    const pv = document.getElementById('srcLbPrev');
    if (pv) pv.addEventListener('click', () => openSourceLightbox((curLbIdx - 1 + VD.sourceClips.length) % VD.sourceClips.length));
    const nx = document.getElementById('srcLbNext');
    if (nx) nx.addEventListener('click', () => openSourceLightbox((curLbIdx + 1) % VD.sourceClips.length));
    const pk = document.getElementById('srcLbPick');
    if (pk) pk.addEventListener('click', () => {
      const c = VD.sourceClips[curLbIdx];
      if (!c) return;
      if (pickedClips.has(c.name)) pickedClips.delete(c.name); else pickedClips.add(c.name);
      pk.textContent = pickedClips.has(c.name) ? '❤️ Đã chọn' : '🤍 Chọn';
      updatePickBadge();
      renderSourceGrid();
    });

    const sendBtn = document.getElementById('srcSendPicksBtn');
    if (sendBtn) {
      sendBtn.addEventListener('click', async () => {
        if (pickedClips.size === 0) { alert('Hãy bấm 🤍 chọn ít nhất 1 clip trước khi gửi.'); return; }
        sendBtn.disabled = true;
        try {
          const r = await fetch('/api/client/' + tok + '/source-picks', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ pickedClips: Array.from(pickedClips) }),
          });
          if (r.ok) alert('✓ Đã gửi danh sách ' + pickedClips.size + ' clip đã chọn cho studio!');
        } finally {
          sendBtn.disabled = false;
        }
      });
    }

    const dlAllBtn = document.getElementById('srcDlAllBtn');
    const dlPop = document.getElementById('srcDlPop');
    const dlSeqBtn = document.getElementById('srcDlSeqBtn');
    const seqStop = document.getElementById('srcSeqStop');
    const seqSt = document.getElementById('srcSeqStatus');

    if (dlAllBtn && dlPop) {
      dlAllBtn.addEventListener('click', (e) => { e.stopPropagation(); dlPop.classList.toggle('show'); });
      document.addEventListener('click', () => dlPop.classList.remove('show'));
    }
    if (seqStop) seqStop.addEventListener('click', () => { seqCancel = true; });

    // Hàm tải chung (không nén ZIP + chọn thư mục lưu bằng showDirectoryPicker) cho cả Tải tất cả & Tải đã chọn
    async function downloadSourceClipsList(clipList){
      seqCancel = false;
      const total = clipList.length;
      if (!total) return;

      if (typeof window.showDirectoryPicker === 'function') {
        let dirHandle = null;
        try {
          dirHandle = await window.showDirectoryPicker({ mode: 'readwrite' });
        } catch (err) {
          if (seqSt) seqSt.textContent = '';
          return;
        }
        if (!dirHandle) return;
        if (seqStop) seqStop.style.display = 'inline-flex';
        let done = 0, failed = 0, nextIdx = 0;
        const CONC = 2;
        const worker = async () => {
          while (!seqCancel) {
            const i = nextIdx++;
            if (i >= total) break;
            const c = clipList[i];
            if (seqSt) seqSt.textContent = 'Đang tải ' + (done + 1) + ' / ' + total + ' clip · ' + c.name + '...';
            try {
              const url = '/api/client/' + tok + '/drive-file/' + encodeURIComponent(c.fileId) + '?download=1';
              const resp = await fetch(url);
              if (!resp.ok) throw new Error('HTTP ' + resp.status);
              const fh = await dirHandle.getFileHandle(c.name, { create: true });
              const ws = await fh.createWritable();
              if (resp.body && typeof resp.body.pipeTo === 'function') {
                await resp.body.pipeTo(ws);
              } else {
                const buf = await resp.arrayBuffer();
                await ws.write(buf);
                await ws.close();
              }
              done++;
            } catch (_) {
              failed++;
            }
            if (seqSt && !seqCancel) {
              seqSt.textContent = 'Đã lưu ' + done + ' / ' + total + ' clip' + (failed ? (' (' + failed + ' lỗi)') : '') + '...';
            }
          }
        };
        await Promise.all(Array.from({ length: Math.min(CONC, total) }, () => worker()));
        if (seqStop) seqStop.style.display = 'none';
        if (seqSt) {
          seqSt.textContent = seqCancel
            ? ('⏹ Đã hủy — đã lưu ' + done + ' / ' + total + ' clip.')
            : ('✓ Hoàn tất! Đã lưu ' + done + ' / ' + total + ' clip gốc vào thư mục đã chọn' + (failed ? (' (' + failed + ' lỗi)') : '') + '.');
        }
        return;
      }

      const nl = String.fromCharCode(10, 10);
      const okFallback = window.confirm(
        'Trình duyệt hiện tại chưa hỗ trợ chọn thư mục lưu trực tiếp (gợi ý dùng Chrome/Edge trên máy tính để chọn thư mục).' + nl +
        'Bạn có muốn tiếp tục tải lần lượt ' + total + ' clip gốc về thư mục Tải xuống mặc định không?'
      );
      if (!okFallback) return;
      if (seqStop) seqStop.style.display = 'inline-flex';
      for (let i = 0; i < total; i++) {
        if (seqCancel) break;
        const c = clipList[i];
        if (seqSt) seqSt.textContent = 'Đang tải ' + (i + 1) + ' / ' + total + ' clip · ' + c.name + '...';
        const a = document.createElement('a');
        a.href = '/api/client/' + tok + '/drive-file/' + encodeURIComponent(c.fileId) + '?download=1';
        a.download = c.name;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        await new Promise(res => setTimeout(res, 1400));
      }
      if (seqStop) seqStop.style.display = 'none';
      if (seqSt) seqSt.textContent = seqCancel ? '⏹ Đã hủy tải.' : '✓ Đã kích hoạt tải xong ' + total + ' clip gốc!';
    }

    if (dlSeqBtn) {
      dlSeqBtn.addEventListener('click', () => {
        if (dlPop) dlPop.classList.remove('show');
        void downloadSourceClipsList(VD.sourceClips);
      });
    }

    // Chế độ ✓ Chọn tải (v2.5.7) đồng bộ như tab Hình ảnh
    const selModeBtn = document.getElementById('srcSelectDlModeBtn');
    const selAllBtn = document.getElementById('srcDlSelAllBtn');
    const selNoneBtn = document.getElementById('srcDlSelNoneBtn');
    const selRunBtn = document.getElementById('srcDlSelRunBtn');
    const selExitBtn = document.getElementById('srcDlSelExitBtn');

    const exitSrcDlMode = () => {
      srcDlSelectMode = false;
      dlSelectedClipIds.clear();
      updateSrcDlSelBar();
      renderSourceGrid();
    };
    if (selModeBtn) {
      selModeBtn.addEventListener('click', () => {
        if (srcDlSelectMode) { exitSrcDlMode(); return; }
        srcDlSelectMode = true;
        updateSrcDlSelBar();
        renderSourceGrid();
      });
    }
    if (selAllBtn) {
      selAllBtn.addEventListener('click', () => {
        VD.sourceClips.forEach(c => dlSelectedClipIds.add(c.fileId));
        updateSrcDlSelBar();
        renderSourceGrid();
      });
    }
    if (selNoneBtn) {
      selNoneBtn.addEventListener('click', () => {
        dlSelectedClipIds.clear();
        updateSrcDlSelBar();
        renderSourceGrid();
      });
    }
    if (selExitBtn) selExitBtn.addEventListener('click', exitSrcDlMode);
    if (selRunBtn) {
      selRunBtn.addEventListener('click', async () => {
        const chosen = VD.sourceClips.filter(c => dlSelectedClipIds.has(c.fileId));
        if (!chosen.length) return;
        await downloadSourceClipsList(chosen);
      });
    }
  }
})();
</script>`;

  return { hasAny: true, css, heroBtnHtml, bodyHtml, script };
}
