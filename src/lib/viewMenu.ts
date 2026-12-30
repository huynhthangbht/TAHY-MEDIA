import type { ContextMenuItem } from '../components/layout/ContextMenu';
import type { PaneMode, SortState, ViewPrefs } from '../hooks/useFilePane';

export const LARGE_ICON = 192;
export const MEDIUM_ICON = 128;

/** Menu "View" kiểu Explorer: chế độ Cây/Phẳng, bố cục, sắp xếp, hiện / ẩn. */
export function buildViewMenu(
  view: ViewPrefs,
  setView: (patch: Partial<ViewPrefs>) => void,
  sort: SortState,
  setSort: (s: SortState) => void,
  camera?: { list: Array<[string, number]>; active: string; set: (m: string) => void; loading: boolean },
  paneMode?: { mode: PaneMode; setMode: (m: PaneMode) => void }
): ContextMenuItem[] {
  const icons = view.layout === 'icons';
  const sortItem = (label: string, key: SortState['key']): ContextMenuItem => ({
    label,
    checked: sort.key === key,
    onSelect: () => setSort(sort.key === key ? { key, asc: !sort.asc } : { key, asc: key === 'name' }),
  });
  return [
    ...(paneMode
      ? [
          { label: 'Chế độ duyệt', heading: true, onSelect: () => {} },
          { label: 'Cây thư mục (Tree)', checked: paneMode.mode === 'tree', onSelect: () => paneMode.setMode('tree') },
          { label: 'Phẳng (Flat – gom thư mục con)', checked: paneMode.mode === 'flat', onSelect: () => paneMode.setMode('flat') },
        ]
      : []),
    { label: 'Layout', heading: true, separatorBefore: Boolean(paneMode), onSelect: () => {} },
    { label: 'Large icons', checked: icons && view.iconSize >= 160, onSelect: () => setView({ layout: 'icons', iconSize: LARGE_ICON }) },
    { label: 'Medium icons', checked: icons && view.iconSize < 160, onSelect: () => setView({ layout: 'icons', iconSize: MEDIUM_ICON }) },
    { label: 'Tiles', checked: view.layout === 'tiles', onSelect: () => setView({ layout: 'tiles' }) },
    { label: 'List', checked: view.layout === 'list', onSelect: () => setView({ layout: 'list' }) },
    { label: 'Details', checked: view.layout === 'details', onSelect: () => setView({ layout: 'details' }) },
    { label: 'Sort by', heading: true, separatorBefore: true, onSelect: () => {} },
    sortItem('Name', 'name'),
    sortItem('Date', 'date'),
    sortItem('Size', 'size'),
    sortItem('Duration', 'duration'),
    {
      label: sort.asc ? 'Ascending' : 'Descending',
      hint: 'đảo chiều',
      onSelect: () => setSort({ ...sort, asc: !sort.asc }),
    },
    { label: 'Group by', heading: true, separatorBefore: true, onSelect: () => {} },
    ...(
      [
        ['none', 'None'],
        ['date', 'Date taken'],
        ['type', 'Type'],
        ['camera', 'Camera'],
      ] as const
    ).map(([g, label]) => ({ label, checked: view.groupBy === g, onSelect: () => setView({ groupBy: g }) })),
    ...(camera
      ? [
          { label: camera.loading ? 'Filter by camera (đang đọc…)' : 'Filter by camera', heading: true, separatorBefore: true, onSelect: () => {} },
          { label: 'All cameras', checked: !camera.active, onSelect: () => camera.set('') },
          ...camera.list.map(([m, n]) => ({ label: `${m}`, hint: String(n), checked: camera.active === m, onSelect: () => camera.set(m) })),
        ]
      : []),
    { label: 'Show / hide', heading: true, separatorBefore: true, onSelect: () => {} },
    { label: 'Preview pane', checked: view.showPreview, onSelect: () => setView({ showPreview: !view.showPreview }) },
    { label: 'Duration column', checked: view.showDuration, onSelect: () => setView({ showDuration: !view.showDuration }) },
    { label: 'Hide sidecar files (XML, THM, IND…)', checked: view.hideSidecar, onSelect: () => setView({ hideSidecar: !view.hideSidecar }) },
  ];
}
