/** Escape đường dẫn file .cube cho bộ lọc lut3d của FFmpeg. */
export function buildLutFilterArg(lutPath: string): string {
  const escaped = lutPath.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
  return `lut3d=file='${escaped}'`;
}
