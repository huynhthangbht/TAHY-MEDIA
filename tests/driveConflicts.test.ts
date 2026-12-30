import os from 'node:os';
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: { getPath: () => os.tmpdir() },
}));

import {
  pickUniqueDriveName,
  resolveConflictAction,
  resolveTargetRemoteName,
} from '../electron/services/googleDrive/conflicts';

describe('Google Drive conflict helpers', () => {
  it('resolves target remote names accurately when upload compression is enabled or disabled', () => {
    expect(resolveTargetRemoteName('/tmp/AHT001.ARW', 'AHT001.ARW', undefined)).toBe('AHT001.ARW');
    expect(
      resolveTargetRemoteName('/tmp/AHT001.ARW', 'AHT001.ARW', {
        enabled: true,
        preset: 'photo-2k',
      })
    ).toBe('AHT001.jpg');
    expect(
      resolveTargetRemoteName('/tmp/IMG_01.JPG', 'IMG_01.JPG', {
        enabled: true,
        preset: 'photo-2k',
      })
    ).toBe('IMG_01.JPG');
    expect(
      resolveTargetRemoteName('/tmp/C0001.MOV', 'C0001.MOV', {
        enabled: true,
        preset: 'photo-video',
        compressVideo: true,
      })
    ).toBe('C0001.mp4');
  });

  it('generates sequential unique names for duplicate files and folders (case-insensitive)', () => {
    const existing = new Set(['img_001.jpg', 'img_001 (1).jpg', 'edit']);
    expect(pickUniqueDriveName('IMG_001.jpg', false, existing)).toBe('IMG_001 (2).jpg');
    expect(pickUniqueDriveName('IMG_001.jpg', false, existing)).toBe('IMG_001 (3).jpg');
    expect(pickUniqueDriveName('EDIT', true, existing)).toBe('EDIT (1)');
    expect(pickUniqueDriveName('NEW_FOLDER', true, existing)).toBe('NEW_FOLDER');
  });

  it('resolves perKey override before falling back to defaultAction', () => {
    expect(resolveConflictAction(undefined, 'k1')).toBeUndefined();
    const res = {
      defaultAction: 'skip' as const,
      perKey: { 'file:a.jpg': 'replace' as const },
    };
    expect(resolveConflictAction(res, 'file:a.jpg')).toBe('replace');
    expect(resolveConflictAction(res, 'file:b.jpg')).toBe('skip');
  });
});
