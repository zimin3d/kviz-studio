import React, { useEffect, useRef, useState } from 'react';
import { X, Download, Copy, Check } from 'lucide-react';

export default function ResultCardModal({ open, onClose, quizTitle, leaderboard, mode }) {
  const canvasRef = useRef(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open || !canvasRef.current || !leaderboard) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    const W = 1200;
    const H = 675;
    canvas.width = W;
    canvas.height = H;

    // Background gradient
    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, '#0E1017');
    bg.addColorStop(0.55, '#151926');
    bg.addColorStop(1, '#1A1412');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    // Subtle radial amber glow
    const glow = ctx.createRadialGradient(W * 0.5, 110, 20, W * 0.5, 110, 520);
    glow.addColorStop(0, 'rgba(242, 169, 59, 0.22)');
    glow.addColorStop(1, 'rgba(242, 169, 59, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);

    // Outer frame
    ctx.strokeStyle = 'rgba(242, 169, 59, 0.28)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(28, 28, W - 56, H - 56, 28);
    ctx.stroke();

    // Header badge
    ctx.fillStyle = '#F2A93B';
    ctx.font = '600 18px Onest, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('КВИЗ-СТУДИЯ  •  ИТОГИ ИГРЫ', W / 2, 82);

    // Quiz title
    ctx.fillStyle = '#F5F2EB';
    ctx.font = '700 40px Unbounded, Onest, system-ui, sans-serif';
    const titleStr = String(quizTitle || 'Квиз').slice(0, 42);
    ctx.fillText(titleStr, W / 2, 138);

    const list = mode === 'team' ? leaderboard.teams || [] : leaderboard.players || [];
    const top3 = list.slice(0, 3);

    // Podium columns (#2 left, #1 center, #3 right)
    const slots = [
      { entry: top3[1], x: 245, y: 270, w: 280, h: 250, border: '#94A3B8', medal: '🥈 #2' },
      { entry: top3[0], x: 600, y: 215, w: 320, h: 305, border: '#F2A93B', medal: '🏆 #1' },
      { entry: top3[2], x: 955, y: 295, w: 280, h: 225, border: '#D97757', medal: '🥉 #3' }
    ];

    slots.forEach((slot) => {
      if (!slot.entry) return;
      const left = slot.x - slot.w / 2;
      ctx.fillStyle = slot.entry.rank === 1 ? 'rgba(242, 169, 59, 0.14)' : 'rgba(255, 255, 255, 0.045)';
      ctx.strokeStyle = slot.border;
      ctx.lineWidth = slot.entry.rank === 1 ? 3 : 2;
      ctx.beginPath();
      ctx.roundRect(left, slot.y, slot.w, slot.h, 24);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = slot.border;
      ctx.font = '700 24px Unbounded, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(slot.medal, slot.x, slot.y + 52);

      ctx.fillStyle = '#F5F2EB';
      ctx.font = '600 26px Onest, system-ui, sans-serif';
      const name = String(slot.entry.name || '').slice(0, 20);
      ctx.fillText(name, slot.x, slot.y + slot.h / 2 + 6);

      ctx.fillStyle = '#F2A93B';
      ctx.font = '700 38px Unbounded, system-ui, sans-serif';
      ctx.fillText(`${slot.entry.score}`, slot.x, slot.y + slot.h - 42);
    });

    // Footer metadata
    const dateStr = new Date().toLocaleDateString('ru-RU', {
      day: '2-digit',
      month: 'long',
      year: 'numeric'
    });
    const totalPlayers = leaderboard.players?.length || 0;
    ctx.fillStyle = '#9BA3B4';
    ctx.font = '500 18px Onest, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`${dateStr}  •  Участников: ${totalPlayers}`, W / 2, H - 62);
  }, [open, quizTitle, leaderboard, mode]);

  if (!open) return null;

  const handleDownload = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const link = document.createElement('a');
    link.download = `kviz-results-${Date.now()}.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
  };

  const handleCopy = async () => {
    const canvas = canvasRef.current;
    if (!canvas || !navigator.clipboard?.write) return;
    try {
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (!blob) return;
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      handleDownload();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="surface-panel rounded-3xl p-5 max-w-3xl w-full space-y-4 border border-[var(--line-strong)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div>
            <h3 className="font-display text-lg font-semibold">Карточка итогов</h3>
            <p className="text-xs text-[var(--ink-muted)]">
              Готовая картинка для отправки в Telegram или WhatsApp
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl hover:bg-[var(--bg-elevated)] text-[var(--ink-muted)]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <canvas
          ref={canvasRef}
          className="w-full rounded-2xl border border-[var(--line-subtle)] shadow-2xl"
        />

        <div className="flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            onClick={handleCopy}
            className="btn-tactile inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--line-subtle)] text-sm font-medium"
          >
            {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
            {copied ? 'Скопировано!' : 'Копировать картинку'}
          </button>
          <button
            type="button"
            onClick={handleDownload}
            className="btn-tactile inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[var(--accent-amber)] text-black font-semibold text-sm"
          >
            <Download className="w-4 h-4" />
            Скачать PNG
          </button>
        </div>
      </div>
    </div>
  );
}
