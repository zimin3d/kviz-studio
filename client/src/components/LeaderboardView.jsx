import React, { useState } from 'react';
import { Trophy, Users, User } from 'lucide-react';

export default function LeaderboardView({
  leaderboard,
  mode,
  teamScoring,
  highlightPlayerId,
  highlightTeamId,
  isFinal = false
}) {
  const [tab, setTab] = useState(mode === 'team' ? 'teams' : 'players');

  if (!leaderboard) return null;

  const isTeamView = mode === 'team' && tab === 'teams';
  const list = isTeamView ? leaderboard.teams : leaderboard.players;
  const top3 = isFinal ? list.slice(0, 3) : [];
  const podiumOrder =
    top3.length >= 3 ? [top3[1], top3[0], top3[2]] : top3;

  return (
    <div className="space-y-5 animate-stage-in">
      {mode === 'team' && (
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex rounded-xl p-1 surface-panel">
            <button
              type="button"
              onClick={() => setTab('teams')}
              className={`btn-tactile flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm font-medium ${
                tab === 'teams'
                  ? 'bg-[var(--bg-elevated)] text-[var(--ink-primary)]'
                  : 'text-[var(--ink-muted)]'
              }`}
            >
              <Users className="w-4 h-4" />
              Команды
            </button>
            <button
              type="button"
              onClick={() => setTab('players')}
              className={`btn-tactile flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm font-medium ${
                tab === 'players'
                  ? 'bg-[var(--bg-elevated)] text-[var(--ink-primary)]'
                  : 'text-[var(--ink-muted)]'
              }`}
            >
              <User className="w-4 h-4" />
              Игроки
            </button>
          </div>
          {tab === 'teams' && (
            <span className="text-xs text-[var(--ink-muted)]">
              {teamScoring === 'sum' ? 'Сумма баллов' : 'Средний балл'}
            </span>
          )}
        </div>
      )}

      {isFinal && top3.length > 0 && (
        <div className="grid grid-cols-3 gap-2.5 items-end pt-3">
          {podiumOrder.map((entry) => {
            const isFirst = entry.rank === 1;
            const isSecond = entry.rank === 2;
            const heightClass = isFirst ? 'min-h-[144px]' : isSecond ? 'min-h-[118px]' : 'min-h-[100px]';
            const borderColor = isFirst
              ? 'border-[var(--accent-amber)]/70 bg-[var(--accent-surface)]'
              : isSecond
                ? 'border-[#9fb0cc]/40 bg-[var(--podium-2-bg)]'
                : 'border-[#c48358]/40 bg-[var(--podium-3-bg)]';

            return (
              <div
                key={entry.id}
                className={`rounded-2xl border p-3 flex flex-col justify-between text-center ${heightClass} ${borderColor}`}
              >
                <div className="flex flex-col items-center gap-1">
                  {isFirst && <Trophy className="w-5 h-5 text-[var(--accent-amber)] mb-0.5" />}
                  <span
                    className={`font-display text-lg font-semibold ${
                      isFirst ? 'text-[var(--accent-amber)]' : 'text-[var(--ink-muted)]'
                    }`}
                  >
                    #{entry.rank}
                  </span>
                </div>
                <div className="mt-2">
                  <div className="text-sm font-semibold leading-tight break-words line-clamp-2">
                    {entry.name}
                  </div>
                  <div className="font-display text-sm text-[var(--accent-amber)] mt-1">
                    {entry.score}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div className="space-y-2">
        {list.length === 0 ? (
          <div className="surface-panel rounded-2xl p-6 text-center text-sm text-[var(--ink-muted)]">
            Пока нет результатов
          </div>
        ) : (
          list.map((entry) => {
            const isHighlighted = isTeamView
              ? entry.id === highlightTeamId
              : entry.id === highlightPlayerId;

            return (
              <div
                key={entry.id}
                className={`rounded-2xl px-4 py-3 border transition-colors ${
                  isHighlighted
                    ? 'bg-[var(--accent-surface)] border-[var(--accent-amber)]/60'
                    : 'surface-panel'
                }`}
              >
                <div className="flex items-center gap-3">
                  <div
                    className={`font-display text-sm w-7 text-center shrink-0 ${
                      entry.rank === 1
                        ? 'text-[var(--accent-amber)]'
                        : entry.rank <= 3
                          ? 'text-[var(--ink-primary)]'
                          : 'text-[var(--ink-muted)]'
                    }`}
                  >
                    {entry.rank}
                  </div>

                  {isTeamView && (
                    <span
                      className="w-3 h-3 rounded-full shrink-0"
                      style={{ backgroundColor: entry.color }}
                    />
                  )}

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-medium truncate">{entry.name}</span>
                      {isHighlighted && (
                        <span className="text-[11px] px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent-amber)] shrink-0">
                          {isTeamView ? 'Ваша' : 'Вы'}
                        </span>
                      )}
                    </div>
                    {!isTeamView && entry.teamName && (
                      <div className="flex items-center gap-1.5 text-xs text-[var(--ink-muted)] mt-0.5">
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: entry.teamColor }}
                        />
                        <span className="truncate">{entry.teamName}</span>
                      </div>
                    )}
                    {isTeamView && entry.members?.length > 0 && (
                      <div className="text-xs text-[var(--ink-muted)] mt-0.5 truncate">
                        {entry.members.map((m) => m.name).join(', ')}
                      </div>
                    )}
                  </div>

                  <div className="text-right shrink-0">
                    <div className="font-display text-base text-[var(--ink-primary)]">{entry.score}</div>
                    {!isTeamView && (
                      <div className="text-[11px] text-[var(--ink-muted)]">
                        верно: {entry.correctCount}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
