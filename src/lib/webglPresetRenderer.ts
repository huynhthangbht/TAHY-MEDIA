/**
 * Bộ máy xử lý Preset màu Lightroom (.cube 3D LUT & .xmp Preset) chạy 100% GPU WebGL (60fps, ~1ms/tấm).
 * Tuyệt đối KHÔNG chạy vòng lặp CPU trên pixel ảnh, KHÔNG ghi đè file gốc.
 */

export interface ParsedCubeLut {
  kind: 'cube';
  size: number;
  /** Strip 2D RGBA (width = size * size, height = size) để nội suy trilinear trực tiếp trên WebGL 1.0. */
  data: Uint8Array;
}

export interface ParsedXmpPreset {
  kind: 'xmp';
  exposure: number; // -5..+5 EV
  contrast: number; // -1..+1
  highlights: number; // -1..+1
  shadows: number; // -1..+1
  whites: number; // -1..+1
  blacks: number; // -1..+1
  temperature: number; // -1..+1 (ấm/lạnh)
  tint: number; // -1..+1 (xanh lá/hồng)
  vibrance: number; // -1..+1
  saturation: number; // -1..+1
}

export type ParsedColorPreset = ParsedCubeLut | ParsedXmpPreset;

/** Parse file .cube 3D LUT (17/33/65) thành texture strip 2D cho WebGL trilinear lookup. */
export function parseCubeLut(content: string): ParsedCubeLut {
  let size = 0;
  const values: number[] = [];
  const lines = content.split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    if (/^LUT_3D_SIZE\s+(\d+)/i.test(line)) {
      size = Number(line.match(/^LUT_3D_SIZE\s+(\d+)/i)?.[1] || 0);
      continue;
    }
    if (/^(TITLE|DOMAIN_MIN|DOMAIN_MAX|LUT_1D_SIZE)/i.test(line)) continue;
    const parts = line.split(/\s+/);
    if (parts.length >= 3) {
      const r = Number(parts[0]);
      const g = Number(parts[1]);
      const b = Number(parts[2]);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        values.push(r, g, b);
      }
    }
  }
  if (!size) {
    const totalTriplets = Math.floor(values.length / 3);
    size = Math.round(Math.cbrt(totalTriplets));
  }
  if (size < 2 || size > 65 || values.length < size * size * size * 3) {
    throw new Error('File .cube không hợp lệ hoặc thiếu bảng LUT 3D.');
  }

  // Pack thành strip 2D: width = size * size (trục X = b * size + r), height = size (trục Y = g)
  // Chuẩn .cube: R thay đổi nhanh nhất, rồi G, rồi B
  const width = size * size;
  const height = size;
  const data = new Uint8Array(width * height * 4);
  let ptr = 0;
  for (let b = 0; b < size; b++) {
    for (let g = 0; g < size; g++) {
      for (let r = 0; r < size; r++) {
        const rv = Math.max(0, Math.min(255, Math.round(values[ptr++] * 255)));
        const gv = Math.max(0, Math.min(255, Math.round(values[ptr++] * 255)));
        const bv = Math.max(0, Math.min(255, Math.round(values[ptr++] * 255)));
        const px = b * size + r;
        const py = g;
        const outIdx = (py * width + px) * 4;
        data[outIdx] = rv;
        data[outIdx + 1] = gv;
        data[outIdx + 2] = bv;
        data[outIdx + 3] = 255;
      }
    }
  }
  return { kind: 'cube', size, data };
}

function readXmpNum(xml: string, key: string): number {
  const reAttr = new RegExp(`crs:${key}="([^"]+)"`, 'i');
  const m1 = xml.match(reAttr);
  if (m1) {
    const v = Number(m1[1]);
    if (Number.isFinite(v)) return v;
  }
  const reTag = new RegExp(`<crs:${key}>([^<]+)</crs:${key}>`, 'i');
  const m2 = xml.match(reTag);
  if (m2) {
    const v = Number(m2[1]);
    if (Number.isFinite(v)) return v;
  }
  return 0;
}

  /** Parse các tham số màu/sáng chuẩn Lightroom (.xmp) để chạy trực tiếp trong WebGL Fragment Shader. */
export function parseXmpPreset(content: string): ParsedXmpPreset {
  const hasIncTemp = /crs:IncrementalTemperature/i.test(content);
  const rawTemp = hasIncTemp
    ? readXmpNum(content, 'IncrementalTemperature')
    : readXmpNum(content, 'Temperature');
  // Nếu Temperature dạng Kelvin (2000..12000) thì chuẩn hóa quanh 5500K; nếu Incremental (-100..+100) thì chia 100
  const tempNorm = !Number.isFinite(rawTemp)
    ? 0
    : Math.abs(rawTemp) > 200
      ? Math.max(-1, Math.min(1, (rawTemp - 5500) / 3500))
      : Math.max(-1, Math.min(1, rawTemp / 100));
  const rawTint = /crs:IncrementalTint/i.test(content)
    ? readXmpNum(content, 'IncrementalTint')
    : readXmpNum(content, 'Tint');

  const safeNum = (v: number, min: number, max: number) =>
    Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : 0;

  return {
    kind: 'xmp',
    exposure: safeNum(readXmpNum(content, 'Exposure2012'), -4, 4),
    contrast: safeNum(readXmpNum(content, 'Contrast2012') / 100, -1, 1),
    highlights: safeNum(readXmpNum(content, 'Highlights2012') / 100, -1, 1),
    shadows: safeNum(readXmpNum(content, 'Shadows2012') / 100, -1, 1),
    whites: safeNum(readXmpNum(content, 'Whites2012') / 100, -1, 1),
    blacks: safeNum(readXmpNum(content, 'Blacks2012') / 100, -1, 1),
    temperature: safeNum(tempNorm, -1, 1),
    tint: safeNum(rawTint / 100, -1, 1),
    vibrance: safeNum(readXmpNum(content, 'Vibrance') / 100, -1, 1),
    saturation: safeNum(readXmpNum(content, 'Saturation') / 100, -1, 1),
  };
}

export function parseColorPreset(kind: 'cube' | 'xmp', content: string): ParsedColorPreset {
  return kind === 'cube' ? parseCubeLut(content) : parseXmpPreset(content);
}

const VERT_SRC = `
attribute vec2 a_pos;
attribute vec2 a_uv;
varying vec2 v_uv;
void main() {
  v_uv = a_uv;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

const FRAG_SRC = `
precision mediump float;
varying vec2 v_uv;
uniform sampler2D u_img;
uniform sampler2D u_lut;
uniform int u_mode; // 0 = orig, 1 = cube 3D LUT, 2 = xmp preset
uniform float u_lutSize;
uniform float u_intensity;

// XMP uniforms
uniform float u_exposure;
uniform float u_contrast;
uniform float u_highlights;
uniform float u_shadows;
uniform float u_whites;
uniform float u_blacks;
uniform float u_temp;
uniform float u_tint;
uniform float u_vibrance;
uniform float u_saturation;

vec3 sampleCubeLut(vec3 color) {
  float N = u_lutSize;
  vec3 c = clamp(color, 0.0, 1.0);
  float bSlice = c.b * (N - 1.0);
  float b0 = floor(bSlice);
  float b1 = min(N - 1.0, b0 + 1.0);
  float bf = bSlice - b0;

  float u0 = (b0 * N + c.r * (N - 1.0) + 0.5) / (N * N);
  float u1 = (b1 * N + c.r * (N - 1.0) + 0.5) / (N * N);
  float v = (c.g * (N - 1.0) + 0.5) / N;

  vec3 col0 = texture2D(u_lut, vec2(u0, v)).rgb;
  vec3 col1 = texture2D(u_lut, vec2(u1, v)).rgb;
  return mix(col0, col1, bf);
}

vec3 applyXmp(vec3 col) {
  vec3 c = col;
  // Exposure (EV)
  c *= pow(2.0, u_exposure);
  // White balance (Temperature + Tint)
  c.r *= (1.0 + u_temp * 0.16 + u_tint * 0.06);
  c.g *= (1.0 - u_tint * 0.08);
  c.b *= (1.0 - u_temp * 0.16 + u_tint * 0.06);
  c = clamp(c, 0.0, 1.0);

  // Shadows & Highlights / Blacks & Whites
  float lum = dot(c, vec3(0.299, 0.587, 0.114));
  float shadowMask = pow(1.0 - lum, 2.0);
  float highMask = pow(lum, 2.0);
  c += vec3(u_shadows * 0.25 * shadowMask + u_highlights * 0.25 * highMask);
  c += vec3(u_blacks * 0.12 * (1.0 - lum) + u_whites * 0.12 * lum);

  // Contrast (S-curve around 0.5)
  float cf = 1.0 + u_contrast * 0.65;
  c = (c - 0.5) * cf + 0.5;
  c = clamp(c, 0.0, 1.0);

  // Vibrance & Saturation
  float l2 = dot(c, vec3(0.299, 0.587, 0.114));
  float maxC = max(c.r, max(c.g, c.b));
  float minC = min(c.r, min(c.g, c.b));
  float satMask = 1.0 - (maxC - minC);
  float satBoost = 1.0 + u_saturation + u_vibrance * 0.75 * satMask;
  c = mix(vec3(l2), c, max(0.0, satBoost));
  return clamp(c, 0.0, 1.0);
}

void main() {
  vec4 orig = texture2D(u_img, v_uv);
  vec3 graded = orig.rgb;
  if (u_mode == 1) {
    graded = sampleCubeLut(orig.rgb);
  } else if (u_mode == 2) {
    graded = applyXmp(orig.rgb);
  }
  vec3 finalCol = mix(orig.rgb, graded, clamp(u_intensity, 0.0, 1.0));
  gl_FragColor = vec4(finalCol, orig.a);
}
`;

/** Render 1 HTMLImageElement lên WebGL Canvas với preset (.cube / .xmp) và cường độ intensity (0..1) ở 60fps. */
export class WebGLPresetEngine {
  readonly canvas: HTMLCanvasElement;
  private gl: WebGLRenderingContext | null = null;
  private prog: WebGLProgram | null = null;
  private imgTex: WebGLTexture | null = null;
  private lutTex: WebGLTexture | null = null;
  private lastLutRef: ParsedCubeLut | null = null;
  private ready = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl', { premultipliedAlpha: false, preserveDrawingBuffer: true, alpha: true });
    if (!gl) return;
    this.gl = gl;

    const compile = (type: number, src: string): WebGLShader | null => {
      const sh = gl.createShader(type);
      if (!sh) return null;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    };
    const vs = compile(gl.VERTEX_SHADER, VERT_SRC);
    const fs = compile(gl.FRAGMENT_SHADER, FRAG_SRC);
    if (!vs || !fs) return;

    const prog = gl.createProgram();
    if (!prog) return;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      gl.deleteProgram(prog);
      return;
    }
    gl.useProgram(prog);
    this.prog = prog;

    const verts = new Float32Array([
      -1, -1, 0, 1,
       1, -1, 1, 1,
      -1,  1, 0, 0,
       1,  1, 1, 0,
    ]);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);

    const aPos = gl.getAttribLocation(prog, 'a_pos');
    const aUv = gl.getAttribLocation(prog, 'a_uv');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(aUv);
    gl.vertexAttribPointer(aUv, 2, gl.FLOAT, false, 16, 8);

    const dummyPixel = new Uint8Array([128, 128, 128, 255]);

    // NPOT-safe texture parameters + 1x1 dummy pixel để WebGL không bao giờ coi texture là incomplete (gây đen hình)
    this.imgTex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.imgTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, dummyPixel);

    this.lutTex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.lutTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, dummyPixel);

    gl.uniform1i(gl.getUniformLocation(prog, 'u_img'), 0);
    gl.uniform1i(gl.getUniformLocation(prog, 'u_lut'), 1);
    this.ready = true;
  }

  isReady(): boolean {
    return this.ready && Boolean(this.gl && !this.gl.isContextLost());
  }

  render(img: HTMLImageElement, preset: ParsedColorPreset | null, intensity: number): boolean {
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    if (!w || !h || !img.complete) return false;
    return this.renderSource(img, w, h, preset, intensity);
  }

  renderSource(
    source: TexImageSource,
    srcW: number,
    srcH: number,
    preset: ParsedColorPreset | null,
    intensity: number
  ): boolean {
    const gl = this.gl;
    const prog = this.prog;
    if (!this.ready || !gl || gl.isContextLost() || !prog || !this.imgTex || !this.lutTex) return false;

    let w = srcW;
    let h = srcH;
    if (!w || !h) return false;

    // Đảm bảo không vượt MAX_TEXTURE_SIZE của GPU (Apple Silicon = 16384 -> giữ nguyên 100% Retina!)
    const maxTex = (gl.getParameter(gl.MAX_TEXTURE_SIZE) as number) || 8192;
    if (w > maxTex || h > maxTex) {
      const scale = Math.min(maxTex / w, maxTex / h);
      w = Math.max(1, Math.floor(w * scale));
      h = Math.max(1, Math.floor(h * scale));
    }

    try {
      gl.useProgram(prog);
      if (gl.canvas.width !== w || gl.canvas.height !== h) {
        gl.canvas.width = w;
        gl.canvas.height = h;
      }
      gl.viewport(0, 0, w, h);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.imgTex);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);

      const safeIntensity = Number.isFinite(intensity) ? Math.max(0, Math.min(1, intensity)) : 1;

      if (!preset || safeIntensity <= 0.001) {
        gl.uniform1i(gl.getUniformLocation(prog, 'u_mode'), 0);
        gl.uniform1f(gl.getUniformLocation(prog, 'u_intensity'), 0);
      } else if (preset.kind === 'cube') {
        if (this.lastLutRef !== preset) {
          gl.activeTexture(gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, this.lutTex);
          gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texImage2D(
            gl.TEXTURE_2D,
            0,
            gl.RGBA,
            preset.size * preset.size,
            preset.size,
            0,
            gl.RGBA,
            gl.UNSIGNED_BYTE,
            preset.data
          );
          this.lastLutRef = preset;
        }
        gl.uniform1i(gl.getUniformLocation(prog, 'u_mode'), 1);
        gl.uniform1f(gl.getUniformLocation(prog, 'u_lutSize'), preset.size);
        gl.uniform1f(gl.getUniformLocation(prog, 'u_intensity'), safeIntensity);
      } else {
        gl.uniform1i(gl.getUniformLocation(prog, 'u_mode'), 2);
        gl.uniform1f(gl.getUniformLocation(prog, 'u_intensity'), safeIntensity);
        gl.uniform1f(gl.getUniformLocation(prog, 'u_exposure'), preset.exposure);
        gl.uniform1f(gl.getUniformLocation(prog, 'u_contrast'), preset.contrast);
        gl.uniform1f(gl.getUniformLocation(prog, 'u_highlights'), preset.highlights);
        gl.uniform1f(gl.getUniformLocation(prog, 'u_shadows'), preset.shadows);
        gl.uniform1f(gl.getUniformLocation(prog, 'u_whites'), preset.whites);
        gl.uniform1f(gl.getUniformLocation(prog, 'u_blacks'), preset.blacks);
        gl.uniform1f(gl.getUniformLocation(prog, 'u_temp'), preset.temperature);
        gl.uniform1f(gl.getUniformLocation(prog, 'u_tint'), preset.tint);
        gl.uniform1f(gl.getUniformLocation(prog, 'u_vibrance'), preset.vibrance);
        gl.uniform1f(gl.getUniformLocation(prog, 'u_saturation'), preset.saturation);
      }

      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      return gl.getError() === gl.NO_ERROR;
    } catch {
      return false;
    }
  }
}
