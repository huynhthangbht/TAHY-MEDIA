import QRCode from 'qrcode';

/**
 * ISO/IEC 18004 QR Code SVG generator using `qrcode` with ECC Level H (30%) & margin 4.
 * Pure #000000 modules on #FFFFFF background with optimal mask selection for instant iPhone/Zalo scanning.
 */
export function generateQrDataUrl(text: string): string {
  const clean = String(text || '').trim();
  if (!clean) return '';
  try {
    const qr = QRCode.create(clean, { errorCorrectionLevel: 'H' });
    const n = qr.modules.size;
    const data = qr.modules.data;
    const quiet = 4;
    const total = n + quiet * 2;
    const parts: string[] = [];
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (data[r * n + c]) {
          parts.push(`M${c + quiet},${r + quiet}h1v1h-1z`);
        }
      }
    }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#ffffff"/><path d="${parts.join('')}" fill="#000000"/></svg>`;
    return `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
  } catch {
    return '';
  }
}
