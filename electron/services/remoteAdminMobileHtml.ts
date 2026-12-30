/**
 * Mobile / iPad PWA HTML for TAHY MEDIA Remote Studio (port 3847) — v1.7.3
 * Theme: Obsidian Black (#09090b / #121215 / #18181c) + TAHY Orange (#F05A1A).
 * - Header & 3 tabs trên 1 hàng siêu mỏng
 * - Tab Lọc ảnh: 1 thanh công cụ mỏng + Lưới 2 cột nguyên tỉ lệ 100% + Xem từng tấm phóng đại (pinch-zoom 2 ngón đúng tâm, nút ★/🎨 popover)
 * - Tab Điều khiển: gọn sạch (Chép thẻ chọn sâu thư mục nguồn + lọc loại file, Link Drive thợ phụ chọn SSD/Drive + tạo thư mục)
 * - Tab Link Khách: 3 tab EVENT | WEDDING | OTHER + Accordion hiện 100% tên đầy đủ + Copy Link gọn + 5 công tắc LIVE
 */

export function renderAdminMobileHtml(): string {
  return `<!DOCTYPE html>
<html lang="vi">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover" />
<meta name="apple-mobile-web-app-capable" content="yes" />
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
<meta name="apple-mobile-web-app-title" content="TAHY Remote" />
<meta name="theme-color" content="#09090b" />
<link rel="manifest" href="/manifest.json" />
<link rel="icon" type="image/png" href="/favicon.png" />
<link rel="apple-touch-icon" href="/icon.png" />
<title>TAHY MEDIA — Remote Studio</title>
<style>
  :root{--bg:#09090b;--card:#121215;--sub:#18181c;--border:rgba(255,255,255,.09);--orange:#F05A1A;--text:#f4f4f5;--muted:#a1a1aa;}
  *{box-sizing:border-box;-webkit-tap-highlight-color:transparent;user-select:none;}
  input,textarea,select{user-select:text;}
  html,body{margin:0;padding:0;background:var(--bg);color:var(--text);font-family:-apple-system,BlinkMacSystemFont,'SF Pro Display',Inter,sans-serif;height:100%;overflow:hidden;}
  button,input,select,textarea{font:inherit;color:inherit;}
  #app{display:flex;flex-direction:column;height:100dvh;padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom);}

  /* Slim Top Header */
  .topbar{display:flex;align-items:center;justify-content:space-between;gap:6px;padding:5px 10px;background:var(--card);border-bottom:1px solid var(--border);flex-shrink:0;min-height:36px;}
  .brand{display:flex;align-items:center;gap:6px;font-weight:800;font-size:12.5px;white-space:nowrap;}
  .brand img{width:20px;height:20px;border-radius:5px;}
  .brand span b{color:var(--orange);}
  .health{display:flex;align-items:center;gap:4px;font-size:10.5px;color:var(--muted);flex-wrap:nowrap;}
  .pill{padding:2px 7px;border-radius:999px;background:var(--sub);border:1px solid var(--border);white-space:nowrap;font-size:10.5px;}

  .btn{border:1px solid var(--border);background:var(--sub);color:var(--text);border-radius:9px;padding:6px 10px;font-size:12px;font-weight:700;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:4px;}
  .btn:active{transform:scale(.96);}
  .btn:disabled{opacity:.4;pointer-events:none;}
  .btn-orange{background:var(--orange);border-color:#fb923c;color:#fff;}
  .btn-danger{background:rgba(239,68,68,.16);border-color:rgba(239,68,68,.45);color:#fca5a5;}
  .btn-sm{padding:4px 8px;font-size:11px;border-radius:8px;}
  .btn-xs{height:28px;padding:0 8px;font-size:11px;border-radius:8px;white-space:nowrap;}

  /* 3 main tabs on 1 slim horizontal row */
  .navtabs{display:grid;grid-template-columns:repeat(3,1fr);gap:5px;padding:4px 8px;background:#0c0c0f;border-bottom:1px solid var(--border);flex-shrink:0;}
  .navtabs button{height:32px;border-radius:9px;border:1px solid var(--border);background:var(--sub);color:var(--muted);font-size:12px;font-weight:800;cursor:pointer;white-space:nowrap;padding:0 4px;}
  .navtabs button.active{background:var(--orange);border-color:#fb923c;color:#fff;}

  /* 2 sub-tabs inside Control tab */
  .subtabs{display:grid;grid-template-columns:1fr 1fr;gap:5px;padding:5px 8px;background:#0e0e12;border-bottom:1px solid var(--border);flex-shrink:0;}
  .subtabs button{height:30px;border-radius:8px;border:1px solid var(--border);background:var(--sub);color:var(--muted);font-size:11.5px;font-weight:800;cursor:pointer;white-space:nowrap;}
  .subtabs button.active{background:rgba(240,90,26,.2);border-color:#fb923c;color:#fdba74;}

  /* Tab 1 slim 1-row toolbar */
  .photo-bar{display:flex;align-items:center;gap:5px;padding:4px 8px;background:#0d0d10;border-bottom:1px solid var(--border);flex-shrink:0;overflow-x:auto;scrollbar-width:none;}
  .photo-bar::-webkit-scrollbar{display:none;}
  .photo-bar .btn-xs{height:29px;padding:0 9px;font-size:11.5px;flex-shrink:0;}
  .photo-bar .chk-pill{height:29px;padding:0 8px;border-radius:8px;background:var(--sub);border:1px solid var(--border);display:inline-flex;align-items:center;gap:4px;font-size:11.5px;font-weight:700;color:var(--muted);cursor:pointer;white-space:nowrap;flex-shrink:0;}
  .photo-bar .btn-active{background:rgba(240,90,26,.2);border-color:#fb923c;color:#fdba74;}

  .main{flex:1;min-height:0;overflow:hidden;position:relative;display:flex;flex-direction:column;}
  .scroll-pane{flex:1;min-height:0;overflow-y:auto;padding:8px 10px 24px;display:flex;flex-direction:column;gap:10px;}
  .card-box{background:var(--card);border:1px solid var(--border);border-radius:13px;padding:11px;display:flex;flex-direction:column;gap:8px;}
  .card-title{font-size:13px;font-weight:800;color:#fff;display:flex;align-items:center;justify-content:space-between;gap:6px;}
  .row{display:flex;gap:6px;align-items:center;flex-wrap:wrap;}
  .field{background:var(--sub);border:1px solid var(--border);border-radius:9px;padding:7px 10px;font-size:12.5px;outline:none;min-width:0;color:var(--text);width:100%;}
  .field:focus{border-color:var(--orange);}
  .path-box{display:flex;align-items:center;gap:6px;background:var(--sub);border:1px solid var(--border);border-radius:9px;padding:5px 8px;}
  .path-text{flex:1;min-width:0;font-size:11.5px;font-weight:600;color:#e4e4e7;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
  .path-label{font-size:11px;font-weight:700;color:var(--muted);margin-bottom:3px;}

  /* Filter chips for Copy pipeline */
  .chip-row{display:flex;gap:5px;flex-wrap:wrap;}
  .chip{height:28px;padding:0 9px;border-radius:8px;border:1px solid var(--border);background:var(--sub);color:var(--muted);font-size:11px;font-weight:700;cursor:pointer;white-space:nowrap;}
  .chip.on{background:var(--orange);border-color:#fb923c;color:#fff;}

  /* 2-Column Full-Aspect-Ratio Photo Grid (NO Hero, NO Footer, 0% crop) */
  .grid-wrap{flex:1;min-height:0;overflow-y:auto;padding:6px 6px 24px;background:#070709;display:none;}
  .grid-wrap.show{display:block;}
  .mob-grid{display:flex;align-items:flex-start;gap:6px;}
  .mob-col{flex:1;min-width:0;display:flex;flex-direction:column;gap:6px;}
  .m-tile{position:relative;width:100%;height:auto;border-radius:6px;overflow:hidden;background:#141418;border:1px solid rgba(255,255,255,.07);cursor:pointer;}
  .m-tile img{display:block;width:100%;height:auto;object-fit:contain;}
  .m-cap{background:#121215;padding:4px 6px;font-size:11px;font-weight:600;color:#e4e4e7;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;border-top:1px solid rgba(255,255,255,.06);}
  .m-tile.cur{border-color:#F05A1A;box-shadow:0 0 0 1.5px #F05A1A;}
  .m-badges{position:absolute;top:5px;right:5px;display:flex;align-items:center;gap:3px;pointer-events:none;}
  .m-star{padding:1px 5px;border-radius:999px;background:rgba(9,9,11,.78);color:#fbbf24;font-size:10px;font-weight:800;border:1px solid rgba(251,191,36,.4);}
  .m-dot{width:10px;height:10px;border-radius:50%;border:1.5px solid #fff;}
  .grid-foot{text-align:center;padding:12px;font-size:11.5px;color:var(--muted);}

  /* Single Photo View (Maximized stage, locked 100% full-frame 2-layer Canvas + Img) */
  .single-wrap{flex:1;min-height:0;display:flex;flex-direction:column;background:#09090b;position:relative;}
  .stage{flex:1;min-height:0;width:100%;height:100%;position:relative;overflow:hidden;background:#09090b;touch-action:none;}
  #scrubCanvas{position:absolute;inset:0;width:100%;height:100%;display:block;z-index:1;pointer-events:none;}
  #mainPhoto{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;z-index:2;pointer-events:none;will-change:transform;transform-origin:center center;}
  .stage-retry{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);z-index:10;display:none;flex-direction:column;align-items:center;gap:8px;padding:14px 18px;border-radius:14px;background:rgba(18,18,21,.92);border:1px solid var(--border);}
  .stage-hud{position:absolute;top:6px;left:8px;right:8px;z-index:25;display:flex;justify-content:space-between;align-items:center;gap:6px;pointer-events:none;}
  .stage-hud-left,.stage-hud-right{display:flex;align-items:center;gap:5px;pointer-events:auto;}
  .nav-circle{width:36px;height:36px;border-radius:10px;border:1px solid rgba(255,255,255,.16);background:rgba(18,18,21,.84);backdrop-filter:blur(8px);color:#fff;font-size:15px;font-weight:800;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;touch-action:manipulation;user-select:none;-webkit-user-select:none;}
  .nav-circle:active{background:var(--orange);border-color:#fb923c;}
  .nav-circle:disabled{opacity:.35;}

  /* Slim EXIF + Custom 60-120fps Touch Scrubber (replaces native iOS range) */
  .exif-strip{background:#08080b;border-top:1px solid var(--border);padding:2px 10px;font-size:10px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex-shrink:0;}
  .scrub-bar{position:relative;background:#0b0b0e;border-top:1px solid var(--border);padding:4px 12px;display:flex;align-items:center;gap:10px;flex-shrink:0;touch-action:none;user-select:none;-webkit-user-select:none;}
  .scrub-track{position:relative;flex:1;height:32px;display:flex;align-items:center;touch-action:none;user-select:none;-webkit-user-select:none;cursor:pointer;}
  .scrub-rail{position:relative;width:100%;height:6px;border-radius:999px;background:#27272a;overflow:hidden;pointer-events:none;}
  .scrub-fill{position:absolute;inset:0;background:#F05A1A;transform-origin:left center;transform:scaleX(0);will-change:transform;}
  .scrub-thumb{position:absolute;left:0;top:50%;width:20px;height:20px;margin-top:-10px;margin-left:-10px;border-radius:50%;background:#F05A1A;border:2px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,.6);will-change:transform;pointer-events:none;}
  .scrub-pop{position:absolute;bottom:calc(100% + 10px);left:0;will-change:transform;width:128px;border-radius:10px;overflow:hidden;background:#121215;border:1.5px solid #F05A1A;box-shadow:0 10px 24px rgba(0,0,0,.78);pointer-events:none;z-index:45;display:none;}
  .scrub-pop.show{display:block;}
  .scrub-pop canvas{width:128px;height:85px;display:block;background:#09090b;}
  .scrub-pop-cap{padding:3px 6px;background:#09090b;display:flex;flex-direction:column;}
  .scrub-pop-num{font-size:10px;font-weight:800;color:#fb923c;}
  .scrub-pop-name{font-size:9.5px;color:#d4d4d8;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}

  /* Single compact bottom action row + Star/Color Popover */
  .single-bar{position:relative;background:var(--card);border-top:1px solid var(--border);padding:6px 8px 8px;flex-shrink:0;}
  .thumb-actions{display:grid;grid-template-columns:1fr 44px auto 1.3fr;gap:6px;align-items:center;}
  .big-reject{height:42px;border-radius:11px;border:1px solid rgba(239,68,68,.45);background:rgba(239,68,68,.16);color:#fca5a5;font-size:13.5px;font-weight:800;cursor:pointer;}
  .big-pick{height:42px;border-radius:11px;border:1px solid #fb923c;background:var(--orange);color:#fff;font-size:13.5px;font-weight:800;cursor:pointer;white-space:nowrap;padding:0 10px;}
  .rate-trigger{height:42px;min-width:68px;padding:0 10px;border-radius:11px;border:1px solid var(--border);background:var(--sub);color:#fbbf24;font-size:12.5px;font-weight:800;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:5px;white-space:nowrap;}
  .rate-trigger.open{border-color:#F05A1A;background:rgba(240,90,26,.15);}
  .rate-pop{position:absolute;left:8px;right:8px;bottom:calc(100% + 6px);z-index:40;background:#141418;border:1px solid rgba(240,90,26,.55);border-radius:14px;padding:10px;display:none;flex-direction:column;gap:9px;box-shadow:0 12px 32px rgba(0,0,0,.75);}
  .rate-pop.show{display:flex;}
  .star-strip,.color-strip{display:flex;align-items:center;gap:5px;justify-content:space-between;}
  .star-btn{flex:1;height:32px;border-radius:8px;border:1px solid var(--border);background:var(--sub);font-size:12px;font-weight:800;cursor:pointer;}
  .star-btn.on{background:rgba(251,191,36,.2);border-color:#fbbf24;color:#fbbf24;}
  .clr-btn{width:28px;height:28px;border-radius:50%;border:2px solid rgba(255,255,255,.2);cursor:pointer;}
  .clr-btn.on{transform:scale(1.15);border-color:#fff;box-shadow:0 0 0 2px var(--orange);}

  /* Tab 3: Link Khách — 4 centered category tabs + Ultra-compact Accordion */
  .cat-tabs{display:inline-flex;align-items:center;justify-content:center;margin:0 auto;padding:3px;border-radius:11px;background:var(--sub);border:1px solid var(--border);gap:2px;max-width:100%;overflow-x:auto;scrollbar-width:none;}
  .cat-tabs::-webkit-scrollbar{display:none;}
  .cat-tabs button{height:30px;padding:0 9px;border-radius:8px;border:none;background:transparent;color:var(--muted);font-size:11px;font-weight:800;cursor:pointer;white-space:nowrap;flex-shrink:0;}
  .cat-tabs button.active{background:var(--orange);color:#fff;}
  .acc-card{background:var(--card);border:1px solid var(--border);border-radius:12px;overflow:hidden;transition:border-color .15s;}
  .acc-card.open{border-color:rgba(240,90,26,.55);}
  .acc-head{padding:9px 12px;display:flex;align-items:center;justify-content:space-between;gap:8px;cursor:pointer;}
  .acc-title{font-size:13px;font-weight:800;color:#fff;white-space:normal;word-break:break-word;line-height:1.3;flex:1;min-width:0;}
  .acc-meta{display:flex;align-items:center;gap:5px;flex-shrink:0;}
  .acc-dot{width:8px;height:8px;border-radius:50%;display:inline-block;}
  .acc-body{padding:0 12px 11px;border-top:1px solid rgba(255,255,255,.06);display:none;flex-direction:column;gap:8px;padding-top:9px;background:#0e0e11;}
  .acc-card.open .acc-body{display:flex;}
  .acc-chev{font-size:12px;color:var(--muted);transition:transform .15s;}
  .acc-card.open .acc-chev{transform:rotate(180deg);color:var(--orange);}
  .ios-sw-grid{display:grid;grid-template-columns:1fr 1fr;gap:6px;}
  .ios-sw-item{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 9px;border-radius:10px;background:#121215;border:1px solid rgba(255,255,255,.07);color:#71717a;font-size:11.5px;font-weight:700;cursor:pointer;}
  .ios-sw-item.on{background:#18181c;border-color:rgba(255,255,255,.15);color:#fff;}
  .ios-track{position:relative;width:34px;height:19px;border-radius:999px;background:#27272a;transition:background .16s;flex-shrink:0;}
  .ios-sw-item.on .ios-track{background:#F05A1A;}
  .ios-sw-item.on.emerald .ios-track{background:#10b981;}
  .ios-knob{position:absolute;top:2px;left:2px;width:15px;height:15px;border-radius:50%;background:#fff;opacity:.75;transition:transform .16s,opacity .16s;}
  .ios-sw-item.on .ios-knob{transform:translateX(15px);opacity:1;}

  /* Overlays */
  .overlay{position:fixed;inset:0;z-index:60;background:rgba(0,0,0,.9);display:none;flex-direction:column;}
  .overlay.show{display:flex;}
  .pin-box{margin:auto;width:min(340px,92vw);background:var(--card);border:1px solid var(--border);border-radius:20px;padding:22px;text-align:center;display:flex;flex-direction:column;gap:12px;}
  .pin-input{width:100%;text-align:center;font-size:26px;letter-spacing:8px;padding:12px;border-radius:12px;background:var(--sub);border:1px solid var(--border);outline:none;font-weight:800;}
  .pin-input:focus{border-color:var(--orange);}
  .sheet{margin:auto;width:min(540px,94vw);max-height:88dvh;background:var(--card);border:1px solid var(--border);border-radius:18px;display:flex;flex-direction:column;overflow:hidden;}
  .sheet-list{flex:1;overflow-y:auto;padding:8px;display:flex;flex-direction:column;gap:6px;}
  .dir-item{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:9px 11px;border-radius:10px;background:var(--sub);border:1px solid var(--border);cursor:pointer;font-size:12.5px;font-weight:600;text-align:left;}
  .dir-item:active{border-color:var(--orange);}
  .pbar{height:7px;border-radius:999px;background:#27272a;overflow:hidden;}
  .pbar > div{height:100%;background:var(--orange);transition:width .25s;}
  .toast{position:fixed;bottom:66px;left:50%;transform:translateX(-50%);background:#18181c;border:1px solid var(--orange);color:#fff;padding:7px 14px;border-radius:999px;font-size:12px;font-weight:700;z-index:95;display:none;max-width:92vw;text-align:center;}
</style>
</head>
<body>
<div id="app">
  <!-- Slim Header -->
  <div class="topbar">
    <div class="brand">
      <img src="/icon.png" alt="TAHY" onerror="this.style.display='none'" />
      <span>TAHY <b>REMOTE</b> <small style="font-size:9.5px;color:#71717a;font-weight:700;">v2.5.29</small></span>
    </div>
    <div class="health">
      <span class="pill" id="hBatt">🔋 --</span>
      <span class="pill" id="hSsd">💾 --</span>
      <button class="btn btn-danger btn-xs" id="btnShutdown" style="height:24px;padding:0 7px;font-size:10.5px;">⏻ Tắt</button>
    </div>
  </div>

  <!-- 3 Tabs on 1 slim row -->
  <div class="navtabs">
    <button id="tabPhotos" class="active">📷 Lọc ảnh</button>
    <button id="tabControl">🎛 Điều khiển</button>
    <button id="tabClientLinks">🔗 Link Khách</button>
  </div>

  <!-- TAB 1: 📷 LỌC ẢNH -->
  <div id="panePhotos" class="main">
    <div class="photo-bar">
      <button class="btn btn-orange btn-xs" id="btnBrowseRoot">📁 Show</button>
      <button class="btn btn-xs" id="btnToggleGrid">⊞ Lưới</button>
      <label class="chk-pill">
        <input type="checkbox" id="chkUnrated" style="accent-color:#F05A1A;margin:0;" /> Chưa lọc
      </label>
      <button class="btn btn-xs" id="btnCollectOpen">📦 Gom</button>
      <span id="photoCountTag" style="margin-left:auto;font-size:11px;font-weight:700;color:var(--muted);white-space:nowrap;">0 ảnh</span>
    </div>

    <!-- 2-Column Full-Aspect-Ratio Grid (no Hero, no Footer) -->
    <div id="gridWrap" class="grid-wrap">
      <div id="mobGrid" class="mob-grid"></div>
      <div id="gridFoot" class="grid-foot"></div>
    </div>

    <!-- Maximized Single Photo View (2-layer locked 100% full-frame: scrubCanvas + mainPhoto) -->
    <div id="singleWrap" class="single-wrap">
      <div class="stage" id="singleStage">
        <canvas id="scrubCanvas"></canvas>
        <img id="mainPhoto" alt="" />
        <div class="stage-retry" id="stageRetry">
          <span style="font-size:12px;color:var(--muted);font-weight:700;">Mạng chập chờn — chưa tải được ảnh</span>
          <span id="stageRetryDetail" style="font-size:10.5px;color:#fca5a5;max-width:80vw;word-break:break-all;text-align:center;line-height:1.35;"></span>
          <button class="btn btn-orange btn-sm" id="btnStageRetry">↻ Tải lại</button>
        </div>
        <div class="stage-hud">
          <div class="stage-hud-left">
            <span class="pill" id="singleName" style="background:rgba(18,18,21,.84);backdrop-filter:blur(8px);max-width:48vw;overflow:hidden;text-overflow:ellipsis;font-size:11px;">--</span>
          </div>
          <div class="stage-hud-right">
            <button type="button" id="btnDownloadCur" class="nav-circle" title="Tải ảnh gốc 100%">⬇</button>
            <button type="button" id="btnPrev" class="nav-circle" title="Ảnh trước">◀</button>
            <button type="button" id="btnNext" class="nav-circle" title="Ảnh sau">▶</button>
            <button type="button" id="btnBackGrid" class="nav-circle" title="Về lưới ảnh">✕</button>
          </div>
        </div>
      </div>

      <div id="exifStrip" class="exif-strip">EXIF: --</div>
      <div class="scrub-bar" id="mobScrubWrap">
        <div class="scrub-pop" id="mobScrubPop">
          <canvas id="mobScrubCanvas" width="160" height="106"></canvas>
          <div class="scrub-pop-cap">
            <span class="scrub-pop-num" id="mobScrubNum">0/0</span>
            <span class="scrub-pop-name" id="mobScrubName">--</span>
          </div>
        </div>
        <div id="scrubTrack" class="scrub-track" role="slider" aria-label="Thanh trượt chọn ảnh">
          <div class="scrub-rail"><div id="scrubFill" class="scrub-fill"></div></div>
          <div id="scrubThumb" class="scrub-thumb"></div>
        </div>
        <span id="scrubPos" style="font-size:10.5px;font-weight:700;color:var(--muted);white-space:nowrap;min-width:48px;text-align:right;">0/0</span>
      </div>

      <div class="single-bar">
        <!-- Popover chọn 0-5★ + 5 màu .xmp + MĐ sao -->
        <div class="rate-pop" id="ratePop">
          <div class="star-strip" id="starStrip"></div>
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <div class="color-strip" id="colorStrip"></div>
            <select id="defaultStarSel" style="background:var(--sub);border:1px solid var(--border);border-radius:8px;padding:4px 7px;font-size:11.5px;font-weight:800;color:#fbbf24;outline:none;">
              <option value="1">MĐ: 1★</option>
              <option value="2">MĐ: 2★</option>
              <option value="3">MĐ: 3★</option>
              <option value="4">MĐ: 4★</option>
              <option value="5">MĐ: 5★</option>
            </select>
          </div>
        </div>
        <div class="thumb-actions">
          <button type="button" class="big-reject" id="btnReject">✕ Bỏ</button>
          <button type="button" class="btn" id="btnUndo" style="height:42px;padding:0;font-size:16px;" title="Hoàn tác">↺</button>
          <button type="button" class="rate-trigger" id="btnRatePop">★ / 🎨</button>
          <button type="button" class="big-pick" id="btnPick">✓ Chọn (5★)</button>
        </div>
      </div>
    </div>
  </div>

  <!-- TAB 2: 🎛 ĐIỀU KHIỂN (2 sub-tab gọn: Chép & Chạy chuỗi | Link Drive thợ phụ) -->
  <div id="paneControl" class="main" style="display:none;">
    <div class="subtabs">
      <button type="button" id="subCtrlCopy" class="active">⚡ Chép & Chạy chuỗi</button>
      <button type="button" id="subCtrlAssist">☁️ Link Drive thợ phụ</button>
    </div>
    <div class="scroll-pane">
      <!-- Tiến trình trên Mac -->
      <div class="card-box">
        <div class="card-title">
          <span>📡 Tiến trình trên Mac</span>
          <span class="pill" id="jobPct">Sẵn sàng</span>
        </div>
        <div id="jobStage" style="font-size:12px;color:#d4d4d8;">Không có tác vụ đang chạy.</div>
        <div id="jobRouteBox" style="display:none;background:#0d0d10;border:1px solid rgba(255,255,255,0.08);border-radius:10px;padding:7px 9px;font-size:11px;line-height:1.45;word-break:break-all;">
          <div><b style="color:#a1a1aa;">Từ:</b> <span id="jobFromText" style="color:#e4e4e7;"></span></div>
          <div><b style="color:#F05A1A;">Đến:</b> <span id="jobToText" style="color:#fff;font-weight:600;"></span></div>
        </div>
        <div class="pbar"><div id="jobBar" style="width:0%"></div></div>
        <div class="row" id="jobActions" style="display:none;">
          <button class="btn btn-orange btn-sm" id="btnRetryUpload">↻ Thử lại / Resume</button>
          <a class="btn btn-orange btn-sm" id="btnOpenJobDrive" target="_blank" rel="noopener noreferrer" style="display:none;text-decoration:none;">↗ Mở Drive</a>
          <button class="btn btn-sm" id="btnCopyJobLink" style="display:none;">📋 Copy Link</button>
        </div>
        <div id="cpList" style="display:flex;flex-direction:column;gap:5px;"></div>
      </div>

      <!-- SUB-TAB 1: ⚡ Chép & Chạy chuỗi -->
      <div id="ctrlSubCopyPane" class="card-box">
        <div class="card-title"><span>⚡ Chép thẻ & Chạy chuỗi</span></div>
        <input id="ctrlShowName" class="field" placeholder="Tên Show (vd: 20261224 - Gala Year End)" />

        <div>
          <div class="path-label">Nguồn (Thẻ nhớ / Thư mục con bất kỳ)</div>
          <select id="ctrlCardSel" class="field" style="margin-bottom:5px;"></select>
          <div class="path-box">
            <span class="path-text" id="ctrlSourceDisplay">Chưa chọn nguồn</span>
            <button type="button" class="btn btn-sm" id="btnPickSourceSub">📁 Chọn thư mục</button>
          </div>
        </div>

        <div>
          <div class="path-label">Lọc loại file cần chép</div>
          <div class="chip-row" id="fileFilterChips">
            <button type="button" class="chip on" data-ff="all">Tất cả file</button>
            <button type="button" class="chip" data-ff="raw">Chỉ RAW</button>
            <button type="button" class="chip" data-ff="jpg">Chỉ JPG</button>
            <button type="button" class="chip" data-ff="video">Chỉ Video</button>
          </div>
        </div>

        <div>
          <div class="path-label">Thư mục đích Ổ 1 (chính)</div>
          <div class="path-box">
            <span class="path-text" id="ctrlD1Display">Chưa chọn thư mục Ổ 1</span>
            <button type="button" class="btn btn-sm" id="btnPickD1">📁 Chọn / Tạo</button>
          </div>
        </div>

        <div>
          <div class="path-label">Tài khoản & Thư mục Google Drive đích</div>
          <select id="ctrlAccSel" class="field" style="margin-bottom:5px;"></select>
          <div class="path-box">
            <span class="path-text" id="ctrlDriveDisplay">Chưa chọn thư mục Drive</span>
            <button type="button" class="btn btn-orange btn-sm" id="btnPickDriveFolder">📁 Chọn / Tạo</button>
          </div>
        </div>

        <div id="ctrlCopyRouteBox" style="display:none;background:#0d0d10;border:1px solid rgba(255,255,255,0.08);border-radius:10px;padding:7px 9px;font-size:11px;line-height:1.45;word-break:break-all;">
          <div><b style="color:#a1a1aa;">Từ:</b> <span id="ctrlCopyFromText" style="color:#e4e4e7;"></span></div>
          <div><b style="color:#F05A1A;">Đến:</b> <span id="ctrlCopyToText" style="color:#fff;font-weight:600;"></span></div>
        </div>

        <div class="row">
          <button class="btn" style="flex:1;" id="btnRunCardD1">Thẻ → Ổ 1</button>
          <button class="btn" style="flex:1;" id="btnRunD1Drive">Ổ 1 → Drive</button>
          <button class="btn btn-orange" style="flex:1;" id="btnRunFullChain">▶ Chạy chuỗi</button>
        </div>
      </div>

      <!-- SUB-TAB 2: ☁️ Link Drive thợ phụ -->
      <div id="ctrlSubAssistPane" class="card-box" style="display:none;">
        <div class="card-title"><span>☁️ Link Google Drive thợ phụ gửi</span></div>
        <input id="assistLink" class="field" placeholder="Dán link thư mục/file Google Drive..." />
        <div class="chip-row">
          <button type="button" class="chip on" id="btnAssistModeSsd" style="flex:1;">💾 Tải về SSD / Máy</button>
          <button type="button" class="chip" id="btnAssistModeDrive" style="flex:1;">☁️ Chép sang Google Drive</button>
        </div>
        <div id="assistAccWrap" style="display:none;">
          <div class="path-label">Tài khoản Google Drive đích</div>
          <select id="assistAccSel" class="field"></select>
        </div>
        <div>
          <div class="path-label" id="assistDestLabel">Thư mục đích trên SSD / Máy</div>
          <div class="path-box">
            <span class="path-text" id="assistDestDisplay">Chưa chọn thư mục đích</span>
            <button type="button" class="btn btn-orange btn-sm" id="btnPickAssistDest">📁 Chọn / Tạo thư mục</button>
          </div>
        </div>
        <div id="assistRouteBox" style="display:none;background:#0d0d10;border:1px solid rgba(255,255,255,0.08);border-radius:10px;padding:7px 9px;font-size:11px;line-height:1.45;word-break:break-all;">
          <div><b style="color:#a1a1aa;">Từ:</b> <span id="assistFromText" style="color:#e4e4e7;"></span></div>
          <div><b style="color:#F05A1A;">Đến:</b> <span id="assistToText" style="color:#fff;font-weight:600;"></span></div>
        </div>
        <button class="btn btn-orange" style="height:40px;width:100%;" id="btnAssistRun">⬇ Bắt đầu tải về SSD</button>
      </div>
    </div>
  </div>

  <!-- TAB 3: 🔗 LINK KHÁCH (4 tab Tất cả | EVENT | WEDDING | OTHER + Accordion hiện 100% tên đầy đủ) -->
  <div id="paneClientLinks" class="main" style="display:none;">
    <div style="padding:8px 10px 6px;background:#0c0c0f;border-bottom:1px solid var(--border);display:flex;flex-direction:column;gap:7px;flex-shrink:0;">
      <div style="display:flex;align-items:center;justify-content:center;">
        <div class="cat-tabs">
          <button type="button" id="catTabAll" class="active">Tất cả (0)</button>
          <button type="button" id="catTabEvent">EVENT (0)</button>
          <button type="button" id="catTabWedding">WEDDING (0)</button>
          <button type="button" id="catTabOther">OTHER (0)</button>
        </div>
      </div>
      <div style="display:flex;align-items:center;gap:6px;">
        <input id="mobLinkSearch" class="field" type="search" placeholder="🔍 Tìm tên show / album..." style="padding:6px 10px;font-size:12px;" />
        <button class="btn btn-sm" id="btnRefreshClientLinks" style="height:32px;flex-shrink:0;">↻</button>
      </div>
      <div id="mobTunnelInfo" style="font-size:10.5px;color:var(--muted);text-align:center;">Đang kiểm tra trạng thái Cloud / Tunnel...</div>
    </div>
    <div class="scroll-pane" id="mobClientLinksList" style="gap:7px;"></div>
  </div>
</div>

<!-- PIN Login -->
<div class="overlay show" id="pinOverlay">
  <div class="pin-box">
    <img src="/icon.png" alt="TAHY" style="width:52px;height:52px;border-radius:14px;margin:0 auto;" onerror="this.style.display='none'" />
    <div style="font-size:18px;font-weight:800;">TAHY <span style="color:#F05A1A;">MEDIA</span> Remote</div>
    <div style="font-size:12.5px;color:var(--muted);">Nhập mã PIN cố định bạn đã đặt trên máy Mac</div>
    <input id="pinInput" class="pin-input" type="tel" inputmode="numeric" maxlength="8" placeholder="••••" />
    <div id="pinErr" style="color:#f87171;font-size:12px;min-height:16px;"></div>
    <button class="btn btn-orange" id="btnPinSubmit" style="height:44px;font-size:15px;">Đăng nhập</button>
  </div>
</div>

<!-- Full Disk & Folder Browser Modal (hỗ trợ + Tạo thư mục mới ngay trên SSD) -->
<div class="overlay" id="browseOverlay">
  <div class="sheet">
    <div class="topbar">
      <span id="browseTitle" style="font-weight:800;font-size:12.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">💾 Chọn ổ đĩa / thư mục</span>
      <button class="btn btn-sm" id="browseClose">✕</button>
    </div>
    <div style="padding:7px 10px;background:#0d0d10;border-bottom:1px solid var(--border);display:flex;gap:6px;align-items:center;">
      <button class="btn btn-sm" id="browseUp">⬆ Lên</button>
      <span id="browsePath" style="font-size:11px;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;">Các ổ đĩa</span>
      <button class="btn btn-orange btn-sm" id="browseSelectHere">✓ Chọn ở đây</button>
    </div>
    <div id="browseMkdirBar" style="padding:7px 10px;background:#101014;border-bottom:1px solid var(--border);display:none;gap:6px;">
      <input id="browseNewName" class="field" style="flex:1;padding:5px 9px;font-size:12px;" placeholder="Tên thư mục mới..." />
      <button class="btn btn-sm" id="browseMkdirBtn" style="flex-shrink:0;">+ Tạo mới</button>
    </div>
    <div class="sheet-list" id="browseList"></div>
  </div>
</div>

<!-- Drive Folder Picker + Create Folder Modal -->
<div class="overlay" id="drivePickOverlay">
  <div class="sheet">
    <div class="topbar">
      <span style="font-weight:800;font-size:12.5px;">☁ Chọn / Tạo thư mục Google Drive</span>
      <button class="btn btn-sm" id="dpClose">✕</button>
    </div>
    <div style="padding:7px 10px;background:#0d0d10;border-bottom:1px solid var(--border);display:flex;gap:6px;align-items:center;">
      <button class="btn btn-sm" id="dpBack">◀ Lùi</button>
      <span id="dpTrail" style="font-size:11px;color:var(--muted);flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">My Drive</span>
      <button class="btn btn-orange btn-sm" id="dpUseHere">✓ Chọn ở đây</button>
    </div>
    <div style="padding:7px 10px;background:#101014;border-bottom:1px solid var(--border);display:flex;gap:6px;">
      <input id="dpNewName" class="field" style="flex:1;padding:5px 9px;font-size:12px;" placeholder="Tên thư mục con mới..." />
      <button class="btn btn-sm" id="dpCreateBtn" style="flex-shrink:0;">+ Tạo mới</button>
    </div>
    <div class="sheet-list" id="dpList"></div>
  </div>
</div>

<!-- Collect Selects Modal -->
<div class="overlay" id="collectOverlay">
  <div class="sheet" style="max-width:400px;">
    <div class="topbar">
      <span style="font-weight:800;font-size:13px;">📦 Gom ảnh đã chọn → 03_CHON_LOC</span>
      <button class="btn btn-sm" id="collectClose">✕</button>
    </div>
    <div style="padding:14px;display:flex;flex-direction:column;gap:10px;">
      <select id="colMinRating" class="field">
        <option value="3">Từ 3 sao trở lên (≥ 3★)</option>
        <option value="5">Chỉ ảnh 5 sao (5★)</option>
        <option value="1">Tất cả ảnh có sao (≥ 1★)</option>
        <option value="0">Tất cả ảnh đã Pick / có màu</option>
      </select>
      <select id="colLabel" class="field">
        <option value="">Mọi nhãn màu</option>
        <option value="Green">Chỉ màu Xanh lá (Green)</option>
        <option value="Red">Chỉ màu Đỏ (Red)</option>
        <option value="Yellow">Chỉ màu Vàng (Yellow)</option>
        <option value="Blue">Chỉ màu Xanh dương (Blue)</option>
        <option value="Purple">Chỉ màu Tím (Purple)</option>
      </select>
      <label style="font-size:12px;display:flex;align-items:center;gap:8px;">
        <input type="checkbox" id="colAutoUp" style="accent-color:#F05A1A;" /> Tự động đẩy thẳng lên thư mục Drive đã chọn
      </label>
      <button class="btn btn-orange" id="btnDoCollect" style="height:40px;">📦 Bắt đầu gom ảnh</button>
    </div>
  </div>
</div>

<!-- 2-Step Shutdown Confirmation -->
<div class="overlay" id="shutdownOverlay">
  <div class="pin-box" style="border-color:rgba(239,68,68,.5);">
    <div style="font-size:26px;">⚠️</div>
    <div style="font-size:15px;font-weight:800;color:#fca5a5;">Xác nhận tắt Remote trên Mac</div>
    <div style="font-size:12.5px;color:#d4d4d8;line-height:1.45;">
      Tắt Remote sẽ ngắt kết nối và <b>không thể bật lại từ xa</b> cho đến khi mở lại trên Mac.
    </div>
    <div style="display:flex;gap:8px;margin-top:4px;">
      <button class="btn" id="btnShutCancel" style="flex:1;height:40px;">Hủy</button>
      <button class="btn btn-danger" id="btnShutConfirm" style="flex:1;height:40px;">Chắc chắn tắt</button>
    </div>
  </div>
</div>

<div class="toast" id="toast"></div>

<script>
const COLORS = { Red:'#ef4444', Yellow:'#eab308', Green:'#22c55e', Blue:'#3b82f6', Purple:'#a855f7' };
const GRID_BATCH = 36;
let token = localStorage.getItem('tahy_remote_token') || '';
let defaultPickStar = Math.max(1, Math.min(5, Number(localStorage.getItem('tahy_remote_pick_star') || '5') || 5));
let currentDir = '';
let allPhotos = [];
let visiblePhotos = [];
let idx = 0;
let photoView = 'single'; // 'grid' | 'single'
let gridRendered = 0, gridCols = null, gridColH = [0, 0], savedGridScroll = 0;
let undoStack = [];

// Disk browser & Drive picker state
let browseCurrent = '', browseParent = '', browseAllowMkdir = false, browseTargetCallback = null;
let dpStack = [{ id: 'root', name: 'My Drive' }], dpAccountId = 'primary', dpTargetCallback = null;

// Control tab state
let ctrlSourceDir = '';
let ctrlFileFilter = 'all';
let ctrlDrive1Dir = '';
let ctrlDriveFolderId = '';
let ctrlDriveFolderName = '';
let assistMode = 'local'; // 'local' | 'drive'
let assistSsdDir = '';
let assistDriveFolderId = '';
let assistDriveFolderName = '';
let lastJobResultLink = '';

// Client Links tab state
let mobLinksOverview = null;
let mobActiveCat = 'all';
let mobExpandedToken = null;

const $ = (id) => document.getElementById(id);
function toast(msg){ const t=$('toast'); t.textContent=msg; t.style.display='block'; clearTimeout(t._tm); t._tm=setTimeout(()=>t.style.display='none',2600); }
function normalizeVi(s){ return (s||'').toLowerCase().normalize('NFD').replace(/[\\u0300-\\u036f]/g,'').replace(/đ/g,'d'); }

function syncDefaultStarUi(){
  $('defaultStarSel').value = String(defaultPickStar);
  $('btnPick').textContent = '✓ Chọn (' + defaultPickStar + '★)';
}
syncDefaultStarUi();
$('defaultStarSel').onchange = () => {
  defaultPickStar = Math.max(1, Math.min(5, Number($('defaultStarSel').value) || 5));
  localStorage.setItem('tahy_remote_pick_star', String(defaultPickStar));
  syncDefaultStarUi();
  toast('Mức sao mặc định khi Chọn: ' + defaultPickStar + '★');
};

function withAuth(url){
  if(!token) return url;
  return url + (url.includes('?') ? '&' : '?') + 'token=' + encodeURIComponent(token);
}

async function api(url, opts={}){
  const headers = Object.assign({'Content-Type':'application/json'}, opts.headers||{});
  if(token){
    headers['Authorization'] = 'Bearer ' + token;
    headers['x-remote-token'] = token;
  }
  const res = await fetch(url, Object.assign({ credentials: 'same-origin' }, opts, { headers }));
  if(res.status === 401){
    token=''; localStorage.removeItem('tahy_remote_token');
    $('pinOverlay').classList.add('show');
    throw new Error('Unauthorized');
  }
  return res.json();
}
function itemPath(it){ return (it && (it.filePath || it.path)) || ''; }
function maskTokenInUrl(u){ return String(u || '').replace(/([?&](?:token|t|pin)=)[^&]+/gi, '$1***'); }
function previewUrl(p, q='loupe', attempt=0){
  return withAuth('/api/preview?path=' + encodeURIComponent(p || '') + '&quality=' + q + (attempt ? '&r=' + attempt : ''));
}
function shortPathLabel(p){
  if(!p) return '';
  const parts = p.split('/').filter(Boolean);
  if(parts[0] === 'Volumes' && parts.length > 1) return parts.slice(1).join(' › ');
  return parts.slice(-3).join(' › ');
}
function copyTextSafe(text){
  if(navigator.clipboard && window.isSecureContext){
    return navigator.clipboard.writeText(text).then(() => true).catch(() => copyTextFallback(text));
  }
  return Promise.resolve(copyTextFallback(text));
}
function copyTextFallback(text){
  try{
    const ta = document.createElement('textarea');
    ta.value = text; ta.setAttribute('readonly','');
    ta.style.cssText = 'position:fixed;top:-9999px;left:-9999px;opacity:0;';
    document.body.appendChild(ta); ta.focus(); ta.select(); ta.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy'); ta.remove(); return ok;
  }catch{ return false; }
}

// 3 Main Tabs
function switchMainTab(tab){
  $('tabPhotos').classList.toggle('active', tab === 'photos');
  $('tabControl').classList.toggle('active', tab === 'control');
  $('tabClientLinks').classList.toggle('active', tab === 'clientLinks');
  $('panePhotos').style.display = tab === 'photos' ? 'flex' : 'none';
  $('paneControl').style.display = tab === 'control' ? 'flex' : 'none';
  $('paneClientLinks').style.display = tab === 'clientLinks' ? 'flex' : 'none';
  if(tab === 'control') loadControlState();
  if(tab === 'clientLinks') loadMobileClientLinks();
}
$('tabPhotos').onclick = () => switchMainTab('photos');
$('tabControl').onclick = () => switchMainTab('control');
$('tabClientLinks').onclick = () => switchMainTab('clientLinks');

// PIN Login
async function doLogin(){
  const pin = String($('pinInput').value || '').replace(/\\D/g, '').trim();
  if(!pin) return;
  $('pinErr').textContent = '';
  try{
    const res = await fetch('/api/login', { method:'POST', credentials:'same-origin', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ pin }) }).then(r => r.json());
    if(!res || !res.ok || !res.token){
      $('pinErr').textContent = (res && res.error) ? res.error : 'Sai mã PIN. Kiểm tra lại trên máy Mac.';
      return;
    }
    token = String(res.token);
    localStorage.setItem('tahy_remote_token', token);
    $('pinErr').textContent = '';
    $('pinInput').value = '';
    $('pinOverlay').classList.remove('show');
    await boot();
  }catch{
    $('pinErr').textContent = 'Không kết nối được tới máy Mac.';
  }
}
$('btnPinSubmit').onclick = doLogin;
$('pinInput').addEventListener('keydown', (e) => { if(e.key === 'Enter') doLogin(); });

// Health polling
async function pollHealth(){
  try{
    const h = await api('/api/health');
    if(!h.ok) return;
    $('hBatt').textContent = h.batteryPct !== null ? ((h.charging ? '⚡' : '🔋') + h.batteryPct + '%') : '🔌 Mac';
    $('hSsd').textContent = h.ssdFreeLabel ? ('💾 ' + h.ssdFreeLabel) : '💾 --';
    renderJob(h.job);
  }catch{}
}

// =========================================================================
// TAB 1: 📷 LỌC ẢNH (2-Col Full-Aspect Grid + Maximized Single View + Pinch Zoom)
// =========================================================================
let zScale = 1, zTx = 0, zTy = 0, zRaf = 0, zTransTm = 0;
function clampPan(){
  const r = $('singleStage').getBoundingClientRect(), im = $('mainPhoto');
  const iw = im ? im.offsetWidth : r.width, ih = im ? im.offsetHeight : r.height;
  const mx = Math.max(0, (iw * zScale - r.width) / 2), my = Math.max(0, (ih * zScale - r.height) / 2);
  zTx = Math.max(-mx, Math.min(mx, zTx)); zTy = Math.max(-my, Math.min(my, zTy));
}
function applyZoom(animate=false){
  const im = $('mainPhoto');
  if(animate){
    im.style.transition = 'transform .18s cubic-bezier(.22,1,.36,1)';
    clearTimeout(zTransTm);
    zTransTm = setTimeout(() => { im.style.transition = 'none'; }, 195);
  } else {
    im.style.transition = 'none';
  }
  if(zRaf) return;
  zRaf = requestAnimationFrame(() => {
    zRaf = 0;
    im.style.transform = 'translate3d(' + zTx.toFixed(1) + 'px,' + zTy.toFixed(1) + 'px,0) scale(' + zScale.toFixed(3) + ')';
  });
}
function resetZoom(animate=false){ zScale = 1; zTx = 0; zTy = 0; applyZoom(animate); }
function setZoomAt(ns, cx, cy, animate=false){
  const prev = zScale;
  zScale = Math.max(1, Math.min(5, ns));
  if(zScale <= 1.02){ resetZoom(animate); return; }
  if(cx != null && cy != null){
    const r = $('singleStage').getBoundingClientRect();
    const ox = cx - (r.left + r.width/2), oy = cy - (r.top + r.height/2);
    const rt = zScale / prev;
    zTx = ox - (ox - zTx) * rt; zTy = oy - (oy - zTy) * rt;
  }
  clampPan(); applyZoom(animate);
}

function setPhotoView(v, preserveScroll=false){
  if(photoView === 'grid' && v === 'single') savedGridScroll = $('gridWrap').scrollTop;
  photoView = v;
  $('btnToggleGrid').classList.toggle('btn-active', v === 'grid');
  $('gridWrap').classList.toggle('show', v === 'grid');
  $('singleWrap').style.display = v === 'single' ? 'flex' : 'none';
  $('ratePop').classList.remove('show');
  $('btnRatePop').classList.remove('open');
  if(v === 'grid'){
    if(preserveScroll && gridRendered > 0){
      syncGridBadges();
      requestAnimationFrame(() => { $('gridWrap').scrollTop = savedGridScroll; });
    } else {
      renderGridReset();
    }
  } else {
    renderSingle();
  }
}
$('btnToggleGrid').onclick = () => setPhotoView(photoView === 'grid' ? 'single' : 'grid', true);
$('btnBackGrid').onclick = () => setPhotoView('grid', true);

function renderGridReset(){
  const g = $('mobGrid');
  g.innerHTML = ''; gridRendered = 0; $('gridWrap').scrollTop = 0; savedGridScroll = 0;
  if(!visiblePhotos.length){
    $('gridFoot').textContent = 'Không có ảnh nào trong thư mục này.';
    return;
  }
  const c0 = document.createElement('div'); c0.className = 'mob-col';
  const c1 = document.createElement('div'); c1.className = 'mob-col';
  g.append(c0, c1); gridCols = [c0, c1]; gridColH = [0, 0];
  appendGridBatch();
}
function appendGridBatch(){
  if(!gridCols || gridRendered >= visiblePhotos.length){
    $('gridFoot').textContent = visiblePhotos.length ? ('Đã hiển thị toàn bộ ' + visiblePhotos.length + ' ảnh') : '';
    return;
  }
  const end = Math.min(visiblePhotos.length, gridRendered + GRID_BATCH);
  for(let i = gridRendered; i < end; i++){
    const it = visiblePhotos[i];
    const tile = document.createElement('div');
    tile.className = 'm-tile' + (i === idx ? ' cur' : '');
    tile.dataset.idx = String(i);
    const img = document.createElement('img');
    img.loading = 'lazy'; img.decoding = 'async'; img.alt = '';
    img.src = previewUrl(itemPath(it), 'thumb');
    const bd = document.createElement('div'); bd.className = 'm-badges';
    if(it.rating > 0){
      const sp = document.createElement('span'); sp.className = 'm-star'; sp.textContent = it.rating + '★';
      bd.appendChild(sp);
    }
    if(it.label && COLORS[it.label]){
      const dt = document.createElement('span'); dt.className = 'm-dot'; dt.style.background = COLORS[it.label];
      bd.appendChild(dt);
    }
    const cap = document.createElement('div'); cap.className = 'm-cap'; cap.textContent = it.name || '';
    tile.append(img, cap, bd);
    tile.onclick = () => { idx = i; setPhotoView('single'); };
    const col = gridColH[0] <= gridColH[1] ? 0 : 1;
    gridCols[col].appendChild(tile);
    gridColH[col] += 1;
  }
  gridRendered = end;
  $('gridFoot').textContent = gridRendered < visiblePhotos.length
    ? ('Đang hiện ' + gridRendered + '/' + visiblePhotos.length + ' ảnh...')
    : ('Đã hiển thị toàn bộ ' + visiblePhotos.length + ' ảnh');
}
function syncGridBadges(){
  const tiles = $('mobGrid').querySelectorAll('.m-tile');
  for(const tile of tiles){
    const i = Number(tile.dataset.idx);
    const it = visiblePhotos[i]; if(!it) continue;
    tile.classList.toggle('cur', i === idx);
    const bd = tile.querySelector('.m-badges');
    if(!bd) continue;
    bd.innerHTML = '';
    if(it.rating > 0){
      const sp = document.createElement('span'); sp.className = 'm-star'; sp.textContent = it.rating + '★';
      bd.appendChild(sp);
    }
    if(it.label && COLORS[it.label]){
      const dt = document.createElement('span'); dt.className = 'm-dot'; dt.style.background = COLORS[it.label];
      bd.appendChild(dt);
    }
  }
}
$('gridWrap').addEventListener('scroll', () => {
  const el = $('gridWrap');
  if(el.scrollTop + el.clientHeight >= el.scrollHeight - 500) appendGridBatch();
}, { passive: true });

// Star & Color Popover
$('btnRatePop').onclick = (e) => {
  e.stopPropagation();
  const on = !$('ratePop').classList.contains('show');
  $('ratePop').classList.toggle('show', on);
  $('btnRatePop').classList.toggle('open', on);
};
document.addEventListener('click', (e) => {
  if(!$('ratePop').classList.contains('show')) return;
  if(!$('ratePop').contains(e.target) && e.target !== $('btnRatePop')){
    $('ratePop').classList.remove('show');
    $('btnRatePop').classList.remove('open');
  }
});

let preImgs = [], preSeq = 0, imgLoadSeq = 0, exifSeq = 0, exifAbort = null, mainImgAbort = null, mainBlobUrl = '';
let loadedMainPath = '';

// === v1.9.2: Contact-Sheet Sprite Sheet trong RAM iPhone (5×5, 320×213px/ô, 0 HTTP request khi kéo) ===
let spriteMeta = { spriteCols: 5, spriteRows: 5, tileW: 320, tileH: 213, perSheet: 25, totalSheets: 0 };
const spriteMap = new Map(); // sheetIndex -> HTMLImageElement (đã decode trong RAM)
let spriteLoadSeq = 0;

function spriteUrl(sheetIdx){
  return withAuth('/api/scrub-sprite/' + sheetIdx + '?dir=' + encodeURIComponent(currentDir || ''));
}

function getSpriteCoords(it){
  const sIdx = typeof it.spriteIndex === 'number' ? it.spriteIndex : 0;
  const per = spriteMeta.perSheet || 25;
  const cols = spriteMeta.spriteCols || 5;
  const sheetIdx = Math.floor(sIdx / per);
  const inSheet = sIdx % per;
  const col = inSheet % cols;
  const row = Math.floor(inSheet / cols);
  return { sheetIdx, sx: col * spriteMeta.tileW, sy: row * spriteMeta.tileH, sw: spriteMeta.tileW, sh: spriteMeta.tileH };
}

function syncScrubCanvasSize(){
  const cv = $('scrubCanvas'), st = $('singleStage');
  if(!cv || !st) return { w: 0, h: 0, dpr: 1 };
  const r = st.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  const pw = Math.max(1, Math.round(r.width * dpr));
  const ph = Math.max(1, Math.round(r.height * dpr));
  if(cv.width !== pw || cv.height !== ph){
    cv.width = pw;
    cv.height = ph;
  }
  return { w: pw, h: ph, dpr };
}

function drawTileContain(ctx, sheetImg, coords, cw, ch, isPortraitHint){
  ctx.fillStyle = '#09090b';
  ctx.fillRect(0, 0, cw, ch);
  let sx = coords.sx, sy = coords.sy, sw = coords.sw, sh = coords.sh;
  // Nếu ảnh đứng (EXIF 6/8) nằm giữa ô 320×213, cắt bỏ 2 viền đen trái/phải để vẽ full 100% chiều cao khung hình!
  if(isPortraitHint){
    const innerW = Math.round(sh * (2 / 3));
    sx += Math.floor((sw - innerW) / 2);
    sw = innerW;
  }
  const scale = Math.min(cw / sw, ch / sh);
  const dw = Math.round(sw * scale);
  const dh = Math.round(sh * scale);
  const dx = Math.floor((cw - dw) / 2);
  const dy = Math.floor((ch - dh) / 2);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(sheetImg, sx, sy, sw, sh, dx, dy, dw, dh);
}

function drawSpriteForIndex(targetIdx){
  const it = visiblePhotos[targetIdx];
  if(!it) return false;
  const coords = getSpriteCoords(it);
  const sheetImg = spriteMap.get(coords.sheetIdx);
  if(!sheetImg) return false;
  const isPortrait = it.orientation === 6 || it.orientation === 8;

  // 1) Vẽ Full khung hình 100% lên #scrubCanvas (Retina crisp)
  const cv = $('scrubCanvas');
  if(cv){
    const sz = syncScrubCanvasSize();
    const ctx = cv.getContext('2d');
    if(ctx && sz.w > 0 && sz.h > 0){
      drawTileContain(ctx, sheetImg, coords, sz.w, sz.h, isPortrait);
    }
  }
  // 2) Vẽ bong bóng preview nổi ngay trên ngón tay
  const popCv = $('mobScrubCanvas');
  if(popCv){
    const pctx = popCv.getContext('2d');
    if(pctx){
      pctx.fillStyle = '#09090b';
      pctx.fillRect(0, 0, popCv.width, popCv.height);
      pctx.drawImage(sheetImg, coords.sx, coords.sy, coords.sw, coords.sh, 0, 0, popCv.width, popCv.height);
    }
  }
  return true;
}

function startSpritePreloader(centerSheet){
  const mySeq = ++spriteLoadSeq;
  const total = spriteMeta.totalSheets || 0;
  if(total <= 0) return;
  const order = [];
  const seen = new Set();
  const pushS = (s) => {
    if(s < 0 || s >= total || seen.has(s) || spriteMap.has(s)) return;
    seen.add(s);
    order.push(s);
  };
  pushS(centerSheet);
  for(let off = 1; off < total; off++){
    pushS(centerSheet + off);
    pushS(centerSheet - off);
  }
  if(!order.length) return;
  let cursor = 0;
  const concurrency = Math.min(4, order.length);
  const worker = async () => {
    while(mySeq === spriteLoadSeq){
      const pos = cursor++;
      if(pos >= order.length) break;
      const s = order[pos];
      if(spriteMap.has(s)) continue;
      await new Promise((resolve) => {
        const im = new Image();
        im.decoding = 'async';
        im.onload = async () => {
          try{ if(im.decode) await im.decode(); }catch{}
          if(mySeq === spriteLoadSeq){
            spriteMap.set(s, im);
            // Nếu đang kéo đúng vào sheet vừa nạp xong thì vẽ ngay tức thì
            if(scrubbing){
              const curIt = visiblePhotos[scrubIdx];
              if(curIt && getSpriteCoords(curIt).sheetIdx === s){
                drawSpriteForIndex(scrubIdx);
              }
            }
          }
          resolve();
        };
        im.onerror = () => resolve();
        im.src = spriteUrl(s);
      });
    }
  };
  for(let w = 0; w < concurrency; w++) void worker();
}

window.addEventListener('resize', () => {
  if(photoView === 'single' && visiblePhotos[scrubbing ? scrubIdx : idx]){
    drawSpriteForIndex(scrubbing ? scrubIdx : idx);
  }
});

function cancelPreloads(){ preSeq++; for(const im of preImgs){ try{ im.src=''; }catch{} } preImgs=[]; }
function preloadAhead(cur){
  const seq = ++preSeq; preImgs = [];
  setTimeout(() => {
    if(seq !== preSeq || scrubbing) return;
    for(const off of [1,2,3,-1,-2]){
      const ti = cur + off;
      if(ti >= 0 && ti < visiblePhotos.length){
        const p = new Image(); p.decoding='async'; p.src = previewUrl(itemPath(visiblePhotos[ti]), 'loupe');
        preImgs.push(p);
      }
    }
  }, 60);
}

async function loadPhotos(){
  const dirQ = currentDir ? ('&dir=' + encodeURIComponent(currentDir)) : '';
  const res = await api('/api/photos?q=' + dirQ);
  if(!res.ok){ toast(res.error || 'Không tải được ảnh'); return; }
  currentDir = res.dirPath || (res.items && res.items[0] && res.items[0].dirPath) || currentDir;
  if(!ctrlDrive1Dir && currentDir) ctrlDrive1Dir = currentDir;
  spriteMap.clear();
  spriteLoadSeq++;
  if(res.sprite){
    spriteMeta = Object.assign({ spriteCols: 5, spriteRows: 5, tileW: 320, tileH: 213, perSheet: 25, totalSheets: 0 }, res.sprite);
  } else {
    spriteMeta = { spriteCols: 5, spriteRows: 5, tileW: 320, tileH: 213, perSheet: 25, totalSheets: Math.ceil((res.items || []).length / 25) };
  }
  allPhotos = (res.items || []).map((x, i) => {
    const fp = x.filePath || x.path || '';
    return Object.assign({}, x, { filePath: fp, path: fp, spriteIndex: typeof x.spriteIndex === 'number' ? x.spriteIndex : i });
  });
  applyClientFilters(false);
  // Nạp ngầm toàn bộ Sprite Sheets vào RAM iPhone ngay khi mở thư mục (ưu tiên quanh ảnh hiện tại)
  const curIt = visiblePhotos[idx];
  startSpritePreloader(curIt ? getSpriteCoords(curIt).sheetIdx : 0);
}
function applyClientFilters(resetIdx){
  const unratedOnly = $('chkUnrated').checked;
  visiblePhotos = unratedOnly ? allPhotos.filter(x => !x.rating && x.flag === 'none') : allPhotos.slice();
  $('photoCountTag').textContent = visiblePhotos.length + ' ảnh';
  if(resetIdx) idx = 0;
  idx = Math.max(0, Math.min(idx, Math.max(0, visiblePhotos.length - 1)));
  if(photoView === 'grid') renderGridReset(); else renderSingle();
}
$('chkUnrated').onchange = () => applyClientFilters(true);

function updateRateTrigger(it){
  const btn = $('btnRatePop');
  if(!it){ btn.textContent = '★ / 🎨'; return; }
  const dot = (it.label && COLORS[it.label])
    ? ('<span style="display:inline-block;width:9px;height:9px;border-radius:50%;background:' + COLORS[it.label] + ';border:1px solid #fff;"></span>')
    : '';
  btn.innerHTML = (it.rating > 0 ? (it.rating + '★') : '☆') + (dot ? (' ' + dot) : ' 🎨');
}

function updateScrubTrackVisual(targetIdx){
  const total = visiblePhotos.length;
  const max = Math.max(1, total - 1);
  const pct = total > 1 ? Math.max(0, Math.min(1, targetIdx / max)) : 0;
  const track = $('scrubTrack');
  const tw = track ? (track.offsetWidth || 200) : 200;
  const fill = $('scrubFill'), thumb = $('scrubThumb');
  if(fill) fill.style.transform = 'scaleX(' + pct.toFixed(4) + ')';
  if(thumb) thumb.style.transform = 'translate3d(' + (pct * tw).toFixed(1) + 'px, 0, 0)';
  $('scrubPos').textContent = total ? ((targetIdx + 1) + '/' + total) : '0/0';
}

function renderSingle(){
  resetZoom();
  const total = visiblePhotos.length;
  updateScrubTrackVisual(idx);
  $('btnPrev').disabled = idx <= 0;
  $('btnNext').disabled = idx >= total - 1;
  if(!total){
    $('singleName').textContent = 'Không có ảnh';
    $('mainPhoto').src = '';
    $('mainPhoto').style.opacity = '0';
    loadedMainPath = '';
    $('exifStrip').textContent = 'EXIF: --';
    updateRateTrigger(null);
    return;
  }
  const it = visiblePhotos[idx];
  const curPath = itemPath(it);
  $('singleName').textContent = it.name;
  updateRateTrigger(it);

  // Vẽ sẵn ô Sprite Full khung hình 100% lên #scrubCanvas bên dưới (không chớp đen, không co nhỏ)
  const drewSprite = drawSpriteForIndex(idx);
  if(loadedMainPath !== curPath){
    // Ẩn ảnh cũ khi chuyển sang ảnh mới để hiện ngay lớp Sprite Full-Frame bên dưới
    if(drewSprite) $('mainPhoto').style.opacity = '0';
  }

  // Render stars & colors inside popover
  const ss = $('starStrip'); ss.innerHTML = '';
  for(let s = 0; s <= 5; s++){
    const b = document.createElement('button'); b.type='button';
    b.className = 'star-btn' + (it.rating === s ? ' on' : '');
    b.textContent = s === 0 ? '0★' : (s + '★');
    b.onclick = () => { void mutatePhoto(it, { rating: s, flag: s > 0 ? 'pick' : 'none' }, false); $('ratePop').classList.remove('show'); $('btnRatePop').classList.remove('open'); };
    ss.appendChild(b);
  }
  const cs = $('colorStrip'); cs.innerHTML = '';
  for(const [name, hex] of Object.entries(COLORS)){
    const b = document.createElement('button'); b.type='button';
    b.className = 'clr-btn' + (it.label === name ? ' on' : '');
    b.style.background = hex;
    b.onclick = () => { void mutatePhoto(it, { label: it.label === name ? null : name }, false); $('ratePop').classList.remove('show'); $('btnRatePop').classList.remove('open'); };
    cs.appendChild(b);
  }

  // Hủy mọi request ảnh nét cũ bằng AbortController -> chỉ tải đúng 1 ảnh nét cho idx hiện tại
  const seq = ++imgLoadSeq;
  if(mainImgAbort){ try{ mainImgAbort.abort(); }catch{} mainImgAbort = null; }
  $('stageRetry').style.display = 'none';
  if($('stageRetryDetail')) $('stageRetryDetail').textContent = '';

  const loadFullImage = async (attempt) => {
    const src = previewUrl(curPath, 'loupe', attempt);
    const ac = typeof AbortController !== 'undefined' ? new AbortController() : null;
    mainImgAbort = ac;
    try{
      const resp = await fetch(src, {
        method: 'GET',
        credentials: 'same-origin',
        headers: token ? { Authorization: 'Bearer ' + token, 'x-remote-token': token } : {},
        signal: ac ? ac.signal : undefined,
      });
      if(seq !== imgLoadSeq) return;
      if(resp.status === 401){
        token = ''; localStorage.removeItem('tahy_remote_token');
        $('pinOverlay').classList.add('show');
        return;
      }
      if(!resp.ok){
        const errTxt = (await resp.text().catch(() => '')).slice(0, 120);
        throw new Error('HTTP ' + resp.status + (errTxt ? (' — ' + errTxt) : ''));
      }
      const blob = await resp.blob();
      if(seq !== imgLoadSeq) return;
      const objUrl = URL.createObjectURL(blob);
      const dec = new Image();
      dec.decoding = 'async';
      dec.src = objUrl;
      await dec.decode().catch(() => {});
      if(seq !== imgLoadSeq){
        URL.revokeObjectURL(objUrl);
        return;
      }
      const prevUrl = mainBlobUrl;
      mainBlobUrl = objUrl;
      const mp = $('mainPhoto');
      mp.src = objUrl;
      mp.style.opacity = '1';
      loadedMainPath = curPath;
      $('stageRetry').style.display = 'none';
      if(prevUrl) setTimeout(() => URL.revokeObjectURL(prevUrl), 500);
    }catch(e){
      if(seq !== imgLoadSeq) return;
      if(e && e.name === 'AbortError') return;
      if(attempt < 2){
        setTimeout(() => { if(seq === imgLoadSeq) void loadFullImage(attempt + 1); }, 400);
      } else {
        if($('stageRetryDetail')) $('stageRetryDetail').textContent = (e && e.message ? e.message : 'failed') + ' · ' + maskTokenInUrl(src);
        $('stageRetry').style.display = 'flex';
      }
    }
  };
  void loadFullImage(0);
  preloadAhead(idx);

  // Lazy EXIF (hủy request cũ qua AbortController khi tua/chuyển ảnh nhanh)
  const exSeq = ++exifSeq;
  if(exifAbort){ try{ exifAbort.abort(); }catch{} }
  exifAbort = typeof AbortController !== 'undefined' ? new AbortController() : null;
  $('exifStrip').textContent = it.name;
  api('/api/exif?path=' + encodeURIComponent(curPath), exifAbort ? { signal: exifAbort.signal } : {}).then((r) => {
    if(exSeq !== exifSeq || !r) return;
    const e = (r.exif && typeof r.exif === 'object') ? r.exif : r;
    const tech = [e.camera, e.lens, e.focalLength, e.aperture, e.shutter, e.iso].filter(Boolean);
    const meta = [e.dims, e.sizeLabel, e.dateLabel].filter(Boolean);
    const parts = tech.length ? tech.concat(meta.slice(0, 1)) : [e.fileName || it.name].concat(meta);
    $('exifStrip').textContent = parts.filter(Boolean).join(' · ') || it.name;
  }).catch(() => {
    if(exSeq === exifSeq) $('exifStrip').textContent = it.name;
  });
}
$('btnStageRetry').onclick = () => renderSingle();

async function mutatePhoto(it, patch, advance=true){
  const prev = { rating: it.rating, label: it.label, flag: it.flag };
  undoStack.push({ item: it, prev, prevIdx: idx });
  if(undoStack.length > 40) undoStack.shift();
  Object.assign(it, patch);
  updateRateTrigger(it);
  try{
    await api('/api/rate', { method:'POST', body: JSON.stringify({ dirPath: currentDir, filePath: itemPath(it), rating: it.rating, label: it.label, flag: it.flag }) });
  }catch{ toast('⚠️ Lỗi lưu .xmp'); }
  if(advance && idx < visiblePhotos.length - 1) idx++;
  renderSingle();
}
$('btnPick').onclick = () => {
  const it = visiblePhotos[idx]; if(!it) return;
  const nextStar = it.rating > 0 ? it.rating : defaultPickStar;
  void mutatePhoto(it, { rating: nextStar, flag: 'pick' }, true);
};
$('btnReject').onclick = () => {
  const it = visiblePhotos[idx]; if(!it) return;
  void mutatePhoto(it, { rating: 0, flag: 'reject' }, true);
};
$('btnUndo').onclick = async () => {
  const last = undoStack.pop();
  if(!last){ toast('Chưa có thao tác để hoàn tác'); return; }
  Object.assign(last.item, last.prev);
  idx = Math.max(0, Math.min(last.prevIdx, Math.max(0, visiblePhotos.length - 1)));
  await api('/api/rate', { method:'POST', body: JSON.stringify({ dirPath: currentDir, filePath: itemPath(last.item), rating: last.item.rating, label: last.item.label, flag: last.item.flag }) }).catch(()=>{});
  renderSingle();
  toast('↺ Đã hoàn tác');
};
function goPrev(){ cancelPreloads(); if(idx > 0){ idx--; renderSingle(); } }
function goNext(){ cancelPreloads(); if(idx < visiblePhotos.length - 1){ idx++; renderSingle(); } }
$('btnPrev').onclick = (e) => { if(e) e.stopPropagation(); goPrev(); };
$('btnNext').onclick = (e) => { if(e) e.stopPropagation(); goNext(); };

// Download 100% original photo
$('btnDownloadCur').onclick = () => {
  const it = visiblePhotos[idx]; if(!it) return;
  const a = document.createElement('a');
  a.href = withAuth('/api/download?path=' + encodeURIComponent(itemPath(it)));
  a.download = it.name; document.body.appendChild(a); a.click(); a.remove();
  toast('⬇ Đang tải ảnh gốc ' + it.name);
};

// === v1.9.2: Custom Touch Scrubber 60-120fps (0 HTTP request khi đang kéo · Full khung hình 100% trên Canvas) ===
let scrubbing = false, scrubIdx = 0, scrubPauseTm = 0, scrubRaf = 0;
let scrubTrackRect = null, scrubWrapWidth = 0, scrubTrackLeftInWrap = 0;

function calcScrubIndexFromClientX(clientX){
  const total = visiblePhotos.length;
  if(total <= 1 || !scrubTrackRect || scrubTrackRect.width <= 0) return 0;
  const pct = Math.max(0, Math.min(1, (clientX - scrubTrackRect.left) / scrubTrackRect.width));
  return Math.round(pct * (total - 1));
}

function paintScrubFrame(){
  scrubRaf = 0;
  const total = visiblePhotos.length;
  if(!total) return;
  const max = Math.max(1, total - 1);
  const pct = total > 1 ? (scrubIdx / max) : 0;
  const tw = scrubTrackRect ? scrubTrackRect.width : 200;

  // 1) Cập nhật thanh tiến trình cam & nút kéo bằng GPU transform (0 layout reflow)
  $('scrubFill').style.transform = 'scaleX(' + pct.toFixed(4) + ')';
  $('scrubThumb').style.transform = 'translate3d(' + (pct * tw).toFixed(1) + 'px, 0, 0)';
  $('scrubPos').textContent = (scrubIdx + 1) + '/' + total;

  // 2) Di chuyển bong bóng preview nổi trên ngón tay (clamp không tràn mép trái/phải)
  const pop = $('mobScrubPop');
  const popW = 128;
  const rawX = scrubTrackLeftInWrap + pct * tw - popW / 2;
  const clampedX = Math.max(8, Math.min(Math.max(8, scrubWrapWidth - popW - 8), rawX));
  pop.style.transform = 'translate3d(' + clampedX.toFixed(1) + 'px, 0, 0)';
  pop.classList.add('show');

  const it = visiblePhotos[scrubIdx];
  if(it){
    $('singleName').textContent = it.name;
    $('mobScrubNum').textContent = '#' + (scrubIdx + 1) + ' / ' + total;
    $('mobScrubName').textContent = it.name;

    // 3) Vẽ ngay ô Sprite 320×213 từ RAM lên #scrubCanvas Full 100% khung hình (0 HTTP request!)
    const drew = drawSpriteForIndex(scrubIdx);
    const fp = itemPath(it);
    if(fp === loadedMainPath){
      $('mainPhoto').style.opacity = '1';
    } else if(drew){
      $('mainPhoto').style.opacity = '0';
    }
  }
}

function beginScrubAt(clientX){
  if(!visiblePhotos.length) return;
  const track = $('scrubTrack'), wrap = $('mobScrubWrap');
  scrubTrackRect = track.getBoundingClientRect();
  const wrapRect = wrap.getBoundingClientRect();
  scrubWrapWidth = wrapRect.width || window.innerWidth;
  scrubTrackLeftInWrap = scrubTrackRect.left - wrapRect.left;

  scrubbing = true;
  // Hủy ngay mọi request ảnh nét & preload cũ đang chạy dở
  imgLoadSeq++;
  if(mainImgAbort){ try{ mainImgAbort.abort(); }catch{} mainImgAbort = null; }
  cancelPreloads();
  if(exifAbort){ try{ exifAbort.abort(); }catch{} exifAbort = null; }
  resetZoom();
  moveScrubAt(clientX);
}

function moveScrubAt(clientX){
  if(!scrubbing) return;
  const nextV = calcScrubIndexFromClientX(clientX);
  scrubIdx = nextV;
  if(!scrubRaf) scrubRaf = requestAnimationFrame(paintScrubFrame);

  // Nếu ngón tay dừng đứng yên > 140ms: nạp đúng 1 ảnh nét cho vị trí hiện tại
  clearTimeout(scrubPauseTm);
  scrubPauseTm = setTimeout(() => {
    if(!scrubbing) return;
    idx = scrubIdx;
    renderSingle();
  }, 140);
}

function commitScrub(){
  if(!scrubbing) return;
  scrubbing = false;
  clearTimeout(scrubPauseTm);
  if(scrubRaf){ cancelAnimationFrame(scrubRaf); scrubRaf = 0; }
  $('mobScrubPop').classList.remove('show');
  cancelPreloads();
  if(exifAbort){ try{ exifAbort.abort(); }catch{} exifAbort = null; }
  idx = Math.max(0, Math.min(scrubIdx, Math.max(0, visiblePhotos.length - 1)));
  renderSingle();
  // Đẩy ưu tiên preload các Sprite Sheet quanh vị trí vừa nhảy tới
  const curIt = visiblePhotos[idx];
  if(curIt) startSpritePreloader(getSpriteCoords(curIt).sheetIdx);
}

(function bindCustomScrubber(){
  const track = $('scrubTrack');
  if(!track) return;
  // Touch native iOS Safari (passive: false để chặn cuộn/khựng tuyệt đối)
  track.addEventListener('touchstart', (e) => {
    if(!e.touches.length) return;
    e.preventDefault();
    beginScrubAt(e.touches[0].clientX);
  }, { passive: false });
  track.addEventListener('touchmove', (e) => {
    if(!scrubbing || !e.touches.length) return;
    e.preventDefault();
    moveScrubAt(e.touches[0].clientX);
  }, { passive: false });
  track.addEventListener('touchend', (e) => {
    if(!scrubbing) return;
    e.preventDefault();
    commitScrub();
  }, { passive: false });
  track.addEventListener('touchcancel', () => commitScrub(), { passive: true });

  // Fallback chuột / Pointer cho desktop & iPad có trackpad
  let mouseDown = false;
  track.addEventListener('mousedown', (e) => {
    e.preventDefault();
    mouseDown = true;
    beginScrubAt(e.clientX);
  });
  window.addEventListener('mousemove', (e) => {
    if(!mouseDown || !scrubbing) return;
    moveScrubAt(e.clientX);
  });
  window.addEventListener('mouseup', () => {
    if(!mouseDown) return;
    mouseDown = false;
    commitScrub();
  });
})();

// 60fps Natural 2-Finger Pinch-to-Zoom (1x-5x at exact midpoint) + 1-finger pan + Double-Tap 2.5x + Swipe at 1x
(function bindStageGestures(){
  const st = $('singleStage');
  const isUiTarget = (el) => Boolean(el && el.closest && el.closest('button, .stage-hud, .nav-circle, .stage-retry, a, input'));
  let sx=0, sy=0, px=0, py=0, panOn=false, lastTap=0, hadPinch=false;
  let pDist=0, pScale=1, pMidX=0, pMidY=0, pTx=0, pTy=0;
  st.addEventListener('touchstart', (e) => {
    if(isUiTarget(e.target)) return;
    if(e.touches.length === 2){
      hadPinch = true; panOn = false;
      pDist = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY) || 1;
      pScale = zScale; pTx = zTx; pTy = zTy;
      pMidX = (e.touches[0].clientX + e.touches[1].clientX) / 2;
      pMidY = (e.touches[0].clientY + e.touches[1].clientY) / 2;
    } else if(e.touches.length === 1){
      const now = Date.now(), t = e.touches[0];
      if(now - lastTap < 280){ lastTap = 0; if(zScale > 1.1) resetZoom(true); else setZoomAt(2.5, t.clientX, t.clientY, true); return; }
      lastTap = now; sx = px = t.clientX; sy = py = t.clientY; panOn = zScale > 1.05;
    }
  }, { passive: true });
  st.addEventListener('touchmove', (e) => {
    if(isUiTarget(e.target)) return;
    if(e.touches.length === 2 && pDist > 0){
      e.preventDefault();
      const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
      const midX = (e.touches[0].clientX + e.touches[1].clientX) / 2;
      const midY = (e.touches[0].clientY + e.touches[1].clientY) / 2;
      const ns = Math.max(1, Math.min(5, pScale * (d / pDist)));
      if(ns <= 1.02){ resetZoom(); return; }
      const r = st.getBoundingClientRect(), cx0 = r.left + r.width/2, cy0 = r.top + r.height/2;
      const rt = ns / pScale;
      zScale = ns;
      zTx = (midX - cx0) - ((pMidX - cx0) - pTx) * rt;
      zTy = (midY - cy0) - ((pMidY - cy0) - pTy) * rt;
      clampPan(); applyZoom();
    } else if(e.touches.length === 1 && panOn && zScale > 1.05){
      e.preventDefault();
      const t = e.touches[0]; zTx += t.clientX - px; zTy += t.clientY - py; px = t.clientX; py = t.clientY; clampPan(); applyZoom();
    }
  }, { passive: false });
  st.addEventListener('touchend', (e) => {
    if(isUiTarget(e.target)) return;
    if(e.touches.length < 2) pDist = 0;
    if(e.touches.length === 0){
      if(hadPinch || panOn || zScale > 1.05){ hadPinch = false; panOn = false; return; }
      if(e.changedTouches.length){
        const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy;
        if(Math.abs(dx) >= 45 && Math.abs(dx) > Math.abs(dy) * 1.2){
          if(dx < 0) goNext(); else goPrev();
        }
      }
    }
  }, { passive: true });
  st.addEventListener('dblclick', (e) => { if(isUiTarget(e.target)) return; if(zScale > 1.1) resetZoom(true); else setZoomAt(2.5, e.clientX, e.clientY, true); });
})();

// Disk & Folder Browser (with optional + Create Folder on SSD)
async function openDiskBrowser(title, startDir, allowMkdir, onPick){
  $('browseTitle').textContent = title;
  browseAllowMkdir = Boolean(allowMkdir);
  browseTargetCallback = onPick;
  $('browseOverlay').classList.add('show');
  await loadBrowseLevel(startDir || '');
}
async function loadBrowseLevel(dir){
  $('browseList').innerHTML = '<div style="text-align:center;padding:20px;color:var(--muted);font-size:12px;">Đang tải...</div>';
  const res = await api('/api/browse?dir=' + encodeURIComponent(dir || ''));
  if(!res.ok){ toast(res.error || 'Không mở được thư mục'); return; }
  browseCurrent = res.currentDir || '';
  browseParent = res.parentDir || '';
  $('browsePath').textContent = browseCurrent ? shortPathLabel(browseCurrent) : 'Các ổ đĩa trên Mac';
  $('browseUp').disabled = Boolean(res.atDrivesRoot);
  $('browseSelectHere').disabled = !browseCurrent;
  $('browseMkdirBar').style.display = (browseAllowMkdir && browseCurrent) ? 'flex' : 'none';
  const list = $('browseList'); list.innerHTML = '';
  if(!(res.entries || []).length){
    list.innerHTML = '<div style="text-align:center;padding:18px;color:var(--muted);font-size:12px;">Không có thư mục con. Bấm "✓ Chọn ở đây".</div>';
    return;
  }
  for(const e of res.entries){
    const b = document.createElement('button'); b.type='button'; b.className='dir-item';
    b.innerHTML = '<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + (e.isDrive ? e.name : ('📁 ' + e.name)) + '</span><span style="color:var(--muted);">›</span>';
    b.onclick = () => void loadBrowseLevel(e.path);
    list.appendChild(b);
  }
}
$('browseUp').onclick = () => void loadBrowseLevel(browseParent);
$('browseClose').onclick = () => $('browseOverlay').classList.remove('show');
$('browseSelectHere').onclick = () => {
  if(!browseCurrent) return;
  $('browseOverlay').classList.remove('show');
  if(browseTargetCallback) browseTargetCallback(browseCurrent);
};
$('browseMkdirBtn').onclick = async () => {
  const name = $('browseNewName').value.trim();
  if(!name || !browseCurrent) return;
  const res = await api('/api/browse/mkdir', { method:'POST', body: JSON.stringify({ parentDir: browseCurrent, name }) });
  if(!res.ok){ toast(res.error || 'Không tạo được thư mục'); return; }
  $('browseNewName').value = '';
  toast('📁 Đã tạo: ' + res.folder.name);
  await loadBrowseLevel(res.folder.path);
};

$('btnBrowseRoot').onclick = () => openDiskBrowser('📁 Chọn thư mục Show để lọc ảnh', currentDir, false, async (dir) => {
  await api('/api/set-root', { method:'POST', body: JSON.stringify({ dir }) });
  currentDir = dir; idx = 0;
  toast('📁 Đã đổi Show: ' + shortPathLabel(dir));
  await loadPhotos();
});

// Collect Selects
$('btnCollectOpen').onclick = () => $('collectOverlay').classList.add('show');
$('collectClose').onclick = () => $('collectOverlay').classList.remove('show');
$('btnDoCollect').onclick = async () => {
  $('collectOverlay').classList.remove('show');
  const res = await api('/api/control/collect-selects', {
    method: 'POST',
    body: JSON.stringify({
      dir: currentDir,
      minRating: Number($('colMinRating').value),
      label: $('colLabel').value || '',
      autoUpload: $('colAutoUp').checked,
      accountId: $('ctrlAccSel').value || 'primary',
      driveFolderId: ctrlDriveFolderId,
    }),
  });
  if(!res.ok){ toast(res.error || 'Không gom được ảnh'); return; }
  toast('📦 Đang gom ảnh trên Mac...');
  switchMainTab('control');
};

// =========================================================================
// TAB 2: 🎛 ĐIỀU KHIỂN (2 sub-tab: Chép & Chạy chuỗi | Link Drive thợ phụ)
// =========================================================================
function switchControlSub(sub){
  const isCopy = sub === 'copy';
  $('subCtrlCopy').classList.toggle('active', isCopy);
  $('subCtrlAssist').classList.toggle('active', !isCopy);
  $('ctrlSubCopyPane').style.display = isCopy ? 'flex' : 'none';
  $('ctrlSubAssistPane').style.display = isCopy ? 'none' : 'flex';
}
$('subCtrlCopy').onclick = () => switchControlSub('copy');
$('subCtrlAssist').onclick = () => switchControlSub('assist');
function renderJob(job){
  if(!job) return;
  $('jobPct').textContent = job.running ? (job.percent + '%' + (job.speedMBs ? (' · ' + job.speedMBs.toFixed(0) + ' MB/s') : '')) : (job.error ? 'Lỗi' : 'Sẵn sàng');
  $('jobStage').textContent = job.stage || 'Sẵn sàng';
  $('jobBar').style.width = (job.percent || 0) + '%';
  const hasRoute = Boolean(job.sourceText || job.destText);
  $('jobRouteBox').style.display = hasRoute ? 'block' : 'none';
  if(hasRoute){
    $('jobFromText').textContent = job.sourceText || '—';
    $('jobToText').textContent = job.destText || '—';
  }
  const driveLink = job.resultLink || job.destLink || '';
  lastJobResultLink = driveLink;
  const showAct = Boolean(job.error || driveLink);
  $('jobActions').style.display = showAct ? 'flex' : 'none';
  $('btnRetryUpload').style.display = job.error ? 'inline-flex' : 'none';
  $('btnOpenJobDrive').style.display = driveLink ? 'inline-flex' : 'none';
  if(driveLink) $('btnOpenJobDrive').href = driveLink;
  $('btnCopyJobLink').style.display = driveLink ? 'inline-flex' : 'none';
}
$('btnCopyJobLink').onclick = () => { if(lastJobResultLink){ copyTextSafe(lastJobResultLink).then(() => toast('📋 Đã copy link!')); } };
$('btnRetryUpload').onclick = async () => {
  const res = await api('/api/control/retry-upload', { method:'POST', body: JSON.stringify({}) });
  toast(res.ok ? '↻ Đã chạy lại trên Mac' : (res.error || 'Không có tác vụ để chạy lại'));
};

function syncControlDisplays(){
  $('ctrlSourceDisplay').textContent = ctrlSourceDir ? shortPathLabel(ctrlSourceDir) : 'Chưa chọn nguồn';
  $('ctrlD1Display').textContent = ctrlDrive1Dir ? shortPathLabel(ctrlDrive1Dir) : 'Chưa chọn thư mục Ổ 1';
  $('ctrlDriveDisplay').textContent = ctrlDriveFolderName || 'Chưa chọn thư mục Drive';

  const ctrlAccSel = $('ctrlAccSel');
  const ctrlAccEmail = ctrlAccSel && ctrlAccSel.selectedOptions && ctrlAccSel.selectedOptions[0] ? ctrlAccSel.selectedOptions[0].textContent : '';
  const copyFrom = ctrlSourceDir || ctrlDrive1Dir || '';
  const copyToParts = [];
  if(ctrlDrive1Dir) copyToParts.push(ctrlDrive1Dir);
  if(ctrlDriveFolderName) copyToParts.push((ctrlAccEmail ? ctrlAccEmail + ' / ' : '') + ctrlDriveFolderName);
  if(copyFrom && copyToParts.length){
    $('ctrlCopyRouteBox').style.display = 'block';
    $('ctrlCopyFromText').textContent = copyFrom;
    $('ctrlCopyToText').textContent = copyToParts.join('  →  ');
  } else {
    $('ctrlCopyRouteBox').style.display = 'none';
  }

  const assistAccSel = $('assistAccSel');
  const assistAccEmail = assistAccSel && assistAccSel.selectedOptions && assistAccSel.selectedOptions[0] ? assistAccSel.selectedOptions[0].textContent : '';
  const assistSrc = ($('assistLink') && $('assistLink').value || '').trim();
  let assistTo = '';
  if(assistMode === 'local'){
    $('assistAccWrap').style.display = 'none';
    $('assistDestLabel').textContent = 'Thư mục đích trên SSD / Máy';
    assistTo = assistSsdDir || ctrlDrive1Dir || '';
    $('assistDestDisplay').textContent = assistTo ? shortPathLabel(assistTo) : 'Chưa chọn thư mục SSD';
    $('btnAssistRun').textContent = '⬇ Bắt đầu tải về SSD';
  } else {
    $('assistAccWrap').style.display = 'block';
    $('assistDestLabel').textContent = 'Thư mục đích trên Google Drive';
    const dName = assistDriveFolderName || ctrlDriveFolderName || '';
    assistTo = dName ? ((assistAccEmail ? assistAccEmail + ' / ' : '') + dName) : '';
    $('assistDestDisplay').textContent = dName || 'Chưa chọn thư mục Drive';
    $('btnAssistRun').textContent = '⇄ Bắt đầu copy sang Drive';
  }
  if(assistSrc || assistTo){
    $('assistRouteBox').style.display = 'block';
    $('assistFromText').textContent = assistSrc || 'Chưa dán link nguồn';
    $('assistToText').textContent = assistTo || 'Chưa chọn đích';
  } else {
    $('assistRouteBox').style.display = 'none';
  }
}
$('assistLink').addEventListener('input', syncControlDisplays);
$('ctrlAccSel').addEventListener('change', syncControlDisplays);
$('assistAccSel').addEventListener('change', syncControlDisplays);

async function loadControlState(){
  const st = await api('/api/control/state');
  if(!st.ok) return;
  renderJob(st.job);
  if(st.rootDir){
    if(!ctrlDrive1Dir) ctrlDrive1Dir = st.rootDir;
    if(!assistSsdDir) assistSsdDir = st.rootDir;
  }
  const cardSel = $('ctrlCardSel');
  const prevCard = cardSel.value;
  cardSel.innerHTML = '';
  const drives = st.drives || [];
  if(!drives.length){
    cardSel.innerHTML = '<option value="">Chưa gắn thẻ nhớ / ổ nguồn</option>';
  } else {
    for(const d of drives){
      const o = document.createElement('option');
      o.value = d.mountPath;
      o.textContent = (d.isRemovable ? '💳 ' : '💾 ') + d.label + ' (Trống ' + d.freeLabel + ')';
      cardSel.appendChild(o);
    }
    if(prevCard && drives.some(d => d.mountPath === prevCard)) cardSel.value = prevCard;
    if(!ctrlSourceDir) ctrlSourceDir = cardSel.value || '';
  }

  const accs = (st.accounts || []).filter(a => a.signedIn);
  for(const selId of ['ctrlAccSel', 'assistAccSel']){
    const sel = $(selId), prev = sel.value;
    sel.innerHTML = '';
    if(!accs.length){
      sel.innerHTML = '<option value="primary">Chưa đăng nhập Drive</option>';
    } else {
      for(const a of accs){
        const o = document.createElement('option');
        o.value = a.accountId || 'primary';
        o.textContent = a.email || a.label || 'Primary';
        sel.appendChild(o);
      }
      if(prev && accs.some(a => (a.accountId || 'primary') === prev)) sel.value = prev;
    }
  }

  const cpBox = $('cpList'); cpBox.innerHTML = '';
  for(const cp of (st.checkpoints || [])){
    const b = document.createElement('button'); b.type='button'; b.className='btn btn-sm';
    b.textContent = '↻ Tiếp tục upload: ' + cp.projectName + ' (' + cp.doneCount + '/' + cp.totalCount + ')';
    b.onclick = async () => {
      const r = await api('/api/control/retry-upload', { method:'POST', body: JSON.stringify({ checkpointId: cp.id }) });
      toast(r.ok ? '↻ Đang resume upload...' : (r.error || 'Lỗi'));
    };
    cpBox.appendChild(b);
  }
  syncControlDisplays();
}

$('ctrlCardSel').onchange = () => {
  ctrlSourceDir = $('ctrlCardSel').value || '';
  syncControlDisplays();
};
$('btnPickSourceSub').onclick = () => {
  const start = ctrlSourceDir || $('ctrlCardSel').value || '';
  openDiskBrowser('📁 Chọn thư mục con nguồn (Thẻ nhớ / Ổ)', start, false, (dir) => {
    ctrlSourceDir = dir;
    syncControlDisplays();
    toast('📁 Nguồn: ' + shortPathLabel(dir));
  });
};

// File type filter chips
for(const btn of $('fileFilterChips').querySelectorAll('.chip')){
  btn.onclick = () => {
    ctrlFileFilter = btn.dataset.ff || 'all';
    for(const b of $('fileFilterChips').querySelectorAll('.chip')) b.classList.toggle('on', b === btn);
  };
}

$('btnPickD1').onclick = () => openDiskBrowser('💾 Chọn / Tạo thư mục Ổ 1 (chính)', ctrlDrive1Dir, true, (dir) => {
  ctrlDrive1Dir = dir; syncControlDisplays(); toast('💾 Ổ 1: ' + shortPathLabel(dir));
});

// Drive Folder Picker + Create Folder
async function openDrivePicker(accountId, onPick){
  dpAccountId = accountId || 'primary';
  dpTargetCallback = onPick;
  dpStack = [{ id: 'root', name: 'My Drive' }];
  $('drivePickOverlay').classList.add('show');
  await loadDriveLevel('root');
}
async function loadDriveLevel(parentId){
  $('dpTrail').textContent = dpStack.map(x => x.name).join(' › ');
  $('dpBack').disabled = dpStack.length <= 1;
  $('dpList').innerHTML = '<div style="text-align:center;padding:20px;color:var(--muted);font-size:12px;">Đang tải Drive...</div>';
  const res = await api('/api/drive/folders?accountId=' + encodeURIComponent(dpAccountId) + '&parentId=' + encodeURIComponent(parentId));
  const list = $('dpList'); list.innerHTML = '';
  if(!res.ok){ list.innerHTML = '<div style="padding:14px;color:#f87171;font-size:12px;">' + (res.error || 'Lỗi tải Drive') + '</div>'; return; }
  const folders = res.folders || [];
  if(!folders.length){
    list.innerHTML = '<div style="text-align:center;padding:18px;color:var(--muted);font-size:12px;">Không có thư mục con. Bấm "✓ Chọn ở đây".</div>';
    return;
  }
  for(const f of folders){
    const b = document.createElement('button'); b.type='button'; b.className='dir-item';
    b.innerHTML = '<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">📁 ' + f.name + '</span><span style="color:var(--muted);">›</span>';
    b.onclick = () => { dpStack.push({ id: f.id, name: f.name }); void loadDriveLevel(f.id); };
    list.appendChild(b);
  }
}
$('dpBack').onclick = () => { if(dpStack.length > 1){ dpStack.pop(); void loadDriveLevel(dpStack[dpStack.length - 1].id); } };
$('dpClose').onclick = () => $('drivePickOverlay').classList.remove('show');
$('dpUseHere').onclick = () => {
  const cur = dpStack[dpStack.length - 1];
  const full = dpStack.map(x => x.name).join(' › ');
  $('drivePickOverlay').classList.remove('show');
  if(dpTargetCallback) dpTargetCallback(cur.id, full);
};
$('dpCreateBtn').onclick = async () => {
  const name = $('dpNewName').value.trim(); if(!name) return;
  const cur = dpStack[dpStack.length - 1];
  const res = await api('/api/drive/create-folder', { method:'POST', body: JSON.stringify({ accountId: dpAccountId, parentId: cur.id, name }) });
  if(!res.ok || !res.folder){ toast(res.error || 'Không tạo được thư mục'); return; }
  $('dpNewName').value = '';
  dpStack.push({ id: res.folder.id, name: res.folder.name });
  toast('☁ Đã tạo: ' + res.folder.name);
  await loadDriveLevel(res.folder.id);
};

$('btnPickDriveFolder').onclick = () => openDrivePicker($('ctrlAccSel').value || 'primary', (id, full) => {
  ctrlDriveFolderId = id; ctrlDriveFolderName = full; syncControlDisplays();
});

async function runPipeline(mode){
  const res = await api('/api/control/run-pipeline', {
    method: 'POST',
    body: JSON.stringify({
      mode,
      showName: $('ctrlShowName').value.trim() || undefined,
      cardDir: ctrlSourceDir || $('ctrlCardSel').value || '',
      drive1Dir: ctrlDrive1Dir,
      accountId: $('ctrlAccSel').value || 'primary',
      driveFolderId: ctrlDriveFolderId,
      fileFilter: ctrlFileFilter,
    }),
  });
  toast(res.ok ? '🚀 Đã khởi chạy trên Mac!' : (res.error || 'Lỗi chạy chuỗi'));
  if(res.ok) pollHealth();
}
$('btnRunCardD1').onclick = () => void runPipeline('card-to-d1');
$('btnRunD1Drive').onclick = () => void runPipeline('d1-to-drive');
$('btnRunFullChain').onclick = () => void runPipeline('full-chain');

// Assistant Drive Link Transfer (SSD or Drive + Create Folder)
$('btnAssistModeSsd').onclick = () => {
  assistMode = 'local';
  $('btnAssistModeSsd').classList.add('on');
  $('btnAssistModeDrive').classList.remove('on');
  syncControlDisplays();
};
$('btnAssistModeDrive').onclick = () => {
  assistMode = 'drive';
  $('btnAssistModeDrive').classList.add('on');
  $('btnAssistModeSsd').classList.remove('on');
  syncControlDisplays();
};
$('btnPickAssistDest').onclick = () => {
  if(assistMode === 'local'){
    openDiskBrowser('💾 Chọn / Tạo thư mục SSD lưu file thợ phụ', assistSsdDir || ctrlDrive1Dir, true, (dir) => {
      assistSsdDir = dir; syncControlDisplays();
    });
  } else {
    openDrivePicker($('assistAccSel').value || 'primary', (id, full) => {
      assistDriveFolderId = id; assistDriveFolderName = full; syncControlDisplays();
    });
  }
};
$('btnAssistRun').onclick = async () => {
  const sourceLink = $('assistLink').value.trim();
  if(!sourceLink){ toast('Hãy dán link Google Drive thợ phụ gửi'); return; }
  const res = await api('/api/control/transfer-link', {
    method: 'POST',
    body: JSON.stringify({
      sourceLink,
      targetMode: assistMode,
      destDir: assistSsdDir || ctrlDrive1Dir,
      sourceAccountId: $('ctrlAccSel').value || 'primary',
      destAccountId: $('assistAccSel').value || 'primary',
      destFolderId: assistDriveFolderId || ctrlDriveFolderId,
      destFolderName: assistDriveFolderName || ctrlDriveFolderName || '',
    }),
  });
  toast(res.ok ? (assistMode === 'local' ? '⬇ Đang tải về SSD...' : '⇄ Đang copy sang Drive...') : (res.error || 'Lỗi'));
  if(res.ok) pollHealth();
};

// =========================================================================
// TAB 3: 🔗 LINK KHÁCH (3 tab EVENT | WEDDING | OTHER + Ultra-compact Accordion)
// =========================================================================
function getMobPublicUrl(link, ov){
  const pathPart = link.slug ? ('/' + link.slug) : ('/client/' + link.token);
  if(link.sourceType === 'drive' && ov && ov.cloudEnabled && ov.cloudOrigin){
    return ov.cloudOrigin.replace(/\\/+$/, '') + pathPart;
  }
  const base = ((ov && (ov.tunnelOrigin || ov.lanOrigin)) || window.location.origin).replace(/\\/+$/, '');
  return base + pathPart;
}

function renderMobileClientLinks(){
  const ov = mobLinksOverview;
  const box = $('mobClientLinksList');
  if(!ov){ box.innerHTML = ''; return; }
  const links = ov.links || [];
  const counts = { event: 0, wedding: 0, other: 0 };
  for(const l of links){
    const c = (l.category === 'wedding' || l.category === 'other') ? l.category : 'event';
    counts[c]++;
  }
  $('catTabAll').textContent = 'Tất cả (' + links.length + ')';
  $('catTabEvent').textContent = 'EVENT (' + counts.event + ')';
  $('catTabWedding').textContent = 'WEDDING (' + counts.wedding + ')';
  $('catTabOther').textContent = 'OTHER (' + counts.other + ')';
  $('catTabAll').classList.toggle('active', mobActiveCat === 'all');
  $('catTabEvent').classList.toggle('active', mobActiveCat === 'event');
  $('catTabWedding').classList.toggle('active', mobActiveCat === 'wedding');
  $('catTabOther').classList.toggle('active', mobActiveCat === 'other');

  const q = normalizeVi(($('mobLinkSearch').value || '').trim());
  const filtered = links.filter((l) => {
    const c = (l.category === 'wedding' || l.category === 'other') ? l.category : 'event';
    if(mobActiveCat !== 'all' && c !== mobActiveCat) return false;
    if(q){
      const hay = normalizeVi((l.title || '') + ' ' + (l.albumDir || '') + ' ' + (l.driveFolderPath || '') + ' ' + (l.slug || ''));
      if(!hay.includes(q)) return false;
    }
    return true;
  });

  box.innerHTML = '';
  if(!filtered.length){
    box.innerHTML = '<div class="card-box" style="text-align:center;color:var(--muted);font-size:12px;padding:18px;">Chưa có album nào' + (mobActiveCat === 'all' ? '.' : (' trong mục ' + mobActiveCat.toUpperCase() + '.')) + '</div>';
    return;
  }

  for(const l of filtered){
    const isOpen = mobExpandedToken === l.token;
    const isCloud = Boolean(l.sourceType === 'drive' && ov.cloudEnabled && ov.cloudOrigin);
    const url = getMobPublicUrl(l, ov);
    const card = document.createElement('div');
    card.className = 'acc-card' + (isOpen ? ' open' : '');

    // Compact header: FULL album title (no truncation!) + category badge + status + chevron
    const catLbl = l.category === 'wedding' ? 'WEDDING' : (l.category === 'other' ? 'OTHER' : 'EVENT');
    const head = document.createElement('div');
    head.className = 'acc-head';
    head.innerHTML =
      '<div class="acc-title">' + (l.title || 'Album').replace(/[<>&]/g, '') + '</div>' +
      '<div class="acc-meta">' +
        '<span class="pill" style="font-size:9.5px;padding:1px 6px;color:#fdba74;border-color:rgba(240,90,26,.35);">' + catLbl + '</span>' +
        (isCloud ? '<span style="font-size:11px;" title="Cloud 24/7">☁️</span>' : '') +
        '<span class="acc-dot" style="background:' + (l.isActive ? '#22c55e' : '#71717a') + ';" title="' + (l.isActive ? 'Đang mở' : 'Tạm khóa') + '"></span>' +
        '<span class="acc-chev">▾</span>' +
      '</div>';
    head.onclick = () => {
      mobExpandedToken = isOpen ? null : l.token;
      renderMobileClientLinks();
    };

    const body = document.createElement('div');
    body.className = 'acc-body';
    if(isOpen){
      const urlRow = document.createElement('div');
      urlRow.style.cssText = 'display:flex;align-items:center;gap:6px;';
      const urlTxt = document.createElement('div');
      urlTxt.style.cssText = 'flex:1;min-width:0;font-size:11px;font-family:monospace;color:#fdba74;word-break:break-all;background:var(--sub);padding:6px 8px;border-radius:8px;border:1px solid var(--border);';
      urlTxt.textContent = url;
      const copyBtn = document.createElement('button');
      copyBtn.type = 'button'; copyBtn.className = 'btn btn-orange btn-sm'; copyBtn.style.flexShrink = '0';
      copyBtn.textContent = '📋 Copy Link';
      copyBtn.onclick = () => {
        const txt = l.pin ? (url + '\\nMã PIN mở album: ' + l.pin) : url;
        copyTextSafe(txt).then((ok) => toast(ok ? '📋 Đã copy Link!' : '⚠️ Không copy được'));
      };
      urlRow.append(urlTxt, copyBtn);

      const info = document.createElement('div');
      info.style.cssText = 'font-size:11px;color:var(--muted);line-height:1.4;word-break:break-word;';
      info.textContent =
        (l.sourceType === 'drive' ? '☁ Drive: ' + (l.driveFolderPath || l.driveFolderId || '') : '💾 SSD: ' + (l.albumDir || '')) +
        ' · ❤️ ' + (l.pickedFiles ? l.pickedFiles.length : 0) + (l.pin ? (' · PIN: ' + l.pin) : '');

      const swRow = document.createElement('div');
      swRow.className = 'ios-sw-grid';
      const toggles = [
        { k: 'watermarkEnabled', label: 'Watermark', on: Boolean(l.watermarkEnabled), em: false },
        { k: 'allowDownload', label: 'Tải ảnh gốc', on: Boolean(l.allowDownload), em: true },
        { k: 'allowSelection', label: 'Chọn ảnh', on: l.allowSelection !== false, em: false },
        { k: 'notesEnabled', label: 'Ghi chú', on: Boolean(l.notesEnabled), em: false },
        { k: 'isActive', label: 'Mở link', on: Boolean(l.isActive), em: true },
        { k: 'faceSearchEnabled', label: 'Tìm mặt', on: l.faceSearchEnabled !== false, em: false },
      ];
      for(const tg of toggles){
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'ios-sw-item' + (tg.on ? (' on' + (tg.em ? ' emerald' : '')) : '');
        b.innerHTML = '<span>' + tg.label + '</span><span class="ios-track"><span class="ios-knob"></span></span>';
        b.onclick = async () => {
          const patch = {}; patch[tg.k] = !tg.on;
          const r = await api('/api/control/client-links/' + encodeURIComponent(l.token), { method:'PATCH', body: JSON.stringify(patch) });
          if(r.ok && r.link){
            Object.assign(l, r.link);
            renderMobileClientLinks();
            toast((patch[tg.k] ? 'Đã BẬT ' : 'Đã TẮT ') + tg.label);
          }
        };
        swRow.appendChild(b);
      }
      body.append(urlRow, info, swRow);
    }

    card.append(head, body);
    box.appendChild(card);
  }
}

async function loadMobileClientLinks(){
  $('mobClientLinksList').innerHTML = '<div style="text-align:center;padding:24px;color:var(--muted);font-size:12px;">Đang tải danh sách album...</div>';
  const res = await api('/api/control/client-links');
  if(!res.ok){
    $('mobClientLinksList').innerHTML = '<div style="text-align:center;padding:20px;color:#f87171;font-size:12px;">Không tải được danh sách Link Khách.</div>';
    return;
  }
  mobLinksOverview = res;
  if(res.cloudEnabled && res.cloudOrigin){
    $('mobTunnelInfo').textContent = '☁️ Cloud 24/7 đang chạy: ' + res.cloudOrigin;
    $('mobTunnelInfo').style.color = '#86efac';
  } else if(res.tunnelRunning && res.tunnelOrigin){
    $('mobTunnelInfo').textContent = '● Tunnel đang mở: ' + res.tunnelOrigin;
    $('mobTunnelInfo').style.color = '#86efac';
  } else {
    $('mobTunnelInfo').textContent = '○ Cloud 24/7 & Tunnel đang tắt (link Wi-Fi nội bộ)';
    $('mobTunnelInfo').style.color = '#fbbf24';
  }
  renderMobileClientLinks();
}
$('catTabAll').onclick = () => { mobActiveCat = 'all'; mobExpandedToken = null; renderMobileClientLinks(); };
$('catTabEvent').onclick = () => { mobActiveCat = 'event'; mobExpandedToken = null; renderMobileClientLinks(); };
$('catTabWedding').onclick = () => { mobActiveCat = 'wedding'; mobExpandedToken = null; renderMobileClientLinks(); };
$('catTabOther').onclick = () => { mobActiveCat = 'other'; mobExpandedToken = null; renderMobileClientLinks(); };
$('mobLinkSearch').oninput = () => renderMobileClientLinks();
$('btnRefreshClientLinks').onclick = () => void loadMobileClientLinks();

// Shutdown
$('btnShutdown').onclick = () => $('shutdownOverlay').classList.add('show');
$('btnShutCancel').onclick = () => $('shutdownOverlay').classList.remove('show');
$('btnShutConfirm').onclick = async () => {
  $('shutdownOverlay').classList.remove('show');
  try{ await api('/api/shutdown', { method:'POST' }); toast('⏻ Đã tắt Remote trên Mac.'); }catch{}
};

// Keyboard shortcuts
window.addEventListener('keydown', (e) => {
  const tag = (e.target && e.target.tagName) || '';
  if(tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  if(e.key === 'Escape'){
    ['browseOverlay','drivePickOverlay','collectOverlay','shutdownOverlay'].forEach(id => $(id).classList.remove('show'));
    $('ratePop').classList.remove('show'); $('btnRatePop').classList.remove('open');
    return;
  }
  if($('panePhotos').style.display === 'none' || photoView !== 'single' || document.querySelector('.overlay.show')) return;
  if(e.key === 'ArrowLeft'){ e.preventDefault(); goPrev(); }
  else if(e.key === 'ArrowRight'){ e.preventDefault(); goNext(); }
  else if(e.key === ' ' || e.key === 'Enter'){ e.preventDefault(); $('btnPick').click(); }
});

async function boot(){
  const f = await api('/api/folders');
  if(f.rootDir){ currentDir = f.rootDir; ctrlDrive1Dir = f.rootDir; assistSsdDir = f.rootDir; }
  await loadPhotos();
  pollHealth();
  setInterval(pollHealth, 5000);
}
if(token){ $('pinOverlay').classList.remove('show'); boot().catch(() => {}); }
</script>
</body>
</html>`;
}
