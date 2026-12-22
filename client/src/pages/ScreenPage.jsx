import React, { useEffect, useState, useRef } from 'react';
import {
  Tv,
  Maximize2,
  Minimize2,
  Volume2,
  VolumeX,
  Clock,
  Pause,
  Users,
  Check,
  Trophy,
  Sparkles,
  AlertCircle
} from 'lucide-react';
import { api } from '../lib/api.js';
import { getSocket } from '../lib/socket.js';
import { useCountdown } from '../lib/useCountdown.js';
import { navigate } from '../App.jsx';
import { applyTheme, getSavedTheme } from '../lib/themes.js';
import { ThemeSelect } from '../components/ThemePicker.jsx';

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];

// Lightweight Web Audio synthesized studio cues (no external audio files needed)
function playStudioTone(kind, audioCtxRef) {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!audioCtxRef.current) {
      audioCtxRef.current = new AudioCtx();
    }
    const ctx = audioCtxRef.current;
    if (ctx.state === 'suspended') ctx.resume();

    const now = ctx.currentTime;
    const playNote = (freq, startOffset, duration, gainVal = 0.08, type = 'triangle') => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now + startOffset);
      gain.gain.setValueAtTime(0.0001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(gainVal, now + startOffset + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + duration + 0.02);
    };

    if (kind === 'tick') {
      playNote(660, 0, 0.07, 0.05, 'sine');
    } else if (kind === 'question') {
      playNote(440, 0, 0.14, 0.07);
      playNote(587.33, 0.09, 0.22, 0.08);
    } else if (kind === 'reveal') {
      playNote(523.25, 0, 0.16, 0.07);
      playNote(659.25, 0.1, 0.28, 0.08);
    } else if (kind === 'finale') {
      playNote(523.25, 0, 0.18, 0.08);
      playNote(659.25, 0.12, 0.18, 0.08);
      playNote(783.99, 0.24, 0.22, 0.09);
      playNote(1046.5, 0.38, 0.55, 0.1);
    }
  } catch {
    // Ignore autoplay policy errors until user clicks sound button
  }
}

export default function ScreenPage() {
  const [codeInput, setCodeInput] = useState('');
  const [activeCode, setActiveCode] = useState('');
  const [screenState, setScreenState] = useState(null);
  const [qrData, setQrData] = useState(null);
  const [joinOrigin, setJoinOrigin] = useState(window.location.origin);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(false);
  const [connected, setConnected] = useState(true);
  const [localTheme, setLocalTheme] = useState(getSavedTheme);

  const audioCtxRef = useRef(null);
  const prevPhaseRef = useRef(null);
  const prevTickSecRef = useRef(null);

  const displayMs = useCountdown(
    screenState?.remainingMs,
    screenState?.isPaused,
    screenState?.phase,
    screenState?.serverTime
  );

  const secondsLeft = Math.ceil(displayMs / 1000);

  // Sync theme with live room (or local preview on code-entry screen)
  useEffect(() => {
    const t = screenState?.settings?.theme || localTheme;
    applyTheme(t, false);
  }, [screenState?.settings?.theme, localTheme]);

  // Connect if ?room=XXXX is in URL
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const roomParam = (params.get('room') || '').trim();
    if (roomParam) {
      setCodeInput(roomParam);
      joinScreen(roomParam);
    }
  }, []);

  // Track browser fullscreen changes
  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Socket subscriptions
  useEffect(() => {
    const socket = getSocket();

    const onState = (state) => {
      setScreenState(state);
    };

    const onClosed = () => {
      setScreenState(null);
      setActiveCode('');
      setError('Комната была закрыта ведущим');
    };

    const onConnect = () => {
      setConnected(true);
      if (activeCode) {
        socket.emit('screen:join', { code: activeCode }, (res) => {
          if (res?.ok) setScreenState(res.state);
        });
      }
    };

    const onDisconnect = () => setConnected(false);

    socket.on('screen:state', onState);
    socket.on('room:closed', onClosed);
    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);

    return () => {
      socket.off('screen:state', onState);
      socket.off('room:closed', onClosed);
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
    };
  }, [activeCode]);

  // Resolve LAN origin automatically when opened via localhost
  useEffect(() => {
    const isLocalhost =
      window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
    if (!isLocalhost) return;
    api
      .getNetworkInfo()
      .then((info) => {
        if (info?.lanUrl) setJoinOrigin(info.lanUrl);
      })
      .catch(() => {});
  }, []);

  // Fetch high-res QR code whenever room or joinOrigin changes
  useEffect(() => {
    if (!activeCode) {
      setQrData(null);
      return;
    }
    api
      .getRoomQr(activeCode, joinOrigin)
      .then((res) => setQrData(res))
      .catch(() => setQrData(null));
  }, [activeCode, joinOrigin]);

  // Sound cues on phase transitions & final 5-second countdown
  useEffect(() => {
    if (!screenState) return;
    const prevKey = prevPhaseRef.current;
    const curKey = `${screenState.phase}:${screenState.questionIndex}`;
    prevPhaseRef.current = curKey;

    if (!soundEnabled || !prevKey || prevKey === curKey) return;

    if (screenState.phase === 'QUESTION') {
      playStudioTone('question', audioCtxRef);
    } else if (screenState.phase === 'REVIEW') {
      playStudioTone('reveal', audioCtxRef);
    } else if (screenState.phase === 'FINISHED') {
      playStudioTone('finale', audioCtxRef);
    }
  }, [screenState?.phase, screenState?.questionIndex, soundEnabled]);

  useEffect(() => {
    if (!soundEnabled || screenState?.phase !== 'QUESTION' || screenState?.isPaused) return;
    if (secondsLeft >= 1 && secondsLeft <= 5 && prevTickSecRef.current !== secondsLeft) {
      prevTickSecRef.current = secondsLeft;
      playStudioTone('tick', audioCtxRef);
    }
  }, [secondsLeft, soundEnabled, screenState?.phase, screenState?.isPaused]);

  function joinScreen(codeToJoin) {
    const clean = String(codeToJoin || codeInput).trim();
    if (!clean) {
      setError('Введите код комнаты');
      return;
    }
    setLoading(true);
    setError('');
    const socket = getSocket();
    socket.emit('screen:join', { code: clean }, (res) => {
      setLoading(false);
      if (!res?.ok) {
        setError(res?.error || 'Комната не найдена');
        return;
      }
      setActiveCode(clean);
      setScreenState(res.state);
      window.history.replaceState({}, '', `/screen?room=${encodeURIComponent(clean)}`);
    });
  }

  function toggleFullscreen() {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }

  function toggleSound() {
    const next = !soundEnabled;
    setSoundEnabled(next);
    if (next) {
      playStudioTone('question', audioCtxRef);
    }
  }

  // ---- CODE PROMPT VIEW (when opened directly on Smart TV / Projector without ?room=) ----
  if (!screenState) {
    return (
      <div className="app-shell flex flex-col justify-between px-8 py-8 max-w-2xl mx-auto">
        <header className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <span className="w-3 h-3 rounded-full bg-[var(--accent-amber)]" />
            <span className="font-display text-base">Квиз-студия · Экран ТВ</span>
          </div>
          <div className="flex items-center gap-3">
            <ThemeSelect
              value={localTheme}
              onChange={(t) => {
                setLocalTheme(t);
                applyTheme(t, true);
              }}
            />
            <button
              type="button"
              onClick={() => navigate('/')}
              className="text-sm text-[var(--ink-muted)] underline underline-offset-4"
            >
              Вход для игрока
            </button>
          </div>
        </header>

        <main className="my-auto py-10 animate-stage-in">
          <div className="surface-panel rounded-3xl p-8 sm:p-10 space-y-6">
            <div className="flex items-center gap-3 text-[var(--accent-amber)]">
              <Tv className="w-7 h-7" />
              <h1 className="font-display text-2xl sm:text-3xl text-[var(--ink-primary)]">
                Экран для проектора или ТВ
              </h1>
            </div>
            <p className="text-base text-[var(--ink-muted)]">
              Введите 4-значный код активной комнаты, чтобы вывести QR-код, вопросы, таймер и таблицу лидеров на большой экран.
            </p>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                joinScreen(codeInput);
              }}
              className="flex flex-col sm:flex-row gap-3"
            >
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                value={codeInput}
                onChange={(e) => setCodeInput(e.target.value.replace(/\D/g, ''))}
                placeholder="4829"
                className="input-field flex-1 rounded-2xl px-5 py-4 font-display text-3xl text-center tracking-[0.25em]"
                autoFocus
              />
              <button
                type="submit"
                disabled={loading || codeInput.length < 4}
                className="btn-tactile btn-primary rounded-2xl px-8 py-4 text-lg disabled:opacity-45"
              >
                {loading ? 'Подключаем…' : 'Показать'}
              </button>
            </form>

            {error && (
              <div className="flex items-center gap-2 text-sm text-[var(--signal-wrong)] bg-[var(--signal-wrong-bg)] border border-[var(--signal-wrong)]/30 rounded-xl px-4 py-3">
                <AlertCircle className="w-5 h-5 shrink-0" />
                <span>{error}</span>
              </div>
            )}
          </div>
        </main>

        <footer className="text-center text-sm text-[var(--ink-subtle)]">
          Совет: нажмите F11 или кнопку полного экрана в правом верхнем углу после входа
        </footer>
      </div>
    );
  }

  // ---- ACTIVE BROADCAST STAGE ----
  const {
    phase,
    question,
    stats,
    leaderboard,
    settings,
    questionIndex,
    totalQuestions,
    quizTitle,
    code
  } = screenState;

  const progressPct =
    screenState.timeLimitMs > 0
      ? Math.max(0, Math.min(100, (displayMs / screenState.timeLimitMs) * 100))
      : 0;
  const isLowTime = phase === 'QUESTION' && secondsLeft <= 5 && !screenState.isPaused;
  const hostDisplay = (() => {
    try {
      return new URL(joinOrigin).host;
    } catch {
      return window.location.host;
    }
  })();

  const isTeamMode = settings.mode === 'team';
  const rankingList = isTeamMode ? leaderboard.teams : leaderboard.players;
  const top3 = rankingList.slice(0, 3);
  const podiumOrder = top3.length >= 3 ? [top3[1], top3[0], top3[2]] : top3;

  return (
    <div className="min-h-[100dvh] flex flex-col justify-between select-none">
      {/* Top Broadcast Bar */}
      <header className="border-b border-[var(--border-hairline)] surface-header backdrop-blur">
        <div className="max-w-[1600px] mx-auto px-6 xl:px-10 py-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            <span className="w-3 h-3 rounded-full bg-[var(--accent-amber)] shrink-0" />
            <span className="font-display text-lg xl:text-xl truncate">{quizTitle}</span>
            <span className="px-3.5 py-1 rounded-full bg-[var(--bg-panel)] border border-[var(--border-hairline)] text-sm text-[var(--ink-muted)] shrink-0">
              {phase === 'LOBBY'
                ? 'Сбор участников'
                : phase === 'QUESTION'
                  ? `Вопрос ${questionIndex + 1} из ${totalQuestions}`
                  : phase === 'REVIEW'
                    ? `Разбор · Вопрос ${questionIndex + 1}`
                    : phase === 'LEADERBOARD'
                      ? 'Промежуточный рейтинг'
                      : 'Финал'}
            </span>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {phase !== 'LOBBY' && (
              <div className="hidden md:flex items-center gap-2.5 px-4 py-1.5 rounded-2xl bg-[var(--bg-panel)] border border-[var(--border-hairline)] text-sm">
                <span className="text-[var(--ink-muted)]">{hostDisplay}</span>
                <span className="text-[#3d4961]">·</span>
                <span className="text-[var(--ink-muted)]">Код</span>
                <span className="font-display text-base text-[var(--accent-amber)]">{code}</span>
              </div>
            )}

            <button
              type="button"
              onClick={toggleSound}
              aria-label={soundEnabled ? 'Выключить звуковые сигналы' : 'Включить звуковые сигналы'}
              className={`btn-tactile rounded-xl px-3 py-2 border text-xs flex items-center gap-1.5 ${
                soundEnabled
                  ? 'bg-[var(--accent-surface)] border-[var(--accent-amber)]/60 text-[var(--accent-amber)]'
                  : 'surface-panel text-[var(--ink-muted)]'
              }`}
              title={soundEnabled ? 'Выключить звуковые сигналы' : 'Включить звуковые сигналы'}
            >
              {soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
              <span className="hidden sm:inline">{soundEnabled ? 'Звук вкл' : 'Без звука'}</span>
            </button>

            <button
              type="button"
              onClick={toggleFullscreen}
              aria-label={isFullscreen ? 'Выйти из полноэкранного режима' : 'Открыть на весь экран'}
              className="btn-tactile surface-panel rounded-xl p-2 text-[var(--ink-muted)]"
              title="На весь экран"
            >
              {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Full-width stage countdown progress bar */}
        {phase === 'QUESTION' && (
          <div className="h-2 bg-[var(--bg-panel)] w-full overflow-hidden">
            <div
              className="h-full transition-[width] duration-100 ease-linear"
              style={{
                width: `${progressPct}%`,
                backgroundColor: isLowTime ? 'var(--signal-wrong)' : 'var(--accent-amber)'
              }}
            />
          </div>
        )}

        {!connected && (
          <div className="bg-[var(--signal-wrong-bg)] text-center text-sm py-1.5">
            Потеряна связь с сервером — восстанавливаем подключение…
          </div>
        )}
      </header>

      {/* Main Stage */}
      <main className="flex-1 max-w-[1600px] w-full mx-auto px-6 xl:px-10 py-6 xl:py-8 flex flex-col justify-center">
        {/* ---- 1. LOBBY STAGE ---- */}
        {phase === 'LOBBY' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch animate-stage-in">
            {/* Left QR & Join Instructions */}
            <div className="lg:col-span-5 surface-panel rounded-[2rem] p-8 xl:p-10 flex flex-col items-center justify-center text-center space-y-6">
              <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent-amber)] text-sm font-medium">
                <Sparkles className="w-4 h-4" />
                Сканируйте камерой смартфона
              </div>

              {qrData?.dataUrl && (
                <div className="bg-[#f2efe9] p-4 rounded-3xl shadow-2xl">
                  <img
                    src={qrData.dataUrl}
                    alt="QR-код для подключения"
                    className="w-60 h-60 xl:w-72 xl:h-72 block"
                  />
                </div>
              )}

              <div className="space-y-2">
                <div className="text-sm text-[var(--ink-muted)]">
                  Или откройте <span className="text-[var(--ink-primary)] font-medium">{hostDisplay}</span> и введите код:
                </div>
                <div className="font-display text-5xl xl:text-6xl text-[var(--accent-amber)] tracking-[0.16em]">
                  {code}
                </div>
              </div>
            </div>

            {/* Right Live Participants / Teams Roster */}
            <div className="lg:col-span-7 surface-panel rounded-[2rem] p-8 xl:p-10 flex flex-col justify-between space-y-6">
              <div className="flex items-center justify-between gap-4 border-b border-[var(--border-hairline)] pb-5">
                <div>
                  <h2 className="font-display text-2xl xl:text-3xl">
                    {isTeamMode ? 'Команды в игре' : 'Участники в лобби'}
                  </h2>
                  <p className="text-sm text-[var(--ink-muted)] mt-1">
                    {isTeamMode
                      ? 'Каждый заходит со своего телефона и выбирает или создаёт команду'
                      : 'Ждём всех участников перед стартом первого вопроса'}
                  </p>
                </div>
                <div className="px-5 py-3 rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-center shrink-0">
                  <div className="font-display text-2xl xl:text-3xl text-[var(--accent-amber)]">
                    {leaderboard.players.length}
                  </div>
                  <div className="text-xs text-[var(--ink-muted)]">игроков</div>
                </div>
              </div>

              {leaderboard.players.length === 0 ? (
                <div className="my-auto py-14 text-center space-y-3 text-[var(--ink-muted)]">
                  <Users className="w-12 h-12 mx-auto opacity-40" />
                  <p className="text-xl">Пока никто не подключился — станьте первым!</p>
                </div>
              ) : isTeamMode ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 my-auto max-h-[54vh] overflow-y-auto pr-1">
                  {leaderboard.teams.map((team) => (
                    <div
                      key={team.id}
                      className="rounded-2xl bg-[var(--bg-input)] border border-[var(--border-hairline)] p-5 space-y-3 animate-stage-in"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-3 min-w-0">
                          <span
                            className="w-4 h-4 rounded-full shrink-0"
                            style={{ backgroundColor: team.color }}
                          />
                          <span className="font-display text-lg truncate">{team.name}</span>
                        </div>
                        <span className="text-xs px-2.5 py-1 rounded-lg bg-[var(--bg-panel)] text-[var(--ink-muted)] shrink-0">
                          {team.memberCount} уч.
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {team.members.map((m) => (
                          <span
                            key={m.id}
                            className="text-sm px-3 py-1 rounded-xl bg-[var(--bg-panel)] border border-[var(--border-hairline)] text-[var(--ink-primary)]"
                          >
                            {m.name}
                          </span>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="flex flex-wrap gap-3 content-start my-auto max-h-[54vh] overflow-y-auto pr-1">
                  {leaderboard.players.map((p) => (
                    <div
                      key={p.id}
                      className="rounded-2xl bg-[var(--bg-input)] border border-[var(--border-hairline)] px-5 py-3 text-lg font-medium flex items-center gap-2.5 animate-stage-in"
                    >
                      <span
                        className={`w-2.5 h-2.5 rounded-full ${
                          p.connected ? 'bg-[var(--signal-correct)]' : 'bg-[#626d84]'
                        }`}
                      />
                      <span>{p.name}</span>
                    </div>
                  ))}
                </div>
              )}

              <div className="text-sm text-[var(--ink-subtle)] pt-2">
                {isTeamMode
                  ? `Подсчёт очков команды: ${
                      settings.teamScoring === 'sum' ? 'сумма баллов участников' : 'средний балл участников'
                    }`
                  : 'Индивидуальный зачёт'}
                {settings.speedBonus ? ' · Включён бонус за скорость ответа' : ''}
              </div>
            </div>
          </div>
        )}

        {/* ---- 2 & 3. QUESTION & REVIEW STAGE ---- */}
        {(phase === 'QUESTION' || phase === 'REVIEW') && question && (
          <div className="space-y-6 xl:space-y-8 animate-stage-in">
            {/* Top metrics strip: question meta, answered counter, big timer */}
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <span className="px-4 py-2 rounded-2xl surface-panel text-base font-medium">
                  {question.type === 'single'
                    ? 'Один верный вариант'
                    : question.type === 'multiple'
                      ? 'Несколько верных вариантов'
                      : 'Текстовый ответ'}
                </span>
                <span className="px-4 py-2 rounded-2xl surface-panel font-display text-base text-[var(--accent-amber)]">
                  {question.points} баллов
                </span>
              </div>

              <div className="flex items-center gap-4">
                <div className="px-5 py-2.5 rounded-2xl surface-panel flex items-center gap-3">
                  <Users className="w-5 h-5 text-[var(--ink-muted)]" />
                  <span className="text-base text-[var(--ink-muted)]">Ответили:</span>
                  <span className="font-display text-xl text-[var(--ink-primary)]">
                    {stats?.answeredCount ?? 0} / {stats?.totalPlayers ?? 0}
                  </span>
                </div>

                {phase === 'QUESTION' && (
                  <div
                    className={`font-display tabular-nums text-3xl xl:text-4xl px-6 py-2.5 rounded-2xl flex items-center gap-2.5 border ${
                      screenState.isPaused
                        ? 'bg-[var(--bg-elevated)] border-[var(--border-strong)] text-[var(--ink-muted)]'
                        : isLowTime
                          ? 'bg-[var(--signal-wrong-bg)] border-[var(--signal-wrong)]/60 text-[var(--signal-wrong)]'
                          : 'bg-[var(--accent-surface)] border-[var(--accent-amber)]/60 text-[var(--accent-amber)]'
                    }`}
                  >
                    {screenState.isPaused ? (
                      <Pause className="w-7 h-7" />
                    ) : (
                      <Clock className="w-7 h-7" />
                    )}
                    <span>{secondsLeft}</span>
                  </div>
                )}
              </div>
            </div>

            {/* Question hero card (side-by-side if image present) */}
            <div
              className={`surface-panel rounded-[2rem] p-8 xl:p-10 ${
                question.imageUrl
                  ? 'grid grid-cols-1 lg:grid-cols-12 gap-8 items-center'
                  : ''
              }`}
            >
              <div className={question.imageUrl ? 'lg:col-span-7' : ''}>
                <h1 className="text-2xl sm:text-3xl xl:text-4xl font-semibold leading-snug">
                  {question.text}
                </h1>
              </div>

              {question.imageUrl && (
                <div className="lg:col-span-5 rounded-2xl overflow-hidden bg-[var(--bg-stage)] border border-[var(--border-hairline)] p-2 flex items-center justify-center">
                  <img
                    src={question.imageUrl}
                    alt="Иллюстрация к вопросу"
                    className="max-h-[36vh] w-auto object-contain rounded-xl"
                  />
                </div>
              )}
            </div>

            {/* Options Grid (Single / Multiple) */}
            {question.type !== 'text' ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 xl:gap-5">
                {question.options.map((opt, idx) => {
                  const isReveal = phase === 'REVIEW';
                  const isCorrect = isReveal && (question.correct || []).includes(idx);
                  const count = stats?.optionCounts?.[idx] ?? 0;
                  const total = Math.max(1, stats?.answeredCount || 0);
                  const pct = Math.round((count / total) * 100);

                  return (
                    <div
                      key={idx}
                      className={`relative overflow-hidden rounded-3xl p-6 xl:p-7 border transition-all ${
                        isReveal
                          ? isCorrect
                            ? 'bg-[var(--signal-correct-bg)] border-[var(--signal-correct)] shadow-lg'
                            : 'bg-[var(--bg-input)] border-[var(--border-hairline)] opacity-60'
                          : 'surface-panel'
                      }`}
                    >
                      {isReveal && (
                        <div
                          className="absolute inset-y-0 left-0 opacity-20 transition-[width] duration-500"
                          style={{
                            width: `${stats?.answeredCount ? pct : 0}%`,
                            backgroundColor: isCorrect ? '#34c77b' : '#939db2'
                          }}
                        />
                      )}

                      <div className="relative flex items-center justify-between gap-4">
                        <div className="flex items-center gap-4 min-w-0">
                          <span
                            className={`font-display text-lg xl:text-xl w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 ${
                              isCorrect
                                ? 'bg-[var(--signal-correct)] text-[var(--signal-correct-ink)]'
                                : 'bg-[var(--bg-elevated)] text-[var(--accent-amber)]'
                            }`}
                          >
                            {isCorrect ? (
                              <Check className="w-7 h-7 stroke-[2.5]" />
                            ) : (
                              LETTERS[idx] || idx + 1
                            )}
                          </span>
                          <span className="text-xl xl:text-2xl font-medium leading-snug">
                            {opt}
                          </span>
                        </div>

                        {isReveal && (
                          <div className="text-right shrink-0">
                            <div className="font-display text-xl xl:text-2xl">
                              {count}
                            </div>
                            <div className="text-xs text-[var(--ink-muted)]">
                              {stats?.answeredCount ? `${pct}%` : '0%'}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : phase === 'QUESTION' ? (
              <div className="surface-panel rounded-3xl p-7 text-center text-xl text-[var(--ink-muted)]">
                Введите ваш ответ в текстовое поле на экране смартфона
              </div>
            ) : (
              <div className="rounded-3xl bg-[var(--signal-correct-bg)] border border-[var(--signal-correct)] p-7 xl:p-8 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <div className="text-sm text-[var(--signal-correct)] font-medium">Правильный ответ</div>
                  <div className="font-display text-2xl xl:text-3xl mt-1">
                    {(question.correct || []).join('  /  ')}
                  </div>
                </div>
                <div className="px-5 py-3 rounded-2xl bg-[var(--bg-stage)] border border-[var(--signal-correct)]/40 text-right">
                  <div className="font-display text-2xl text-[var(--signal-correct)]">
                    {stats?.correctCount ?? 0} из {stats?.answeredCount ?? 0}
                  </div>
                  <div className="text-xs text-[var(--ink-muted)]">ответили верно</div>
                </div>
              </div>
            )}

            {/* Explanation banner during REVIEW */}
            {phase === 'REVIEW' && question.explanation && (
              <div className="rounded-3xl bg-[var(--accent-surface)] border border-[var(--accent-amber)]/45 px-7 py-5 text-lg xl:text-xl text-[var(--ink-primary)] leading-relaxed">
                <span className="text-[var(--accent-amber)] font-semibold mr-2">Пояснение:</span>
                {question.explanation}
              </div>
            )}
          </div>
        )}

        {/* ---- 4 & 5. LEADERBOARD & FINISHED PODIUM STAGE ---- */}
        {(phase === 'LEADERBOARD' || phase === 'FINISHED') && (
          <div className="space-y-8 animate-stage-in">
            <div className="text-center space-y-2">
              <h1 className="font-display text-3xl xl:text-4xl">
                {phase === 'FINISHED'
                  ? isTeamMode
                    ? 'Победители командного квиза'
                    : 'Итоговый подиум'
                  : isTeamMode
                    ? 'Рейтинг команд'
                    : 'Таблица лидеров'}
              </h1>
              <p className="text-base text-[var(--ink-muted)]">
                {isTeamMode
                  ? settings.teamScoring === 'sum'
                    ? 'Командный зачёт (сумма очков участников)'
                    : 'Командный зачёт (средний балл участников)'
                  : `После ${questionIndex + 1} из ${totalQuestions} вопросов`}
              </p>
            </div>

            {/* Grand TV Podium on FINISHED */}
            {phase === 'FINISHED' && top3.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-5 items-end max-w-4xl mx-auto pt-2">
                {podiumOrder.map((entry) => {
                  const isFirst = entry.rank === 1;
                  const isSecond = entry.rank === 2;
                  const heightClass = isFirst
                    ? 'md:min-h-[230px]'
                    : isSecond
                      ? 'md:min-h-[190px]'
                      : 'md:min-h-[165px]';
                  const cardStyle = isFirst
                    ? 'border-[var(--accent-amber)] bg-[var(--accent-surface)] shadow-2xl'
                    : isSecond
                      ? 'border-[#9fb0cc]/50 bg-[var(--podium-2-bg)]'
                      : 'border-[#c48358]/50 bg-[var(--podium-3-bg)]';

                  return (
                    <div
                      key={entry.id}
                      className={`rounded-3xl border-2 p-6 flex flex-col justify-between text-center ${heightClass} ${cardStyle}`}
                    >
                      <div className="flex flex-col items-center gap-1.5">
                        {isFirst && <Trophy className="w-9 h-9 text-[var(--accent-amber)]" />}
                        <span
                          className={`font-display text-2xl ${
                            isFirst ? 'text-[var(--accent-amber)]' : 'text-[var(--ink-muted)]'
                          }`}
                        >
                          #{entry.rank}
                        </span>
                      </div>

                      <div className="mt-4 space-y-1.5">
                        <div className="text-xl xl:text-2xl font-semibold leading-tight break-words">
                          {entry.name}
                        </div>
                        {isTeamMode && entry.members?.length > 0 && (
                          <div className="text-xs text-[var(--ink-muted)] line-clamp-2">
                            {entry.members.map((m) => m.name).join(', ')}
                          </div>
                        )}
                        <div className="font-display text-2xl xl:text-3xl text-[var(--accent-amber)] pt-1">
                          {entry.score}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Wide Standings Grid (up to top 10 on TV) */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5 max-w-6xl mx-auto w-full">
              {rankingList.slice(0, 10).map((entry) => (
                <div
                  key={entry.id}
                  className={`rounded-2xl px-6 py-4 border flex items-center justify-between gap-4 ${
                    entry.rank === 1
                      ? 'bg-[var(--accent-surface)] border-[var(--accent-amber)]/70'
                      : 'surface-panel'
                  }`}
                >
                  <div className="flex items-center gap-4 min-w-0">
                    <span
                      className={`font-display text-xl w-9 text-center shrink-0 ${
                        entry.rank === 1 ? 'text-[var(--accent-amber)]' : 'text-[var(--ink-muted)]'
                      }`}
                    >
                      {entry.rank}
                    </span>

                    {isTeamMode && (
                      <span
                        className="w-4 h-4 rounded-full shrink-0"
                        style={{ backgroundColor: entry.color }}
                      />
                    )}

                    <div className="min-w-0">
                      <div className="text-lg xl:text-xl font-semibold truncate">
                        {entry.name}
                      </div>
                      {isTeamMode && entry.members?.length > 0 && (
                        <div className="text-xs text-[var(--ink-muted)] truncate">
                          {entry.members.map((m) => m.name).join(', ')}
                        </div>
                      )}
                      {!isTeamMode && entry.teamName && (
                        <div className="text-xs text-[var(--ink-muted)] truncate">
                          {entry.teamName}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    <div className="font-display text-xl xl:text-2xl text-[var(--ink-primary)]">
                      {entry.score}
                    </div>
                    <div className="text-xs text-[var(--ink-muted)]">
                      верно: {entry.correctCount}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </main>

      <footer className="px-6 xl:px-10 py-3 text-xs text-[var(--ink-subtle)] flex items-center justify-between">
        <span>Квиз-студия</span>
        <span>Комната {code}</span>
      </footer>
    </div>
  );
}
