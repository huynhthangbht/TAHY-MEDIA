/**
 * TAHY MEDIA v2.3.1 — Bộ lọc AI tức thì (< 0.3s) trên RAM & Tự gỡ lỗi khi người dùng Pick (P)
 * - Module thuần, cách ly hoàn toàn, KHÔNG chạy lại AI hay đọc ổ cứng khi kéo thanh trượt.
 * - Dùng `rawScores` đã lưu sau 1 lần quét AI (và tương thích ngược 100% với cache cũ chưa có `rawScores`).
 */

import type {
  AiBlurType,
  AiSharpnessSensitivity,
  CullAiEntry,
  CullAiRawScores,
  CullItem,
  InstantAiFilterSettings,
  TasteProfileData,
} from '../types/framebackup';
import {
  computeTasteMatchScore,
  cosineSimilarity,
  type AiPhotoBadge,
  type SmartStackInfo,
  type SmartStacksResult,
} from './cullAiEngine';

export const DEFAULT_INSTANT_AI_SETTINGS: InstantAiFilterSettings = {
  blurSensitivity: 50,
  blinkSensitivity: 50,
  keepRatioPct: 100,
  maxBlinkFaces: 4,
};

export function isDefaultInstantAiSettings(s: InstantAiFilterSettings): boolean {
  return (
    s.blurSensitivity === 50 &&
    s.blinkSensitivity === 50 &&
    s.keepRatioPct === 100 &&
    (s.maxBlinkFaces ?? 4) === 4
  );
}

export function sensitivityPresetToSlider(preset: AiSharpnessSensitivity): number {
  if (preset === 'light') return 20;
  if (preset === 'strict') return 85;
  return 50;
}

/** Chuyển thanh trượt Độ nhạy Out nét (0 Thoáng .. 100 Chặt) sang ngưỡng độ nét (mặc định 50 -> 62). */
export function blurSensitivityToThreshold(blurSensitivity: number): number {
  const s = Math.max(0, Math.min(100, blurSensitivity));
  if (s <= 50) {
    return 30 + (s / 50) * 32; // 0 -> 30, 50 -> 62
  }
  return 62 + ((s - 50) / 50) * 36; // 50 -> 62, 100 -> 98
}

/** Chuyển thanh trượt Độ nhạy Nhắm mắt (0 Thoáng .. 100 Chặt) sang ngưỡng EAR & blinkScore. */
export function blinkSensitivityToThresholds(blinkSensitivity: number, albumMedianEar = 0.26): {
  effectiveEarThr: number;
  absEarThr: number;
  blinkScoreThr: number;
} {
  const s = Math.max(0, Math.min(100, blinkSensitivity));
  const t = s / 100;
  const absEarThr = 0.115 + t * 0.075; // 0 -> 0.115, 50 -> 0.1525, 100 -> 0.19
  const relFactor = 0.52 + t * 0.28; // 0 -> 0.52, 50 -> 0.66, 100 -> 0.80
  const effectiveEarThr = Math.max(absEarThr * 0.88, Math.min(absEarThr * 1.15, albumMedianEar * relFactor));
  const blinkScoreThr = 0.80 - t * 0.42; // 0 -> 0.80, 50 -> 0.59, 100 -> 0.38
  return { effectiveEarThr, absEarThr, blinkScoreThr };
}

/** Trích xuất `rawScores` từ CullAiEntry (tương thích ngược 100% với cache cũ). */
export function extractRawScores(entry: CullAiEntry): CullAiRawScores {
  if (entry.rawScores) return entry.rawScores;
  const headYaw =
    entry.faceDetails && entry.faceDetails.length > 0
      ? Math.max(...entry.faceDetails.filter((f) => f.isPrimary).map((f) => Math.abs((f.yawDeg * Math.PI) / 180)), 0)
      : 0;
  const blinkScore =
    entry.blinkScores && entry.blinkScores.length > 0
      ? Math.max(...entry.blinkScores)
      : entry.faceEARs && entry.faceEARs.length > 0
        ? Math.max(0, Math.min(1, (0.28 - Math.min(...entry.faceEARs)) / 0.18))
        : entry.hasClosedEyes
          ? 0.8
          : 0;
  const exposureScore =
    entry.exposureIssue === 'none'
      ? Math.max(0, 100 - Math.abs(entry.avgLuma - 128) * 0.55 - entry.clippedWhitePct * 2.5)
      : Math.max(5, 40 - entry.clippedWhitePct);
  return {
    eyeSharpness: entry.sharpnessScore,
    blinkScore,
    headYaw,
    exposureScore,
    groupRankScore: entry.qualityScore,
  };
}

export interface PhotoDefectEvaluation {
  isBlurry: boolean;
  /** v2.4.0: Tách riêng Rung tay (motion_blur) vs Out nét (out_of_focus / backdrop_focus) */
  isMotionBlur: boolean;
  isOutOfFocus: boolean;
  blurType: AiBlurType;
  isClosedEyes: boolean;
  /** Số thứ tự (1-based) của khuôn mặt lớn bị nhắm mắt trong Top N (dùng cho 💬 Lý do AI). */
  closedEyePersonIndex?: number;
  isBadExposure: boolean;
  /** v2.4.0: Tách riêng Cháy sáng vs Thiếu sáng */
  isOverexposed: boolean;
  isUnderexposed: boolean;
  hasDefect: boolean;
  isNeedsReview: boolean;
  /** true khi ảnh có lỗi AI nhưng người dùng đã chủ động Pick (P) giữ lại -> cờ lỗi hiển thị đã tự gỡ */
  overriddenByPick: boolean;
}

const CLEAN_DEFECTS: PhotoDefectEvaluation = {
  isBlurry: false,
  isMotionBlur: false,
  isOutOfFocus: false,
  blurType: 'none',
  isClosedEyes: false,
  isBadExposure: false,
  isOverexposed: false,
  isUnderexposed: false,
  hasDefect: false,
  isNeedsReview: false,
  overriddenByPick: false,
};

/** Đánh giá lỗi AI thô từ `rawScores` theo bộ thanh trượt hiện tại (KHÔNG chạy lại AI). */
export function evaluateRawPhotoDefects(
  entry: CullAiEntry | undefined,
  settings: InstantAiFilterSettings,
  albumMedianEar = 0.26
): PhotoDefectEvaluation {
  if (!entry) return CLEAN_DEFECTS;

  const raw = extractRawScores(entry);
  const sharpThr = blurSensitivityToThreshold(settings.blurSensitivity);
  const isBlurry = raw.eyeSharpness < sharpThr;

  let blurType: AiBlurType = 'none';
  if (isBlurry) {
    if (entry.blurType && entry.blurType !== 'none') {
      blurType = entry.blurType;
    } else if (entry.backgroundSharpness && entry.backgroundSharpness > raw.eyeSharpness * 1.35) {
      blurType = 'backdrop_focus';
    } else {
      blurType = 'out_of_focus';
    }
  }
  const isMotionBlur = isBlurry && blurType === 'motion_blur';
  const isOutOfFocus = isBlurry && !isMotionBlur;

  // v2.4.0: Giới hạn "Số người tối đa kiểm tra nhắm mắt" (Top 2 / Top 4 / Top 6 / 0 = Tất cả) trên RAM (<0.3s)
  // Sắp xếp khuôn mặt theo diện tích bbox (w * h) từ lớn -> nhỏ để ảnh tập thể 15-20 người không bị loại oan vì khách đứng xa!
  const maxBlinkN = settings.maxBlinkFaces === undefined ? 4 : settings.maxBlinkFaces;
  const { effectiveEarThr, absEarThr, blinkScoreThr } = blinkSensitivityToThresholds(
    settings.blinkSensitivity,
    albumMedianEar
  );
  const yawRelaxFactor = raw.headYaw > 0.35 ? Math.min(1, (raw.headYaw - 0.35) / 0.5) : 0;
  let isClosedEyes = false;
  let closedEyePersonIndex: number | undefined;

  if (entry.faceDetails && entry.faceDetails.length > 0) {
    const sortedFaces = [...entry.faceDetails].sort((a, b) => b.w * b.h - a.w * a.h);
    const facesToCheck = maxBlinkN > 0 ? sortedFaces.slice(0, maxBlinkN) : sortedFaces;
    for (let fi = 0; fi < facesToCheck.length; fi++) {
      const f = facesToCheck[fi];
      const fYawRad = Math.abs((f.yawDeg * Math.PI) / 180);
      if (fYawRad > 0.85) continue;
      const fYawRelax = fYawRad > 0.35 ? Math.min(1, (fYawRad - 0.35) / 0.5) : 0;
      const earRelax = fYawRelax * 0.055;
      const effThr = Math.max(0.08, effectiveEarThr - earRelax);
      const absThr = Math.max(0.08, absEarThr - earRelax);
      if (f.minEAR > 0 && (f.minEAR < effThr || f.minEAR < absThr)) {
        isClosedEyes = true;
        closedEyePersonIndex = fi + 1;
        break;
      }
    }
  } else if (raw.headYaw > 0.85) {
    isClosedEyes = false;
  } else if (entry.faceEARs && entry.faceEARs.length > 0) {
    const earSlice = maxBlinkN > 0 ? entry.faceEARs.slice(0, maxBlinkN) : entry.faceEARs;
    const earRelax = yawRelaxFactor * 0.055;
    const effThr = Math.max(0.08, effectiveEarThr - earRelax);
    const absThr = Math.max(0.08, absEarThr - earRelax);
    const badIdx = earSlice.findIndex((ear) => ear < effThr || ear < absThr);
    if (badIdx >= 0) {
      isClosedEyes = true;
      closedEyePersonIndex = badIdx + 1;
    }
  } else if (entry.blinkScores && entry.blinkScores.length > 0) {
    const bSlice = maxBlinkN > 0 ? entry.blinkScores.slice(0, maxBlinkN) : entry.blinkScores;
    const adjBlinkThr = Math.min(0.95, blinkScoreThr + yawRelaxFactor * 0.18);
    const badIdx = bSlice.findIndex((s) => s >= adjBlinkThr);
    if (badIdx >= 0) {
      isClosedEyes = true;
      closedEyePersonIndex = badIdx + 1;
    }
  } else if (raw.blinkScore > 0) {
    const adjBlinkThr = Math.min(0.95, blinkScoreThr + yawRelaxFactor * 0.18);
    isClosedEyes = raw.blinkScore >= adjBlinkThr;
    if (isClosedEyes) closedEyePersonIndex = 1;
  } else {
    isClosedEyes = entry.hasClosedEyes && settings.blinkSensitivity >= 35;
    if (isClosedEyes) closedEyePersonIndex = 1;
  }

  const isOverexposed = entry.exposureIssue === 'overexposed';
  const isUnderexposed = entry.exposureIssue === 'underexposed';
  const isBadExposure = isOverexposed || isUnderexposed;
  const hasDefect = isBlurry || isClosedEyes || isBadExposure;

  // Cần xem (50/50): không lỗi rõ nhưng sát ngưỡng
  let isNeedsReview = false;
  if (!hasDefect) {
    if (raw.eyeSharpness < sharpThr + 16) {
      isNeedsReview = true;
    } else if (
      entry.faceDetails &&
      entry.faceDetails.some((f) => f.isPrimary && Math.abs(f.yawDeg) >= 24 && Math.abs(f.yawDeg) <= 44)
    ) {
      isNeedsReview = true;
    } else if (entry.faceEARs && entry.faceEARs.some((ear) => ear < albumMedianEar * 0.78)) {
      isNeedsReview = true;
    }
  }

  return {
    isBlurry,
    isMotionBlur,
    isOutOfFocus,
    blurType,
    isClosedEyes,
    closedEyePersonIndex,
    isBadExposure,
    isOverexposed,
    isUnderexposed,
    hasDefect,
    isNeedsReview,
    overriddenByPick: false,
  };
}

/**
 * Tính năng #5: Tự động gỡ cờ lỗi hiển thị khi người dùng chủ động Pick (P) giữ lại ảnh.
 * Nếu sau đó người dùng bỏ Pick (U / X), cờ lỗi tự động khôi phục ngay từ `rawScores` gốc của AI.
 */
export function evaluateEffectivePhotoDefects(
  item: CullItem | undefined,
  entry: CullAiEntry | undefined,
  settings: InstantAiFilterSettings,
  albumMedianEar = 0.26
): PhotoDefectEvaluation {
  const rawEval = evaluateRawPhotoDefects(entry, settings, albumMedianEar);
  if (item && item.flag === 'pick') {
    return {
      ...CLEAN_DEFECTS,
      overriddenByPick: rawEval.hasDefect,
    };
  }
  return rawEval;
}

export interface InstantAiRefilterResult {
  smartStacks: SmartStacksResult;
  defectsByPath: Map<string, PhotoDefectEvaluation>;
  counts: {
    aiPick: number;
    aiSuggest: number;
    blurry: number;
    motionBlur: number;
    outOfFocus: number;
    closedEyes: number;
    exposure: number;
    overexposed: number;
    underexposed: number;
    aiDefect: number;
  };
  durationMs: number;
}

/**
 * Tính năng #1: Lọc lại tức thì (< 0.3s) toàn bộ thư mục trên RAM bằng thanh trượt
 * Độ nhạy Out nét, Độ nhạy Nhắm mắt, và Tỉ lệ giữ Ảnh đẹp (5% – 100%) — KHÔNG chạy lại AI!
 */
export function computeInstantAiRefilter(
  items: CullItem[],
  aiMap: Record<string, CullAiEntry>,
  settings: InstantAiFilterSettings,
  topK: 1 | 2 = 2,
  albumMedianEar = 0.26,
  tasteProfile?: TasteProfileData | null
): InstantAiRefilterResult {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();

  const bestSet = new Set<string>();
  const top1Set = new Set<string>();
  const aiBadgeByPath = new Map<string, AiPhotoBadge>();
  const stackByPath = new Map<string, SmartStackInfo>();
  const tasteScoreByPath = new Map<string, number>();
  const defectsByPath = new Map<string, PhotoDefectEvaluation>();

  let blurryCount = 0;
  let motionBlurCount = 0;
  let outOfFocusCount = 0;
  let closedEyesCount = 0;
  let exposureCount = 0;
  let overexposedCount = 0;
  let underexposedCount = 0;
  let aiDefectCount = 0;

  if (items.length === 0) {
    return {
      smartStacks: { bestSet, top1Set, aiBadgeByPath, stackByPath, stackCount: 0, tasteScoreByPath },
      defectsByPath,
      counts: {
        aiPick: 0,
        aiSuggest: 0,
        blurry: 0,
        motionBlur: 0,
        outOfFocus: 0,
        closedEyes: 0,
        exposure: 0,
        overexposed: 0,
        underexposed: 0,
        aiDefect: 0,
      },
      durationMs: 0,
    };
  }

  // 1. Đánh giá lỗi (tôn trọng Pick của người dùng ở Tính năng #5) trong 1 vòng lặp O(N)
  const rawEvalByPath = new Map<string, PhotoDefectEvaluation>();
  for (const it of items) {
    const ai = aiMap[it.path];
    const rawEv = evaluateRawPhotoDefects(ai, settings, albumMedianEar);
    rawEvalByPath.set(it.path, rawEv);
    const effEv: PhotoDefectEvaluation =
      it.flag === 'pick'
        ? {
            ...CLEAN_DEFECTS,
            overriddenByPick: rawEv.hasDefect,
          }
        : rawEv;
    defectsByPath.set(it.path, effEv);
    if (effEv.isBlurry) blurryCount++;
    if (effEv.isMotionBlur) motionBlurCount++;
    if (effEv.isOutOfFocus) outOfFocusCount++;
    if (effEv.isClosedEyes) closedEyesCount++;
    if (effEv.isBadExposure) exposureCount++;
    if (effEv.isOverexposed) overexposedCount++;
    if (effEv.isUnderexposed) underexposedCount++;
    if (effEv.hasDefect) aiDefectCount++;
  }

  // 2. Gom nhóm Smart Stack (giữ nguyên 100% logic gom nhóm theo thời gian + FeaturePrint)
  const sorted = [...items].sort((a, b) => (a.takenAtMs ?? a.mtimeMs) - (b.takenAtMs ?? b.mtimeMs));
  const stacks: CullItem[][] = [];
  let cur: CullItem[] = [];

  for (const it of sorted) {
    const ts = computeTasteMatchScore(aiMap[it.path], tasteProfile);
    if (ts !== null) tasteScoreByPath.set(it.path, ts);

    if (cur.length === 0) {
      cur.push(it);
      continue;
    }
    const prev = cur[cur.length - 1];
    const dt = Math.abs((it.takenAtMs ?? it.mtimeMs) - (prev.takenAtMs ?? prev.mtimeMs));
    const aiA = aiMap[prev.path];
    const aiB = aiMap[it.path];
    const sim = cosineSimilarity(aiA?.imageFeature, aiB?.imageFeature);
    const sameStack =
      (dt <= 8000 && sim >= 0.76) ||
      (dt <= 2500 && (!aiA?.imageFeature || !aiB?.imageFeature || sim >= 0.65));
    if (sameStack) {
      cur.push(it);
    } else {
      stacks.push(cur);
      cur = [it];
    }
  }
  if (cur.length > 0) stacks.push(cur);

  // Danh sách ứng viên `★ AI chọn` kèm điểm để áp dụng thanh trượt Tỉ lệ giữ Ảnh đẹp (5% – 100%)
  const candidatePicks: Array<{ path: string; score: number }> = [];
  let stackCount = 0;

  for (let sIdx = 0; sIdx < stacks.length; sIdx++) {
    const group = stacks[sIdx];
    const stackId = `stk_${sIdx}`;
    const members = group.map((g) => g.path);

    const scored = group.map((it) => {
      const ai = aiMap[it.path];
      if (!ai) return { it, score: -1, hasAi: false, clean: false };
      const raw = extractRawScores(ai);
      const ev = rawEvalByPath.get(it.path) || CLEAN_DEFECTS;
      const taste = tasteScoreByPath.get(it.path);
      let sc = raw.groupRankScore + (taste !== undefined ? (taste - 50) * 0.35 : 0);
      if (ev.isClosedEyes) sc -= 35;
      if (ev.isBlurry) sc -= 28;
      if (ev.isBadExposure) sc -= 18;
      return { it, score: sc, hasAi: true, clean: !ev.hasDefect };
    });
    const anyAiInGroup = scored.some((r) => r.hasAi);
    scored.sort((a, b) => b.score - a.score);

    const aiPickPath = scored[0].it.path;
    const suggestCount = group.length >= 6 ? 2 : 1;
    const aiSuggestPaths = scored
      .slice(1, 1 + suggestCount)
      .filter((r) => r.hasAi && (r.clean || r.score >= 48))
      .map((r) => r.it.path);
    const aiSuggestPath = aiSuggestPaths[0];

    if (group.length >= 2) {
      stackCount++;
      const groupNumber = stackCount;
      const keepN = Math.min(topK, scored.length);

      if (anyAiInGroup) {
        candidatePicks.push({ path: aiPickPath, score: scored[0].score });
        for (const sp of aiSuggestPaths) aiBadgeByPath.set(sp, 'suggest');
      }

      const chronoIdxByPath = new Map<string, number>();
      members.forEach((p, idx) => chronoIdxByPath.set(p, idx + 1));

      scored.forEach((row, rankIdx) => {
        const isTop = rankIdx < keepN;
        if (isTop && anyAiInGroup) bestSet.add(row.it.path);
        stackByPath.set(row.it.path, {
          stackId,
          groupNumber,
          orderIndex: chronoIdxByPath.get(row.it.path) ?? rankIdx + 1,
          rank: rankIdx + 1,
          size: group.length,
          isTop,
          members,
          orderedMembers: members,
          aiPickPath,
          aiSuggestPath,
          aiSuggestPaths,
        });
      });
    } else if (scored[0].hasAi && scored[0].clean && scored[0].score >= 58) {
      candidatePicks.push({ path: aiPickPath, score: scored[0].score });
      bestSet.add(aiPickPath);
    }
  }

  // 3. Áp dụng thanh trượt Tỉ lệ giữ Ảnh đẹp (5% – 100%)
  const keepPct = Math.max(5, Math.min(100, settings.keepRatioPct));
  if (keepPct >= 100) {
    for (const c of candidatePicks) {
      top1Set.add(c.path);
      aiBadgeByPath.set(c.path, 'pick');
    }
  } else if (candidatePicks.length > 0) {
    const ranked = [...candidatePicks].sort((a, b) => b.score - a.score);
    const keepCount = Math.max(1, Math.round((ranked.length * keepPct) / 100));
    const suggestCutoff = Math.min(ranked.length, Math.round(keepCount * 1.4));
    for (let i = 0; i < ranked.length; i++) {
      const p = ranked[i].path;
      if (i < keepCount) {
        top1Set.add(p);
        aiBadgeByPath.set(p, 'pick');
      } else if (i < suggestCutoff) {
        aiBadgeByPath.set(p, 'suggest');
        bestSet.delete(p);
      } else {
        aiBadgeByPath.delete(p);
        bestSet.delete(p);
      }
    }
  }

  let aiSuggestCount = 0;
  for (const v of aiBadgeByPath.values()) {
    if (v === 'suggest') aiSuggestCount++;
  }

  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return {
    smartStacks: { bestSet, top1Set, aiBadgeByPath, stackByPath, stackCount, tasteScoreByPath },
    defectsByPath,
    counts: {
      aiPick: top1Set.size,
      aiSuggest: aiSuggestCount,
      blurry: blurryCount,
      motionBlur: motionBlurCount,
      outOfFocus: outOfFocusCount,
      closedEyes: closedEyesCount,
      exposure: exposureCount,
      overexposed: overexposedCount,
      underexposed: underexposedCount,
      aiDefect: aiDefectCount,
    },
    durationMs: Math.round((t1 - t0) * 100) / 100,
  };
}
