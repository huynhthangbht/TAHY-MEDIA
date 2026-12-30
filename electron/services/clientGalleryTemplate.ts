/**
 * TAHY MEDIA v2.5.29 — Single Source of Truth cho giao diện Web Gửi Khách (Client Gallery).
 * Dùng chung cho cả:
 *  - Cloudflare Worker 24/7 (cloudWorkerScript.ts — nhúng qua renderClientGalleryHtml.toString())
 *  - Local Tunnel / LAN Server (remoteMobileHtml.ts — gọi trực tiếp trong Node.js)
 *
 * QUY TẮC QUAN TRỌNG: Hàm renderClientGalleryHtml() PHẢI 100% tự khép kín (không tham chiếu
 * biến/hàm import ở module scope) để có thể nhúng an toàn bằng .toString() vào Cloudflare Worker.
 */

export interface ClientGalleryTemplateParams {
  mode: "cloud" | "local";
  safeToken: string;
  safeAlbum: string;
  safeDateText: string;
  safeBrand: string;
  brandStyledHtml: string;
  safeMax: number;
  safeVer: number;
  safeCoverPos: string;
  watermarkEnabled: boolean;
  allowDownload: boolean;
  allowSelection: boolean;
  notesEnabled: boolean;
  requirePin: boolean;
  faceSearchReady: boolean;
  defaultLogoPath: string;
  defaultFaviconPath: string;
  hasCustomLogo: boolean;
  heroLogoSrc: string;
  topbarLogoSrc: string;
  topbarLogoIsCustom: boolean;
  ogImageUrl: string;
  ogDesc: string;
  safeHotline: string;
  telHref: string;
  socialIconsHtml: string;
  faceApiScriptUrl: string;
  faceModelBaseUrl: string;
  vd: {
    hasAny: boolean;
    css: string;
    heroBtnHtml: string;
    bodyHtml: string;
    script: string;
  };
}

export function renderClientGalleryHtml(p: ClientGalleryTemplateParams): string {
  const isLocal = p.mode === "local";
  const safeToken = p.safeToken;
  const safeAlbum = p.safeAlbum;
  const safeDateText = p.safeDateText;
  const safeBrand = p.safeBrand;
  const brandStyledHtml = p.brandStyledHtml;
  const safeMax = p.safeMax;
  const safeVer = p.safeVer;
  const safeCoverPos = p.safeCoverPos;
  const watermarkEnabled = p.watermarkEnabled;
  const allowDownload = p.allowDownload;
  const allowSelection = p.allowSelection;
  const notesEnabled = p.notesEnabled;
  const requirePin = p.requirePin;
  const faceSearchReady = p.faceSearchReady;
  const defaultLogoPath = p.defaultLogoPath;
  const defaultFaviconPath = p.defaultFaviconPath;
  const hasCustomLogo = p.hasCustomLogo;
  const heroLogoSrc = p.heroLogoSrc;
  const topbarLogoSrc = p.topbarLogoSrc;
  const topbarLogoIsCustom = p.topbarLogoIsCustom;
  const ogImageUrl = p.ogImageUrl;
  const ogDesc = p.ogDesc;
  const safeHotline = p.safeHotline;
  const telHref = p.telHref;
  const socialIconsHtml = p.socialIconsHtml;
  const faceApiScriptUrl = p.faceApiScriptUrl;
  const faceModelBaseUrl = p.faceModelBaseUrl;
  const vd = p.vd || { hasAny: false, css: "", heroBtnHtml: "", bodyHtml: "", script: "" };

  const ico = (d: string, sz = 16) =>
    `<svg viewBox="0 0 24 24" width="${sz}" height="${sz}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;">${d}</svg>`;
  const SVG_GRID = ico('<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>', 15);
  const SVG_IMG = ico('<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/>', 15);
  const SVG_FACE = ico('<path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/><circle cx="12" cy="10" r="3"/><path d="M7 18a5 5 0 0 1 10 0"/>', 16);
  const SVG_CHKSQ = ico('<polyline points="9 11 12 14 22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>', 16);
  const SVG_DL = ico('<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>', 16);
  const SVG_HEART = ico('<path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/>', 16);
  const SVG_SEND = ico('<line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/>', 15);
  const SVG_MOON = ico('<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>', 16);
  const SVG_PREV = ico('<polyline points="15 18 9 12 15 6"/>', 18);
  const SVG_NEXT = ico('<polyline points="9 18 15 12 9 6"/>', 18);
  const SVG_FS = ico('<path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/>', 17);
  const SVG_CLOSE = ico('<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>', 18);
  const SVG_DOWN = ico('<line x1="12" y1="5" x2="12" y2="19"/><polyline points="19 12 12 19 5 12"/>', 16);

  const wmSvgGrid = encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="140" height="84"><text x="8" y="48" fill="rgba(255,255,255,0.16)" font-family="sans-serif" font-weight="700" font-size="10" transform="rotate(-22 70 42)">${safeBrand}</text></svg>`
  );
  const wmSvgSingle = encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="155"><text x="16" y="86" fill="rgba(255,255,255,0.18)" font-family="sans-serif" font-weight="700" font-size="16" letter-spacing="2" transform="rotate(-22 120 78)">${safeBrand}</text></svg>`
  );

  return `<!DOCTYPE html>
<html lang="vi">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover" />
<meta name="apple-mobile-web-app-capable" content="yes" />
<meta name="theme-color" content="#ffffff" id="themeMeta" />
<link rel="icon" type="image/png" href="${defaultFaviconPath}" />
<link rel="apple-touch-icon" href="${defaultLogoPath}" />
<title>${safeAlbum} — ${safeBrand}</title>
<meta property="og:type" content="website" />
<meta property="og:title" content="${safeAlbum} — ${safeBrand}" />
<meta property="og:description" content="${ogDesc}" />
<meta property="og:image" content="${ogImageUrl}" />
<meta property="og:image:width" content="1200" />
<meta property="og:image:height" content="630" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="${safeAlbum} — ${safeBrand}" />
<meta name="twitter:description" content="${ogDesc}" />
<meta name="twitter:image" content="${ogImageUrl}" />
<style>
  /* v1.5.4: Light Mode mặc định cho trang Khách (tinh tế, sang trọng) + hỗ trợ chuyển ☀ / 🌙 */
  :root{
    --bg:#FAFAFA;
    --card:#FFFFFF;
    --sub:#F4F4F5;
    --subbar:#FFFFFF;
    --hdr-bg:rgba(255,255,255,.92);
    --border:#e4e4e7;
    --border-hover:#a1a1aa;
    --orange:#F05A1A;
    --text:#111827;
    --muted:#52525b;
    --quota:#c2410c;
    --tile-bg:#FFFFFF;
    --tile-shadow:0 2px 10px rgba(0,0,0,.06);
    --tile-shadow-hover:0 8px 24px rgba(0,0,0,.12);
    --overlay-bg:rgba(15,23,42,.72);
    --toast-bg:#111827;
    --toast-text:#FFFFFF;
    --active-bg:rgba(240,90,26,.12);
    --active-text:#c2410c;
  }
  [data-theme="dark"]{
    --bg:#09090b;
    --card:#121215;
    --sub:#18181c;
    --subbar:#0d0d10;
    --hdr-bg:rgba(9,9,11,.88);
    --border:rgba(255,255,255,.1);
    --border-hover:rgba(255,255,255,.3);
    --orange:#F05A1A;
    --text:#f4f4f5;
    --muted:#a1a1aa;
    --quota:#fdba74;
    --tile-bg:#121215;
    --tile-shadow:0 6px 18px rgba(0,0,0,.35);
    --tile-shadow-hover:0 10px 24px rgba(0,0,0,.5);
    --overlay-bg:rgba(0,0,0,.92);
    --toast-bg:#18181c;
    --toast-text:#FFFFFF;
    --active-bg:rgba(240,90,26,.22);
    --active-text:#fdba74;
  }
  *{box-sizing:border-box;-webkit-tap-highlight-color:transparent;user-select:none;-webkit-touch-callout:none;}
  input{user-select:text;}
  html,body{margin:0;padding:0;background:var(--bg);color:var(--text);font-family:-apple-system,BlinkMacSystemFont,'SF Pro Display',Inter,sans-serif;height:100%;overflow:hidden;transition:background .18s,color .18s;}
  #app{display:flex;flex-direction:column;height:100dvh;padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom);}
  /* Enlarged sticky frosted header */
  .top{position:sticky;top:0;z-index:30;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 14px;background:var(--hdr-bg);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);border-bottom:1px solid var(--border);flex-shrink:0;flex-wrap:wrap;}
  .top-row1{display:flex;align-items:center;gap:10px;min-width:0;flex:1 1 auto;}
  .brand{display:flex;align-items:center;gap:10px;font-weight:800;font-size:16px;min-width:0;max-width:44vw;color:var(--text);}
  .brand img{width:32px;height:32px;border-radius:8px;object-fit:cover;flex-shrink:0;border:1px solid var(--border);}
  .brand img.is-custom{width:auto;height:30px;max-width:120px;border-radius:4px;object-fit:contain;border:none;background:transparent;}
  .brand-txt{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
  .brand b{color:var(--orange);}
  .hdr-actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap;}
  .btn{height:40px;border:1px solid var(--border);background:var(--sub);color:var(--text);border-radius:12px;padding:0 14px;font-size:14px;font-weight:700;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:6px;transition:all .15s;}
  .btn:hover{border-color:var(--border-hover);}
  .btn-orange{background:var(--orange);border-color:#fb923c;color:#fff;}
  .btn-orange:hover{background:#ea580c;border-color:#ea580c;}
  .btn-active{background:var(--active-bg);border-color:#fb923c;color:var(--active-text);}
  .btn-theme{width:40px;padding:0;font-size:16px;flex-shrink:0;}
  .seg{display:inline-flex;background:var(--sub);border:1px solid var(--border);border-radius:12px;padding:3px;gap:2px;}
  .seg button{height:34px;border:none;background:transparent;color:var(--muted);padding:0 13px;border-radius:9px;font-size:13.5px;font-weight:800;cursor:pointer;transition:all .15s;}
  .seg button.active{background:var(--orange);color:#fff;}
  @media(min-width:769px){.btn{height:38px;padding:0 12px;font-size:13.5px;}.btn-theme{width:38px;padding:0;order:9;}.seg button{height:32px;padding:0 12px;font-size:13px;display:inline-flex;align-items:center;gap:5px;}.brand{font-size:16px;max-width:34vw;}.top-row1{flex:0 1 auto;}.top{flex-wrap:nowrap;padding:8px 14px;gap:8px;}.hdr-actions{flex-wrap:nowrap;gap:6px;}}
  .lbl-short{display:none;}
  .subbar{padding:7px 14px;background:var(--subbar);border-bottom:1px solid var(--border);display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:13px;font-weight:700;flex-shrink:0;flex-wrap:wrap;}
  /* Hero Cover (shimmer skeleton + mượt khi onload) + Framed Album Grid */
  .album-grid-wrap{flex:1;min-height:0;overflow-y:auto;background:var(--bg);scroll-behavior:smooth;}
  @keyframes shimmer{0%{background-position:-200% 0}100%{background-position:200% 0}}
  .hero{position:relative;width:100%;height:55vh;min-height:360px;overflow:hidden;background:linear-gradient(110deg,#141418 25%,#1e1e24 50%,#141418 75%);background-size:200% 100%;animation:shimmer 1.6s infinite linear;display:flex;align-items:center;justify-content:center;}
  .hero.loaded{animation:none;background:#18181b;}
  .hero-bg{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:${safeCoverPos};filter:brightness(.86);opacity:0;transition:opacity .38s ease;}
  .hero-bg.ready{opacity:1;}
  .hero-grad{position:absolute;inset:0;background:linear-gradient(to top,rgba(0,0,0,.74) 0%,rgba(0,0,0,.44) 55%,rgba(0,0,0,.22) 100%);}
  .hero-content{position:relative;z-index:5;text-align:center;padding:20px 18px;display:flex;flex-direction:column;align-items:center;gap:10px;max-width:780px;}
  .hero-logo{width:86px;height:86px;border-radius:18px;border:1px solid rgba(255,255,255,.28);box-shadow:0 8px 24px rgba(0,0,0,.5);object-fit:cover;}
  .hero-logo.is-custom{height:86px;width:auto;max-width:300px;object-fit:contain;border:none;border-radius:0;background:transparent;box-shadow:none;filter:drop-shadow(0 2px 10px rgba(0,0,0,.45));}
  .hero-title{margin:0;font-size:26px;font-weight:800;letter-spacing:.03em;color:#fff;text-shadow:0 4px 20px rgba(0,0,0,.75);line-height:1.25;}
  @media(min-width:640px){.hero-title{font-size:40px;}}
  .hero-sub{font-size:13px;font-weight:600;color:rgba(255,255,255,.88);letter-spacing:.08em;text-transform:uppercase;}
  .hero-cta{margin-top:6px;height:42px;padding:0 20px;border-radius:999px;border:1px solid rgba(255,255,255,.38);background:rgba(9,9,11,.52);backdrop-filter:blur(10px);color:#fff;font-size:14px;font-weight:700;cursor:pointer;transition:all .18s;display:inline-flex;align-items:center;justify-content:center;gap:6px;}
  .hero-cta:hover{background:var(--orange);border-color:#fb923c;}
  .album-container{max-width:1600px;margin:0 auto;padding:18px 12px 32px;}
  @media(min-width:640px){.album-container{padding:24px 24px 40px;}}
  /* v1.6.0 + v1.7.6: Desktop Justified Rows + Mobile 2-Col shortest-column 100% nguyên tỉ lệ gốc */
  .album-grid{display:flex;flex-wrap:wrap;gap:10px;}
  .album-grid::after{content:'';flex-grow:999999;}
  .skel-tile{flex:1 1 220px;height:210px;border-radius:8px;background:linear-gradient(110deg,var(--sub) 25%,var(--border) 50%,var(--sub) 75%);background-size:200% 100%;animation:shimmer 1.4s infinite linear;}
  .gtile{position:relative;height:240px;flex:1.5 1 360px;border-radius:8px;overflow:hidden;cursor:pointer;background:linear-gradient(110deg,#f3f4f6 25%,#e5e7eb 50%,#f3f4f6 75%);background-size:200% 100%;animation:shimmer 1.4s infinite linear;border:1px solid var(--border);box-shadow:var(--tile-shadow);transition:border-color .18s,box-shadow .18s;}
  [data-theme="dark"] .gtile{background:linear-gradient(110deg,#1f1f23 25%,#27272c 50%,#1f1f23 75%);background-size:200% 100%;}
  .gtile.loaded{background:var(--tile-bg);animation:none;}
  @media(max-width:1024px){.gtile{height:200px;}}
  .gtile:hover{border-color:var(--border-hover);box-shadow:var(--tile-shadow-hover);}
  .gtile img{display:block;width:100%;height:100%;object-fit:cover;pointer-events:none;opacity:0;transition:opacity .22s ease,transform .24s ease;}
  .gtile.loaded img{opacity:1;}
  .gtile:hover img{transform:scale(1.03);}
  .album-grid.mob-2col{display:flex;flex-wrap:nowrap;align-items:flex-start;gap:8px;}
  .album-grid.mob-2col::after{display:none;}
  .mob-col{flex:1;min-width:0;display:flex;flex-direction:column;gap:8px;}
  .album-grid.mob-2col .gtile{width:100%!important;height:auto!important;flex:none!important;aspect-ratio:auto!important;border-radius:6px;overflow:hidden;}
  .album-grid.mob-2col .gtile:not(.loaded){min-height:140px;}
  .album-grid.mob-2col .gtile img{width:100%!important;height:auto!important;display:block;object-fit:contain!important;transform:none!important;}
  @media(max-width:768px){
    .lbl-full{display:none;}
    .lbl-short{display:inline;}
    .top{padding:0;flex-direction:column;align-items:stretch;gap:0;flex-wrap:nowrap;}
    .top-row1{display:flex;align-items:center;justify-content:space-between;height:42px;padding:0 10px;gap:8px;border-bottom:1px solid var(--border);}
    .brand{font-size:13.5px;max-width:calc(100vw - 64px);gap:7px;}
    .brand img{width:24px;height:24px;border-radius:6px;}
    .brand img.is-custom{width:auto;height:24px;max-width:96px;border-radius:4px;object-fit:contain;border:none;background:transparent;}
    .btn-theme{width:32px;height:32px;border-radius:9px;}
    .hdr-actions{display:flex;flex-wrap:nowrap;overflow-x:auto;-webkit-overflow-scrolling:touch;scrollbar-width:none;gap:6px;padding:5px 18px 5px 10px;-webkit-mask-image:linear-gradient(to right,#000 92%,transparent 100%);mask-image:linear-gradient(to right,#000 92%,transparent 100%);}
    .hdr-actions::-webkit-scrollbar{display:none;}
    .hdr-actions .btn{height:33px;padding:0 10px;font-size:12px!important;border-radius:9px;white-space:nowrap;flex-shrink:0;}
    .hdr-actions .seg{padding:2px;border-radius:9px;flex-shrink:0;}
    .hdr-actions .seg button{height:29px;padding:0 9px;font-size:12px;border-radius:7px;white-space:nowrap;display:inline-flex;align-items:center;gap:4px;}
    .hero{height:36vh;min-height:220px;max-height:310px;}
    .hero-logo{width:64px;height:64px;border-radius:14px;}
    .hero-logo.is-custom{height:64px;width:auto;max-width:220px;border-radius:0;}
    .hero-title{font-size:21px;}
    .hero-cta{height:40px;padding:0 16px;font-size:13px;}
    .album-container{padding:10px 8px 24px;}
    .gtile .gheart{width:36px;height:36px;top:6px;right:6px;}
    .gtile .gcheck{width:32px;height:32px;top:6px;left:6px;}
  }
  .gtile.loved{border-color:var(--orange);box-shadow:0 0 0 2px var(--orange),0 8px 22px rgba(240,90,26,.24);}
  .gtile.dl-checked{border-color:#F05A1A;box-shadow:0 0 0 2.5px #F05A1A,0 8px 22px rgba(240,90,26,.28);}
  .gtile .gcheck{position:absolute;top:8px;left:8px;width:30px;height:30px;border-radius:50%;border:2px solid rgba(255,255,255,.88);background:rgba(17,24,39,.52);backdrop-filter:blur(6px);color:#fff;font-size:15px;font-weight:900;display:none;align-items:center;justify-content:center;cursor:pointer;z-index:4;transition:all .14s;}
  body.dl-select-mode .gtile .gcheck{display:flex;}
  .gtile.dl-checked .gcheck{background:#F05A1A;border-color:#fb923c;}
  .dl-sel-bar{position:fixed;left:50%;bottom:calc(16px + env(safe-area-inset-bottom));transform:translateX(-50%);z-index:45;display:none;align-items:center;gap:8px;flex-wrap:wrap;justify-content:center;padding:10px 14px;border-radius:16px;background:var(--card);border:1.5px solid #F05A1A;box-shadow:0 12px 34px rgba(0,0,0,.35);max-width:95vw;}
  .dl-sel-bar.show{display:flex;}
  .gtile .gheart{position:absolute;top:8px;right:8px;width:34px;height:34px;border-radius:50%;border:1px solid rgba(255,255,255,.35);background:rgba(17,24,39,.56);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);color:#fff;font-size:15px;display:flex;align-items:center;justify-content:center;cursor:pointer;z-index:3;transition:transform .12s,background .15s;}
  .gtile .gheart:active{transform:scale(.9);}
  .gtile.loved .gheart{background:var(--orange);border-color:#fb923c;}
  .gtile .gwm{position:absolute;inset:0;pointer-events:none;background-image:url("data:image/svg+xml,${wmSvgGrid}");background-repeat:repeat;display:${watermarkEnabled ? 'block' : 'none'};}
  /* Single Photo View: luôn giữ sân khấu ảnh nền tối #09090b cho dịu mắt & chuẩn màu */
  .single-view{flex:1;min-height:0;display:none;flex-direction:column;}
  .stage{flex:1;min-height:0;position:relative;display:flex;align-items:center;justify-content:center;background:#09090b;overflow:hidden;touch-action:none;}
  .stage img{width:100%;height:100%;max-width:100%;max-height:100%;object-fit:contain;image-orientation:from-image;pointer-events:none;transform-origin:center center;filter:none!important;opacity:1;}
  .stage-spin{position:absolute;bottom:14px;left:14px;z-index:22;width:28px;height:28px;border-radius:50%;background:rgba(18,18,21,.78);border:1px solid rgba(255,255,255,.15);display:none;align-items:center;justify-content:center;pointer-events:none;}
  .stage-spin.show{display:flex;}
  .stage-spin::after{content:'';width:14px;height:14px;border-radius:50%;border:2px solid rgba(255,255,255,.22);border-top-color:#F05A1A;animation:hudSpin .7s linear infinite;}
  .wm{position:absolute;inset:0;pointer-events:none;background-image:url("data:image/svg+xml,${wmSvgSingle}");background-repeat:repeat;display:${watermarkEnabled ? 'block' : 'none'};}
  .hud{position:absolute;top:calc(10px + env(safe-area-inset-top));left:calc(10px + env(safe-area-inset-left));right:calc(10px + env(safe-area-inset-right));z-index:25;display:flex;justify-content:space-between;align-items:center;gap:6px;pointer-events:none;touch-action:manipulation;}
  .hud > *{pointer-events:auto;}
  .navbtn{width:40px;height:40px;border-radius:12px;border:1px solid rgba(255,255,255,.2);background:rgba(18,18,21,.84);backdrop-filter:blur(8px);color:#fff;font-size:13.5px;font-weight:800;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:5px;touch-action:manipulation;user-select:none;-webkit-user-select:none;flex-shrink:0;transition:all .15s;}
  .navbtn.save-orange{background:#F05A1A;border-color:#fb923c;color:#fff;width:auto;padding:0 12px;height:40px;}
  .navbtn.save-orange:hover{background:#ea580c;}
  .navbtn:hover{border-color:rgba(255,255,255,.45);}
  .navbtn.close-btn{border-color:rgba(255,255,255,.32);}
  .navbtn.close-btn:hover{background:rgba(239,68,68,.35);border-color:#f87171;}
  .navbtn.ready-save{background:#ea580c;border-color:#fdba74;color:#fff;animation:pulseSave 1.4s infinite;}
  .lb-side{position:absolute;top:50%;transform:translateY(-50%);z-index:24;width:40px;height:40px;border-radius:50%;border:1px solid rgba(255,255,255,.22);background:rgba(0,0,0,.46);backdrop-filter:blur(6px);color:#fff;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;touch-action:manipulation;user-select:none;-webkit-user-select:none;transition:background .15s,transform .12s;}
  .lb-side:active{background:rgba(240,90,26,.78);transform:translateY(-50%) scale(.94);}
  .lb-prev{left:calc(10px + env(safe-area-inset-left));}
  .lb-next{right:calc(10px + env(safe-area-inset-right));}
  @media(max-width:480px){#nameTag{display:none!important;}.navbtn{width:36px;height:36px;border-radius:10px;}.navbtn.save-orange{height:36px;padding:0 10px;font-size:12.5px;}}
  body.no-notes .notes-only{display:none!important;}
  .hd-badge{position:absolute;bottom:14px;right:14px;z-index:23;display:none;align-items:center;gap:5px;padding:3px 8px;border-radius:999px;background:rgba(9,9,11,.56);border:1px solid rgba(255,255,255,.16);backdrop-filter:blur(6px);color:rgba(255,255,255,.82);font-size:10px;font-weight:800;letter-spacing:.06em;pointer-events:none;}
  .hd-badge.show{display:inline-flex;}
  .hd-dot{width:6px;height:6px;border-radius:50%;background:#F05A1A;animation:hdpulse 1s ease-in-out infinite;}
  @keyframes hdpulse{0%,100%{opacity:.35;transform:scale(.85);}50%{opacity:1;transform:scale(1.15);}}
  @keyframes pulseSave{0%,100%{box-shadow:0 0 0 0 rgba(240,90,26,.5)}50%{box-shadow:0 0 0 6px rgba(240,90,26,0)}}
  .bar{background:var(--card);border-top:1px solid var(--border);padding:10px 14px;display:flex;flex-direction:column;gap:8px;flex-shrink:0;}
  .actions{display:grid;grid-template-columns:1fr 1.35fr;gap:8px;}
  .big-btn{height:48px;border-radius:14px;font-size:15px;font-weight:800;cursor:pointer;border:1px solid var(--border);background:var(--sub);color:var(--text);}
  .big-btn.loved{background:var(--orange);border-color:#fb923c;color:#fff;}
  .big-btn.locked{opacity:.55;background:var(--sub);border-color:rgba(239,68,68,.45);color:#ef4444;}
  .overlay{position:fixed;inset:0;z-index:50;background:var(--overlay-bg);backdrop-filter:blur(6px);display:none;flex-direction:column;}
  .overlay.show{display:flex;}
  .sheet{margin:auto;width:min(520px,94vw);max-height:86dvh;background:var(--card);border:1px solid var(--border);border-radius:18px;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 20px 50px rgba(0,0,0,.28);}
  .pin-box{margin:auto;width:min(340px,92vw);background:var(--card);border:1px solid var(--border);border-radius:20px;padding:22px;text-align:center;display:flex;flex-direction:column;gap:12px;box-shadow:0 20px 50px rgba(0,0,0,.28);}
  .pin-in{width:100%;text-align:center;font-size:26px;letter-spacing:10px;padding:12px;border-radius:12px;background:var(--sub);border:1px solid var(--border);outline:none;font-weight:800;color:var(--text);}
  .pin-in:focus{border-color:var(--orange);}
  /* v1.5.6: Ẩn sạch toàn bộ phần chọn ảnh khi allowSelection = false */
  body.no-sel .gheart,body.no-sel .sel-only{display:none!important;}
  /* v1.5.6: Fullscreen mode 100% (hỗ trợ cả Desktop requestFullscreen + iOS Safari overlay) */
  body.fs-mode .top,body.fs-mode .subbar,body.fs-mode .bar{display:none!important;}
  body.fs-mode #singleWrap{position:fixed;inset:0;z-index:80;background:#000;}
  body.fs-mode .stage{background:#000;}
  body.fs-mode .hud{opacity:.92;}
  .dl-list{display:flex;flex-direction:column;gap:8px;max-height:46dvh;overflow-y:auto;padding-right:2px;}
  .dl-batch{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px;border-radius:12px;background:var(--sub);border:1px solid var(--border);}
  .dl-batch.done{border-color:rgba(34,197,94,.45);background:rgba(34,197,94,.08);}
  .dl-pbar{height:8px;border-radius:999px;background:var(--sub);border:1px solid var(--border);overflow:hidden;}
  .dl-pbar > div{height:100%;background:var(--orange);transition:width .2s;}
  /* Footer thanh lịch gọn đẹp, giữ nguyên màu & thứ tự icon thương hiệu */
  .site-footer{margin-top:14px;padding:30px 16px calc(38px + env(safe-area-inset-bottom));border-top:1px solid var(--border);background:var(--card);text-align:center;display:flex;flex-direction:column;align-items:center;gap:12px;}
  .ft-brand{font-size:20px;font-weight:700;letter-spacing:.04em;color:var(--text);}
  .ft-brand b{color:var(--orange);}
  .ft-hotline{display:inline-flex;align-items:center;gap:6px;padding:6px 18px;border-radius:999px;background:var(--sub);border:1px solid #F05A1A;color:var(--text);text-decoration:none;font-size:14px;font-weight:700;transition:all .15s;}
  .ft-hotline:hover{background:#F05A1A;color:#fff;}
  .ft-socials{display:flex;align-items:center;justify-content:center;gap:12px;flex-wrap:wrap;margin:2px 0;}
  .soc-btn{width:40px;height:40px;border-radius:50%;border:none;color:#FFFFFF;box-shadow:0 2px 8px rgba(0,0,0,.12);display:inline-flex;align-items:center;justify-content:center;text-decoration:none;transition:transform .18s ease,box-shadow .18s ease;}
  .soc-btn:hover{transform:scale(1.1);box-shadow:0 4px 12px rgba(0,0,0,.22);}
  .ft-copy{font-size:12px;color:var(--muted);opacity:.7;letter-spacing:.03em;margin-top:2px;font-weight:500;}
  .face-banner{display:none;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding:10px 16px;background:rgba(240,90,26,.1);border-bottom:1px solid rgba(240,90,26,.35);font-size:13.5px;font-weight:700;color:var(--text);}
  .face-banner.show{display:flex;}
  /* v1.6.0: AI Face ID HUD (Oval cutout + rotating tick ring + 4 orange corners + 60fps scan beam + 68-landmark canvas) */
  .face-stage{position:relative;width:100%;aspect-ratio:4/3;max-height:320px;border-radius:16px;overflow:hidden;background:#09090b;border:1px solid var(--border);}
  .face-stage video{width:100%;height:100%;object-fit:cover;transform:scaleX(-1);display:block;}
  .face-stage canvas{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;display:block;}
  .face-hud{position:absolute;inset:0;pointer-events:none;display:flex;align-items:center;justify-content:center;overflow:hidden;}
  .face-oval-cut{position:relative;width:176px;height:224px;border-radius:50%;box-shadow:0 0 0 9999px rgba(0,0,0,.58);border:1.5px solid rgba(240,90,26,.55);}
  .face-ring-spin{position:absolute;inset:-10px;border-radius:50%;border:2px dashed rgba(240,90,26,.85);animation:hudSpin 12s linear infinite;}
  .face-beam{position:absolute;left:8%;right:8%;height:2.5px;border-radius:999px;background:linear-gradient(90deg,transparent 0%,#F05A1A 35%,#fb923c 50%,#F05A1A 65%,transparent 100%);box-shadow:0 0 12px 2px rgba(240,90,26,.85);animation:scanBeam 2.1s ease-in-out infinite;}
  .hud-c{position:absolute;width:22px;height:22px;border-color:#F05A1A;border-style:solid;border-width:0;}
  .hud-c.tl{top:-14px;left:-14px;border-top-width:3px;border-left-width:3px;border-top-left-radius:8px;}
  .hud-c.tr{top:-14px;right:-14px;border-top-width:3px;border-right-width:3px;border-top-right-radius:8px;}
  .hud-c.bl{bottom:-14px;left:-14px;border-bottom-width:3px;border-left-width:3px;border-bottom-left-radius:8px;}
  .hud-c.br{bottom:-14px;right:-14px;border-bottom-width:3px;border-right-width:3px;border-bottom-right-radius:8px;}
  .face-hint-pill{position:absolute;bottom:10px;left:50%;transform:translateX(-50%);padding:5px 12px;border-radius:999px;background:rgba(9,9,11,.78);border:1px solid rgba(255,255,255,.16);color:#fff;font-size:12px;font-weight:700;white-space:nowrap;z-index:4;}
  .face-analyzing-badge{position:absolute;bottom:12px;left:50%;transform:translateX(-50%);padding:7px 14px;border-radius:999px;background:rgba(9,9,11,.86);border:1.5px solid #F05A1A;color:#fff;font-size:12.5px;font-weight:800;display:inline-flex;align-items:center;gap:8px;white-space:nowrap;z-index:6;}
  .face-spinner{width:16px;height:16px;border-radius:50%;border:2.5px solid rgba(240,90,26,.25);border-top-color:#F05A1A;animation:hudSpin .75s linear infinite;}
  @keyframes hudSpin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}
  @keyframes scanBeam{0%,100%{top:14%;opacity:.65}50%{top:84%;opacity:1}}
  @media(max-width:600px){#btnFaceHdr{font-size:12.5px;padding:0 10px;}.face-oval-cut{width:152px;height:194px;}}
  .toast{position:fixed;bottom:76px;left:50%;transform:translateX(-50%);background:var(--toast-bg);border:1px solid var(--orange);color:var(--toast-text);padding:9px 16px;border-radius:14px;font-size:13px;font-weight:700;z-index:90;display:none;max-width:92vw;text-align:center;line-height:1.4;box-shadow:0 8px 24px rgba(0,0,0,.28);}
${vd.css}
</style>
</head>
<body oncontextmenu="return false;" class="${allowSelection ? '' : 'no-sel'}${notesEnabled ? '' : ' no-notes'}">
<div id="app">
  <div class="top">
    <div class="top-row1">
      <div class="brand">
        <img src="${topbarLogoSrc}" alt="${safeBrand}" class="${topbarLogoIsCustom ? 'is-custom' : ''}" onerror="this.style.display='none'" />
        <span class="brand-txt">${brandStyledHtml} · ${safeAlbum}</span>
      </div>
      <button class="btn btn-theme" id="btnThemeToggle" title="Chuyển chế độ Sáng / Tối">${SVG_MOON}</button>
    </div>
    <div class="hdr-actions">
      <div class="seg">
        <button id="btnModeAlbum" class="active">${SVG_GRID} Album</button>
        <button id="btnModeSingle">${SVG_IMG} Từng tấm</button>
      </div>
      <button class="btn" id="btnFaceHdr" style="display:${faceSearchReady ? 'inline-flex' : 'none'};white-space:nowrap;">${SVG_FACE}<span class="lbl-full">Quét khuôn mặt tìm ảnh</span><span class="lbl-short">Tìm mặt</span></button>
      <button class="btn" id="btnSelectDlMode" style="display:${allowDownload ? 'inline-flex' : 'none'};white-space:nowrap;">${SVG_CHKSQ} Chọn tải</button>
      <button class="btn" id="btnDownloadAll" style="display:${allowDownload ? 'inline-flex' : 'none'};white-space:nowrap;">${SVG_DL} Tải tất cả</button>
      <button class="btn sel-only" id="btnFilterPicked">${SVG_HEART} (0)</button>
      <button class="btn btn-orange sel-only" id="btnSubmit">${SVG_SEND} Gửi</button>
    </div>
  </div>
  <div class="subbar sel-only">
    <span id="quotaText" style="color:var(--quota);">Đã chọn: 0 ảnh</span>
    <div style="display:flex;gap:8px;align-items:center;">
      <button class="btn btn-orange" id="btnSavePicked" style="display:none;height:32px;padding:0 12px;font-size:12.5px;">${SVG_DL} Lưu ảnh đã chọn</button>
      <span id="modeHint" style="color:var(--muted);font-size:12px;">Chạm ảnh để xem lớn & phóng to</span>
    </div>
  </div>

  <!-- Hero Cover + Framed Album Grid (default ON) -->
  <div id="albumWrap" class="album-grid-wrap">
    <section class="hero" id="heroSection">
      <img id="heroImg" class="hero-bg" alt="${safeAlbum}" />
      <div class="hero-grad"></div>
      <div class="hero-content">
        <img src="${heroLogoSrc}" alt="${safeBrand}" class="hero-logo${hasCustomLogo ? ' is-custom' : ''}" onerror="this.style.display='none'" />
        <h1 class="hero-title">${safeAlbum}</h1>
        <div class="hero-sub" id="heroMeta">${safeDateText ? `${safeDateText} · ` : ''}${safeBrand}</div>
        <div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:center;margin-top:6px;">
          ${vd.heroBtnHtml}
          <button type="button" class="hero-cta" id="btnHeroScroll" style="margin-top:0;">${SVG_DOWN} Xem Album</button>
          <button type="button" class="hero-cta" id="btnFaceHero" style="margin-top:0;background:rgba(240,90,26,.88);border-color:#fb923c;display:${faceSearchReady ? 'inline-flex' : 'none'};white-space:nowrap;">${SVG_FACE} Quét khuôn mặt tìm ảnh</button>
        </div>
      </div>
    </section>
    <div id="faceResultBar" class="face-banner">
      <span id="faceResultTxt">Tìm thấy 0 ảnh có mặt bạn</span>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button type="button" class="btn btn-orange" id="btnFaceDlAll" style="display:${allowDownload ? 'inline-flex' : 'none'};height:34px;padding:0 12px;font-size:12.5px;">${SVG_DL} Tải tất cả</button>
        <button type="button" class="btn" id="btnFaceSelectDl" style="display:${allowDownload ? 'inline-flex' : 'none'};height:34px;padding:0 12px;font-size:12.5px;">${SVG_CHKSQ} Chọn ảnh tải</button>
        <button type="button" class="btn" id="btnFaceRelax" style="height:34px;padding:0 12px;font-size:12.5px;">Xem thêm (mở rộng độ nhạy)</button>
        <button type="button" class="btn" id="btnFaceClear" style="height:34px;padding:0 12px;font-size:12.5px;">Xem lại toàn bộ album</button>
      </div>
    </div>
    ${vd.bodyHtml}
    <div class="album-container" id="albumAnchor">
      <div id="albumGrid" class="album-grid"><div class="skel-tile"></div><div class="skel-tile"></div><div class="skel-tile"></div><div class="skel-tile"></div><div class="skel-tile"></div><div class="skel-tile"></div></div>
      <div id="albumFooter" style="text-align:center;padding:20px;font-size:13px;color:var(--muted);"></div>
    </div>
    <footer class="site-footer">
      <img src="${heroLogoSrc}" alt="${safeBrand}" style="${hasCustomLogo ? 'height:40px;width:auto;max-width:160px;object-fit:contain;margin:0 auto 4px;' : 'width:44px;height:44px;border-radius:11px;object-fit:cover;margin:0 auto 4px;box-shadow:0 3px 12px rgba(0,0,0,0.18);'}" onerror="this.style.display='none'" />
      <div class="ft-brand">${brandStyledHtml}</div>
      ${safeHotline ? `<a class="ft-hotline" href="${telHref}">📞 ${safeHotline}</a>` : ''}
      ${socialIconsHtml ? `<div class="ft-socials">${socialIconsHtml}</div>` : ''}
      <div class="ft-copy">© ${safeBrand} · v2.5.29</div>
    </footer>
  </div>

  <!-- Single Photo View -->
  <div id="singleWrap" class="single-view">
    <div class="stage" id="stage">
      <img id="img" alt="" />
      <div class="wm"></div>
      <div id="stageSpin" class="stage-spin"></div>
      <div id="hdBadge" class="hd-badge"><span class="hd-dot"></span>HD</div>
      <div class="hud">
        <div style="display:flex;align-items:center;gap:6px;min-width:0;max-width:46vw;">
          <span class="btn" id="posTag" style="height:36px;padding:0 10px;font-size:12px;background:rgba(18,18,21,.84);color:#fb923c;border-color:rgba(255,255,255,.18);flex-shrink:0;">0 / 0</span>
          <span class="btn" id="nameTag" style="height:36px;padding:0 12px;font-size:12px;background:rgba(18,18,21,.84);color:#fff;border-color:rgba(255,255,255,.18);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">--</span>
        </div>
        <div style="display:flex;gap:6px;align-items:center;">
          <button type="button" class="navbtn save-orange" id="btnSaveOne" title="Lưu ảnh gốc vào Ảnh" style="display:${allowDownload ? 'inline-flex' : 'none'};">${SVG_DL} Lưu ảnh</button>
          <button type="button" class="navbtn" id="btnFs" title="Toàn màn hình (F)">${SVG_FS}</button>
          <button type="button" class="navbtn close-btn" id="btnCloseSingle" title="Đóng về lưới Album (Esc)">${SVG_CLOSE}</button>
        </div>
      </div>
      <button type="button" class="lb-side lb-prev" id="prevBtn" title="Ảnh trước">${SVG_PREV}</button>
      <button type="button" class="lb-side lb-next" id="nextBtn" title="Ảnh sau">${SVG_NEXT}</button>
    </div>
    <div class="bar sel-only">
      <div class="notes-only" style="display:flex;align-items:center;gap:6px;">
        <input id="noteInput" type="text" maxlength="200" placeholder="Ghi chú cho ảnh này — Enter để lưu" style="flex:1;height:36px;padding:0 12px;border-radius:10px;border:1px solid var(--border);background:var(--sub);color:var(--text);font-size:12.5px;outline:none;" />
      </div>
      <div class="actions">
        <button class="big-btn" id="skipBtn">Bỏ qua ›</button>
        <button class="big-btn" id="heartBtn">🤍 Chọn ảnh này</button>
      </div>
    </div>
  </div>
</div>

<!-- Client PIN Overlay -->
<div class="overlay ${requirePin ? 'show' : ''}" id="cPinOv">
  <div class="pin-box">
    <img src="${heroLogoSrc}" alt="${safeBrand}" style="${hasCustomLogo ? 'height:48px;width:auto;max-width:180px;object-fit:contain;margin:0 auto;' : 'width:52px;height:52px;border-radius:12px;margin:0 auto;object-fit:cover;'}" onerror="this.style.display='none'" />
    <div style="font-size:18px;font-weight:800;">${brandStyledHtml}</div>
    <div style="font-size:13px;color:var(--muted);">Nhập mã PIN do studio gửi để xem album <b>${safeAlbum}</b></div>
    <input id="cPinIn" class="pin-in" type="tel" inputmode="numeric" maxlength="6" placeholder="••••" />
    <div id="cPinErr" style="color:#f87171;font-size:12px;min-height:16px;"></div>
    <button class="btn btn-orange" id="cPinBtn" style="height:44px;font-size:15px;">Mở Album</button>
  </div>
</div>

<!-- v1.6.0: AI Face ID HUD Modal (Selfie Camera + 68-Landmark Overlay + Upload — không lưu ảnh) -->
<div class="overlay" id="faceOv">
  <div class="sheet">
    <div class="top">
      <b style="font-size:15px;display:inline-flex;align-items:center;gap:6px;">${SVG_FACE} Quét khuôn mặt tìm ảnh</b>
      <button class="btn" id="faceClose" style="height:34px;padding:0 10px;">${SVG_CLOSE}</button>
    </div>
    <div style="padding:16px;display:flex;flex-direction:column;gap:12px;overflow-y:auto;">
      <div style="font-size:12.5px;color:var(--muted);line-height:1.5;">
        Ảnh khuôn mặt được xử lý trực tiếp trên máy của bạn và <b>không bao giờ được lưu lại</b>.
      </div>
      <div id="faceWaitWrap" style="display:none;flex-direction:column;gap:8px;padding:10px 12px;border-radius:12px;background:var(--sub);border:1px solid var(--border);">
        <div id="faceWaitTxt" style="font-size:13px;font-weight:700;color:var(--quota);">Đang chuẩn bị dữ liệu khuôn mặt (0%) — xong sẽ tự mở camera/chọn ảnh ngay!</div>
        <div class="dl-pbar"><div id="faceWaitBar" style="width:0%"></div></div>
      </div>
      <div id="faceStatus" style="font-size:13px;font-weight:700;color:var(--quota);min-height:18px;"></div>

      <!-- Khung Camera có Face ID HUD -->
      <div id="faceCamWrap" style="display:none;flex-direction:column;gap:10px;align-items:center;">
        <div class="face-stage">
          <video id="faceVideo" playsinline autoplay muted></video>
          <div class="face-hud">
            <div class="face-oval-cut">
              <div class="face-ring-spin"></div>
              <div class="face-beam"></div>
              <span class="hud-c tl"></span>
              <span class="hud-c tr"></span>
              <span class="hud-c bl"></span>
              <span class="hud-c br"></span>
            </div>
            <div class="face-hint-pill">Đưa khuôn mặt vào giữa vòng tròn</div>
          </div>
        </div>
        <button type="button" class="btn btn-orange" id="btnFaceSnap" style="width:100%;height:46px;font-size:15px;">📸 Chụp & Quét ngay</button>
      </div>

      <!-- Khung Phân tích khuôn mặt (vẽ lưới điểm 68 landmark + vòng tiến trình cam) -->
      <div id="faceAnalyzeWrap" style="display:none;flex-direction:column;gap:8px;">
        <div class="face-stage">
          <canvas id="faceAnalyzeCanvas"></canvas>
          <div class="face-analyzing-badge">
            <span class="face-spinner"></span>
            <span id="faceAnalyzeTxt">Đang phân tích khuôn mặt...</span>
          </div>
        </div>
      </div>

      <div id="faceActionBtns" style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
        <button type="button" class="btn btn-orange" id="btnFaceCam" style="height:46px;">📷 Chụp selfie</button>
        <label class="btn" style="height:46px;cursor:pointer;">
          🖼 Tải 1 ảnh mặt
          <input id="faceFileIn" type="file" accept="image/*" style="display:none;" />
        </label>
      </div>
    </div>
  </div>
</div>

<!-- v1.5.6: Smart Download All Modal (Desktop Folder Picker / ZIP STORE / Mobile Batch 2-Tap) -->
<div class="overlay" id="dlAllOv">
  <div class="sheet">
    <div class="top">
      <b id="dlAllTitle" style="font-size:15px;">Tải tất cả ảnh gốc 100%</b>
      <button class="btn" id="dlAllClose" style="height:34px;padding:0 10px;">${SVG_CLOSE}</button>
    </div>
    <div id="dlAllBody" style="padding:16px;display:flex;flex-direction:column;gap:12px;overflow-y:auto;"></div>
  </div>
</div>
<!-- Sticky bottom bar cho chế độ Chọn ảnh để tải (độc lập với ❤️ gửi studio) -->
<div id="dlSelectBar" class="dl-sel-bar">
  <span id="dlSelCountTxt" style="font-size:13.5px;font-weight:800;color:var(--text);padding:0 4px;">Đã chọn 0 ảnh</span>
  <button type="button" class="btn" id="btnDlSelAll" style="height:36px;padding:0 12px;font-size:12.5px;">Chọn hết</button>
  <button type="button" class="btn" id="btnDlSelNone" style="height:36px;padding:0 12px;font-size:12.5px;">Bỏ chọn</button>
  <button type="button" class="btn btn-orange" id="btnDlSelGo" style="height:36px;padding:0 14px;font-size:13px;">${SVG_DL} Tải 0 ảnh đã chọn</button>
  <button type="button" class="btn" id="btnDlSelExit" style="height:36px;padding:0 12px;font-size:12.5px;">Xong</button>
</div>
<div class="toast" id="toast"></div>

<script>
const TOKEN = ${JSON.stringify(safeToken)};
const IS_LOCAL_MODE = ${isLocal ? 'true' : 'false'};
const FACE_API_SCRIPT = ${JSON.stringify(faceApiScriptUrl)};
const FACE_MODEL_BASE = ${JSON.stringify(faceModelBaseUrl)};
const BRAND_NAME = ${JSON.stringify(safeBrand)};
const ALBUM_NAME = ${JSON.stringify(safeAlbum)};
document.title = BRAND_NAME + ' — ' + ALBUM_NAME;
const REQUIRE_PIN = ${requirePin ? 'true' : 'false'};
let ALLOW_DL = ${allowDownload ? 'true' : 'false'};
let ALLOW_SEL = ${allowSelection ? 'true' : 'false'};
let WATERMARK_ON = ${watermarkEnabled ? 'true' : 'false'};
let SETTINGS_VER = ${safeVer};
const BATCH = 48;
let MAX_PICKS = ${safeMax};
let clientSession = sessionStorage.getItem('tahy_cs_' + TOKEN) || '';
const FACE_READY = ${faceSearchReady ? 'true' : 'false'};
let all = [], vis = [], coverPath = '', onlyPicked = false, viewMode = 'album', idx = 0, renderedCount = 0;
let faceMatchIds = null; // Set<string> | null
let lastFaceVec = null;
let faceThreshold = 0.48;
let faceCamStream = null;
let faceApiReadyPromise = null;
let savedAlbumScrollTop = 0;
let preSeq = 0, preImgs = [], swapSeq = 0;
let zScale = 1, zTx = 0, zTy = 0, zRaf = 0;
let readySaveOne = null;
let isFsMode = false;
let dirDownloadCancel = false;
let mobileBatchReady = null; // { batchIdx, files }
let dlSelectMode = false;
let dlSelectedIds = new Set();

const $ = (id) => document.getElementById(id);
const ICO_SUN = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>';
const ICO_MOON = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';
const ICO_FS = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/></svg>';
const ICO_FS_EXIT = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3v3a2 2 0 0 1-2 2H3m18 0h-3a2 2 0 0 1-2-2V3m0 18v-3a2 2 0 0 1 2-2h3M3 16h3a2 2 0 0 1 2 2v3"/></svg>';
const ICO_CHK = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>';
const ICO_HEART = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>';
const ICO_HEART_F = '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>';
const ICO_DL = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>';
const ALBUM_DATE_TEXT = ${JSON.stringify(safeDateText)};
function applyClientTheme(theme){
  const isDark = theme === 'dark';
  document.documentElement.setAttribute('data-theme', isDark ? 'dark' : 'light');
  const tb = $('btnThemeToggle');
  if(tb) tb.innerHTML = isDark ? ICO_SUN : ICO_MOON;
  const meta = $('themeMeta');
  if(meta) meta.setAttribute('content', isDark ? '#09090b' : '#ffffff');
  try{ localStorage.setItem('tahy_client_theme', isDark ? 'dark' : 'light'); }catch{}
}
applyClientTheme((() => { try{ return localStorage.getItem('tahy_client_theme') || 'light'; }catch{ return 'light'; } })());
$('btnThemeToggle').onclick = () => {
  const cur = document.documentElement.getAttribute('data-theme') || 'light';
  applyClientTheme(cur === 'dark' ? 'light' : 'dark');
};

function applyLiveFlags(){
  document.body.classList.toggle('no-sel', !ALLOW_SEL);
  if(!ALLOW_SEL && onlyPicked) onlyPicked = false;
  const swm = document.querySelector('.wm');
  if(swm) swm.style.display = WATERMARK_ON ? 'block' : 'none';
  document.querySelectorAll('.gwm').forEach((el) => { el.style.display = WATERMARK_ON ? 'block' : 'none'; });
  const bOne = $('btnSaveOne');
  if(bOne) bOne.style.display = ALLOW_DL ? 'inline-flex' : 'none';
  if($('mobSaveOne')) $('mobSaveOne').style.display = ALLOW_DL ? 'inline-flex' : 'none';
  const bAll = $('btnDownloadAll');
  if(bAll) bAll.style.display = ALLOW_DL ? 'inline-flex' : 'none';
  const bSel = $('btnSelectDlMode');
  if(bSel) bSel.style.display = ALLOW_DL ? 'inline-flex' : 'none';
  if($('btnFaceDlAll')) $('btnFaceDlAll').style.display = ALLOW_DL ? 'inline-flex' : 'none';
  if($('btnFaceSelectDl')) $('btnFaceSelectDl').style.display = ALLOW_DL ? 'inline-flex' : 'none';
  if(!ALLOW_DL && dlSelectMode) setDlSelectMode(false);
}

function submitSelectedZipForm(filePaths){
  const form = document.createElement('form');
  form.method = 'POST';
  form.action = '/api/client/' + TOKEN + '/download-selected.zip' + (clientSession ? '?ct=' + encodeURIComponent(clientSession) : '');
  form.style.display = 'none';
  const inp = document.createElement('input');
  inp.type = 'hidden';
  inp.name = 'payload';
  inp.value = JSON.stringify({ files: filePaths });
  form.appendChild(inp);
  document.body.appendChild(form);
  form.submit();
  setTimeout(() => form.remove(), 3000);
}

function updateDlSelectBar(){
  const n = dlSelectedIds.size;
  if($('dlSelCountTxt')) $('dlSelCountTxt').textContent = 'Đã chọn ' + n + ' ảnh';
  if($('btnDlSelGo')){
    $('btnDlSelGo').innerHTML = ICO_DL + ' Tải ' + n + ' ảnh đã chọn';
    $('btnDlSelGo').disabled = n === 0;
  }
  if($('btnSelectDlMode')) $('btnSelectDlMode').classList.toggle('btn-active', dlSelectMode);
  if($('btnFaceSelectDl')) $('btnFaceSelectDl').classList.toggle('btn-active', dlSelectMode);
}
function syncAlbumDlChecks(){
  const tiles = $('albumGrid').querySelectorAll('.gtile');
  for(let i = 0; i < tiles.length; i++){
    const ti = Number(tiles[i].dataset.idx);
    const it = vis[ti];
    if(!it) continue;
    const checked = dlSelectedIds.has(it.filePath);
    tiles[i].classList.toggle('dl-checked', dlSelectMode && checked);
    const cb = tiles[i].querySelector('.gcheck');
    if(cb) cb.innerHTML = checked ? ICO_CHK : '';
  }
}
function setDlSelectMode(on){
  if(on && !ALLOW_DL) return;
  dlSelectMode = Boolean(on);
  document.body.classList.toggle('dl-select-mode', dlSelectMode);
  if($('dlSelectBar')) $('dlSelectBar').classList.toggle('show', dlSelectMode);
  if(dlSelectMode){
    if(viewMode !== 'album') setViewMode('album', true);
  } else {
    dlSelectedIds.clear();
  }
  syncAlbumDlChecks();
  updateDlSelectBar();
}

function toast(m){ const t=$('toast'); t.textContent=m; t.style.display='block'; clearTimeout(t._tm); t._tm=setTimeout(()=>t.style.display='none',3400); }
function imgUrl(p, q){ return '/api/client/' + TOKEN + '/preview?path=' + encodeURIComponent(p) + '&quality=' + q + '&v=' + SETTINGS_VER + (clientSession ? '&ct=' + encodeURIComponent(clientSession) : ''); }
const rawRotBlobCache = new Map();
function isRawPhotoName(name){ return /\.(arw|cr2|cr3|nef|dng|raf|orf|rw2|pef|srw)$/i.test(String(name||'')); }
function getNeededRawRot(img, it){
  if(!it || !isRawPhotoName(it.name)) return 0;
  const rot = ((Number(it.rotation || 0) % 360) + 360) % 360;
  if(!rot) return 0;
  const nw = img.naturalWidth || 0, nh = img.naturalHeight || 0;
  if(!nw || !nh) return 0;
  if((rot === 90 || rot === 270) && nh > nw) return 0;
  return rot;
}
function bakeRawRotationUrl(img, it, key){
  const rot = getNeededRawRot(img, it);
  if(!rot) return Promise.resolve(null);
  const ck = key + '@' + rot;
  if(rawRotBlobCache.has(ck)) return Promise.resolve(rawRotBlobCache.get(ck));
  return new Promise((resolve) => {
    try {
      const nw = img.naturalWidth, nh = img.naturalHeight;
      const swap = (rot === 90 || rot === 270);
      const cv = document.createElement('canvas');
      cv.width = swap ? nh : nw;
      cv.height = swap ? nw : nh;
      const ctx = cv.getContext('2d');
      ctx.translate(cv.width / 2, cv.height / 2);
      ctx.rotate((rot * Math.PI) / 180);
      ctx.drawImage(img, -nw / 2, -nh / 2, nw, nh);
      cv.toBlob((blob) => {
        if(!blob){ resolve(null); return; }
        const u = URL.createObjectURL(blob);
        rawRotBlobCache.set(ck, u);
        resolve(u);
      }, 'image/jpeg', 0.94);
    } catch { resolve(null); }
  });
}
function dlUrl(p){ return '/api/client/' + TOKEN + '/download?path=' + encodeURIComponent(p) + (clientSession ? '&ct=' + encodeURIComponent(clientSession) : ''); }
function zipUrl(pickedOnly){ return '/api/client/' + TOKEN + '/download-all.zip?' + (pickedOnly ? 'onlyPicked=1&' : '') + (clientSession ? 'ct=' + encodeURIComponent(clientSession) : ''); }
function cancelPre(){ preSeq++; for(const i of preImgs){ try{ i.src=''; }catch{} } preImgs=[]; }

// v1.5.6: Fullscreen mode (⛶ / F) — Desktop native requestFullscreen + iOS Safari fallback overlay
function enterFullscreen(){
  if(viewMode !== 'single') return;
  isFsMode = true;
  document.body.classList.add('fs-mode');
  if($('btnFs')) $('btnFs').innerHTML = ICO_FS_EXIT;
  try{
    if(document.documentElement.requestFullscreen && !document.fullscreenElement){
      document.documentElement.requestFullscreen().catch(() => {});
    }
  }catch{}
}
function exitFullscreen(){
  isFsMode = false;
  document.body.classList.remove('fs-mode');
  if($('btnFs')) $('btnFs').innerHTML = ICO_FS;
  try{
    if(document.fullscreenElement && document.exitFullscreen){
      document.exitFullscreen().catch(() => {});
    }
  }catch{}
}
function toggleFullscreen(){
  if(isFsMode) exitFullscreen(); else enterFullscreen();
}
document.addEventListener('fullscreenchange', () => {
  if(!document.fullscreenElement && isFsMode){
    isFsMode = false;
    document.body.classList.remove('fs-mode');
    if($('btnFs')) $('btnFs').innerHTML = ICO_FS;
  }
});
$('btnFs').onclick = (e) => { e.stopPropagation(); toggleFullscreen(); };

// 60fps GPU Zoom + Auto Full Size Upgrade (>1.5x)
let fullImgRef = null, fullLoadedSwap = -1, fullLoadingSwap = -1, zoomTransTm = 0;
function cancelFullUpgrade(){
  if(fullImgRef){ try{ fullImgRef.src = ''; }catch{} fullImgRef = null; }
  fullLoadingSwap = -1;
  if($('hdBadge')) $('hdBadge').classList.remove('show');
}
function maybeUpgradeFullRes(){
  if(viewMode !== 'single' || zScale <= 1.15) return;
  const it = vis[idx]; if(!it) return;
  const curSwap = swapSeq;
  if(fullLoadedSwap === curSwap || fullLoadingSwap === curSwap) return;
  cancelFullUpgrade();
  fullLoadingSwap = curSwap;
  if($('hdBadge')) $('hdBadge').classList.add('show');
  const fullUrl = imgUrl(it.filePath, 'full');
  const fi = new Image();
  fi.decoding = 'async';
  fullImgRef = fi;
  const finish = () => {
    if(fullImgRef === fi) fullImgRef = null;
    if(fullLoadingSwap === curSwap) fullLoadingSwap = -1;
    if($('hdBadge')) $('hdBadge').classList.remove('show');
  };
  fi.onload = () => {
    const commit = () => {
      if(curSwap !== swapSeq || zScale <= 1.05){ finish(); return; }
      fullLoadedSwap = curSwap;
      $('img').src = fullUrl;
      finish();
    };
    if(fi.decode) fi.decode().then(commit).catch(commit); else commit();
  };
  fi.onerror = finish;
  fi.src = fullUrl;
}
function applyZoom(animate=false){
  const im = $('img');
  if(animate){
    im.style.transition = 'transform .18s cubic-bezier(.22,1,.36,1)';
    clearTimeout(zoomTransTm);
    zoomTransTm = setTimeout(() => { im.style.transition = 'none'; }, 195);
  } else {
    im.style.transition = 'none';
  }
  if(zRaf) return;
  zRaf = requestAnimationFrame(() => { zRaf = 0; im.style.transform = 'translate3d(' + zTx.toFixed(1) + 'px,' + zTy.toFixed(1) + 'px,0) scale(' + zScale.toFixed(3) + ')'; });
}
function resetZoom(animate=false){ zScale = 1; zTx = 0; zTy = 0; cancelFullUpgrade(); applyZoom(animate); }
function setZoomAt(ns, cx, cy, animate=false){
  const prev = zScale;
  zScale = Math.max(1, Math.min(5, ns));
  if(zScale <= 1.02){ resetZoom(animate); return; }
  if(cx != null && cy != null){
    const r = $('stage').getBoundingClientRect();
    const ox = cx - (r.left + r.width / 2), oy = cy - (r.top + r.height / 2);
    const ratio = zScale / prev;
    zTx = ox - (ox - zTx) * ratio; zTy = oy - (oy - zTy) * ratio;
  }
  clampPan();
  applyZoom(animate);
  if(zScale > 1.15) maybeUpgradeFullRes();
}
function clampPan(){
  const r = $('stage').getBoundingClientRect(), im = $('img');
  const iw = im ? im.offsetWidth : r.width, ih = im ? im.offsetHeight : r.height;
  const maxX = Math.max(0, (iw * zScale - r.width) / 2);
  const maxY = Math.max(0, (ih * zScale - r.height) / 2);
  zTx = Math.max(-maxX, Math.min(maxX, zTx));
  zTy = Math.max(-maxY, Math.min(maxY, zTy));
}

function isMobileDevice(){
  const ua = navigator.userAgent || '';
  return /iPhone|iPad|iPod|Android/i.test(ua) || (navigator.maxTouchPoints > 1 && /Macintosh/i.test(ua));
}
let prewarmOrig = null, prewarmAbort = null, prewarmPromise = null, prewarmTm = 0;
function cancelPrewarmOrig(){
  clearTimeout(prewarmTm); prewarmTm = 0;
  if(prewarmAbort){ try{ prewarmAbort.abort(); }catch{} prewarmAbort = null; }
  prewarmOrig = null; prewarmPromise = null;
}
function schedulePrewarmOrig(it, mySwap){
  cancelPrewarmOrig();
  if(!ALLOW_DL || !isMobileDevice() || !it) return;
  prewarmTm = setTimeout(() => {
    if(viewMode !== 'single' || mySwap !== swapSeq) return;
    const ac = typeof AbortController !== 'undefined' ? new AbortController() : null;
    prewarmAbort = ac;
    const fp = it.filePath;
    prewarmPromise = fetch(dlUrl(fp), Object.assign({ headers: clientSession ? { 'x-client-session': clientSession } : {} }, ac ? { signal: ac.signal } : {}))
      .then((r) => { if(!r.ok) throw new Error('HTTP ' + r.status); return r.blob(); })
      .then((blob) => {
        if(mySwap !== swapSeq || viewMode !== 'single') return null;
        const file = new File([blob], it.name, { type: blob.type || 'image/jpeg' });
        prewarmOrig = { filePath: fp, file };
        return file;
      })
      .catch(() => null);
  }, 350);
}
function resetSaveOneBtn(){
  readySaveOne = null;
  const b = $('btnSaveOne');
  if(b){
    b.classList.remove('ready-save');
    b.innerHTML = ICO_DL + (isMobileDevice() ? ' Lưu ảnh' : ' Tải ảnh xuống');
  }
}

async function clientFetch(url, opts={}){
  const headers = Object.assign({'Content-Type':'application/json'}, opts.headers||{});
  if(clientSession) headers['x-client-session'] = clientSession;
  const r = await fetch(url, Object.assign({}, opts, { headers }));
  if(r.status === 401){
    clientSession = ''; sessionStorage.removeItem('tahy_cs_' + TOKEN);
    $('cPinOv').classList.add('show');
    throw new Error('PIN required');
  }
  return r.json();
}

async function doClientPin(){
  const pin = $('cPinIn').value.trim();
  if(!pin) return;
  $('cPinErr').textContent = '';
  const res = await fetch('/api/client/' + TOKEN + '/auth', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ pin }) }).then(r => r.json());
  if(!res.ok){ $('cPinErr').textContent = res.error || 'Sai mã PIN'; return; }
  clientSession = res.clientSession;
  sessionStorage.setItem('tahy_cs_' + TOKEN, clientSession);
  $('cPinOv').classList.remove('show');
  await load();
}
$('cPinBtn').onclick = doClientPin;
$('cPinIn').addEventListener('keydown', (e) => { if(e.key === 'Enter') doClientPin(); });

function setViewMode(m, preserveScroll=false){
  if(m === 'album' && isFsMode) exitFullscreen();
  if(viewMode === 'album' && m === 'single'){
    savedAlbumScrollTop = $('albumWrap').scrollTop;
  }
  viewMode = m;
  $('btnModeAlbum').classList.toggle('active', m === 'album');
  $('btnModeSingle').classList.toggle('active', m === 'single');
  $('albumWrap').style.display = m === 'album' ? 'block' : 'none';
  $('singleWrap').style.display = m === 'single' ? 'flex' : 'none';
  if($('modeHint')) $('modeHint').textContent = m === 'album' ? 'Chạm ảnh để xem lớn & phóng to' : 'Phím ←/→ chuyển ảnh · Phím F toàn màn hình · Esc đóng';
  if(m === 'album'){
    cancelPrewarmOrig();
    if(preserveScroll){
      syncAlbumTileHearts();
      requestAnimationFrame(() => { $('albumWrap').scrollTop = savedAlbumScrollTop; });
    } else {
      renderAlbumReset();
    }
  } else {
    renderSingle();
  }
}
$('btnModeAlbum').onclick = () => setViewMode('album', true);
$('btnModeSingle').onclick = () => setViewMode('single');
$('btnCloseSingle').onclick = (e) => {
  e.stopPropagation();
  if(isFsMode){ exitFullscreen(); return; }
  setViewMode('album', true);
};
$('btnHeroScroll').onclick = () => {
  const anchor = $('albumAnchor');
  if(anchor) anchor.scrollIntoView({ behavior: 'smooth', block: 'start' });
};

async function load(){
  const res = await clientFetch('/api/client/' + TOKEN + '/photos');
  all = res.items || [];
  coverPath = res.coverPath || (all[0] ? all[0].filePath : '');
  if(typeof res.maxPicks === 'number') MAX_PICKS = res.maxPicks;
  if(typeof res.watermarkEnabled === 'boolean') WATERMARK_ON = res.watermarkEnabled;
  if(typeof res.allowDownload === 'boolean') ALLOW_DL = res.allowDownload;
  if(typeof res.allowSelection === 'boolean') ALLOW_SEL = res.allowSelection;
  if(typeof res.settingsVersion === 'number') SETTINGS_VER = res.settingsVersion;
  applyLiveFlags();
  $('heroMeta').textContent = (ALBUM_DATE_TEXT ? (ALBUM_DATE_TEXT + ' · ') : '') + all.length + ' ẢNH · ' + BRAND_NAME;
  if(coverPath){
    const hi = $('heroImg');
    hi.classList.remove('ready');
    hi.onload = () => { hi.classList.add('ready'); $('heroSection').classList.add('loaded'); };
    hi.onerror = () => { hi.style.display = 'none'; $('heroSection').classList.add('loaded'); };
    hi.src = imgUrl(coverPath, 'loupe');
    $('heroSection').style.display = 'flex';
  } else {
    $('heroSection').style.display = 'none';
  }
  rebuildVis(true);
}
function updateHeaderCounts(){
  const totalPicked = all.filter(x => x.picked).length;
  $('btnFilterPicked').innerHTML = (onlyPicked ? ICO_HEART_F : ICO_HEART) + ' (' + totalPicked + ')';
  $('btnFilterPicked').className = 'btn sel-only' + (onlyPicked ? ' btn-active' : '');
  $('quotaText').textContent = MAX_PICKS > 0 ? ('Đã chọn: ' + totalPicked + ' / ' + MAX_PICKS + ' ảnh') : ('Đã chọn: ' + totalPicked + ' ảnh');
  $('btnSavePicked').style.display = (ALLOW_DL && ALLOW_SEL && onlyPicked && totalPicked > 0) ? 'inline-flex' : 'none';
}
function rebuildVis(resetIdx){
  let base = all;
  if(faceMatchIds){
    base = all.filter(x => faceMatchIds.has(x.filePath));
    $('faceResultBar').classList.add('show');
    $('faceResultTxt').textContent = 'Tìm thấy ' + base.length + ' ảnh có mặt bạn';
    if($('btnFaceDlAll')) $('btnFaceDlAll').innerHTML = ICO_DL + ' Tải tất cả (' + base.length + ' ảnh)';
    $('btnFaceRelax').style.display = faceThreshold < 0.56 ? 'inline-flex' : 'none';
  } else {
    $('faceResultBar').classList.remove('show');
  }
  vis = (ALLOW_SEL && onlyPicked) ? base.filter(x => x.picked) : base;
  if(resetIdx) idx = 0;
  idx = Math.max(0, Math.min(idx, Math.max(0, vis.length - 1)));
  updateHeaderCounts();
  $('heroSection').style.display = (!onlyPicked && !faceMatchIds && coverPath) ? 'flex' : 'none';
  if(viewMode === 'album') renderAlbumReset(); else renderSingle();
}
function syncAlbumTileHearts(){
  const tiles = $('albumGrid').querySelectorAll('.gtile');
  for(let i = 0; i < tiles.length; i++){
    const ti = Number(tiles[i].dataset.idx);
    const it = vis[ti];
    if(!it) continue;
    tiles[i].classList.toggle('loved', Boolean(ALLOW_SEL && it.picked));
    const hb = tiles[i].querySelector('.gheart');
    if(hb) hb.innerHTML = it.picked ? ICO_HEART_F : ICO_HEART;
  }
}

function isMobGrid(){ return window.innerWidth <= 768; }
let lastMobGrid = isMobGrid(), mobCols = null, mobColH = [0, 0];
function getRowHeight(){
  if(window.innerWidth <= 1024) return 200;
  return 240;
}
function applyTileJustified(tile, img){
  if(!img.naturalWidth || !img.naturalHeight) return;
  const ratio = img.naturalWidth / img.naturalHeight;
  tile.dataset.ratio = ratio.toFixed(4);
  if(isMobGrid()) return;
  const rh = getRowHeight();
  tile.style.flex = ratio.toFixed(4) + ' 1 ' + Math.round(rh * ratio) + 'px';
  tile.style.maxWidth = Math.round(rh * ratio * 1.45) + 'px';
}
window.addEventListener('resize', () => {
  const nowMob = isMobGrid();
  if(nowMob !== lastMobGrid){ lastMobGrid = nowMob; if(viewMode === 'album') renderAlbumReset(); return; }
  if(nowMob) return;
  const rh = getRowHeight();
  const tiles = $('albumGrid').querySelectorAll('.gtile');
  for(let i = 0; i < tiles.length; i++){
    const r = Number(tiles[i].dataset.ratio);
    if(r > 0){
      tiles[i].style.flex = r.toFixed(4) + ' 1 ' + Math.round(rh * r) + 'px';
      tiles[i].style.maxWidth = Math.round(rh * r * 1.45) + 'px';
    }
  }
});

// Eager Continuous Preload 100% Album Grid (v2.5.9): 10 luồng song song liên tục từ ảnh #1 đến hết album,
// tự động đẩy ưu tiên vùng đang cuộn + 5 màn hình kế tiếp lên đầu hàng đợi, KHÔNG bao giờ gỡ src ảnh đã tải.
const MAX_CONCURRENT_GRID = 10;
const FALLBACK_RETRY_DELAYS_MS = [800, 2000];
let gridGen = 0, gridActive = 0, gridQueue = [], gridScrollTm = 0;

function isTileInViewport(tile){
  const vh = window.innerHeight || 900;
  const r = tile.getBoundingClientRect();
  return r.bottom >= -vh && r.top <= vh * 5;
}
function reprioritizeGridForScroll(){
  if(gridQueue.length <= 1) return;
  const vh = window.innerHeight || 900;
  const inView = [], nearNext = [], rest = [];
  for(let i = 0; i < gridQueue.length; i++){
    const t = gridQueue[i];
    if(!t || t._done || t._loading || !t.isConnected) continue;
    const r = t.getBoundingClientRect();
    if(r.bottom >= -120 && r.top <= vh + 120) inView.push(t);
    else if(r.bottom >= -vh && r.top <= vh * 5) nearNext.push(t);
    else rest.push(t);
  }
  gridQueue = inView.concat(nearNext, rest);
  pumpGridQueue();
}
function resetGridLoader(){
  gridGen++;
  gridActive = 0;
  gridQueue = [];
}
function enqueueGridTile(tile, prioritize){
  if(tile._done || tile._loading) return;
  const ex = gridQueue.indexOf(tile);
  if(ex >= 0){
    if(prioritize && ex > 0){ gridQueue.splice(ex, 1); gridQueue.unshift(tile); }
    return;
  }
  if(prioritize) gridQueue.unshift(tile); else gridQueue.push(tile);
}
function pumpGridQueue(){
  const myGen = gridGen;
  while(gridActive < MAX_CONCURRENT_GRID && gridQueue.length > 0){
    let pickIdx = 0;
    const scanLen = Math.min(gridQueue.length, 60);
    for(let i = 0; i < scanLen; i++){
      if(isTileInViewport(gridQueue[i])){ pickIdx = i; break; }
    }
    const tile = gridQueue.splice(pickIdx, 1)[0];
    if(!tile || tile._done || tile._loading || !tile.isConnected) continue;
    startTileLoad(tile, myGen);
  }
}
function startTileLoad(tile, myGen){
  tile._loading = true;
  gridActive++;
  const imgEl = tile._imgEl;
  const isDirect = tile._stage === 'direct' && Boolean(tile._directUrl);
  const attempt = tile._tries || 0;
  const src = isDirect ? tile._directUrl : (tile._fallbackUrl + (attempt > 0 ? ('&r=' + attempt) : ''));
  imgEl.referrerPolicy = 'no-referrer';
  imgEl.onload = () => {
    tile._loading = false;
    tile._done = true;
    tile.classList.add('loaded');
    applyTileJustified(tile, imgEl);
    if(tile._item && !tile._rawBaked && getNeededRawRot(imgEl, tile._item)){
      tile._rawBaked = true;
      bakeRawRotationUrl(imgEl, tile._item, src).then((rotUrl) => {
        if(rotUrl && tile.isConnected){ imgEl.src = rotUrl; }
      });
    }
    if(myGen === gridGen){ gridActive = Math.max(0, gridActive - 1); pumpGridQueue(); }
  };
  imgEl.onerror = () => {
    tile._loading = false;
    if(myGen === gridGen){ gridActive = Math.max(0, gridActive - 1); }
    if(myGen !== gridGen || !tile.isConnected) return;
    if(isDirect){
      tile._stage = 'fallback';
      tile._tries = 0;
      enqueueGridTile(tile, isTileInViewport(tile));
      pumpGridQueue();
      return;
    }
    if(attempt < FALLBACK_RETRY_DELAYS_MS.length){
      tile._tries = attempt + 1;
      setTimeout(() => {
        if(myGen !== gridGen || tile._done || !tile.isConnected) return;
        enqueueGridTile(tile, isTileInViewport(tile));
        pumpGridQueue();
      }, FALLBACK_RETRY_DELAYS_MS[attempt]);
    }
    pumpGridQueue();
  };
  imgEl.src = src;
}

function buildGridTile(it, i, rh, mob){
  const tile = document.createElement('div');
  const isDlChecked = dlSelectMode && dlSelectedIds.has(it.filePath);
  tile.className = 'gtile' + (ALLOW_SEL && it.picked ? ' loved' : '') + (isDlChecked ? ' dl-checked' : '');
  tile.dataset.idx = String(i);
  if(!mob){
    tile.style.flex = '1.5 1 ' + Math.round(rh * 1.5) + 'px';
    tile.style.maxWidth = Math.round(rh * 1.5 * 1.45) + 'px';
  }
  const imgEl = document.createElement('img');
  imgEl.decoding = 'async';
  imgEl.alt = '';
  imgEl.referrerPolicy = 'no-referrer';
  tile._imgEl = imgEl;
  tile._item = it;
  const needsRawRot = isRawPhotoName(it.name) && Boolean(((Number(it.rotation || 0) % 360) + 360) % 360);
  tile._directUrl = needsRawRot ? '' : (it.directThumb || '');
  tile._fallbackUrl = imgUrl(it.filePath, 'cover');
  tile._stage = tile._directUrl ? 'direct' : 'fallback';
  tile._tries = 0; tile._done = false; tile._loading = false;
  const wmEl = document.createElement('div');
  wmEl.className = 'gwm';
  const chkBtn = document.createElement('button');
  chkBtn.type = 'button';
  chkBtn.className = 'gcheck';
  chkBtn.innerHTML = isDlChecked ? ICO_CHK : '';
  const toggleDlCheck = () => {
    if(dlSelectedIds.has(it.filePath)) dlSelectedIds.delete(it.filePath);
    else dlSelectedIds.add(it.filePath);
    const nowOn = dlSelectedIds.has(it.filePath);
    tile.classList.toggle('dl-checked', nowOn);
    chkBtn.innerHTML = nowOn ? ICO_CHK : '';
    updateDlSelectBar();
  };
  chkBtn.onclick = (e) => { e.stopPropagation(); toggleDlCheck(); };
  const hb = document.createElement('button');
  hb.type = 'button';
  hb.className = 'gheart';
  hb.innerHTML = it.picked ? ICO_HEART_F : ICO_HEART;
  hb.onclick = async (e) => {
    e.stopPropagation();
    if(!ALLOW_SEL) return;
    const ok = await togglePick(it, false);
    if(ok){
      if(onlyPicked && !it.picked){ rebuildVis(false); return; }
      tile.classList.toggle('loved', it.picked);
      hb.innerHTML = it.picked ? ICO_HEART_F : ICO_HEART;
    }
  };
  tile.appendChild(imgEl);
  tile.appendChild(wmEl);
  tile.appendChild(chkBtn);
  tile.appendChild(hb);
  tile.onclick = () => {
    if(dlSelectMode){ toggleDlCheck(); return; }
    idx = i;
    setViewMode('single');
  };
  return tile;
}

// Render 100% Album Grid ngay lập tức (DocumentFragment, không cắt batch, không chờ cuộn)
function renderAlbumReset(){
  resetGridLoader();
  const g = $('albumGrid');
  g.innerHTML = '';
  renderedCount = 0;
  $('albumWrap').scrollTop = 0;
  savedAlbumScrollTop = 0;
  lastMobGrid = isMobGrid();
  if(!vis.length){
    g.classList.remove('mob-2col');
    mobCols = null; mobColH = [0, 0];
    $('albumFooter').textContent = faceMatchIds
      ? 'Chưa tìm thấy ảnh khớp — thử bấm "Xem thêm (mở rộng độ nhạy)" ở trên.'
      : (onlyPicked ? 'Anh/chị chưa chọn ảnh nào.' : 'Không có ảnh nào trong album.');
    return;
  }
  const rh = getRowHeight();
  const newTiles = [];
  if(lastMobGrid){
    g.classList.add('mob-2col');
    const c0 = document.createElement('div'); c0.className = 'mob-col';
    const c1 = document.createElement('div'); c1.className = 'mob-col';
    const f0 = document.createDocumentFragment();
    const f1 = document.createDocumentFragment();
    mobCols = [c0, c1]; mobColH = [0, 0];
    for(let i = 0; i < vis.length; i++){
      const it = vis[i];
      const tile = buildGridTile(it, i, rh, true);
      const r = (it.width && it.height) ? (it.width / it.height) : 1.5;
      if(mobColH[0] <= mobColH[1]){ f0.appendChild(tile); mobColH[0] += 1 / Math.max(0.4, Math.min(2.5, r)); }
      else { f1.appendChild(tile); mobColH[1] += 1 / Math.max(0.4, Math.min(2.5, r)); }
      newTiles.push(tile);
    }
    c0.appendChild(f0); c1.appendChild(f1);
    g.appendChild(c0); g.appendChild(c1);
  } else {
    g.classList.remove('mob-2col');
    mobCols = null; mobColH = [0, 0];
    const frag = document.createDocumentFragment();
    for(let i = 0; i < vis.length; i++){
      const tile = buildGridTile(vis[i], i, rh, false);
      frag.appendChild(tile);
      newTiles.push(tile);
    }
    g.appendChild(frag);
  }
  renderedCount = vis.length;
  $('albumFooter').textContent = 'Toàn bộ ' + vis.length + ' ảnh';
  for(let i = 0; i < newTiles.length; i++) gridQueue.push(newTiles[i]);
  pumpGridQueue();
}
$('albumWrap').addEventListener('scroll', () => {
  if(gridQueue.length > 0) pumpGridQueue();
}, { passive: true });

const previewCache = new Map();
const PREVIEW_CACHE_MAX = 250;
const PRELOAD_CONC = 8;
let preloadQueue = [], preloadActive = 0, preloadInflight = new Map();

// v2.5.9: RAM fullResCache (Full Size gốc, giữ 36 ảnh gần nhất) -> tải NGAY khi mở ảnh & preload 5 ảnh kế + 2 ảnh trước để bấm Zoom NÉT TỨC THÌ 0 GIÂY!
const fullResCache = new Map();
const FULLRES_CACHE_MAX = 36;
const FULLRES_PRELOAD_CONC = 2;
let fullPreloadQueue = [], fullPreloadActive = 0, fullPreloadInflight = new Map();

function fullResCachePut(key, imgObj){
  if(fullResCache.has(key)) fullResCache.delete(key);
  fullResCache.set(key, imgObj);
  if(fullResCache.size > FULLRES_CACHE_MAX){
    const oldest = fullResCache.keys().next().value;
    if(oldest) fullResCache.delete(oldest);
  }
}
function getBestFullUrl(it, forceWorker){
  if(!it) return '';
  const needsRawRot = isRawPhotoName(it.name) && Boolean(((Number(it.rotation || 0) % 360) + 360) % 360);
  if(!forceWorker && !needsRawRot && it.directFull) return it.directFull;
  return imgUrl(it.filePath, 'full');
}
function cancelStaleFullPreloads(keepKeys){
  for(const [k, im] of Array.from(fullPreloadInflight.entries())){
    if(!keepKeys.has(k)){
      try { im.onload = null; im.onerror = null; im.src = ''; } catch {}
      fullPreloadInflight.delete(k);
      fullPreloadActive = Math.max(0, fullPreloadActive - 1);
    }
  }
}
function isTrueFullResImage(imgEl, it){
  if(!imgEl || !imgEl.naturalWidth || !imgEl.naturalHeight) return false;
  const gotMax = Math.max(imgEl.naturalWidth, imgEl.naturalHeight);
  const origMax = Math.max(Number(it && it.width || 0), Number(it && it.height || 0));
  const targetMin = origMax > 0 ? Math.min(2500, Math.round(origMax * 0.85)) : 2500;
  return gotMax >= targetMin;
}
function applyCrispFullImg(finalUrl){
  const im = $('img');
  if(!im) return;
  im.style.willChange = 'auto';
  im.src = finalUrl;
  if(zScale > 1.05){
    requestAnimationFrame(() => {
      im.style.transform = 'translate(' + zTx.toFixed(1) + 'px,' + zTy.toFixed(1) + 'px) scale(' + zScale.toFixed(3) + ')';
    });
  }
}
function pumpFullResPreload(){
  if(viewMode !== 'single') return;
  while(fullPreloadActive < FULLRES_PRELOAD_CONC && fullPreloadQueue.length > 0){
    const it = fullPreloadQueue.shift();
    if(!it || fullResCache.has(it.filePath) || fullPreloadInflight.has(it.filePath)) continue;
    fullPreloadActive++;
    const isRaw = isRawPhotoName(it.name);
    const f = new Image();
    f.decoding = 'async';
    f.referrerPolicy = 'no-referrer';
    try { f.fetchPriority = 'low'; } catch {}
    const primaryUrl = getBestFullUrl(it, false);
    const workerUrl = imgUrl(it.filePath, 'full');
    let stage = primaryUrl === workerUrl ? 'worker' : 's0';
    fullPreloadInflight.set(it.filePath, f);
    const done = () => {
      if(fullPreloadInflight.get(it.filePath) === f){
        fullPreloadInflight.delete(it.filePath);
        fullPreloadActive = Math.max(0, fullPreloadActive - 1);
      }
      pumpFullResPreload();
    };
    f.onload = () => {
      if(stage === 's0' && !isRaw && !isTrueFullResImage(f, it)){
        stage = 'worker';
        f.src = workerUrl;
        return;
      }
      bakeRawRotationUrl(f, it, f.src).then((rotUrl) => {
        const store = (imgToSave) => {
          fullResCachePut(it.filePath, imgToSave);
          if(viewMode === 'single' && vis[idx] && vis[idx].filePath === it.filePath){
            applyCrispFullImg(imgToSave.src);
            fullLoadedSwap = swapSeq;
            if($('hdBadge')) $('hdBadge').classList.remove('show');
          }
          done();
        };
        if(rotUrl){
          const ri = new Image(); ri.decoding = 'async'; ri.src = rotUrl;
          if(ri.decode) ri.decode().then(() => store(ri)).catch(() => store(ri)); else store(ri);
        } else {
          if(f.decode) f.decode().then(() => store(f)).catch(() => store(f)); else store(f);
        }
      });
    };
    f.onerror = () => {
      if(stage === 's0' && !isRaw){ stage = 'worker'; f.src = workerUrl; return; }
      done();
    };
    f.src = primaryUrl;
  }
}
function scheduleFullResPreload(center){
  if(viewMode !== 'single') return;
  const offsets = [1, 2];
  const nextQ = [];
  const keepKeys = new Set();
  if(vis[center]) keepKeys.add(vis[center].filePath);
  for(const off of offsets){
    const ti = center + off;
    if(ti >= 0 && ti < vis.length){
      const it = vis[ti];
      keepKeys.add(it.filePath);
      if(!fullResCache.has(it.filePath)) nextQ.push(it);
    }
  }
  cancelStaleFullPreloads(keepKeys);
  fullPreloadQueue = nextQ;
  pumpFullResPreload();
}
function eagerUpgradeActiveFullRes(it, mySwap){
  if(!it || viewMode !== 'single') return;
  const cachedFull = fullResCache.get(it.filePath);
  if(cachedFull && cachedFull.src){
    if(mySwap === swapSeq){
      applyCrispFullImg(cachedFull.src);
      fullLoadedSwap = mySwap;
      if($('hdBadge')) $('hdBadge').classList.remove('show');
      scheduleFullResPreload(idx);
    }
    return;
  }
  cancelFullUpgrade();
  fullLoadingSwap = mySwap;
  const isRaw = isRawPhotoName(it.name);
  const primaryUrl = getBestFullUrl(it, false);
  const workerUrl = imgUrl(it.filePath, 'full');
  const raw4kUrl = (it.directFull && it.directFull.includes('=s0')) ? it.directFull.replace('=s0', '=s4096') : '';
  let stage = primaryUrl === workerUrl ? 'worker' : 's0';
  let bestLowResSrc = '';
  let bestLowResPixels = 0;
  const fi = new Image();
  fi.decoding = 'async';
  fi.referrerPolicy = 'no-referrer';
  try { fi.fetchPriority = 'high'; } catch {}
  fullImgRef = fi;
  const finish = () => {
    if(fullImgRef === fi) fullImgRef = null;
    if(fullLoadingSwap === mySwap) fullLoadingSwap = -1;
    if($('hdBadge')) $('hdBadge').classList.remove('show');
  };
  const commitUrl = (srcUrl, imgObj) => {
    const saved = imgObj || (() => { const s = new Image(); s.src = srcUrl; return s; })();
    fullResCachePut(it.filePath, saved);
    if(mySwap === swapSeq && viewMode === 'single'){
      fullLoadedSwap = mySwap;
      applyCrispFullImg(srcUrl);
      scheduleFullResPreload(idx);
    }
    finish();
  };
  fi.onload = () => {
    const pixels = (fi.naturalWidth || 0) * (fi.naturalHeight || 0);
    if(pixels > bestLowResPixels){ bestLowResPixels = pixels; bestLowResSrc = fi.src; }
    if(stage === 's0' && !isTrueFullResImage(fi, it)){
      if(!isRaw){
        stage = 'worker';
        fi.src = workerUrl;
        return;
      }
      if(raw4kUrl && raw4kUrl !== fi.src){
        stage = 'raw4k';
        fi.src = raw4kUrl;
        return;
      }
    }
    bakeRawRotationUrl(fi, it, fi.src).then((rotUrl) => {
      const finalUrl = rotUrl || fi.src;
      if(!rotUrl && fi.decode) fi.decode().then(() => commitUrl(finalUrl, fi)).catch(() => commitUrl(finalUrl, fi));
      else commitUrl(finalUrl, rotUrl ? null : fi);
    });
  };
  fi.onerror = () => {
    if(mySwap !== swapSeq){ finish(); return; }
    if(stage === 's0' && !isRaw){ stage = 'worker'; fi.src = workerUrl; return; }
    if(stage === 's0' && isRaw && raw4kUrl){ stage = 'raw4k'; fi.src = raw4kUrl; return; }
    if(bestLowResSrc){ commitUrl(bestLowResSrc, null); return; }
    finish();
  };
  fi.src = primaryUrl;
}

function previewCachePut(key, imgObj){
  if(previewCache.has(key)) previewCache.delete(key);
  previewCache.set(key, imgObj);
  if(previewCache.size > PREVIEW_CACHE_MAX){
    const oldest = previewCache.keys().next().value;
    if(oldest) previewCache.delete(oldest);
  }
}
function getBestLoupeUrl(it, forceWorker){
  if(!it) return '';
  const needsRawRot = isRawPhotoName(it.name) && Boolean(((Number(it.rotation || 0) % 360) + 360) % 360);
  if(!forceWorker && !needsRawRot && it.directLoupe) return it.directLoupe;
  return imgUrl(it.filePath, 'loupe');
}
function cancelStalePreloads(keepKeys){
  for(const [k, im] of Array.from(preloadInflight.entries())){
    if(!keepKeys.has(k)){
      try { im.onload = null; im.onerror = null; im.src = ''; } catch {}
      preloadInflight.delete(k);
      preloadActive = Math.max(0, preloadActive - 1);
    }
  }
}
function pumpLoupePreload(){
  while(preloadActive < PRELOAD_CONC && preloadQueue.length > 0){
    const it = preloadQueue.shift();
    if(!it || previewCache.has(it.filePath) || preloadInflight.has(it.filePath)) continue;
    preloadActive++;
    const p = new Image();
    p.decoding = 'async';
    p.referrerPolicy = 'no-referrer';
    try { p.fetchPriority = 'low'; } catch {}
    const primaryUrl = getBestLoupeUrl(it, false);
    const fallbackUrl = imgUrl(it.filePath, 'loupe');
    let usedFallback = (primaryUrl === fallbackUrl);
    preloadInflight.set(it.filePath, p);
    const done = () => {
      if(preloadInflight.get(it.filePath) === p){
        preloadInflight.delete(it.filePath);
        preloadActive = Math.max(0, preloadActive - 1);
      }
      pumpLoupePreload();
    };
    p.onload = () => {
      bakeRawRotationUrl(p, it, p.src).then((rotUrl) => {
        if(rotUrl){
          const ri = new Image(); ri.src = rotUrl;
          previewCachePut(it.filePath, ri);
        } else {
          previewCachePut(it.filePath, p);
        }
        done();
      });
    };
    p.onerror = () => {
      if(!usedFallback){ usedFallback = true; p.src = fallbackUrl; return; }
      done();
    };
    p.src = primaryUrl;
  }
}
function scheduleLoupePreload(center){
  const offsets = [1,2,3,4,5,-1,6,7,8,9,10,-2,11,12,13,14,15,-3,16,17,18,19,20,-4,-5];
  const nextQ = [];
  const keepKeys = new Set();
  if(vis[center]) keepKeys.add(vis[center].filePath);
  for(const off of offsets){
    const ti = center + off;
    if(ti >= 0 && ti < vis.length){
      const it = vis[ti];
      keepKeys.add(it.filePath);
      if(!previewCache.has(it.filePath)) nextQ.push(it);
    }
  }
  cancelStalePreloads(keepKeys);
  preloadQueue = nextQ;
  pumpLoupePreload();
}

// Zero-flash Single Photo renderer (RAM previewCache + 15-ahead/5-back parallel preload)
function renderSingle(){
  cancelFullUpgrade(); cancelPrewarmOrig(); fullLoadedSwap = -1;
  resetZoom(false);
  resetSaveOneBtn();
  updateHeaderCounts();
  $('posTag').textContent = vis.length ? (idx + 1) + ' / ' + vis.length : '0 / 0';
  if(!vis.length){
    $('nameTag').textContent = onlyPicked ? 'Chưa chọn ảnh nào' : 'Không có ảnh';
    $('img').src = '';
    return;
  }
  const it = vis[idx];
  const totalPicked = all.filter(x => x.picked).length;
  const atLimit = MAX_PICKS > 0 && totalPicked >= MAX_PICKS && !it.picked;
  $('nameTag').textContent = it.name;
  if($('noteInput')) $('noteInput').value = it.note || '';
  if(ALLOW_SEL){
    if(it.picked){ $('heartBtn').className = 'big-btn loved'; $('heartBtn').textContent = '❤️ Đã chọn (Bấm để bỏ)'; }
    else if(atLimit){ $('heartBtn').className = 'big-btn locked'; $('heartBtn').textContent = '🔒 Đã đủ ' + MAX_PICKS + '/' + MAX_PICKS + ' ảnh'; }
    else { $('heartBtn').className = 'big-btn'; $('heartBtn').textContent = '🤍 Chọn ảnh này'; }
  }

  const mySwap = ++swapSeq;
  const mainImg = $('img');

  const cachedFull = fullResCache.get(it.filePath);
  if(cachedFull && cachedFull.src && (cachedFull.complete && cachedFull.naturalWidth > 0)){
    mainImg.style.willChange = 'auto';
    mainImg.src = cachedFull.src;
    fullLoadedSwap = mySwap;
    if($('stageSpin')) $('stageSpin').classList.remove('show');
    schedulePrewarmOrig(it, mySwap);
    scheduleLoupePreload(idx);
    scheduleFullResPreload(idx);
    return;
  }

  const cachedImg = previewCache.get(it.filePath);
  if(cachedImg && cachedImg.src && (cachedImg.complete && cachedImg.naturalWidth > 0)){
    mainImg.src = cachedImg.src;
    if($('stageSpin')) $('stageSpin').classList.remove('show');
    schedulePrewarmOrig(it, mySwap);
    eagerUpgradeActiveFullRes(it, mySwap);
    scheduleLoupePreload(idx);
    return;
  }

  const primaryUrl = getBestLoupeUrl(it, false);
  const workerUrl = imgUrl(it.filePath, 'loupe');
  let usedWorker = (primaryUrl === workerUrl);
  let tries = 0;
  const loadLoupe = (urlToLoad) => {
    const tmp = new Image();
    tmp.decoding = 'async';
    tmp.referrerPolicy = 'no-referrer';
    try { tmp.fetchPriority = 'high'; } catch {}
    tmp.onload = () => {
      const go = (finalSrc) => {
        const readyImg = new Image(); readyImg.src = finalSrc || urlToLoad;
        previewCachePut(it.filePath, finalSrc ? readyImg : tmp);
        if(mySwap === swapSeq){
          if(fullLoadedSwap !== mySwap) mainImg.src = finalSrc || urlToLoad;
          if($('stageSpin')) $('stageSpin').classList.remove('show');
          eagerUpgradeActiveFullRes(it, mySwap);
          scheduleLoupePreload(idx);
        }
      };
      bakeRawRotationUrl(tmp, it, urlToLoad).then((rotUrl) => {
        if(rotUrl){ go(rotUrl); return; }
        if(tmp.decode) tmp.decode().then(() => go(urlToLoad)).catch(() => go(urlToLoad)); else go(urlToLoad);
      });
    };
    tmp.onerror = () => {
      if(mySwap !== swapSeq) return;
      if(!usedWorker){ usedWorker = true; loadLoupe(workerUrl); return; }
      if(tries < 2){ tries++; setTimeout(() => loadLoupe(workerUrl), 400 * tries); }
      else if($('stageSpin')) $('stageSpin').classList.remove('show');
    };
    tmp.src = urlToLoad;
    if(tmp.complete && tmp.naturalWidth > 0){
      previewCachePut(it.filePath, tmp);
      mainImg.src = urlToLoad;
      if($('stageSpin')) $('stageSpin').classList.remove('show');
      eagerUpgradeActiveFullRes(it, mySwap);
      scheduleLoupePreload(idx);
    } else if(tries === 0){
      if(it.directThumb) mainImg.src = it.directThumb;
      if($('stageSpin')) $('stageSpin').classList.add('show');
    }
  };
  loadLoupe(primaryUrl);
  schedulePrewarmOrig(it, mySwap);
  setTimeout(() => { if(mySwap === swapSeq) scheduleLoupePreload(idx); }, 80);
}

async function togglePick(it, advanceInSingle=true){
  if(!ALLOW_SEL) return false;
  const totalPicked = all.filter(x => x.picked).length;
  if(!it.picked && MAX_PICKS > 0 && totalPicked >= MAX_PICKS){
    toast('Bạn đã chọn đủ ' + MAX_PICKS + ' ảnh trong gói — hãy bỏ bớt 1 tấm nếu muốn đổi sang ảnh khác!');
    return false;
  }
  const nextVal = !it.picked;
  const res = await clientFetch('/api/client/' + TOKEN + '/pick', { method:'POST', body: JSON.stringify({ filePath: it.filePath, picked: nextVal }) });
  if(!res.ok){ toast(res.error || 'Không thể chọn thêm'); return false; }
  it.picked = nextVal;
  updateHeaderCounts();
  if(viewMode === 'single'){
    if(onlyPicked && !nextVal){ rebuildVis(false); return true; }
    if(advanceInSingle && nextVal && idx < vis.length - 1) idx++;
    renderSingle();
  }
  return true;
}

function triggerDirectDownload(url, name){
  const a = document.createElement('a'); a.href = url; a.download = name || 'photo.jpg';
  document.body.appendChild(a); a.click(); a.remove();
}
// Mobile Share Sheet vs Desktop direct download
async function shareOrFallbackFile(file){
  if(isMobileDevice() && navigator.canShare && navigator.canShare({ files: [file] })){
    await navigator.share({ files: [file], title: file.name });
    return true;
  }
  const u = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = u; a.download = file.name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 4000);
  return false;
}

$('btnSaveOne').onclick = async (e) => {
  e.stopPropagation();
  const it = vis[idx];
  if(!ALLOW_DL || !it) return;
  const btn = $('btnSaveOne');
  // 1) MÁY TÍNH (Desktop): tải thẳng về Downloads, không mở Share Sheet
  if(!isMobileDevice()){
    triggerDirectDownload(dlUrl(it.filePath), it.name);
    toast('⬇ Đang tải ' + it.name + ' về máy...');
    return;
  }
  // 2) ĐIỆN THOẠI (Mobile): 1 chạm bung thẳng Share Sheet "Lưu hình ảnh"
  if(readySaveOne && readySaveOne.filePath === it.filePath){
    try{
      await shareOrFallbackFile(readySaveOne.file);
      resetSaveOneBtn();
    }catch(err){
      if(err && err.name === 'AbortError') resetSaveOneBtn();
    }
    return;
  }
  if(prewarmOrig && prewarmOrig.filePath === it.filePath){
    try{
      await shareOrFallbackFile(prewarmOrig.file);
      resetSaveOneBtn();
      return;
    }catch(err){
      if(err && err.name === 'AbortError'){ resetSaveOneBtn(); return; }
    }
  }
  btn.textContent = 'Đang tải...';
  try{
    let file = prewarmPromise ? await prewarmPromise : null;
    if(!file || (prewarmOrig && prewarmOrig.filePath !== it.filePath)){
      const r = await fetch(dlUrl(it.filePath), { headers: clientSession ? { 'x-client-session': clientSession } : {} });
      if(!r.ok) throw new Error('HTTP ' + r.status);
      const blob = await r.blob();
      file = new File([blob], it.name, { type: blob.type || 'image/jpeg' });
    }
    try{
      await shareOrFallbackFile(file);
      resetSaveOneBtn();
    }catch(err){
      if(err && err.name === 'AbortError'){ resetSaveOneBtn(); return; }
      readySaveOne = { filePath: it.filePath, file };
      btn.classList.add('ready-save');
      btn.innerHTML = ICO_DL + ' Lưu vào Ảnh';
    }
  }catch{
    resetSaveOneBtn();
    triggerDirectDownload(dlUrl(it.filePath), it.name);
  }
};

// =========================================================================
// v1.5.6: Smart "⬇ Tải tất cả" (Desktop Folder Picker / ZIP STORE / Mobile Batch 2-Tap)
// =========================================================================
function loadDoneBatches(){
  try{
    const raw = localStorage.getItem('tahy_dl_batches_' + TOKEN);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  }catch{ return []; }
}
function markBatchDone(batchKey){
  const list = loadDoneBatches();
  if(!list.includes(batchKey)) list.push(batchKey);
  try{ localStorage.setItem('tahy_dl_batches_' + TOKEN, JSON.stringify(list)); }catch{}
}
function buildSafeMobileBatches(list){
  const MAX_BYTES = 130 * 1024 * 1024; // ~130 MB / đợt an toàn cho RAM Safari iPhone
  const MAX_COUNT = 18;
  const totalBytes = list.reduce((s, it) => s + (it.sizeBytes && it.sizeBytes > 0 ? it.sizeBytes : 8 * 1024 * 1024), 0);
  if(list.length <= 10 && totalBytes < 120 * 1024 * 1024){
    return [{ start: 0, end: list.length - 1, items: list.slice(), bytes: totalBytes }];
  }
  const batches = [];
  let i = 0;
  while(i < list.length){
    const start = i;
    let bytes = 0;
    while(i < list.length){
      const fSize = list[i].sizeBytes && list[i].sizeBytes > 0 ? list[i].sizeBytes : 8 * 1024 * 1024;
      const count = i - start;
      if(count > 0 && (count >= MAX_COUNT || bytes + fSize > MAX_BYTES)) break;
      bytes += fSize;
      i++;
    }
    batches.push({ start, end: i - 1, items: list.slice(start, i), bytes });
  }
  return batches;
}
let mobBatchAbort = null;

function openDownloadModalForList(targetList, titleText, useSelectedZipEndpoint, batchKeyPrefix){
  if(!ALLOW_DL) return;
  if(!targetList || !targetList.length){ toast('Không có ảnh nào để tải.'); return; }

  const triggerZip = () => {
    toast('📦 Đang bắt đầu tải gói .ZIP ảnh gốc 100% (' + targetList.length + ' ảnh)...');
    if(useSelectedZipEndpoint){
      submitSelectedZipForm(targetList.map(x => x.filePath));
    } else {
      window.location.href = zipUrl(batchKeyPrefix === 'p_');
    }
  };

  const isMob = isMobileDevice();
  const hasDirPicker = !isMob && typeof window.showDirectoryPicker === 'function';

  // Desktop Safari/Firefox không hỗ trợ chọn thư mục -> tải thẳng .ZIP STORE nguyên gốc 100%
  if(!isMob && !hasDirPicker && IS_LOCAL_MODE){
    triggerZip();
    return;
  }

  $('dlAllTitle').textContent = titleText;
  const body = $('dlAllBody');
  body.innerHTML = '';
  dirDownloadCancel = false;
  mobileBatchReady = null;

  if(hasDirPicker){
    body.innerHTML =
      '<div style="font-size:13px;color:var(--muted);line-height:1.5;">Chọn 1 thư mục trên máy tính để tải thẳng <b>' + targetList.length + ' file ảnh gốc 100%</b> (không cần giải nén .ZIP).</div>' +
      '<div id="dirProgWrap" style="display:none;flex-direction:column;gap:8px;">' +
        '<div style="display:flex;justify-content:space-between;font-size:13px;font-weight:700;"><span id="dirProgTxt">Đang chuẩn bị...</span><button type="button" class="btn" id="btnDirCancel" style="height:30px;padding:0 10px;font-size:12px;">Hủy</button></div>' +
        '<div class="dl-pbar"><div id="dirProgBar" style="width:0%"></div></div>' +
      '</div>' +
      '<button type="button" class="btn btn-orange" id="btnDirStart" style="height:46px;font-size:14.5px;width:100%;">📁 Chọn thư mục & Tải từng file gốc (' + targetList.length + ' ảnh)</button>' +
      (IS_LOCAL_MODE ? '<button type="button" class="btn" id="btnZipAlt" style="height:42px;font-size:13.5px;width:100%;">📦 Hoặc tải 1 file .ZIP (Nguyên gốc 100%)</button>' : '');

    if($('btnZipAlt')) $('btnZipAlt').onclick = () => {
      $('dlAllOv').classList.remove('show');
      triggerZip();
    };
    $('btnDirCancel').onclick = () => { dirDownloadCancel = true; };
    $('btnDirStart').onclick = async () => {
      try{
        const dirHandle = await window.showDirectoryPicker({ mode: 'readwrite' });
        $('btnDirStart').disabled = true;
        $('dirProgWrap').style.display = 'flex';
        let done = 0;
        const usedNames = new Set();
        for(const it of targetList){
          if(dirDownloadCancel) break;
          let fname = it.name || ('photo_' + (done + 1) + '.jpg');
          if(usedNames.has(fname.toLowerCase())){
            const dot = fname.lastIndexOf('.');
            fname = (dot > 0 ? fname.slice(0, dot) : fname) + '_' + (done + 1) + (dot > 0 ? fname.slice(dot) : '');
          }
          usedNames.add(fname.toLowerCase());
          $('dirProgTxt').textContent = 'Đang tải ' + (done + 1) + '/' + targetList.length + ': ' + fname;
          const r = await fetch(dlUrl(it.filePath), { headers: clientSession ? { 'x-client-session': clientSession } : {} });
          if(r.ok){
            const fh = await dirHandle.getFileHandle(fname, { create: true });
            const w = await fh.createWritable();
            if(r.body && r.body.pipeTo){
              await r.body.pipeTo(w);
            } else {
              await w.write(await r.blob());
              await w.close();
            }
          }
          done++;
          $('dirProgBar').style.width = Math.round((done / targetList.length) * 100) + '%';
        }
        $('btnDirStart').disabled = false;
        if(dirDownloadCancel){
          toast('⏹ Đã dừng tải (đã lưu ' + done + '/' + targetList.length + ' ảnh gốc).');
        } else {
          $('dlAllOv').classList.remove('show');
          toast('✅ Đã lưu đủ ' + done + ' file ảnh gốc 100% vào thư mục!');
        }
      }catch(err){
        $('btnDirStart').disabled = false;
        if(err && err.name !== 'AbortError') toast('⚠️ Không thể lưu vào thư mục. Hãy dùng nút tải .ZIP bên dưới.');
      }
    };
  } else {
    const batches = buildSafeMobileBatches(targetList);
    const doneKeys = loadDoneBatches();
    const firstPending = batches.findIndex((_, bi) => !doneKeys.includes(batchKeyPrefix + bi));
    let selectedBatch = firstPending >= 0 ? firstPending : 0;
    const canShareFiles = (() => {
      try{ return Boolean(navigator.share && navigator.canShare && navigator.canShare({ files: [new File([new Uint8Array(1)], 't.jpg', { type: 'image/jpeg' })] })); }
      catch{ return Boolean(navigator.share); }
    })();
    const releaseBatchRam = () => {
      if(mobileBatchReady && mobileBatchReady.files) mobileBatchReady.files.length = 0;
      mobileBatchReady = null;
    };

    const renderMobileModal = () => {
      const doneNow = loadDoneBatches();
      const b = batches[selectedBatch] || batches[0];
      const isReady = mobileBatchReady && mobileBatchReady.batchIdx === selectedBatch;
      const subText = batches.length === 1
        ? 'Ảnh gốc không nén — tải xong chạm 1 lần để lưu thẳng vào Thư viện Ảnh.'
        : 'Ảnh gốc không nén, chia thành ' + batches.length + ' đợt an toàn để lưu thẳng vào Thư viện Ảnh.';
      body.innerHTML =
        '<div style="font-size:13px;color:var(--muted);line-height:1.45;">' + subText + '</div>' +
        (!canShareFiles
          ? '<div style="padding:9px 11px;border-radius:11px;background:var(--active-bg);border:1px solid rgba(240,90,26,.4);display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px;color:var(--active-text);"><span>Mở bằng <b>⋯ → Safari / Chrome</b> để lưu thẳng vào Ảnh.</span><button type="button" class="btn btn-orange" id="btnCopyInAppUrl" style="height:30px;padding:0 10px;font-size:11.5px;flex-shrink:0;">Copy Link</button></div>'
          : '') +
        '<div id="mobBatchProgWrap" style="display:none;flex-direction:column;gap:7px;">' +
          '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">' +
            '<span id="mobBatchProgTxt" style="font-size:12.5px;font-weight:700;color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">Đang tải ảnh gốc...</span>' +
            '<button type="button" class="btn" id="btnMobCancel" style="height:28px;padding:0 10px;font-size:11.5px;flex-shrink:0;">Hủy</button>' +
          '</div>' +
          '<div class="dl-pbar"><div id="mobBatchProgBar" style="width:0%"></div></div>' +
        '</div>' +
        '<button type="button" class="btn btn-orange" id="btnMobRunBatch" style="height:46px;font-size:14.5px;width:100%;">' +
          (isReady
            ? ('📲 Lưu ' + mobileBatchReady.files.length + ' ảnh vào Thư viện Ảnh')
            : (batches.length === 1
                ? ('⬇ Tải ' + b.items.length + ' ảnh gốc 100%')
                : ('⬇ Tải Đợt ' + (selectedBatch + 1) + '/' + batches.length + ' (' + b.items.length + ' ảnh · ~' + Math.max(1, Math.round(b.bytes / 1048576)) + ' MB)'))) +
        '</button>' +
        (batches.length > 1 ? '<div class="dl-list" id="mobBatchList"></div>' : '') +
        (IS_LOCAL_MODE ? ('<div style="border-top:1px solid var(--border);padding-top:10px;display:flex;flex-direction:column;gap:6px;"><button type="button" class="btn" id="btnMobZip" style="height:42px;font-size:13.5px;width:100%;">📦 Hoặc tải 1 file .ZIP (' + targetList.length + ' ảnh gốc 100%)</button></div>') : '');

      if($('btnCopyInAppUrl')){
        $('btnCopyInAppUrl').onclick = () => {
          navigator.clipboard?.writeText(window.location.href).then(() => toast('📋 Đã copy link — hãy dán vào Safari / Chrome!')).catch(() => toast('Hãy copy link trên thanh địa chỉ!'));
        };
      }
      if($('mobBatchList')){
        const listEl = $('mobBatchList');
        batches.forEach((bt, bi) => {
          const key = batchKeyPrefix + bi;
          const isDone = doneNow.includes(key);
          const row = document.createElement('div');
          row.className = 'dl-batch' + (isDone ? ' done' : '');
          if(bi === selectedBatch) row.style.borderColor = '#F05A1A';
          row.innerHTML =
            '<div style="font-size:12.5px;font-weight:700;">Đợt ' + (bi + 1) + ': Ảnh ' + (bt.start + 1) + '–' + (bt.end + 1) + ' <span style="color:var(--muted);font-weight:600;">(' + bt.items.length + ' ảnh)</span></div>' +
            '<span style="font-size:12px;font-weight:800;color:' + (isDone ? '#16a34a' : (bi === selectedBatch ? '#F05A1A' : 'var(--muted)')) + ';">' + (isDone ? '✓ Đã lưu Đợt ' + (bi + 1) : (bi === selectedBatch ? 'Đang chọn' : 'Chọn')) + '</span>';
          row.onclick = () => {
            if(mobBatchAbort) return;
            selectedBatch = bi;
            releaseBatchRam();
            renderMobileModal();
          };
          listEl.appendChild(row);
        });
      }

      $('btnMobZip').onclick = () => {
        $('dlAllOv').classList.remove('show');
        triggerZip();
      };
      $('btnMobCancel').onclick = () => {
        dirDownloadCancel = true;
        if(mobBatchAbort){ try{ mobBatchAbort.abort(); }catch{} mobBatchAbort = null; }
      };

      const shareBatchFiles = async (files, batchKey, bIdx) => {
        if(navigator.canShare && navigator.canShare({ files })){
          await navigator.share({ files, title: 'TAHY MEDIA — Đợt ' + (bIdx + 1) });
        } else {
          for(const f of files){
            const u = URL.createObjectURL(f);
            const a = document.createElement('a'); a.href = u; a.download = f.name;
            document.body.appendChild(a); a.click(); a.remove();
            setTimeout(() => URL.revokeObjectURL(u), 4000);
          }
        }
        markBatchDone(batchKey);
        releaseBatchRam();
        const nextUndone = batches.findIndex((_, bi) => !loadDoneBatches().includes(batchKeyPrefix + bi));
        if(nextUndone >= 0) selectedBatch = nextUndone;
        toast('✅ Đã lưu xong Đợt ' + (bIdx + 1) + ' vào Thư viện Ảnh!');
        if(batches.length === 1){ $('dlAllOv').classList.remove('show'); } else { renderMobileModal(); }
      };

      $('btnMobRunBatch').onclick = async () => {
        const curB = batches[selectedBatch];
        const batchKey = batchKeyPrefix + selectedBatch;

        if(mobileBatchReady && mobileBatchReady.batchIdx === selectedBatch){
          try{ await shareBatchFiles(mobileBatchReady.files, batchKey, selectedBatch); }
          catch(err){ if(err && err.name !== 'AbortError') toast('⚠️ Hãy bấm lại nút cam để mở bảng Lưu vào Ảnh.'); }
          return;
        }
        dirDownloadCancel = false;
        const ac = typeof AbortController !== 'undefined' ? new AbortController() : null;
        mobBatchAbort = ac;
        $('btnMobRunBatch').disabled = true;
        $('mobBatchProgWrap').style.display = 'flex';
        const files = [];
        try{
          for(let k = 0; k < curB.items.length; k++){
            if(dirDownloadCancel) break;
            const it = curB.items[k];
            $('mobBatchProgTxt').textContent = 'Đang tải Đợt ' + (selectedBatch + 1) + '/' + batches.length + ' (' + (k + 1) + '/' + curB.items.length + ' ảnh): ' + (it.name || '');
            const r = await fetch(dlUrl(it.filePath), Object.assign({ headers: clientSession ? { 'x-client-session': clientSession } : {} }, ac ? { signal: ac.signal } : {}));
            if(r.ok){
              const blob = await r.blob();
              files.push(new File([blob], it.name, { type: blob.type || 'image/jpeg' }));
            }
            $('mobBatchProgBar').style.width = Math.round(((k + 1) / curB.items.length) * 100) + '%';
          }
        }catch{}
        mobBatchAbort = null;
        if(dirDownloadCancel){
          files.length = 0;
          releaseBatchRam();
          toast('⏹ Đã hủy tải Đợt ' + (selectedBatch + 1) + '.');
          renderMobileModal();
          return;
        }
        if(!files.length){ toast('⚠️ Không tải được ảnh nào, thử lại sau.'); renderMobileModal(); return; }
        mobileBatchReady = { batchIdx: selectedBatch, files };
        if(batches.length === 1 && canShareFiles){
          try{ await shareBatchFiles(files, batchKey, selectedBatch); return; }catch{}
        }
        renderMobileModal();
        toast('✅ Đã tải xong! Chạm nút cam để lưu thẳng ' + files.length + ' ảnh vào Thư viện Ảnh.');
      };
    };
    renderMobileModal();
  }

  $('dlAllOv').classList.add('show');
}
function openDownloadAllModal(pickedOnlyMode){
  const targetList = pickedOnlyMode ? all.filter(x => x.picked) : all;
  const titleText = pickedOnlyMode
    ? ('⬇ Tải ' + targetList.length + ' ảnh đã chọn (Gốc 100%)')
    : ('⬇ Tải tất cả ' + targetList.length + ' ảnh gốc 100%');
  openDownloadModalForList(targetList, titleText, false, pickedOnlyMode ? 'p_' : 'a_');
}
$('dlAllClose').onclick = () => { dirDownloadCancel = true; $('dlAllOv').classList.remove('show'); };
$('btnDownloadAll').onclick = () => openDownloadAllModal(false);
$('btnSavePicked').onclick = () => openDownloadAllModal(true);
if($('btnSelectDlMode')) $('btnSelectDlMode').onclick = () => setDlSelectMode(!dlSelectMode);
if($('btnFaceDlAll')) $('btnFaceDlAll').onclick = () => {
  const faceList = vis.slice();
  openDownloadModalForList(faceList, '⬇ Tải tất cả ' + faceList.length + ' ảnh có mặt bạn (Gốc 100%)', true, 'f_');
};
if($('btnFaceSelectDl')) $('btnFaceSelectDl').onclick = () => setDlSelectMode(!dlSelectMode);
if($('btnDlSelAll')) $('btnDlSelAll').onclick = () => {
  vis.forEach((it) => dlSelectedIds.add(it.filePath));
  syncAlbumDlChecks();
  updateDlSelectBar();
};
if($('btnDlSelNone')) $('btnDlSelNone').onclick = () => {
  dlSelectedIds.clear();
  syncAlbumDlChecks();
  updateDlSelectBar();
};
if($('btnDlSelExit')) $('btnDlSelExit').onclick = () => setDlSelectMode(false);
if($('btnDlSelGo')) $('btnDlSelGo').onclick = () => {
  const chosen = all.filter((it) => dlSelectedIds.has(it.filePath));
  if(!chosen.length){ toast('Hãy chạm vào ảnh để chọn trước khi tải.'); return; }
  openDownloadModalForList(chosen, '⬇ Tải ' + chosen.length + ' ảnh đã chọn (Gốc 100%)', true, 's_');
};

$('heartBtn').onclick = () => { const it = vis[idx]; if(it) togglePick(it, true); };
async function saveCurrentNote(){
  const it = vis[idx];
  if(!ALLOW_SEL || !it || !$('noteInput')) return;
  const val = $('noteInput').value.trim();
  if((it.note || '') === val) return;
  it.note = val;
  try{
    await clientFetch('/api/client/' + TOKEN + '/note', { method:'POST', body: JSON.stringify({ filePath: it.filePath, note: val }) });
    if(val) toast('💬 Đã lưu ghi chú cho ' + it.name);
  }catch{}
}
if($('noteInput')){
  $('noteInput').addEventListener('blur', () => { void saveCurrentNote(); });
  $('noteInput').addEventListener('keydown', (e) => { if(e.key === 'Enter'){ e.preventDefault(); $('noteInput').blur(); } });
}
$('skipBtn').onclick = () => { cancelPre(); if(idx < vis.length - 1){ idx++; renderSingle(); } };
$('prevBtn').onclick = (e) => { e.stopPropagation(); cancelPre(); if(idx > 0){ idx--; renderSingle(); } };
$('nextBtn').onclick = (e) => { e.stopPropagation(); cancelPre(); if(idx < vis.length - 1){ idx++; renderSingle(); } };
$('btnFilterPicked').onclick = () => { if(!ALLOW_SEL) return; onlyPicked = !onlyPicked; rebuildVis(true); };

// Keyboard navigation: ←/→, F (Fullscreen), Space/Enter (pick when enabled), Esc (exit FS or close Single)
window.addEventListener('keydown', (e) => {
  const tag = (e.target && e.target.tagName) || '';
  if(tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  if(e.key === 'Escape'){
    if($('dlAllOv').classList.contains('show')){ dirDownloadCancel = true; $('dlAllOv').classList.remove('show'); return; }
    if(isFsMode){ exitFullscreen(); return; }
    if(viewMode === 'single'){ setViewMode('album', true); return; }
    return;
  }
  if(document.querySelector('.overlay.show') || viewMode !== 'single') return;
  if(e.key === 'f' || e.key === 'F'){ e.preventDefault(); toggleFullscreen(); }
  else if(e.key === 'ArrowLeft'){ e.preventDefault(); cancelPre(); if(idx > 0){ idx--; renderSingle(); } }
  else if(e.key === 'ArrowRight'){ e.preventDefault(); cancelPre(); if(idx < vis.length - 1){ idx++; renderSingle(); } }
  else if((e.key === ' ' || e.key === 'Enter') && ALLOW_SEL){ e.preventDefault(); const it = vis[idx]; if(it) togglePick(it, true); }
});

// 60fps Natural 2-Finger Pinch-to-Zoom (1x-5x at exact midpoint), Double-Tap 2.5x, Pan when zoomed, Swipe when 1x
let sx = 0, sy = 0, px = 0, py = 0, panOn = false, lastTap = 0, hadPinch = false;
let pDist = 0, pScale = 1, pMidX = 0, pMidY = 0, pTx = 0, pTy = 0;
const cst = $('stage');
const isUiTarget = (t) => Boolean(t && t.closest && t.closest('button, .hud, .navbtn, .lb-side, a, input'));
cst.addEventListener('touchstart', (e) => {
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
cst.addEventListener('touchmove', (e) => {
  if(isUiTarget(e.target)) return;
  if(e.touches.length === 2 && pDist > 0){
    e.preventDefault();
    const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
    const midX = (e.touches[0].clientX + e.touches[1].clientX) / 2;
    const midY = (e.touches[0].clientY + e.touches[1].clientY) / 2;
    const ns = Math.max(1, Math.min(5, pScale * (d / pDist)));
    if(ns <= 1.02){ resetZoom(false); return; }
    const r = cst.getBoundingClientRect(), cx0 = r.left + r.width/2, cy0 = r.top + r.height/2;
    const rt = ns / pScale;
    zScale = ns;
    zTx = (midX - cx0) - ((pMidX - cx0) - pTx) * rt;
    zTy = (midY - cy0) - ((pMidY - cy0) - pTy) * rt;
    clampPan(); applyZoom(false);
    if(zScale > 1.15) maybeUpgradeFullRes();
  } else if(e.touches.length === 1 && panOn && zScale > 1.05){
    e.preventDefault();
    const t = e.touches[0]; zTx += t.clientX - px; zTy += t.clientY - py; px = t.clientX; py = t.clientY; clampPan(); applyZoom();
  }
}, { passive: false });
cst.addEventListener('touchend', (e) => {
  if(isUiTarget(e.target)) return;
  if(e.touches.length < 2) pDist = 0;
  if(e.touches.length === 0){
    if(hadPinch || panOn || zScale > 1.05){ hadPinch = false; panOn = false; return; }
    if(!e.changedTouches.length) return;
    const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy;
    if(Math.abs(dx) >= 45 && Math.abs(dx) > Math.abs(dy)*1.2){ cancelPre(); if(dx < 0 && idx < vis.length-1){ idx++; renderSingle(); } else if(dx > 0 && idx > 0){ idx--; renderSingle(); } }
  }
}, { passive: true });
cst.addEventListener('dblclick', (e) => { if(isUiTarget(e.target)) return; if(zScale > 1.1) resetZoom(true); else setZoomAt(2.5, e.clientX, e.clientY, true); });
cst.addEventListener('wheel', (e) => { e.preventDefault(); setZoomAt(zScale + (e.deltaY < 0 ? 0.35 : -0.35), e.clientX, e.clientY); }, { passive: false });
let cmDrag = false, cmX = 0, cmY = 0;
cst.addEventListener('mousedown', (e) => { if(zScale <= 1.05) return; cmDrag = true; cmX = e.clientX; cmY = e.clientY; });
window.addEventListener('mousemove', (e) => { if(!cmDrag) return; zTx += e.clientX - cmX; zTy += e.clientY - cmY; cmX = e.clientX; cmY = e.clientY; clampPan(); applyZoom(); });
window.addEventListener('mouseup', () => { cmDrag = false; });

// =========================================================================
// v1.6.0: AI Face ID HUD + 68-Landmark Overlay + Main-Face Selection (0.48 / 0.56)
// =========================================================================
function stopFaceCamera(){
  if(faceCamStream){
    try{ faceCamStream.getTracks().forEach(t => t.stop()); }catch{}
    faceCamStream = null;
  }
  if($('faceCamWrap')) $('faceCamWrap').style.display = 'none';
}
function hideFaceAnalyze(){
  if($('faceAnalyzeWrap')) $('faceAnalyzeWrap').style.display = 'none';
}
function ensureClientFaceApi(){
  if(faceApiReadyPromise) return faceApiReadyPromise;
  faceApiReadyPromise = (async () => {
    if(!window.faceapi){
      await new Promise((resolve, reject) => {
        const sc = document.createElement('script');
        sc.src = FACE_API_SCRIPT;
        sc.async = true;
        sc.onload = resolve;
        sc.onerror = () => reject(new Error('Không tải được mô hình khuôn mặt.'));
        document.head.appendChild(sc);
      });
    }
    await Promise.all([
      window.faceapi.nets.ssdMobilenetv1.loadFromUri(FACE_MODEL_BASE),
      window.faceapi.nets.faceLandmark68Net.loadFromUri(FACE_MODEL_BASE),
      window.faceapi.nets.faceRecognitionNet.loadFromUri(FACE_MODEL_BASE),
    ]);
    return window.faceapi;
  })().catch((err) => {
    faceApiReadyPromise = null;
    throw err;
  });
  return faceApiReadyPromise;
}
function pickMainFaceDetection(detections, imgW, imgH){
  if(!detections || !detections.length) return null;
  if(detections.length === 1) return detections[0];
  const cx = imgW / 2, cy = imgH / 2;
  const maxDist = Math.hypot(cx, cy) || 1;
  let best = detections[0], bestScore = -1;
  for(const d of detections){
    const b = d.detection.box;
    const areaRatio = (b.width * b.height) / Math.max(1, imgW * imgH);
    const fx = b.x + b.width / 2, fy = b.y + b.height / 2;
    const centerBonus = 1 - Math.min(1, Math.hypot(fx - cx, fy - cy) / maxDist);
    const score = areaRatio * 2.2 + centerBonus * 0.65;
    if(score > bestScore){ bestScore = score; best = d; }
  }
  return best;
}
function drawAnalyzeCanvas(mediaEl, det){
  const cv = $('faceAnalyzeCanvas');
  if(!cv) return;
  const w = mediaEl.naturalWidth || mediaEl.width || 640;
  const h = mediaEl.naturalHeight || mediaEl.height || 480;
  cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d');
  ctx.drawImage(mediaEl, 0, 0, w, h);
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  ctx.fillRect(0, 0, w, h);
  if(!det || !det.landmarks) return;
  const pts = det.landmarks.positions || [];
  const box = det.detection.box;
  // Khung định vị cam nhẹ quanh khuôn mặt chính
  ctx.strokeStyle = '#F05A1A';
  ctx.lineWidth = Math.max(2, w / 260);
  ctx.strokeRect(box.x, box.y, box.width, box.height);
  // Nối lưới đường nét mảnh cho 68 điểm landmark (hàm, lông mày, mũi, mắt, miệng)
  const paths = [
    [0,16,false],[17,21,false],[22,26,false],[27,30,false],[31,35,false],
    [36,41,true],[42,47,true],[48,59,true],[60,67,true]
  ];
  ctx.strokeStyle = 'rgba(240,90,26,0.82)';
  ctx.lineWidth = Math.max(1.2, w / 480);
  for(const [s, e, close] of paths){
    if(pts.length <= e) continue;
    ctx.beginPath();
    ctx.moveTo(pts[s].x, pts[s].y);
    for(let i = s + 1; i <= e; i++) ctx.lineTo(pts[i].x, pts[i].y);
    if(close) ctx.closePath();
    ctx.stroke();
  }
  ctx.fillStyle = '#FFFFFF';
  const r = Math.max(1.8, w / 340);
  for(const p of pts){
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.fill();
  }
}
async function runFaceSearchWithDescriptor(vec, thresh){
  if($('faceAnalyzeTxt')) $('faceAnalyzeTxt').textContent = 'Đang so khớp ảnh trong album...';
  const res = await clientFetch('/api/client/' + TOKEN + '/search-face', {
    method: 'POST',
    body: JSON.stringify({ descriptor: vec, threshold: thresh }),
  });
  if(!res.ok){
    hideFaceAnalyze();
    $('faceStatus').textContent = '⚠️ ' + (res.error || 'Không tìm được.');
    return;
  }
  lastFaceVec = vec;
  faceThreshold = thresh;
  faceMatchIds = new Set((res.matches || []).map(m => m.id));
  stopFaceCamera();
  hideFaceAnalyze();
  $('faceOv').classList.remove('show');
  setViewMode('album', false);
  rebuildVis(true);
  toast('🤳 Tìm thấy ' + faceMatchIds.size + ' ảnh có mặt bạn!');
}
async function extractAndSearchFromMedia(mediaEl){
  try{
    $('faceStatus').textContent = '';
    $('faceAnalyzeWrap').style.display = 'flex';
    $('faceAnalyzeTxt').textContent = 'Đang phân tích khuôn mặt...';
    drawAnalyzeCanvas(mediaEl, null);

    const fa = await ensureClientFaceApi();
    const detections = await fa.detectAllFaces(mediaEl, new fa.SsdMobilenetv1Options({ minConfidence: 0.45 }))
      .withFaceLandmarks()
      .withFaceDescriptors();
    const w = mediaEl.naturalWidth || mediaEl.width || 640;
    const h = mediaEl.naturalHeight || mediaEl.height || 480;
    const mainDet = pickMainFaceDetection(detections, w, h);
    if(!mainDet || !mainDet.descriptor){
      hideFaceAnalyze();
      $('faceStatus').textContent = '⚠️ Không nhận thấy rõ khuôn mặt — hãy chụp chính diện đủ sáng hoặc chọn ảnh khác.';
      return;
    }
    drawAnalyzeCanvas(mediaEl, mainDet);
    await new Promise(r => setTimeout(r, 380));
    await runFaceSearchWithDescriptor(Array.from(mainDet.descriptor), 0.48);
  }catch(err){
    hideFaceAnalyze();
    $('faceStatus').textContent = '⚠️ ' + (err && err.message ? err.message : 'Lỗi nhận diện khuôn mặt.');
  }
}
let facePollTimer = null;
function stopFacePoll(){
  if(facePollTimer){ clearInterval(facePollTimer); facePollTimer = null; }
}
async function checkFaceReadyAndToggleUi(){
  try{
    const st = await clientFetch('/api/client/' + TOKEN + '/face-status');
    if(!st.ok || !st.enabled){
      stopFacePoll();
      $('faceOv').classList.remove('show');
      if($('btnFaceHdr')) $('btnFaceHdr').style.display = 'none';
      if($('btnFaceHero')) $('btnFaceHero').style.display = 'none';
      return;
    }
    if(st.ready){
      stopFacePoll();
      $('faceWaitWrap').style.display = 'none';
      $('faceActionBtns').style.display = 'grid';
      return;
    }
    $('faceWaitWrap').style.display = 'flex';
    $('faceActionBtns').style.display = 'none';
    const pct = typeof st.percent === 'number' ? st.percent : 0;
    $('faceWaitTxt').textContent = 'Đang chuẩn bị dữ liệu khuôn mặt (' + pct + '%) — xong sẽ tự mở camera/chọn ảnh ngay!';
    $('faceWaitBar').style.width = pct + '%';
  }catch{}
}
function openFaceModal(){
  if(!FACE_READY) return;
  $('faceStatus').textContent = '';
  stopFaceCamera();
  hideFaceAnalyze();
  stopFacePoll();
  $('faceOv').classList.add('show');
  // Preload model song song ngay khi mở hộp thoại để chụp xong phân tích chỉ ~0.3-0.5s
  void ensureClientFaceApi().catch(() => {});
  if(IS_LOCAL_MODE){
    void checkFaceReadyAndToggleUi();
    facePollTimer = setInterval(() => void checkFaceReadyAndToggleUi(), 2500);
  }
}
if($('btnFaceHdr')) $('btnFaceHdr').onclick = openFaceModal;
if($('btnFaceHero')) $('btnFaceHero').onclick = openFaceModal;
if($('faceClose')) $('faceClose').onclick = () => { stopFaceCamera(); hideFaceAnalyze(); stopFacePoll(); $('faceOv').classList.remove('show'); };
if($('btnFaceCam')) $('btnFaceCam').onclick = async () => {
  stopFaceCamera();
  hideFaceAnalyze();
  $('faceStatus').textContent = '📷 Đang mở camera trước...';
  try{
    faceCamStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
      audio: false,
    });
    const vid = $('faceVideo');
    vid.srcObject = faceCamStream;
    $('faceCamWrap').style.display = 'flex';
    $('faceStatus').textContent = '';
  }catch{
    $('faceStatus').textContent = '⚠️ Không mở được camera — hãy dùng nút "🖼 Tải 1 ảnh mặt" bên cạnh.';
  }
};
if($('btnFaceSnap')) $('btnFaceSnap').onclick = async () => {
  const v = $('faceVideo');
  if(!v || !v.videoWidth) return;
  const c = document.createElement('canvas');
  c.width = v.videoWidth; c.height = v.videoHeight;
  const ctx = c.getContext('2d');
  ctx.translate(c.width, 0);
  ctx.scale(-1, 1);
  ctx.drawImage(v, 0, 0);
  // Tắt đèn camera ngay sau khi chụp
  stopFaceCamera();
  await extractAndSearchFromMedia(c);
};
if($('faceFileIn')) $('faceFileIn').onchange = async (e) => {
  const file = e.target.files && e.target.files[0];
  e.target.value = '';
  if(!file) return;
  stopFaceCamera();
  const imgUrlObj = URL.createObjectURL(file);
  const im = new Image();
  im.onload = async () => {
    await extractAndSearchFromMedia(im);
    URL.revokeObjectURL(imgUrlObj);
  };
  im.onerror = () => {
    URL.revokeObjectURL(imgUrlObj);
    $('faceStatus').textContent = '⚠️ Không đọc được ảnh vừa chọn.';
  };
  im.src = imgUrlObj;
};
if($('btnFaceRelax')) $('btnFaceRelax').onclick = async () => {
  if(!lastFaceVec) return;
  await runFaceSearchWithDescriptor(lastFaceVec, 0.56);
};
if($('btnFaceClear')) $('btnFaceClear').onclick = () => {
  faceMatchIds = null;
  lastFaceVec = null;
  faceThreshold = 0.48;
  rebuildVis(true);
};

$('btnSubmit').onclick = async () => {
  if(!ALLOW_SEL) return;
  const count = all.filter(x => x.picked).length;
  if(!count){ toast('Anh/chị chưa chọn ảnh nào.'); return; }
  const btn = $('btnSubmit');
  if(btn) btn.disabled = true;
  try{
    const res = await clientFetch('/api/client/' + TOKEN + '/submit', { method:'POST', body: JSON.stringify({ clientName: 'Khách hàng' }) });
    if(res.ok) toast('✅ Đã gửi danh sách ' + res.totalPicked + ' ảnh bạn chọn thành công!');
    else toast('⚠️ ' + (res.error || 'Gửi thất bại, vui lòng thử lại.'));
  } finally {
    if(btn) btn.disabled = false;
  }
};

if(!REQUIRE_PIN || clientSession){
  $('cPinOv').classList.remove('show');
  load().catch(() => {});
}
</script>
${vd.script}
</body>
</html>`;
}
