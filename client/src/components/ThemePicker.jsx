import React from 'react';
import { Palette, Check } from 'lucide-react';
import { THEMES } from '../lib/themes.js';

export function ThemeSelect({ value, onChange, label = 'Тема оформления' }) {
  return (
    <label className="inline-flex items-center gap-1.5 surface-elevated rounded-xl px-2.5 py-1.5 text-xs text-[var(--ink-muted)]">
      <Palette className="w-3.5 h-3.5 text-[var(--accent-amber)] shrink-0" />
      <select
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="bg-transparent text-xs text-[var(--ink-primary)] focus:outline-none cursor-pointer pr-1"
      >
        {THEMES.map((t) => (
          <option
            key={t.id}
            value={t.id}
            style={{ backgroundColor: 'var(--bg-panel)', color: 'var(--ink-primary)' }}
          >
            {t.name}
          </option>
        ))}
      </select>
    </label>
  );
}

export function ThemeGrid({ value, onChange }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
      {THEMES.map((t) => {
        const active = value === t.id;
        return (
          <button
            key={t.id}
            type="button"
            onClick={() => onChange(t.id)}
            className={`btn-tactile rounded-2xl px-3 py-2.5 border text-left flex items-center justify-between gap-2.5 ${
              active
                ? 'bg-[var(--accent-surface)] border-[var(--accent-amber)]'
                : 'surface-input'
            }`}
          >
            <div className="min-w-0">
              <div className="text-sm font-medium truncate text-[var(--ink-primary)]">
                {t.name}
              </div>
              <div className="text-[11px] text-[var(--ink-muted)] truncate">
                {t.description}
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {t.swatches.map((hex, i) => (
                <span
                  key={i}
                  className="w-3.5 h-3.5 rounded-full border border-black/25"
                  style={{ backgroundColor: hex }}
                />
              ))}
              {active && <Check className="w-4 h-4 text-[var(--accent-amber)] ml-0.5" />}
            </div>
          </button>
        );
      })}
    </div>
  );
}
