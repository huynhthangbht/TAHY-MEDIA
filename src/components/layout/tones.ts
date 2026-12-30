/** Màu nhận diện TAHY MEDIA Obsidian Black + TAHY Orange. */
export type ColumnTone = 'amber' | 'blue' | 'emerald' | 'purple';

export const TONE_BADGE: Record<ColumnTone, string> = {
  amber: 'bg-amber-500/15 text-amber-300 border border-amber-500/35',
  blue: 'bg-orange-500/15 text-orange-300 border border-orange-500/35',
  emerald: 'bg-zinc-700/40 text-zinc-200 border border-zinc-600/50',
  purple: 'bg-orange-500/20 text-orange-300 border border-orange-500/40',
};

export const TONE_BAR: Record<ColumnTone, string> = {
  amber: 'bg-amber-500',
  blue: 'bg-[#F05A1A]',
  emerald: 'bg-zinc-400',
  purple: 'bg-[#F05A1A]',
};
