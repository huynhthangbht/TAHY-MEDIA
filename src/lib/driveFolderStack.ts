/**
 * Nhớ đường dẫn breadcrumb thư mục Google Drive (folderPathStack) theo từng bộ chọn + accountId.
 * Khi mở lại picker đã có thư mục đang chọn (vd My Drive › 2026 › Tháng 10 › 20261010 - Minh An),
 * mở thẳng tại thư mục CHA (`Tháng 10`) và highlight rõ dòng thư mục đang chọn (`20261010 - Minh An`).
 */

export interface DriveStackNode {
  id: string;
  name: string;
}

const ROOT_STACK: DriveStackNode[] = [{ id: 'root', name: 'My Drive' }];

function storageKey(pickerId: string, accountId: string): string {
  return `tahy_drive_stack_v1:${pickerId}:${accountId || 'primary'}`;
}

export function loadDriveStack(pickerId: string, accountId: string): DriveStackNode[] {
  try {
    const raw = localStorage.getItem(storageKey(pickerId, accountId));
    if (!raw) return [...ROOT_STACK];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed) || parsed.length === 0) return [...ROOT_STACK];
    const valid = parsed.filter(
      (n): n is DriveStackNode =>
        Boolean(n && typeof n === 'object' && typeof (n as DriveStackNode).id === 'string' && typeof (n as DriveStackNode).name === 'string')
    );
    return valid.length > 0 ? valid : [...ROOT_STACK];
  } catch {
    return [...ROOT_STACK];
  }
}

export function saveDriveStack(pickerId: string, accountId: string, stack: DriveStackNode[]): void {
  try {
    if (!stack.length) return;
    localStorage.setItem(storageKey(pickerId, accountId), JSON.stringify(stack));
  } catch {
    // ignore storage errors
  }
}

/**
 * Khi bấm mở lại picker trong khi đã có thư mục đang chọn:
 * - Nếu stack có >= 2 cấp (vd My Drive > 2026 > Tháng 10 > Album A):
 *   trả về `browseStack = stack.slice(0, -1)` (mở thẳng tại thư mục cha `Tháng 10`)
 *   và `highlightId = stack[stack.length - 1].id` (`Album A`).
 * - Nếu chưa từng chọn (chỉ có `My Drive`): mở tại `My Drive`, không highlight.
 */
export function resolveReopenDriveStack(
  savedStack: DriveStackNode[],
  selectedFolderId?: string
): { browseStack: DriveStackNode[]; highlightId: string } {
  if (savedStack.length >= 2) {
    const leaf = savedStack[savedStack.length - 1];
    return {
      browseStack: savedStack.slice(0, -1),
      highlightId: selectedFolderId || leaf.id,
    };
  }
  return {
    browseStack: [...ROOT_STACK],
    highlightId: selectedFolderId && selectedFolderId !== 'root' ? selectedFolderId : '',
  };
}
