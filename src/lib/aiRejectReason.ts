import type { CullAiEntry, PhotoExifInfo } from '../types/framebackup';
import type { PhotoDefectEvaluation } from './instantAiRefilter';

/**
 * TAHY MEDIA v2.4.0 — Tạo nhãn giải thích rõ ràng "Lý do AI báo lỗi" từ dữ liệu thực.
 * VD: "Nhắm mắt (người #1) · Rung tay (1/25s)", "Out nét mắt (28/100)", "Cháy sáng (18%)", "Thiếu sáng (-1.6 EV)".
 */
export function buildAiRejectReasons(
  ai: CullAiEntry | undefined,
  defect: PhotoDefectEvaluation | undefined,
  exif?: PhotoExifInfo | null
): string[] {
  if (!ai || !defect || !defect.hasDefect) return [];
  const reasons: string[] = [];

  if (defect.isClosedEyes) {
    const personIdx = defect.closedEyePersonIndex;
    reasons.push(personIdx ? `Nhắm mắt (người #${personIdx})` : 'Nhắm mắt');
  }

  if (defect.isMotionBlur) {
    const sh = exif?.shutter ? ` (${exif.shutter})` : '';
    reasons.push(`Rung tay${sh}`);
  } else if (defect.isOutOfFocus) {
    const score = Math.round(ai.rawScores?.eyeSharpness ?? ai.sharpnessScore ?? 0);
    if (defect.blurType === 'backdrop_focus') {
      reasons.push(`Out nét nhầm nền (${score}/100)`);
    } else if (ai.faceCount > 0) {
      reasons.push(`Out nét mắt (${score}/100)`);
    } else {
      reasons.push(`Out nét (${score}/100)`);
    }
  }

  if (defect.isOverexposed) {
    const clip = Math.round(ai.clippedWhitePct || 0);
    reasons.push(clip > 0 ? `Cháy sáng (${clip}%)` : 'Cháy sáng');
  } else if (defect.isUnderexposed) {
    const luma = ai.avgLuma ?? 60;
    const estEv = luma > 2 ? Math.max(-3, Math.min(-0.5, Math.log2(luma / 120))) : -2.0;
    reasons.push(`Thiếu sáng (${estEv.toFixed(1)} EV)`);
  }

  return reasons;
}
