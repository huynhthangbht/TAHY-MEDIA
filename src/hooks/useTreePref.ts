import { useState } from 'react';
import { loadSavedString, saveToStorage } from '../lib/storage';

/** Hiện / ẩn cây thư mục của 1 cột (nhớ theo máy). null = chưa chọn: tự hiện khi phóng to cột. */
export function useTreePref(storageKey: string): [boolean | null, (v: boolean) => void] {
  const key = `${storageKey}_tree`;
  const [v, setV] = useState<boolean | null>(() => {
    const raw = loadSavedString(key, '');
    return raw === '1' ? true : raw === '0' ? false : null;
  });
  const set = (next: boolean) => {
    setV(next);
    saveToStorage({ [key]: next ? '1' : '0' });
  };
  return [v, set];
}
