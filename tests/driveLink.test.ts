import { describe, expect, it } from 'vitest';
import {
  driveFileWebLink,
  driveFolderWebLink,
  parseGoogleDriveFolderId,
  parseGoogleDriveLink,
} from '../electron/shared/driveLink';

describe('parseGoogleDriveLink', () => {
  it('nhận diện link thư mục Drive', () => {
    expect(parseGoogleDriveLink('https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz')).toEqual({
      id: '1AbCdEfGhIjKlMnOpQrStUvWxYz',
      kind: 'folder',
    });
    expect(parseGoogleDriveFolderId('https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz')).toBe(
      '1AbCdEfGhIjKlMnOpQrStUvWxYz'
    );
  });

  it('nhận diện link file đơn lẻ và từ chối ở parseGoogleDriveFolderId', () => {
    expect(parseGoogleDriveLink('https://drive.google.com/file/d/1XyZ_9876543210abcDEF/view?usp=sharing')).toEqual({
      id: '1XyZ_9876543210abcDEF',
      kind: 'file',
    });
    expect(parseGoogleDriveFolderId('https://drive.google.com/file/d/1XyZ_9876543210abcDEF/view')).toBeNull();
  });

  it('nhận diện link Google Docs/Sheets/Slides', () => {
    expect(parseGoogleDriveLink('https://docs.google.com/document/d/1DocId1234567890abcd/edit')).toEqual({
      id: '1DocId1234567890abcd',
      kind: 'file',
    });
    expect(parseGoogleDriveLink('https://docs.google.com/spreadsheets/d/1SheetId1234567890ab/edit')).toEqual({
      id: '1SheetId1234567890ab',
      kind: 'file',
    });
  });

  it('nhận diện ?id=... và ID trần', () => {
    expect(parseGoogleDriveLink('https://drive.google.com/open?id=1OpenId1234567890abc')).toEqual({
      id: '1OpenId1234567890abc',
      kind: 'unknown',
    });
    expect(parseGoogleDriveLink('1RawFolderOrFileId123456')).toEqual({
      id: '1RawFolderOrFileId123456',
      kind: 'unknown',
    });
  });

  it('trả về null với link rỗng hoặc không hợp lệ', () => {
    expect(parseGoogleDriveLink('')).toBeNull();
    expect(parseGoogleDriveLink('https://example.com/abc')).toBeNull();
  });

  it('tạo đúng URL xem thư mục và file', () => {
    expect(driveFolderWebLink('1FolderId12345')).toBe('https://drive.google.com/drive/folders/1FolderId12345');
    expect(driveFileWebLink('1FileId123456')).toBe('https://drive.google.com/file/d/1FileId123456/view');
  });
});
