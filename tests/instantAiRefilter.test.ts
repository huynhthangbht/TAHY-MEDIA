import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { CullAiEntry, CullItem } from '../electron/shared/types';
import {
  clearCullSession,
  initCullSessionStore,
  loadCullSession,
  saveCullSession,
} from '../electron/services/cullSessionStore';
import {
  computeInstantAiRefilter,
  DEFAULT_INSTANT_AI_SETTINGS,
  evaluateEffectivePhotoDefects,
  evaluateRawPhotoDefects,
} from '../src/lib/instantAiRefilter';

function makeItem(idx: number, flag: CullItem['flag'] = 'none'): CullItem {
  return {
    path: `/tmp/show/IMG_${String(idx).padStart(4, '0')}.ARW`,
    name: `IMG_${String(idx).padStart(4, '0')}.ARW`,
    ext: '.arw',
    sizeBytes: 30_000_000,
    mtimeMs: 1_700_000_000_000 + idx * 10_000,
    takenAtMs: 1_700_000_000_000 + idx * 10_000,
    isRaw: true,
    hasXmp: false,
    rating: 0,
    label: null,
    flag,
  };
}

function makeAiEntry(overrides: Partial<CullAiEntry> = {}): CullAiEntry {
  return {
    mtimeMs: 1_700_000_000_000,
    personCategory: 'solo',
    faceCount: 1,
    sharpnessScore: 85,
    blurType: 'none',
    hasClosedEyes: false,
    closedEyeCount: 0,
    blinkScores: [0.1],
    faceEARs: [0.29],
    exposureIssue: 'none',
    avgLuma: 128,
    clippedWhitePct: 0,
    qualityScore: 82,
    rawScores: {
      eyeSharpness: 85,
      blinkScore: 0.1,
      headYaw: 0.05,
      exposureScore: 95,
      groupRankScore: 82,
    },
    ...overrides,
  };
}

describe('TAHY MEDIA v2.3.1 — Instant AI Refilter, Yaw Compensation, Pick Override & Session Store', () => {
  it('refilters 2,500 photos on RAM in < 300ms and updates counts dynamically with sliders', () => {
    const items: CullItem[] = [];
    const aiMap: Record<string, CullAiEntry> = {};
    for (let i = 0; i < 2500; i++) {
      const it = makeItem(i);
      items.push(it);
      const sharp = 40 + (i % 70); // 40..109
      const ear = i % 10 === 0 ? 0.12 : 0.28;
      aiMap[it.path] = makeAiEntry({
        sharpnessScore: sharp,
        faceEARs: [ear],
        blinkScores: [ear < 0.15 ? 0.85 : 0.05],
        qualityScore: 55 + (i % 45),
        rawScores: {
          eyeSharpness: sharp,
          blinkScore: ear < 0.15 ? 0.85 : 0.05,
          headYaw: 0.05,
          exposureScore: 90,
          groupRankScore: 55 + (i % 45),
        },
      });
    }

    const resDefault = computeInstantAiRefilter(items, aiMap, DEFAULT_INSTANT_AI_SETTINGS);
    expect(resDefault.durationMs).toBeLessThan(300);

    // Tightening blur sensitivity increases blurry count immediately
    const resStrict = computeInstantAiRefilter(items, aiMap, {
      blurSensitivity: 90,
      blinkSensitivity: 50,
      keepRatioPct: 100,
    });
    expect(resStrict.durationMs).toBeLessThan(300);
    expect(resStrict.counts.blurry).toBeGreaterThan(resDefault.counts.blurry);

    // Lowering keepRatioPct from 100% -> 25% reduces ★ AI chọn proportionally
    const resKeep25 = computeInstantAiRefilter(items, aiMap, {
      blurSensitivity: 50,
      blinkSensitivity: 50,
      keepRatioPct: 25,
    });
    expect(resKeep25.durationMs).toBeLessThan(300);
    expect(resKeep25.counts.aiPick).toBeLessThan(resDefault.counts.aiPick);
    expect(resKeep25.counts.aiPick).toBeGreaterThan(0);
  });

  it('relaxes blink detection when head-yaw > 0.35 rad (3/4 turn) while catching frontal blinks', () => {
    const borderlineEar = 0.145;
    const frontal = makeAiEntry({
      faceEARs: [borderlineEar],
      blinkScores: [0.75],
      rawScores: {
        eyeSharpness: 90,
        blinkScore: 0.75,
        headYaw: 0.05,
        exposureScore: 95,
        groupRankScore: 80,
      },
    });
    const turned34 = makeAiEntry({
      faceEARs: [borderlineEar],
      blinkScores: [0.60],
      rawScores: {
        eyeSharpness: 90,
        blinkScore: 0.60,
        headYaw: 0.62, // ~35.5° 3/4 turn
        exposureScore: 95,
        groupRankScore: 80,
      },
    });

    const evFrontal = evaluateRawPhotoDefects(frontal, DEFAULT_INSTANT_AI_SETTINGS);
    const evTurned = evaluateRawPhotoDefects(turned34, DEFAULT_INSTANT_AI_SETTINGS);
    expect(evFrontal.isClosedEyes).toBe(true);
    expect(evTurned.isClosedEyes).toBe(false);
  });

  it('auto-clears defect flags when user Picks (P) and restores them when Unpicked (U/X)', () => {
    const blurryAi = makeAiEntry({
      sharpnessScore: 38,
      blurType: 'out_of_focus',
      rawScores: {
        eyeSharpness: 38,
        blinkScore: 0.05,
        headYaw: 0.0,
        exposureScore: 90,
        groupRankScore: 40,
      },
    });

    const unflagged = makeItem(1, 'none');
    const picked = makeItem(1, 'pick');
    const rejected = makeItem(1, 'reject');

    const evBefore = evaluateEffectivePhotoDefects(unflagged, blurryAi, DEFAULT_INSTANT_AI_SETTINGS);
    expect(evBefore.isBlurry).toBe(true);
    expect(evBefore.hasDefect).toBe(true);

    // User presses P -> defect flags cleared cleanly
    const evPicked = evaluateEffectivePhotoDefects(picked, blurryAi, DEFAULT_INSTANT_AI_SETTINGS);
    expect(evPicked.isBlurry).toBe(false);
    expect(evPicked.hasDefect).toBe(false);
    expect(evPicked.overriddenByPick).toBe(true);

    // User presses U or X -> defect flags restored from rawScores
    const evUnpicked = evaluateEffectivePhotoDefects(unflagged, blurryAi, DEFAULT_INSTANT_AI_SETTINGS);
    const evRejected = evaluateEffectivePhotoDefects(rejected, blurryAi, DEFAULT_INSTANT_AI_SETTINGS);
    expect(evUnpicked.isBlurry).toBe(true);
    expect(evRejected.isBlurry).toBe(true);
  });

  it('persists and restores cull session asynchronously in last-cull-session.json', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'tahy-session-test-'));
    const fakeShowDir = path.join(tmpRoot, '2026-12-27_Wedding_Show');
    await fs.mkdir(fakeShowDir, { recursive: true });

    try {
      initCullSessionStore(tmpRoot);
      const saveRes = await saveCullSession({
        dirPath: fakeShowDir,
        folderName: '2026-12-27_Wedding_Show',
        activePhotoId: path.join(fakeShowDir, 'DSC01150.ARW'),
        activeIndex: 1149,
        totalPhotos: 2198,
        aiFilterSettings: { blurSensitivity: 60, blinkSensitivity: 45, keepRatioPct: 75 },
      });
      expect(saveRes.ok).toBe(true);

      const loaded = await loadCullSession();
      expect(loaded).not.toBeNull();
      expect(loaded?.dirPath).toBe(fakeShowDir);
      expect(loaded?.activeIndex).toBe(1149);
      expect(loaded?.totalPhotos).toBe(2198);
      expect(loaded?.aiFilterSettings).toEqual({ blurSensitivity: 60, blinkSensitivity: 45, keepRatioPct: 75 });

      await clearCullSession();
      const afterClear = await loadCullSession();
      expect(afterClear).toBeNull();
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });
});
