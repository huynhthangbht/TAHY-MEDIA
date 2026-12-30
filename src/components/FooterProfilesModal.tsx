import { Globe, Loader2, Phone, Save, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ClientAlbumCategory, FooterContactProfile, FooterProfilesMap } from '../types/framebackup';

interface FooterProfilesModalProps {
  open: boolean;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

const EMPTY_PROFILES: FooterProfilesMap = {
  event: { brandName: 'TAHY MEDIA', hotline: '', website: '', facebook: '', youtube: '', tiktok: '', zalo: '' },
  wedding: { brandName: 'TAHY WEDDING', hotline: '', website: '', facebook: '', youtube: '', tiktok: '', zalo: '' },
  other: { brandName: 'TAHY STUDIO', hotline: '', website: '', facebook: '', youtube: '', tiktok: '', zalo: '' },
};

const TABS: Array<{ id: ClientAlbumCategory; label: string; hint: string }> = [
  { id: 'event', label: 'EVENT', hint: 'Mặc định: TAHY MEDIA' },
  { id: 'wedding', label: 'WEDDING', hint: 'Mặc định: TAHY WEDDING' },
  { id: 'other', label: 'OTHER', hint: 'Mặc định: TAHY STUDIO' },
];

export function FooterProfilesModal({ open, onClose, onNotify }: FooterProfilesModalProps) {
  const [activeTab, setActiveTab] = useState<ClientAlbumCategory>('event');
  const [profiles, setProfiles] = useState<FooterProfilesMap>(EMPTY_PROFILES);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    void window.frameBackup
      ?.getFooterProfiles?.()
      .then((res) => {
        if (res) setProfiles(res);
      })
      .finally(() => setLoading(false));
  }, [open]);

  if (!open) return null;

  const current = profiles[activeTab];
  const updateField = (field: keyof FooterContactProfile, value: string) => {
    setProfiles((prev) => ({
      ...prev,
      [activeTab]: {
        ...prev[activeTab],
        [field]: value,
      },
    }));
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const saved = await window.frameBackup?.saveFooterProfiles?.(profiles);
      if (saved) setProfiles(saved);
      onNotify('✅ Đã lưu thông tin thương hiệu & Liên hệ Footer cho cả 3 mảng (EVENT / WEDDING / OTHER)!');
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[145] bg-black/85 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-[92vw] max-w-[660px] rounded-2xl bg-[#121215] border border-white/[0.12] shadow-2xl overflow-hidden flex flex-col max-h-[92vh] text-sm">
        {/* Header */}
        <div className="px-6 py-4 bg-[#18181c] border-b border-white/[0.08] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Phone className="w-5 h-5 text-[#F05A1A]" />
            <div>
              <div className="text-base font-extrabold text-white">Liên hệ Footer & Nhận diện thương hiệu</div>
              <div className="text-xs text-zinc-400">
                Cấu hình riêng cho từng mảng — tự động đồng bộ Tiêu đề, Header, Hero Cover, Watermark & Footer trang Khách
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-xl bg-[#121215] hover:bg-white/10 text-zinc-400 hover:text-white flex items-center justify-center shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 3 Sub-tabs: EVENT | WEDDING | OTHER */}
        <div className="px-6 pt-4 pb-2 bg-[#121215] border-b border-white/[0.06] flex items-center gap-2">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`flex-1 h-10 rounded-xl text-sm font-extrabold tracking-wide transition border ${
                activeTab === t.id
                  ? 'bg-[#F05A1A] border-orange-400 text-white shadow-md shadow-orange-950/60'
                  : 'bg-[#18181c] border-white/10 text-zinc-400 hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Form Fields */}
        <div className="p-6 overflow-y-auto space-y-3.5">
          {loading ? (
            <div className="py-12 text-center text-zinc-400 inline-flex items-center justify-center gap-2 w-full">
              <Loader2 className="w-5 h-5 animate-spin text-[#F05A1A]" /> Đang tải cấu hình...
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <label className="space-y-1.5">
                  <span className="text-xs font-bold text-zinc-300">Tên thương hiệu hiển thị</span>
                  <input
                    type="text"
                    value={current.brandName}
                    onChange={(e) => updateField('brandName', e.target.value)}
                    placeholder={EMPTY_PROFILES[activeTab].brandName}
                    className="w-full h-10 bg-[#18181c] border border-white/10 focus:border-[#F05A1A] rounded-xl px-3.5 text-sm font-bold text-white outline-none"
                  />
                </label>

                <label className="space-y-1.5">
                  <span className="text-xs font-bold text-zinc-300">Số điện thoại / Hotline (bấm là gọi)</span>
                  <input
                    type="text"
                    value={current.hotline}
                    onChange={(e) => updateField('hotline', e.target.value)}
                    placeholder="vd: 0909 123 456"
                    className="w-full h-10 bg-[#18181c] border border-white/10 focus:border-[#F05A1A] rounded-xl px-3.5 text-sm text-white outline-none"
                  />
                </label>
              </div>

              <label className="block space-y-1.5">
                <span className="text-xs font-bold text-zinc-300 inline-flex items-center gap-1.5">
                  <Globe className="w-3.5 h-3.5 text-orange-400" /> Website (URL)
                </span>
                <input
                  type="text"
                  value={current.website}
                  onChange={(e) => updateField('website', e.target.value)}
                  placeholder="https://tahymedia.com"
                  className="w-full h-10 bg-[#18181c] border border-white/10 focus:border-[#F05A1A] rounded-xl px-3.5 text-sm text-white outline-none"
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <label className="space-y-1.5">
                  <span className="text-xs font-bold text-zinc-300">Facebook (URL)</span>
                  <input
                    type="text"
                    value={current.facebook}
                    onChange={(e) => updateField('facebook', e.target.value)}
                    placeholder="https://facebook.com/..."
                    className="w-full h-10 bg-[#18181c] border border-white/10 focus:border-[#F05A1A] rounded-xl px-3.5 text-sm text-white outline-none"
                  />
                </label>

                <label className="space-y-1.5">
                  <span className="text-xs font-bold text-zinc-300">YouTube (URL)</span>
                  <input
                    type="text"
                    value={current.youtube}
                    onChange={(e) => updateField('youtube', e.target.value)}
                    placeholder="https://youtube.com/@..."
                    className="w-full h-10 bg-[#18181c] border border-white/10 focus:border-[#F05A1A] rounded-xl px-3.5 text-sm text-white outline-none"
                  />
                </label>

                <label className="space-y-1.5">
                  <span className="text-xs font-bold text-zinc-300">TikTok (URL)</span>
                  <input
                    type="text"
                    value={current.tiktok}
                    onChange={(e) => updateField('tiktok', e.target.value)}
                    placeholder="https://tiktok.com/@..."
                    className="w-full h-10 bg-[#18181c] border border-white/10 focus:border-[#F05A1A] rounded-xl px-3.5 text-sm text-white outline-none"
                  />
                </label>

                <label className="space-y-1.5">
                  <span className="text-xs font-bold text-zinc-300">Zalo (Số ĐT hoặc https://zalo.me/...)</span>
                  <input
                    type="text"
                    value={current.zalo}
                    onChange={(e) => updateField('zalo', e.target.value)}
                    placeholder="0909123456 hoặc https://zalo.me/..."
                    className="w-full h-10 bg-[#18181c] border border-white/10 focus:border-[#F05A1A] rounded-xl px-3.5 text-sm text-white outline-none"
                  />
                </label>
              </div>

              <div className="text-xs text-zinc-400 bg-[#18181c]/70 border border-white/[0.06] rounded-xl px-3.5 py-2.5 leading-relaxed">
                💡 Ô nào để trống sẽ <strong className="text-zinc-200">tự ẩn hoàn toàn</strong> trên Footer trang Khách. Nhập số điện thoại Zalo sẽ tự chuyển thành <code className="text-orange-300">https://zalo.me/&lt;số&gt;</code>.
              </div>
            </>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-6 py-4 bg-[#18181c] border-t border-white/[0.08] flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="h-10 px-4 rounded-xl bg-[#121215] hover:bg-white/10 border border-white/10 text-zinc-300 text-sm font-bold"
          >
            Hủy
          </button>
          <button
            type="button"
            disabled={saving || loading}
            onClick={() => void handleSave()}
            className="h-10 px-5 rounded-xl bg-[#F05A1A] hover:bg-orange-500 disabled:opacity-40 text-white text-sm font-extrabold inline-flex items-center gap-2 shadow-lg shadow-orange-950/60"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            Lưu cấu hình
          </button>
        </div>
      </div>
    </div>
  );
}
