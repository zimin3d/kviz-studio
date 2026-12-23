import React, { useEffect, useState, useRef } from 'react';
import {
  Tv,
  Maximize2,
  Minimize2,
  Volume2,
  VolumeX,
  Users,
  Check,
  Trophy,
  Sparkles,
  AlertCircle,
  QrCode,
  Zap,
  Flame,
  ArrowUp,
  ArrowDown
} from 'lucide-react';
import { api } from '../lib/api.js';
import { getSocket } from '../lib/socket.js';
import { navigate } from '../App.jsx';
import { applyTheme, getSavedTheme } from '../lib/themes.js';
import { ThemeSelect } from '../components/ThemePicker.jsx';
import { CountdownBadge, CountdownProgressBar } from '../components/CountdownWidgets.jsx';
import {
  getSoundEnabled,
  setSoundEnabled,
  unlockAudio,
  playSound,
  setMusicMode
} from '../lib/sound.js';

const TV_CONFETTI = Array.from({ length: 36 }, (_, i) => ({
  id: i,
  left: `${(i * 29) % 100}%`,
  delay: `${(i % 9) * 0.16}s`,
  duration: `${2.8 + (i % 5) * 0.45}s`,
  color: ['#F2A93B', '#34C77B', '#4EA8DE', '#F472B6', '#B794F4', '#E07A5F'][i % 6]
}));

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const APP_VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '';

export default function ScreenPage() {
  const [codeInput, setCodeInput] = useState('');
  const [activeCode, setActiveCode] = useState('');
  const [screenState, setScreenState] = useState(null);
  const [qrData, setQrData] = useState(null);
  const [showCornerQr, setShowCornerQr] = useState(false);
  const [joinOrigin, setJoinOrigin] = useState(window.location.origin);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [soundEnabled, setSoundState] = useState(() => getSoundEnabled('screen'));
  const [autoFullscreenOnJoin, setAutoFullscreenOnJoin] = useState(false);
  const [controlsIdle, setControlsIdle] = useState(false);
  const [connected, setConnected] = useState(true);
  const [localTheme, setLocalTheme] = useState(getSavedTheme);
  const [reactions, setReactions] = useState([]);
  const [podiumStage, setPodiumStage] = useState(3);
  const [mediaBlocked, setMediaBlocked] = useState(false);

  const prevPhaseRef = useRef(null);
  const prevPlayerCountRef = useRef(0);
  const mediaElRef = useRef(null);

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

  // Track browser fullscreen changes & idle cursor hiding
  useEffect(() => {
    const onFsChange = () => {
      const fs = Boolean(document.fullscreenElement);
      setIsFullscreen(fs);
      if (!fs) setControlsIdle(false);
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  useEffect(() => {
    if (!isFullscreen) return;
    let timer = setTimeout(() => setControlsIdle(true), 3500);
    const wake = () => {
      setControlsIdle(false);
      clearTimeout(timer);
      timer = setTimeout(() => setControlsIdle(true), 3500);
    };
    window.addEventListener('mousemove', wake, { passive: true });
    window.addEventListener('pointerdown', wake, { passive: true });
    return () => {
      clearTimeout(timer);
      window.removeEventListener('mousemove', wake);
      window.removeEventListener('pointerdown', wake);
    };
  }, [isFullscreen]);

  // Socket subscriptions
  useEffect(() => {
    const socket = getSocket();

    const onState = (state) => {
      setScreenState(state);
    };

    const onClosed = () => {
      prevPhaseRef.current = null;
      setScreenState(null);
      setActiveCode('');
      setReactions([]);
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

    const onReaction = (item) => {
      if (!item?.emoji) return;
      const side = Math.random() < 0.5 ? 4 + Math.floor(Math.random() * 12) : 84 + Math.floor(Math.random() * 12);
      const entry = {
        ...item,
        leftPct: side
      };
      setReactions((prev) => [...prev.slice(-16), entry]);
      playSound('reaction', 'screen');
      setTimeout(() => {
        setReactions((prev) => prev.filter((r) => r.id !== entry.id));
      }, 2600);
    };

    socket.on('screen:state', onState);
    socket.on('screen:reaction', onReaction);
    socket.on('room:closed', onClosed);
    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);

    return () => {
      socket.off('screen:state', onState);
      socket.off('screen:reaction', onReaction);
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

  // Sound cues on player join in LOBBY
  useEffect(() => {
    const count = screenState?.leaderboard?.players?.length ?? 0;
    if (screenState?.phase === 'LOBBY' && count > prevPlayerCountRef.current) {
      playSound('join', 'screen');
    }
    prevPlayerCountRef.current = count;
  }, [screenState?.leaderboard?.players?.length, screenState?.phase]);

  // Sound cues on phase transitions & staggered podium fanfare
  useEffect(() => {
    if (!screenState) return;
    const prevKey = prevPhaseRef.current;
    const curKey = `${screenState.phase}:${screenState.questionIndex}`;
    prevPhaseRef.current = curKey;

    if (!prevKey || prevKey === curKey) return;

    if (screenState.phase === 'QUESTION') {
      setReactions([]);
      playSound('questionStart', 'screen');
    } else if (screenState.phase === 'REVIEW') {
      playSound('reveal', 'screen');
    } else if (screenState.phase === 'LEADERBOARD') {
      playSound('leaderboard', 'screen');
    } else if (screenState.phase === 'FINISHED') {
      setPodiumStage(0);
      const t0 = setTimeout(() => {
        setPodiumStage(1);
        playSound('podiumStep', 'screen');
      }, 260);
      const t1 = setTimeout(() => {
        setPodiumStage(2);
        playSound('podiumStep', 'screen');
      }, 1150);
      const t2 = setTimeout(() => {
        setPodiumStage(3);
        playSound('fanfare', 'screen');
      }, 2100);
      return () => {
        clearTimeout(t0);
        clearTimeout(t1);
        clearTimeout(t2);
      };
    }
  }, [screenState?.phase, screenState?.questionIndex]);

  // Ambient background music synced with host toggle & screen sound
  useEffect(() => {
    const musicOn = Boolean(screenState?.settings?.music) && soundEnabled;
    const hasMedia = Boolean(screenState?.question?.mediaUrl);
    if (!musicOn || hasMedia) {
      setMusicMode('off');
    } else if (screenState?.phase === 'LOBBY') {
      setMusicMode('lobby');
    } else if (screenState?.phase === 'QUESTION' && !screenState?.isPaused) {
      setMusicMode('thinking');
    } else {
      setMusicMode('off');
    }
    return () => setMusicMode('off');
  }, [
    screenState?.settings?.music,
    screenState?.phase,
    screenState?.isPaused,
    screenState?.question?.mediaUrl,
    soundEnabled
  ]);

  // Sync audio/video element playback with phase, pause, and browser autoplay policy
  useEffect(() => {
    const el = mediaElRef.current;
    if (!el || !screenState?.question?.mediaUrl) {
      setMediaBlocked(false);
      return;
    }
    if (screenState.phase === 'REVIEW' || screenState.isPaused) {
      el.pause();
      return;
    }
    if (screenState.phase === 'QUESTION') {
      el.muted = !soundEnabled;
      const p = el.play?.();
      if (p && typeof p.catch === 'function') {
        p.then(() => setMediaBlocked(false)).catch(() => setMediaBlocked(true));
      }
    }
  }, [
    screenState?.question?.id,
    screenState?.question?.mediaUrl,
    screenState?.phase,
    screenState?.isPaused,
    soundEnabled
  ]);

  function joinScreen(codeToJoin, fromUserSubmit = false) {
    prevPhaseRef.current = null;
    const clean = String(codeToJoin || codeInput).trim();
    if (!clean) {
      setError('Введите код комнаты');
      return;
    }
    if (fromUserSubmit) {
      unlockAudio();
      if (autoFullscreenOnJoin && !document.fullscreenElement) {
        document.documentElement.requestFullscreen?.().catch(() => {});
      }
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
      prevPlayerCountRef.current = res.state?.leaderboard?.players?.length ?? 0;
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

  function toggleSound(nextVal) {
    const next = typeof nextVal === 'boolean' ? nextVal : !soundEnabled;
    setSoundState(next);
    setSoundEnabled('screen', next);
    if (next) {
      playSound('questionStart', 'screen');
    }
  }

  // ---- CODE PROMPT VIEW ----
  if (!screenState) {
    return (
      <div className="app-shell safe-padded-y flex flex-col justify-between px-5 sm:px-8 max-w-2xl w-full mx-auto">
        <header className="flex flex-wrap items-center justify-between gap-3 w-full">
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
              className="text-sm text-[var(--ink-muted)] underline underline-offset-4 py-2 px-2 min-h-[40px]"
            >
              Вход игрока
            </button>
          </div>
        </header>

        <main className="my-auto py-8 animate-stage-in">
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
                joinScreen(codeInput, true);
              }}
              className="space-y-4"
            >
              <div className="flex flex-col sm:flex-row items-stretch gap-3">
                <input
                  type="text"
                  aria-label="Код комнаты для ТВ-экрана"
                  inputMode="numeric"
                  size={6}
                  maxLength={6}
                  value={codeInput}
                  onChange={(e) => setCodeInput(e.target.value.replace(/\D/g, ''))}
                  placeholder="4829"
                  className="input-field min-w-0 w-full sm:flex-1 rounded-2xl px-5 py-4 font-display tabular-nums text-2xl sm:text-3xl text-center tracking-[0.25em]"
                  autoFocus
                />
                <button
                  type="submit"
                  disabled={loading || codeInput.length < 4}
                  className="btn-tactile btn-primary shrink-0 rounded-2xl px-7 py-4 text-lg whitespace-nowrap disabled:opacity-45"
                >
                  {loading ? 'Подключаем…' : 'Показать'}
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-5 pt-1 text-sm text-[var(--ink-muted)]">
                <label className="inline-flex items-center gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={soundEnabled}
                    onChange={(e) => toggleSound(e.target.checked)}
                    className="w-4 h-4 accent-[var(--accent-amber)]"
                  />
                  <span>Звуковые эффекты (тиканье таймера, гонг, фанфары)</span>
                </label>

                <label className="inline-flex items-center gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoFullscreenOnJoin}
                    onChange={(e) => setAutoFullscreenOnJoin(e.target.checked)}
                    className="w-4 h-4 accent-[var(--accent-amber)]"
                  />
                  <span>Сразу на весь экран</span>
                </label>
              </div>
            </form>

            {error && (
              <div
                role="alert"
                className="flex items-center gap-2 text-sm text-[var(--signal-wrong)] bg-[var(--signal-wrong-bg)] border border-[var(--signal-wrong)]/30 rounded-xl px-4 py-3"
              >
                <AlertCircle className="w-5 h-5 shrink-0" />
                <span>{error}</span>
              </div>
            )}
          </div>
        </main>

        <footer className="text-center text-sm text-[var(--ink-subtle)]">
          Совет: звук и полный экран можно переключить в любой момент в правом верхнем углу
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

  const hostDisplay = (() => {
    try {
      return new URL(joinOrigin).host;
    } catch {
      return window.location.host;
    }
  })();

  const isTeamMode = settings.mode === 'team';
  const rankingList = isTeamMode ? leaderboard.teams : leaderboard.players;
  const top3 = phase === 'FINISHED' ? rankingList.slice(0, 3) : [];
  const restRanking = phase === 'FINISHED' ? rankingList.slice(top3.length, 10) : rankingList.slice(0, 10);
  const podiumGridCols =
    top3.length === 1
      ? 'grid-cols-1 max-w-md'
      : top3.length === 2
        ? 'grid-cols-1 md:grid-cols-2 max-w-3xl'
        : 'grid-cols-1 md:grid-cols-3 max-w-5xl';

  return (
    <div
      className={`min-h-[100dvh] flex flex-col justify-between select-none ${
        controlsIdle ? 'cursor-none' : ''
      }`}
    >
      {/* Top Broadcast Bar */}
      <header className="border-b border-[var(--border-hairline)] surface-header backdrop-blur relative z-20">
        <div className="max-w-[1600px] mx-auto px-6 xl:px-10 py-3.5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <span className="w-3 h-3 rounded-full bg-[var(--accent-amber)] shrink-0" />
            <span className="font-display text-lg xl:text-xl truncate">{quizTitle}</span>
            <span className="px-3.5 py-1 rounded-full bg-[var(--bg-panel)] border border-[var(--border-hairline)] text-sm xl:text-base text-[var(--ink-muted)] shrink-0">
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
            {/* Distance-legible join badge + mini QR toggle for latecomers (F10) */}
            {phase !== 'LOBBY' && (
              <div className="relative hidden md:flex items-center">
                <button
                  type="button"
                  onClick={() => setShowCornerQr((v) => !v)}
                  className="btn-tactile flex items-center gap-3 px-4 py-1.5 rounded-2xl bg-[var(--bg-panel)] border border-[var(--border-hairline)] text-base xl:text-lg"
                  title="Показать QR-код для опоздавших участников"
                >
                  <QrCode className="w-5 h-5 text-[var(--accent-amber)]" />
                  <span className="text-[var(--ink-muted)]">{hostDisplay}</span>
                  <span className="text-[var(--border-strong)]">·</span>
                  <span className="font-display tabular-nums text-lg xl:text-xl text-[var(--accent-amber)]">
                    {code}
                  </span>
                </button>

                {showCornerQr && qrData?.dataUrl && (
                  <div className="modal-card absolute right-0 top-full mt-3 surface-panel rounded-3xl p-4 shadow-2xl text-center space-y-2 z-40">
                    <div
                      style={{ backgroundColor: 'var(--qr-bg)' }}
                      className="p-2.5 rounded-2xl border border-[var(--border-hairline)]"
                    >
                      <img src={qrData.dataUrl} alt="QR-код комнаты" className="w-44 h-44 block" />
                    </div>
                    <div className="font-display tabular-nums text-xl text-[var(--accent-amber)]">
                      {code}
                    </div>
                  </div>
                )}
              </div>
            )}

            <div
              className={`flex items-center gap-2 transition-opacity duration-300 ${
                controlsIdle ? 'opacity-20' : 'opacity-100'
              }`}
            >
              <button
                type="button"
                onClick={() => toggleSound()}
                aria-label={soundEnabled ? 'Выключить звуковые сигналы' : 'Включить звуковые сигналы'}
                className={`btn-tactile rounded-xl px-3 py-2 border text-xs flex items-center gap-1.5 min-h-[38px] ${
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
                className="btn-tactile surface-panel rounded-xl p-2 min-h-[38px] min-w-[38px] flex items-center justify-center text-[var(--ink-muted)]"
                title="На весь экран"
              >
                {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
              </button>
            </div>
          </div>
        </div>

        {/* GPU-composited stage countdown progress bar */}
        <CountdownProgressBar
          remainingMs={screenState.remainingMs}
          timeLimitMs={screenState.timeLimitMs}
          isPaused={screenState.isPaused}
          phase={phase}
          serverTime={screenState.serverTime}
          heightClass="h-2"
        />

        {!connected && (
          <div role="alert" className="bg-[var(--signal-wrong-bg)] text-center text-sm py-1.5">
            Потеряна связь с сервером — восстанавливаем подключение…
          </div>
        )}
      </header>

      {/* Main Stage (compact vertical padding on <=800px screens so 768p laptops/TVs fit cleanly) */}
      <main className="flex-1 max-w-[1600px] w-full mx-auto px-6 xl:px-10 py-4 xl:py-7 flex flex-col justify-center">
        {/* ---- 1. LOBBY STAGE ---- */}
        {phase === 'LOBBY' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 xl:gap-8 items-stretch animate-stage-in">
            {/* Left QR & Join Instructions */}
            <div className="lg:col-span-5 surface-panel rounded-[2rem] p-6 xl:p-9 flex flex-col items-center justify-center text-center space-y-5">
              <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent-amber)] text-sm xl:text-base font-medium">
                <Sparkles className="w-4 h-4" />
                Сканируйте камерой смартфона
              </div>

              {/* Reserved QR container prevents CLS layout jump while fetching (F31, F5) */}
              <div
                style={{ backgroundColor: 'var(--qr-bg)' }}
                className="p-3.5 rounded-3xl border border-[var(--border-hairline)] shadow-md w-[248px] h-[248px] xl:w-[296px] xl:h-[296px] flex items-center justify-center"
              >
                {qrData?.dataUrl ? (
                  <img
                    src={qrData.dataUrl}
                    alt="QR-код для подключения"
                    className="w-full h-full object-contain block"
                  />
                ) : (
                  <QrCode className="w-16 h-16 text-[#12151c]/25 animate-pulse" />
                )}
              </div>

              <div className="space-y-1.5">
                <div className="text-base xl:text-lg text-[var(--ink-muted)]">
                  Или откройте{' '}
                  <span className="text-[var(--ink-primary)] font-semibold">{hostDisplay}</span> и введите код:
                </div>
                <div className="font-display tabular-nums text-5xl xl:text-6xl text-[var(--accent-amber)] tracking-[0.16em]">
                  {code}
                </div>
              </div>
            </div>

            {/* Right Live Participants / Teams Roster */}
            <div className="lg:col-span-7 surface-panel rounded-[2rem] p-6 xl:p-9 flex flex-col justify-between space-y-5">
              <div className="flex items-center justify-between gap-4 border-b border-[var(--border-hairline)] pb-4">
                <div>
                  <h2 className="font-display text-2xl xl:text-3xl">
                    {isTeamMode ? 'Команды в игре' : 'Участники в лобби'}
                  </h2>
                  <p className="text-base text-[var(--ink-muted)] mt-1">
                    {isTeamMode
                      ? 'Каждый заходит со своего телефона и выбирает или создаёт команду'
                      : 'Ждём всех участников перед стартом первого вопроса'}
                  </p>
                </div>
                <div className="px-5 py-2.5 rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-center shrink-0">
                  <div className="font-display tabular-nums text-2xl xl:text-3xl text-[var(--accent-amber)]">
                    {leaderboard.players.length}
                  </div>
                  <div className="text-xs xl:text-sm text-[var(--ink-muted)]">игроков</div>
                </div>
              </div>

              {leaderboard.players.length === 0 ? (
                <div className="my-auto py-10 text-center space-y-3 text-[var(--ink-muted)]">
                  <Users className="w-12 h-12 mx-auto opacity-40" />
                  <p className="text-xl">Пока никто не подключился — станьте первым!</p>
                </div>
              ) : isTeamMode ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 my-auto max-h-[48vh] overflow-y-auto pr-1">
                  {leaderboard.teams.map((team) => (
                    <div
                      key={team.id}
                      className="rounded-2xl bg-[var(--bg-input)] border border-[var(--border-hairline)] p-4 xl:p-5 space-y-2.5 animate-stage-in"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-3 min-w-0">
                          <span
                            className="w-4 h-4 rounded-full shrink-0"
                            style={{ backgroundColor: team.color }}
                          />
                          <span className="font-display text-lg truncate">{team.name}</span>
                        </div>
                        <span className="text-sm px-2.5 py-0.5 rounded-lg bg-[var(--bg-panel)] text-[var(--ink-muted)] shrink-0">
                          {team.memberCount} уч.
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {team.members.map((m) => (
                          <span
                            key={m.id}
                            className="text-sm xl:text-base px-3 py-1 rounded-xl bg-[var(--bg-panel)] border border-[var(--border-hairline)] text-[var(--ink-primary)]"
                          >
                            {m.name}
                          </span>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="flex flex-wrap gap-3 content-start my-auto max-h-[48vh] overflow-y-auto pr-1">
                  {leaderboard.players.map((p) => (
                    <div
                      key={p.id}
                      className="rounded-2xl bg-[var(--bg-input)] border border-[var(--border-hairline)] px-5 py-2.5 text-lg xl:text-xl font-medium flex items-center gap-2.5 animate-stage-in"
                    >
                      <span
                        className={`w-2.5 h-2.5 rounded-full ${
                          p.connected ? 'bg-[var(--signal-correct)]' : 'bg-[var(--ink-subtle)]'
                        }`}
                      />
                      <span>{p.name}</span>
                    </div>
                  ))}
                </div>
              )}

              <div className="text-sm xl:text-base text-[var(--ink-muted)] pt-1">
                {isTeamMode
                  ? `Подсчёт очков команды: ${
                      settings.teamScoring === 'sum' ? 'сумма баллов участников' : 'средний балл участников'
                    }`
                  : 'Индивидуальный зачёт'}
                {settings.speedBonus ? ' · Бонус до +50% за скорость ответа' : ''}
              </div>
            </div>
          </div>
        )}

        {/* ---- 2 & 3. QUESTION & REVIEW STAGE ---- */}
        {(phase === 'QUESTION' || phase === 'REVIEW') && question && (
          <div className="space-y-5 xl:space-y-6 animate-stage-in">
            {/* Top metrics strip */}
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3 flex-wrap">
                <span className="px-4 py-2 rounded-2xl surface-panel text-base xl:text-lg font-medium">
                  {question.type === 'single'
                    ? 'Один верный вариант'
                    : question.type === 'multiple'
                      ? 'Несколько верных вариантов'
                      : question.type === 'boolean'
                        ? 'Блиц: Правда или Ложь'
                        : question.type === 'order'
                          ? 'Расставьте по порядку'
                          : 'Текстовый ответ'}
                </span>
                <span className="px-4 py-2 rounded-2xl surface-panel font-display tabular-nums text-base xl:text-lg text-[var(--accent-amber)]">
                  {question.points * (Number(question.multiplier) === 2 ? 2 : 1)} баллов
                </span>
                {Number(question.multiplier) === 2 && (
                  <span className="px-3.5 py-2 rounded-2xl bg-[var(--accent-soft)] border border-[var(--accent-amber)] font-display text-sm xl:text-base text-[var(--accent-amber)]">
                    ×2 БОНУС
                  </span>
                )}
                {question.isWager && (
                  <span className="px-3.5 py-2 rounded-2xl bg-[var(--signal-wrong-bg)] border border-[var(--signal-wrong)]/60 font-display text-sm xl:text-base text-[var(--signal-wrong)]">
                    🎲 ВА-БАНК
                  </span>
                )}
              </div>

              <div className="flex items-center gap-4">
                <div className="px-5 py-2.5 rounded-2xl surface-panel flex items-center gap-3">
                  <Users className="w-5 h-5 text-[var(--ink-muted)]" />
                  <span className="text-base xl:text-lg text-[var(--ink-muted)]">Ответили:</span>
                  <span className="font-display tabular-nums text-xl xl:text-2xl text-[var(--ink-primary)]">
                    {stats?.answeredCount ?? 0} / {stats?.totalPlayers ?? 0}
                  </span>
                </div>

                <CountdownBadge
                  remainingMs={screenState.remainingMs}
                  isPaused={screenState.isPaused}
                  phase={phase}
                  serverTime={screenState.serverTime}
                  questionId={question.id}
                  size="tv"
                  soundSurface="screen"
                  fullTick={true}
                />
              </div>
            </div>

            {/* Question hero card */}
            <div
              className={`surface-panel rounded-[2rem] p-6 xl:p-9 ${
                question.imageUrl
                  ? 'grid grid-cols-1 lg:grid-cols-12 gap-6 xl:gap-8 items-center'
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
                    className="max-h-[30vh] xl:max-h-[34vh] w-auto object-contain rounded-xl"
                  />
                </div>
              )}

              {question.mediaUrl && (
                <div className="lg:col-span-12 pt-2 space-y-2">
                  {question.mediaType === 'video' ? (
                    <video
                      ref={mediaElRef}
                      key={question.id}
                      src={question.mediaUrl}
                      muted={!soundEnabled}
                      controls
                      className="max-h-[34vh] mx-auto rounded-2xl border border-[var(--border-hairline)] bg-black"
                    />
                  ) : (
                    <div className="rounded-2xl bg-[var(--bg-stage)] border border-[var(--border-hairline)] px-5 py-3 flex flex-wrap items-center justify-center gap-3">
                      <span className="text-sm font-medium text-[var(--accent-amber)] shrink-0">
                        🎵 Аудиовопрос
                      </span>
                      <audio
                        ref={mediaElRef}
                        key={question.id}
                        src={question.mediaUrl}
                        muted={!soundEnabled}
                        controls
                        className="w-full max-w-lg"
                      />
                    </div>
                  )}
                  {mediaBlocked && phase === 'QUESTION' && !screenState.isPaused && (
                    <div className="flex justify-center">
                      <button
                        type="button"
                        onClick={() => {
                          unlockAudio();
                          mediaElRef.current?.play?.().then(() => setMediaBlocked(false)).catch(() => {});
                        }}
                        className="btn-tactile btn-primary rounded-xl px-4 py-2 text-sm"
                      >
                        ▶ Нажмите, чтобы запустить воспроизведение медиа
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Options Grid (Single / Multiple / Boolean / Order) */}
            {question.type === 'order' ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 xl:gap-5">
                {(phase === 'REVIEW'
                  ? question.correct || question.options.map((_, i) => i)
                  : question.initialOrder || question.options.map((_, i) => i)
                ).map((optIdx, pos) => (
                  <div
                    key={`${optIdx}-${pos}`}
                    className={`rounded-3xl p-5 xl:p-6 border-2 flex items-center gap-4 ${
                      phase === 'REVIEW'
                        ? 'bg-[var(--signal-correct-bg)] border-[var(--signal-correct)]'
                        : 'surface-panel border-[var(--border-hairline)]'
                    }`}
                  >
                    <span
                      className={`font-display text-lg xl:text-xl w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${
                        phase === 'REVIEW'
                          ? 'bg-[var(--signal-correct)] text-[var(--signal-correct-ink)]'
                          : 'bg-[var(--bg-elevated)] text-[var(--accent-amber)]'
                      }`}
                    >
                      {phase === 'REVIEW' ? pos + 1 : '•'}
                    </span>
                    <span className="text-xl xl:text-2xl font-medium">
                      {question.options[optIdx]}
                    </span>
                  </div>
                ))}
              </div>
            ) : question.type !== 'text' ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 xl:gap-5">
                {question.options.map((opt, idx) => {
                  const isReveal = phase === 'REVIEW';
                  const isCorrect = isReveal && (question.correct || []).includes(idx);
                  const count = stats?.optionCounts?.[idx] ?? 0;
                  const total = Math.max(1, stats?.answeredCount || 0);
                  const pct = stats?.answeredCount ? Math.round((count / total) * 100) : 0;

                  return (
                    <div
                      key={idx}
                      style={{ animationDelay: `${idx * 40}ms` }}
                      className={`animate-stage-in relative overflow-hidden rounded-3xl p-5 xl:p-6 border-2 transition-[background-color,border-color] duration-200 ${
                        isReveal
                          ? isCorrect
                            ? 'bg-[var(--signal-correct-bg)] border-[var(--signal-correct)] shadow-lg'
                            : 'bg-[var(--bg-input)] border-[var(--border-hairline)]'
                          : 'surface-panel border-[var(--border-hairline)]'
                      }`}
                    >
                      {isReveal && (
                        <div
                          className="absolute inset-0 origin-left opacity-20 transition-transform duration-250 ease-[cubic-bezier(0.23,1,0.32,1)]"
                          style={{
                            transform: `scaleX(${pct / 100})`,
                            backgroundColor: isCorrect
                              ? 'var(--signal-correct)'
                              : 'var(--ink-muted)'
                          }}
                        />
                      )}

                      <div className="relative flex items-center justify-between gap-4">
                        <div className="flex items-center gap-4 min-w-0">
                          <span
                            className={`font-display text-lg xl:text-xl w-11 h-11 xl:w-12 xl:h-12 rounded-2xl flex items-center justify-center shrink-0 ${
                              isCorrect
                                ? 'bg-[var(--signal-correct)] text-[var(--signal-correct-ink)]'
                                : isReveal
                                  ? 'bg-[var(--bg-elevated)] text-[var(--ink-muted)]'
                                  : 'bg-[var(--bg-elevated)] text-[var(--accent-amber)]'
                            }`}
                          >
                            {isCorrect ? (
                              <Check className="w-7 h-7 stroke-[2.5]" />
                            ) : (
                              LETTERS[idx] || idx + 1
                            )}
                          </span>
                          <span
                            className={`text-xl xl:text-2xl font-medium leading-snug ${
                              isReveal && !isCorrect
                                ? 'text-[var(--ink-muted)]'
                                : 'text-[var(--ink-primary)]'
                            }`}
                          >
                            {opt}
                          </span>
                        </div>

                        {isReveal && (
                          <div className="text-right shrink-0 tabular-nums">
                            <div className="font-display text-xl xl:text-2xl">{count}</div>
                            <div className="text-sm xl:text-base text-[var(--ink-muted)]">
                              {pct}%
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : phase === 'QUESTION' ? (
              <div className="surface-panel rounded-3xl p-6 text-center text-xl xl:text-2xl text-[var(--ink-muted)]">
                Введите ваш ответ в текстовое поле на экране смартфона
              </div>
            ) : (
              <div className="rounded-3xl bg-[var(--signal-correct-bg)] border-2 border-[var(--signal-correct)] p-6 xl:p-8 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <div className="text-base text-[var(--signal-correct)] font-semibold">
                    Правильный ответ
                  </div>
                  <div className="font-display text-2xl xl:text-3xl mt-1">
                    {(question.correct || []).join('  /  ')}
                  </div>
                </div>
                <div className="px-5 py-3 rounded-2xl bg-[var(--bg-stage)] border border-[var(--signal-correct)]/40 text-right tabular-nums">
                  <div className="font-display text-2xl text-[var(--signal-correct)]">
                    {stats?.correctCount ?? 0} из {stats?.answeredCount ?? 0}
                  </div>
                  <div className="text-sm text-[var(--ink-muted)]">ответили верно</div>
                </div>
              </div>
            )}

            {/* Fastest correct player callout during REVIEW */}
            {phase === 'REVIEW' && stats?.fastestCorrect && (
              <div className="rounded-3xl bg-[var(--signal-correct-bg)] border border-[var(--signal-correct)]/45 px-6 py-3.5 text-lg xl:text-xl text-[var(--signal-correct)] flex items-center justify-center gap-3">
                <Zap className="w-6 h-6 shrink-0" />
                <span>
                  Быстрее всех ответил(а): <strong>{stats.fastestCorrect.playerName}</strong>
                  {stats.fastestCorrect.teamName ? ` (${stats.fastestCorrect.teamName})` : ''} —{' '}
                  <span className="font-display tabular-nums">
                    {(stats.fastestCorrect.elapsedMs / 1000).toFixed(1)} с
                  </span>
                </span>
              </div>
            )}

            {/* Explanation banner during REVIEW */}
            {phase === 'REVIEW' && question.explanation && (
              <div className="rounded-3xl bg-[var(--accent-surface)] border border-[var(--accent-amber)]/50 px-6 py-4 text-lg xl:text-xl text-[var(--ink-primary)] leading-relaxed">
                <span className="text-[var(--accent-amber)] font-semibold mr-2">Пояснение:</span>
                {question.explanation}
              </div>
            )}
          </div>
        )}

        {/* ---- 4 & 5. LEADERBOARD & FINISHED PODIUM STAGE ---- */}
        {(phase === 'LEADERBOARD' || phase === 'FINISHED') && (
          <div className="space-y-6 xl:space-y-7 animate-stage-in">
            <div className="text-center space-y-1.5">
              <h1 className="font-display text-3xl xl:text-4xl">
                {phase === 'FINISHED'
                  ? isTeamMode
                    ? 'Победители командного квиза'
                    : 'Итоговый подиум'
                  : isTeamMode
                    ? 'Рейтинг команд'
                    : 'Таблица лидеров'}
              </h1>
              <p className="text-base xl:text-lg text-[var(--ink-muted)]">
                {isTeamMode
                  ? settings.teamScoring === 'sum'
                    ? 'Командный зачёт (сумма очков участников)'
                    : 'Командный зачёт (средний балл участников)'
                  : `После ${questionIndex + 1} из ${totalQuestions} вопросов`}
              </p>
            </div>

            {/* Grand TV Podium on FINISHED — staged #3 -> #2 -> #1 reveal + confetti */}
            {phase === 'FINISHED' && top3.length > 0 && (
              <div className="relative">
                {podiumStage >= 3 && (
                  <div className="confetti-layer-tv" aria-hidden="true">
                    {TV_CONFETTI.map((c) => (
                      <span
                        key={c.id}
                        className="confetti-piece"
                        style={{
                          left: c.left,
                          backgroundColor: c.color,
                          animationDelay: c.delay,
                          animationDuration: c.duration
                        }}
                      />
                    ))}
                  </div>
                )}
                <div className={`grid ${podiumGridCols} gap-5 items-end mx-auto w-full pt-1 relative z-10`}>
                  {top3.map((entry) => {
                    const isFirst = entry.rank === 1;
                    const isSecond = entry.rank === 2;
                    const minStage = isFirst ? 3 : isSecond ? 2 : 1;
                    const visible = podiumStage >= minStage;
                    const orderClass =
                      top3.length >= 3
                        ? isFirst
                          ? 'md:order-2'
                          : isSecond
                            ? 'md:order-1'
                            : 'md:order-3'
                        : '';
                    const heightClass = isFirst
                      ? 'md:min-h-[224px]'
                      : isSecond
                        ? 'md:min-h-[186px]'
                        : 'md:min-h-[164px]';

                    return (
                      <div
                        key={entry.id}
                        style={{
                          borderColor: isFirst
                            ? 'var(--accent-amber)'
                            : isSecond
                              ? 'var(--podium-2-border)'
                              : 'var(--podium-3-border)',
                          backgroundColor: isFirst
                            ? 'var(--accent-surface)'
                            : isSecond
                              ? 'var(--podium-2-bg)'
                              : 'var(--podium-3-bg)'
                        }}
                        className={`${orderClass} rounded-3xl border-2 p-6 flex flex-col justify-between text-center shadow-xl transition-all duration-700 motion-reduce:transition-none motion-reduce:transform-none ${heightClass} ${
                          visible ? 'opacity-100 translate-y-0 scale-100' : 'opacity-0 translate-y-10 scale-95'
                        }`}
                      >
                        <div className="flex flex-col items-center gap-1.5">
                          {isFirst && <Trophy className="w-9 h-9 text-[var(--accent-amber)]" />}
                          <span
                            className={`font-display tabular-nums text-2xl ${
                              isFirst ? 'text-[var(--accent-amber)]' : 'text-[var(--ink-muted)]'
                            }`}
                          >
                            #{entry.rank}
                          </span>
                        </div>

                        <div className="mt-3 space-y-1.5">
                          <div className="text-xl xl:text-2xl font-semibold leading-tight break-words">
                            {entry.name}
                          </div>
                          {isTeamMode && entry.members?.length > 0 && (
                            <div className="text-sm xl:text-base text-[var(--ink-muted)] line-clamp-2">
                              {entry.members.map((m) => m.name).join(', ')}
                            </div>
                          )}
                          <div className="font-display tabular-nums text-2xl xl:text-3xl text-[var(--accent-amber)] pt-1">
                            {entry.score}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Wide Standings Grid (starts from #4 on FINISHED so top-3 aren't duplicated) */}
            {restRanking.length > 0 && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5 max-w-6xl mx-auto w-full">
                {restRanking.map((entry) => (
                  <div
                    key={entry.id}
                    className={`rounded-2xl px-6 py-3.5 border flex items-center justify-between gap-4 ${
                      entry.rank === 1
                        ? 'bg-[var(--accent-surface)] border-[var(--accent-amber)]'
                        : 'surface-panel'
                    }`}
                  >
                    <div className="flex items-center gap-4 min-w-0">
                      <span
                        className={`font-display tabular-nums text-xl w-9 text-center shrink-0 ${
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
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-lg xl:text-xl font-semibold truncate">
                            {entry.name}
                          </span>
                          {phase !== 'FINISHED' && entry.rankDelta > 0 && (
                            <span className="inline-flex items-center gap-0.5 text-xs font-semibold px-2 py-0.5 rounded-full bg-[var(--signal-correct-bg)] text-[var(--signal-correct)] tabular-nums">
                              <ArrowUp className="w-3.5 h-3.5" />+{entry.rankDelta}
                            </span>
                          )}
                          {phase !== 'FINISHED' && entry.rankDelta < 0 && (
                            <span className="inline-flex items-center gap-0.5 text-xs font-semibold px-2 py-0.5 rounded-full bg-[var(--signal-wrong-bg)] text-[var(--signal-wrong)] tabular-nums">
                              <ArrowDown className="w-3.5 h-3.5" />{entry.rankDelta}
                            </span>
                          )}
                          {entry.streak >= 2 && (
                            <span className="inline-flex items-center gap-0.5 text-xs font-semibold px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent-amber)] tabular-nums">
                              <Flame className="w-3.5 h-3.5" />{entry.streak}
                            </span>
                          )}
                        </div>
                        {isTeamMode && entry.members?.length > 0 && (
                          <div className="text-sm text-[var(--ink-muted)] truncate">
                            {entry.members.map((m) => m.name).join(', ')}
                          </div>
                        )}
                        {!isTeamMode && entry.teamName && (
                          <div className="text-sm text-[var(--ink-muted)] truncate">
                            {entry.teamName}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="text-right shrink-0 tabular-nums">
                      <div className="font-display text-xl xl:text-2xl text-[var(--ink-primary)]">
                        {entry.score}
                      </div>
                      <div className="text-sm text-[var(--ink-muted)]">
                        верно: {entry.correctCount}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </main>

      {/* Floating Live Emoji Reactions Layer (edge lanes, hidden during QUESTION) */}
      {phase !== 'QUESTION' && reactions.length > 0 && (
        <div
          className="fixed inset-x-0 bottom-14 pointer-events-none z-40 overflow-hidden h-96"
          aria-hidden="true"
        >
          {reactions.map((r) => (
            <div
              key={r.id}
              style={{ left: `${r.leftPct}%` }}
              className="animate-reaction-rise absolute bottom-0 flex flex-col items-center gap-1"
            >
              <span className="text-4xl xl:text-5xl drop-shadow-lg">{r.emoji}</span>
              <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-black/60 text-white whitespace-nowrap">
                {r.playerName}
              </span>
            </div>
          ))}
        </div>
      )}

      <footer className="px-6 xl:px-10 py-2.5 text-xs text-[var(--ink-subtle)]/75 flex items-center justify-between tabular-nums">
        <span>Квиз-студия {APP_VERSION}</span>
        <span>
          {hostDisplay} · Комната {code}
        </span>
      </footer>
    </div>
  );
}
