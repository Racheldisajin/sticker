import { useEffect } from 'react';

interface GuideModalProps {
  open: boolean;
  onClose: () => void;
}

export function GuideModal({ open, onClose }: GuideModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="guide-modal-title"
      onClick={onClose}
    >
      <div
        className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 text-[var(--text-primary)] shadow-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b border-[var(--border-hairline)] pb-4">
          <div>
            <h2 id="guide-modal-title" className="text-lg font-bold">
              Cara Menyimpan Stiker ke WhatsApp
            </h2>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">
              Browser web tidak dapat menyuntikkan paket stiker langsung ke WhatsApp tanpa aplikasi perantara atau WhatsApp Web. Pilih cara yang sesuai perangkat Anda:
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup panduan"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md border border-[var(--border-hairline)] px-3 text-sm font-semibold hover:bg-[var(--bg-subtle)]"
          >
            Tutup
          </button>
        </div>

        <div className="mt-5 space-y-5 text-sm leading-relaxed">
          <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-4">
            <h3 className="font-bold">1. Android & iPhone (Paket .wastickers)</h3>
            <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-[var(--text-secondary)]">
              <li>Buat minimal 3 stiker bertipe sama (semua foto atau semua video animasi) lalu klik Simpan ke Paket.</li>
              <li>Klik tombol Ekspor Paket (.wastickers) untuk mengunduh bundel stiker.</li>
              <li>Buka file .wastickers tersebut dengan aplikasi Sticker Maker atau Personal Stickers for WhatsApp di HP Anda, lalu ketuk Add to WhatsApp.</li>
            </ol>
          </section>

          <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-4">
            <h3 className="font-bold">2. WhatsApp Web / Desktop (File .webp)</h3>
            <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-[var(--text-secondary)]">
              <li>Unduh stiker satuan berformat .webp (sudah berukuran 512x512 px sesuai standar WA).</li>
              <li>Pada WhatsApp Web atau Desktop, buka chat lalu klik ikon Stiker &gt; Buat (+) dan pilih file hasil unduhan, atau kirim lewat HP melalui menu Bagikan ke WA.</li>
            </ol>
          </section>

          <section className="rounded-md border border-[var(--border-hairline)] p-4">
            <h3 className="font-bold">Standar Teknis WhatsApp yang Dijaga Aplikasi Ini</h3>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-[var(--text-secondary)]">
              <li>Dimensi wajib: 512 x 512 piksel dengan latar transparan.</li>
              <li>Stiker Foto (Statis): maksimal 100 KB per file .webp.</li>
              <li>Stiker Video (Animasi MP4): maksimal 500 KB per file .webp, durasi maksimal 10 detik, loop otomatis.</li>
              <li>Ikon tray paket .wastickers: 96 x 96 piksel PNG.</li>
            </ul>
          </section>
        </div>
      </div>
    </div>
  );
}
