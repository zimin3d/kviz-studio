import React, { useEffect, useRef } from 'react';
import { AlertTriangle } from 'lucide-react';

export default function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Подтвердить',
  cancelLabel = 'Отмена',
  danger = false,
  onConfirm,
  onCancel
}) {
  const cancelBtnRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    cancelBtnRef.current?.focus();
    const onKey = (e) => {
      if (e.key === 'Escape') onCancel?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onCancel]);

  if (!open) return null;

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
      aria-describedby="confirm-dialog-desc"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel?.();
      }}
      style={{ backgroundColor: 'var(--scrim-bg)' }}
      className="fixed inset-0 z-50 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div className="modal-card surface-panel rounded-3xl p-6 max-w-sm w-full space-y-4">
        <div className="flex items-start gap-3">
          {danger && (
            <div className="w-10 h-10 rounded-2xl bg-[var(--signal-wrong-bg)] text-[var(--signal-wrong)] flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
          )}
          <div className="space-y-1 min-w-0">
            <h2 id="confirm-dialog-title" className="font-display text-base leading-snug">
              {title}
            </h2>
            {description && (
              <p id="confirm-dialog-desc" className="text-sm text-[var(--ink-muted)] leading-relaxed">
                {description}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center justify-end gap-2.5 pt-2">
          <button
            ref={cancelBtnRef}
            type="button"
            onClick={onCancel}
            className="btn-tactile btn-secondary rounded-xl px-4 py-2.5 text-sm min-h-[42px]"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`btn-tactile rounded-xl px-4 py-2.5 text-sm font-semibold min-h-[42px] ${
              danger
                ? 'bg-[var(--signal-wrong)] text-[var(--signal-wrong-ink)]'
                : 'btn-primary'
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
