import React, { useEffect, useState, useRef } from 'react';
import {
  Check,
  X,
  Clock,
  Users,
  Plus,
  LogOut,
  Pause,
  Send,
  Sparkles,
  AlertCircle,
  Volume2,
  VolumeX,
  Zap,
  ChevronUp,
  ChevronDown,
  Dices,
  Flame
} from 'lucide-react';
import { api } from '../lib/api.js';
import { getSocket } from '../lib/socket.js';
import { navigate } from '../App.jsx';
import LeaderboardView from '../components/LeaderboardView.jsx';
import ConfirmDialog from '../components/ConfirmDialog.jsx';
import { CountdownBadge, CountdownProgressBar } from '../components/CountdownWidgets.jsx';
import { applyTheme, getSavedTheme } from '../lib/themes.js';
import { getSoundEnabled, setSoundEnabled, playSound } from '../lib/sound.js';

const SESSION_KEY = 'kviz_player_session';
const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const REACTIONS = ['🔥', '👏', '😂', '🤯', '🎉', '❤️'];
const FUN_TEAM_NAMES = [
  'Ночные Совы',
  'Турбо-Еноты',
  'Квантовые Лисы',
  'Космические Коты',
  'Молния Ума',
  'Секретный Ингредиент',
  'Пингвины в Деле',
  'Команда Мечты',
  'Эйнштейны на Выезде',
  'Бобры Доброты',
  'Пятый Элемент',
  'Атомные Белки'
];
const APP_VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '';

function loadSession() {
  try {
    return JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
  } catch {
    return null;
  }
}

function saveSession(data) {
  localStorage.setItem(SESSION_KEY, JSON.stringify(data));
}

function clearSession() {
  localStorage.removeItem(SESSION_KEY);
}

function sameMultiArray(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b)) return false;
  const s1 = [...new Set(a.map(Number))].sort((x, y) => x - y);
  const s2 = [...new Set(b.map(Number))].sort((x, y) => x - y);
  return s1.length === s2.length && s1.every((v, i) => v === s2[i]);
}

export default function PlayerPage() {
  const [step, setStep] = useState('code'); // 'code' | 'profile' | 'game'
  const [roomCode, setRoomCode] = useState('');
  const [roomInfo, setRoomInfo] = useState(null);
  const [hasRoomQuery, setHasRoomQuery] = useState(false);
  const [name, setName] = useState('');
  const [selectedTeamId, setSelectedTeamId] = useState('');
  const [creatingTeam, setCreatingTeam] = useState(false);
  const [newTeamName, setNewTeamName] = useState('');

  const [gameState, setGameState] = useState(null);
  const [playerId, setPlayerId] = useState(null);
  const [error, setError] = useState('');
  const [answerError, setAnswerError] = useState('');
  const [loading, setLoading] = useState(false);
  const [connected, setConnected] = useState(true);
  const [confirmLeaveOpen, setConfirmLeaveOpen] = useState(false);
  const [soundOn, setSoundOn] = useState(() => getSoundEnabled('player'));

  // Answer drafts & optimistic feedback per question
  const [optimisticSingle, setOptimisticSingle] = useState(null);
  const [sendingAnswer, setSendingAnswer] = useState(false);
  const [multiDraft, setMultiDraft] = useState([]);
  const [orderDraft, setOrderDraft] = useState([]);
  const [wagerDraft, setWagerDraft] = useState(100);
  const [textDraft, setTextDraft] = useState('');
  const [lastReactionSent, setLastReactionSent] = useState('');

  const lastQuestionIdRef = useRef(null);
  const prevPhaseKeyRef = useRef(null);

  // Apply synchronized room theme (falls back to local saved theme outside room)
  useEffect(() => {
    const activeTheme = gameState?.settings?.theme || roomInfo?.theme || getSavedTheme();
    applyTheme(activeTheme, false);
  }, [gameState?.settings?.theme, roomInfo?.theme]);

  // Sync draft state when question changes
  useEffect(() => {
    const q = gameState?.question;
    const qId = q?.id || null;
    if (qId !== lastQuestionIdRef.current) {
      lastQuestionIdRef.current = qId;
      setOptimisticSingle(null);
      setSendingAnswer(false);
      setAnswerError('');
      if (q?.type === 'multiple') {
        setMultiDraft(Array.isArray(gameState?.myAnswer?.value) ? gameState.myAnswer.value : []);
      } else if (q?.type === 'order') {
        setOrderDraft(
          Array.isArray(gameState?.myAnswer?.value)
            ? gameState.myAnswer.value
            : Array.isArray(q.initialOrder)
              ? [...q.initialOrder]
              : (q.options || []).map((_, i) => i)
        );
      } else if (q?.type === 'text') {
        setTextDraft(typeof gameState?.myAnswer?.value === 'string' ? gameState.myAnswer.value : '');
      }
      if (q?.isWager) {
        const currentScore = gameState?.me?.score || 0;
        const maxStake = Math.max(Number(q.points) || 100, currentScore);
        const saved = gameState?.myAnswer?.wager;
        setWagerDraft(saved != null ? saved : Math.min(maxStake, Math.max(50, Math.round(maxStake / 2))));
      }
    }
  }, [gameState?.question?.id, gameState?.question?.type, gameState?.myAnswer?.value]);

  // Clear optimistic single once server confirms it
  useEffect(() => {
    if (optimisticSingle !== null && gameState?.myAnswer?.value === optimisticSingle) {
      setOptimisticSingle(null);
    }
  }, [gameState?.myAnswer?.value, optimisticSingle]);

  // Phase transition sound cues on smartphone
  useEffect(() => {
    if (!gameState) return;
    const curKey = `${gameState.phase}:${gameState.questionIndex}`;
    const prevKey = prevPhaseKeyRef.current;
    prevPhaseKeyRef.current = curKey;
    if (!prevKey || prevKey === curKey) return;

    if (gameState.phase === 'QUESTION') {
      playSound('questionStart', 'player');
    } else if (gameState.phase === 'REVIEW') {
      if (gameState.myAnswer) {
        playSound(gameState.myAnswer.isCorrect ? 'correct' : 'wrong', 'player');
      } else {
        playSound('reveal', 'player');
      }
    } else if (gameState.phase === 'FINISHED') {
      playSound('fanfare', 'player');
    }
  }, [gameState?.phase, gameState?.questionIndex]);

  // Live refresh of teams list while player is filling out profile in team mode (F8)
  useEffect(() => {
    if (step !== 'profile' || roomInfo?.mode !== 'team' || !roomCode) return;
    const timer = setInterval(() => {
      api
        .getRoomInfo(roomCode)
        .then((fresh) => {
          setRoomInfo(fresh);
          if (fresh.teams.length > 0 && !newTeamName.trim() && !selectedTeamId) {
            setCreatingTeam(false);
          }
        })
        .catch(() => {});
    }, 3000);
    return () => clearInterval(timer);
  }, [step, roomInfo?.mode, roomCode, newTeamName, selectedTeamId]);

  // Initial URL room param & reconnect check
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const urlRoom = (params.get('room') || '').trim();
    if (urlRoom) setHasRoomQuery(true);
    const saved = loadSession();

    if (saved?.code && saved?.playerId && saved?.secretToken && (!urlRoom || urlRoom === saved.code)) {
      const socket = getSocket();
      setLoading(true);
      socket.emit(
        'player:join',
        {
          code: saved.code,
          playerId: saved.playerId,
          secretToken: saved.secretToken,
          name: saved.name
        },
        (res) => {
          setLoading(false);
          if (res?.ok) {
            setRoomCode(saved.code);
            setPlayerId(res.playerId);
            setGameState(res.state);
            setStep('game');
          } else {
            clearSession();
            if (urlRoom) {
              setRoomCode(urlRoom);
              lookupRoom(urlRoom);
            }
          }
        }
      );
    } else if (urlRoom) {
      setRoomCode(urlRoom);
      lookupRoom(urlRoom);
    }
  }, []);

  // Socket listeners
  useEffect(() => {
    const socket = getSocket();

    const onState = (state) => {
      setGameState(state);
      setStep('game');
    };

    const onKicked = () => {
      clearSession();
      setGameState(null);
      setPlayerId(null);
      setStep('code');
      setError('Ведущий удалил вас из комнаты');
    };

    const onClosed = () => {
      clearSession();
      setGameState(null);
      setPlayerId(null);
      setStep('code');
      setError('Комната была закрыта ведущим');
    };

    const onConnect = () => {
      setConnected(true);
      const saved = loadSession();
      if (saved?.code && saved?.playerId && saved?.secretToken) {
        socket.emit(
          'player:join',
          {
            code: saved.code,
            playerId: saved.playerId,
            secretToken: saved.secretToken,
            name: saved.name
          },
          (res) => {
            if (res?.ok) {
              setGameState(res.state);
              setStep('game');
            }
          }
        );
      }
    };

    const onDisconnect = () => setConnected(false);

    socket.on('player:state', onState);
    socket.on('player:kicked', onKicked);
    socket.on('room:closed', onClosed);
    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);

    return () => {
      socket.off('player:state', onState);
      socket.off('player:kicked', onKicked);
      socket.off('room:closed', onClosed);
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
    };
  }, []);

  async function lookupRoom(codeToCheck) {
    const clean = String(codeToCheck || roomCode).trim();
    if (!clean) {
      setError('Введите код комнаты');
      return;
    }
    setError('');
    setLoading(true);
    try {
      const info = await api.getRoomInfo(clean);
      setRoomInfo(info);
      setRoomCode(info.code);
      setCreatingTeam(info.mode === 'team' && info.teams.length === 0);
      setStep('profile');
    } catch (err) {
      setError(err.message || 'Комната не найдена');
    } finally {
      setLoading(false);
    }
  }

  function handleJoinGame(e) {
    e.preventDefault();
    setError('');
    if (!name.trim()) {
      setError('Введите ваше имя');
      return;
    }
    if (roomInfo?.mode === 'team' && !selectedTeamId && !newTeamName.trim()) {
      setError('Выберите команду или создайте новую');
      return;
    }

    setLoading(true);
    const socket = getSocket();
    socket.emit(
      'player:join',
      {
        code: roomCode,
        name: name.trim(),
        teamId: creatingTeam ? null : selectedTeamId || null,
        newTeamName: creatingTeam ? newTeamName.trim() : ''
      },
      (res) => {
        setLoading(false);
        if (!res?.ok) {
          setError(res?.error || 'Не удалось подключиться');
          return;
        }
        setPlayerId(res.playerId);
        setGameState(res.state);
        saveSession({
          code: roomCode,
          playerId: res.playerId,
          secretToken: res.secretToken,
          name: name.trim()
        });
        playSound('join', 'player');
        setStep('game');
      }
    );
  }

  function confirmLeaveRoom() {
    setConfirmLeaveOpen(false);
    const socket = getSocket();
    socket.emit('player:leave', {});
    clearSession();
    setGameState(null);
    setPlayerId(null);
    setRoomInfo(null);
    setHasRoomQuery(false);
    setStep('code');
    window.history.replaceState({}, '', '/');
  }

  function sendAnswer(value, wagerOverride = undefined) {
    if (!gameState || gameState.phase !== 'QUESTION' || gameState.isPaused) return;
    setAnswerError('');
    setSendingAnswer(true);
    if (gameState.question?.type === 'single' || gameState.question?.type === 'boolean') {
      setOptimisticSingle(value);
    }
    playSound('lockIn', 'player');

    const socket = getSocket();
    let settled = false;
    const timeoutId = setTimeout(() => {
      if (settled) return;
      settled = true;
      setSendingAnswer(false);
      setOptimisticSingle(null);
      setAnswerError('Нет ответа от сервера — проверьте интернет и нажмите ещё раз');
    }, 3500);

    const effectiveWager = wagerOverride !== undefined ? wagerOverride : wagerDraft;
    const payload = {
      code: gameState.code,
      playerId,
      value,
      ...(gameState.question?.isWager ? { wager: effectiveWager } : {})
    };
    socket.emit('player:answer', payload, (res) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      setSendingAnswer(false);
      if (!res?.ok) {
        setOptimisticSingle(null);
        setAnswerError(res?.error || 'Не удалось отправить ответ');
      }
    });
  }

  function sendReaction(emoji) {
    const socket = getSocket();
    socket.emit('player:reaction', { emoji }, (res) => {
      if (res?.ok) {
        setLastReactionSent(emoji);
        playSound('reaction', 'player');
        setTimeout(() => setLastReactionSent(''), 650);
      }
    });
  }

  function moveOrderItem(pos, dir) {
    const target = pos + dir;
    if (target < 0 || target >= orderDraft.length) return;
    setOrderDraft((prev) => {
      const next = [...prev];
      [next[pos], next[target]] = [next[target], next[pos]];
      return next;
    });
  }

  function pickRandomTeamName() {
    const pick = FUN_TEAM_NAMES[Math.floor(Math.random() * FUN_TEAM_NAMES.length)];
    setNewTeamName(pick);
  }

  function toggleMultiOption(idx) {
    setAnswerError('');
    setMultiDraft((prev) =>
      prev.includes(idx) ? prev.filter((i) => i !== idx) : [...prev, idx]
    );
  }

  function togglePlayerSound() {
    const next = !soundOn;
    setSoundOn(next);
    setSoundEnabled('player', next);
    if (next) playSound('lockIn', 'player');
  }

  // ---- STEP 1 & 2: JOIN FLOW ----
  if (step !== 'game' || !gameState) {
    return (
      <div className="app-shell safe-padded-y flex flex-col justify-between px-5 max-w-md w-full mx-auto">
        <header className="flex items-center justify-between w-full">
          <div className="flex items-center gap-2.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[var(--accent-amber)]" />
            <span className="font-display text-sm tracking-tight">Квиз-студия</span>
          </div>
          <button
            type="button"
            onClick={togglePlayerSound}
            aria-label={soundOn ? 'Выключить звук' : 'Включить звук'}
            className="btn-tactile surface-panel rounded-xl w-10 h-10 flex items-center justify-center text-[var(--ink-muted)]"
          >
            {soundOn ? <Volume2 className="w-4 h-4 text-[var(--accent-amber)]" /> : <VolumeX className="w-4 h-4" />}
          </button>
        </header>

        <main className="my-auto py-6 animate-stage-in">
          {step === 'code' ? (
            <div className="space-y-6">
              <div>
                <h1 className="font-display text-2xl sm:text-3xl leading-snug">
                  Подключиться к игре
                </h1>
                <p className="text-sm text-[var(--ink-muted)] mt-2">
                  Введите код комнаты с экрана или перейдите по QR-ссылке ведущего.
                </p>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  lookupRoom(roomCode);
                }}
                className="space-y-4"
              >
                <div>
                  <label htmlFor="player-room-code" className="block text-xs text-[var(--ink-muted)] mb-2">
                    Код комнаты
                  </label>
                  <input
                    id="player-room-code"
                    type="text"
                    inputMode="numeric"
                    size={6}
                    autoComplete="off"
                    autoCorrect="off"
                    enterKeyHint="go"
                    maxLength={6}
                    value={roomCode}
                    onChange={(e) => setRoomCode(e.target.value.replace(/\D/g, ''))}
                    placeholder="4829"
                    className="input-field min-w-0 w-full rounded-2xl px-4 py-4 font-display tabular-nums text-2xl text-center tracking-[0.25em]"
                  />
                </div>

                {error && (
                  <div
                    role="alert"
                    className="flex items-center gap-2 text-sm text-[var(--signal-wrong)] bg-[var(--signal-wrong-bg)] border border-[var(--signal-wrong)]/30 rounded-xl px-3.5 py-2.5"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{error}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={loading || roomCode.length < 4}
                  className="btn-tactile btn-primary w-full rounded-2xl py-4 text-base disabled:opacity-45"
                >
                  {loading ? 'Проверяем…' : 'Продолжить'}
                </button>
              </form>
            </div>
          ) : (
            <div className="space-y-6">
              <div>
                <button
                  type="button"
                  onClick={() => {
                    setStep('code');
                    setError('');
                  }}
                  className="text-xs text-[var(--ink-muted)] py-1.5 mb-2 inline-block min-h-[36px]"
                >
                  ← Другой код ({roomInfo?.code})
                </button>
                <h1 className="font-display text-xl sm:text-2xl leading-snug">
                  {roomInfo?.quizTitle}
                </h1>
                <p className="text-sm text-[var(--ink-muted)] mt-1.5">
                  {roomInfo?.mode === 'team'
                    ? 'Командная игра — укажите имя и выберите команду (список обновляется автоматически).'
                    : 'Индивидуальная игра — представьтесь, чтобы войти в лобби.'}
                </p>
              </div>

              <form onSubmit={handleJoinGame} className="space-y-5">
                <div>
                  <label htmlFor="player-name-input" className="block text-xs text-[var(--ink-muted)] mb-2">
                    Ваше имя
                  </label>
                  <input
                    id="player-name-input"
                    type="text"
                    maxLength={32}
                    enterKeyHint={roomInfo?.mode === 'team' ? 'next' : 'go'}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Например, Алексей"
                    className="input-field w-full rounded-2xl px-4 py-3.5"
                    autoFocus
                  />
                </div>

                {roomInfo?.mode === 'team' && (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs text-[var(--ink-muted)]">Команда</span>
                      {roomInfo.teams.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setCreatingTeam((v) => !v);
                            setSelectedTeamId('');
                          }}
                          className="text-xs text-[var(--accent-amber)] font-medium py-1 px-2 min-h-[36px] flex items-center gap-1"
                        >
                          {creatingTeam ? 'Выбрать существующую' : '+ Создать новую'}
                        </button>
                      )}
                    </div>

                    {!creatingTeam && roomInfo.teams.length > 0 ? (
                      <div className="grid grid-cols-1 gap-2 max-h-56 overflow-y-auto pr-0.5">
                        {roomInfo.teams.map((t) => {
                          const active = selectedTeamId === t.id;
                          return (
                            <button
                              key={t.id}
                              type="button"
                              onClick={() => setSelectedTeamId(t.id)}
                              className={`btn-tactile flex items-center justify-between rounded-2xl px-4 py-3.5 border text-left min-h-[52px] ${
                                active
                                  ? 'bg-[var(--accent-surface)] border-[var(--accent-amber)]'
                                  : 'surface-panel'
                              }`}
                            >
                              <div className="flex items-center gap-3 min-w-0">
                                <span
                                  className="w-3 h-3 rounded-full shrink-0"
                                  style={{ backgroundColor: t.color }}
                                />
                                <span className="font-medium truncate">{t.name}</span>
                              </div>
                              <span className="text-xs text-[var(--ink-muted)] shrink-0">
                                {t.memberCount} уч.
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          aria-label="Название новой команды"
                          maxLength={32}
                          enterKeyHint="go"
                          value={newTeamName}
                          onChange={(e) => setNewTeamName(e.target.value)}
                          placeholder="Название новой команды"
                          className="input-field flex-1 min-w-0 rounded-2xl px-4 py-3.5"
                        />
                        <button
                          type="button"
                          onClick={pickRandomTeamName}
                          title="Придумать случайное название команды"
                          aria-label="Случайное название команды"
                          className="btn-tactile btn-secondary rounded-2xl px-3.5 py-3.5 shrink-0 flex items-center justify-center"
                        >
                          <Dices className="w-5 h-5 text-[var(--accent-amber)]" />
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {error && (
                  <div
                    role="alert"
                    className="flex items-center gap-2 text-sm text-[var(--signal-wrong)] bg-[var(--signal-wrong-bg)] border border-[var(--signal-wrong)]/30 rounded-xl px-3.5 py-2.5"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{error}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={loading}
                  className="btn-tactile btn-primary w-full rounded-2xl py-4 text-base disabled:opacity-45"
                >
                  {loading ? 'Входим…' : 'Войти в игру'}
                </button>
              </form>
            </div>
          )}
        </main>

        <footer className="space-y-2 text-center">
          {!hasRoomQuery && step === 'code' && (
            <div className="flex items-center justify-center gap-4">
              <button
                type="button"
                onClick={() => navigate('/screen')}
                className="text-xs text-[var(--ink-muted)] underline underline-offset-4 px-3 py-2 min-h-[40px]"
              >
                Экран для ТВ
              </button>
              <button
                type="button"
                onClick={() => navigate('/host')}
                className="text-xs text-[var(--ink-muted)] underline underline-offset-4 px-3 py-2 min-h-[40px]"
              >
                Панель ведущего
              </button>
            </div>
          )}
          <div className="text-xs text-[var(--ink-subtle)]">
            Работает прямо в браузере смартфона
          </div>
        </footer>
      </div>
    );
  }

  // ---- STEP 3: LIVE GAME VIEWS ----
  const { phase, question, myAnswer, me, myTeam, settings, totalQuestions, questionIndex } = gameState;
  const effectiveSingleChoice =
    optimisticSingle !== null ? optimisticSingle : myAnswer?.value;
  const isWagerChanged = Boolean(question?.isWager && myAnswer && myAnswer.wager !== wagerDraft);
  const isMultiDirty =
    question?.type === 'multiple' &&
    Boolean(myAnswer) &&
    (!sameMultiArray(multiDraft, myAnswer.value) || isWagerChanged);
  const isTextDirty =
    question?.type === 'text' &&
    Boolean(myAnswer) &&
    (textDraft.trim() !== String(myAnswer.value || '').trim() || isWagerChanged);
  const isOrderDirty =
    question?.type === 'order' &&
    Boolean(myAnswer) &&
    (!Array.isArray(myAnswer.value) ||
      myAnswer.value.length !== orderDraft.length ||
      orderDraft.some((v, i) => v !== myAnswer.value[i]) ||
      isWagerChanged);

  return (
    <div className="app-shell flex flex-col max-w-lg mx-auto">
      {/* Top status bar */}
      <header className="sticky top-0 z-20 surface-header backdrop-blur border-b border-[var(--border-hairline)]">
        <div className="px-4 py-3 flex items-center justify-between gap-2.5">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="font-medium text-sm truncate">{me?.name}</span>
              {myTeam && (
                <span className="inline-flex items-center gap-1.5 text-[11px] px-2 py-0.5 rounded-full bg-[var(--bg-panel)] border border-[var(--border-hairline)] truncate max-w-[130px]">
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: myTeam.color }}
                  />
                  <span className="truncate">{myTeam.name}</span>
                </span>
              )}
            </div>
            <div className="text-xs text-[var(--ink-muted)] mt-0.5">
              {phase === 'LOBBY'
                ? `Комната ${gameState.code}`
                : phase === 'FINISHED'
                  ? 'Игра завершена'
                  : `Вопрос ${questionIndex + 1} из ${totalQuestions}`}
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <CountdownBadge
              remainingMs={gameState.remainingMs}
              isPaused={gameState.isPaused}
              phase={phase}
              serverTime={gameState.serverTime}
              questionId={question?.id}
              size="sm"
              soundSurface="player"
              fullTick={false}
            />

            <div className="text-right">
              <div className="font-display tabular-nums text-sm text-[var(--ink-primary)]">
                {me?.score ?? 0}
              </div>
              <div className="text-[10px] text-[var(--ink-muted)]">очков</div>
            </div>

            <button
              type="button"
              onClick={togglePlayerSound}
              aria-label={soundOn ? 'Выключить звук' : 'Включить звук'}
              className="btn-tactile surface-panel rounded-xl w-9 h-9 flex items-center justify-center text-[var(--ink-muted)]"
            >
              {soundOn ? (
                <Volume2 className="w-4 h-4 text-[var(--accent-amber)]" />
              ) : (
                <VolumeX className="w-4 h-4" />
              )}
            </button>
          </div>
        </div>

        {/* GPU-composited timer progress bar */}
        <CountdownProgressBar
          remainingMs={gameState.remainingMs}
          timeLimitMs={gameState.timeLimitMs}
          isPaused={gameState.isPaused}
          phase={phase}
          serverTime={gameState.serverTime}
          heightClass="h-1"
        />

        {!connected && (
          <div role="alert" className="bg-[var(--signal-wrong-bg)] text-[var(--ink-primary)] text-xs text-center py-1.5 px-3">
            Потеряна связь с сервером — переподключаемся…
          </div>
        )}
      </header>

      {/* Main content area */}
      <main className="flex-1 px-4 py-5 flex flex-col">
        {phase === 'LOBBY' && (
          <div className="my-auto space-y-6 animate-stage-in">
            <div className="surface-panel rounded-3xl p-6 text-center space-y-3">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[var(--accent-soft)] text-[var(--accent-amber)] text-xs font-medium">
                <Sparkles className="w-3.5 h-3.5" />
                Вы в игре
              </div>
              <h1 className="font-display text-xl leading-snug">{gameState.quizTitle}</h1>
              <p className="text-sm text-[var(--ink-muted)]">
                Ждём, пока ведущий запустит первый вопрос. Не закрывайте вкладку.
              </p>

              <div className="pt-2 flex flex-wrap items-center justify-center gap-3 text-sm text-[var(--ink-primary)]">
                <span className="inline-flex items-center gap-1.5">
                  <Users className="w-4 h-4 text-[var(--ink-muted)]" />
                  Участников: {gameState.lobbyCount}
                </span>
                {settings.speedBonus && (
                  <span className="inline-flex items-center gap-1 text-xs px-2.5 py-1 rounded-full bg-[var(--bg-elevated)] text-[var(--accent-amber)]">
                    <Zap className="w-3.5 h-3.5" />
                    До +50% за скорость
                  </span>
                )}
              </div>
            </div>

            {settings.mode === 'team' && gameState.lobbyTeams?.length > 0 && (
              <div className="space-y-2">
                <div className="text-xs text-[var(--ink-muted)] px-1">Команды в комнате</div>
                <div className="grid grid-cols-1 gap-2">
                  {gameState.lobbyTeams.map((t) => (
                    <div
                      key={t.id}
                      className="surface-panel rounded-2xl px-4 py-3 flex items-center justify-between"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className="w-3 h-3 rounded-full shrink-0"
                          style={{ backgroundColor: t.color }}
                        />
                        <span className="text-sm font-medium truncate">{t.name}</span>
                      </div>
                      <span className="text-xs text-[var(--ink-muted)]">{t.memberCount} уч.</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={() => setConfirmLeaveOpen(true)}
              className="btn-tactile btn-secondary w-full rounded-2xl py-3.5 text-sm text-[var(--ink-muted)] flex items-center justify-center gap-2 min-h-[48px]"
            >
              <LogOut className="w-4 h-4" />
              Выйти из комнаты
            </button>
          </div>
        )}

        {phase === 'QUESTION' && question && (
          <div className="space-y-4 flex-1 flex flex-col animate-stage-in">
            {gameState.isPaused && (
              <div className="rounded-2xl bg-[var(--accent-soft)] border border-[var(--accent-amber)]/40 px-4 py-3 text-sm text-[var(--accent-amber)] flex items-center gap-2">
                <Pause className="w-4 h-4 shrink-0" />
                <span>Ведущий поставил таймер на паузу</span>
              </div>
            )}

            {answerError && (
              <div
                role="alert"
                className="rounded-2xl bg-[var(--signal-wrong-bg)] border border-[var(--signal-wrong)]/40 px-4 py-3 text-xs text-[var(--signal-wrong)] flex items-center gap-2"
              >
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{answerError}</span>
              </div>
            )}

            <div className="surface-panel rounded-3xl p-5 space-y-3.5">
              <div className="flex items-center justify-between gap-2 text-xs text-[var(--ink-muted)] flex-wrap">
                <span className="flex items-center gap-1.5 flex-wrap">
                  <span>
                    {question.type === 'single'
                      ? 'Выберите один вариант'
                      : question.type === 'multiple'
                        ? 'Выберите все верные варианты'
                        : question.type === 'boolean'
                          ? 'Правда или Ложь?'
                          : question.type === 'order'
                            ? 'Расставьте в правильном порядке'
                            : 'Введите текстовый ответ'}
                  </span>
                  {Number(question.multiplier) === 2 && (
                    <span className="px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent-amber)] font-semibold">
                      ×2
                    </span>
                  )}
                  {question.isWager && (
                    <span className="px-2 py-0.5 rounded-full bg-[var(--signal-wrong-bg)] text-[var(--signal-wrong)] font-semibold">
                      🎲 Ва-банк
                    </span>
                  )}
                </span>
                <span className="tabular-nums flex items-center gap-1.5">
                  {me?.streak >= 2 && (
                    <span className="inline-flex items-center gap-0.5 text-[var(--accent-amber)] font-semibold">
                      <Flame className="w-3.5 h-3.5" />
                      {me.streak}
                    </span>
                  )}
                  <span>
                    {question.points * (Number(question.multiplier) === 2 ? 2 : 1)} б.
                    {settings.speedBonus && !question.isWager ? ' + скорость' : ''}
                  </span>
                </span>
              </div>

              <h2 className="text-lg sm:text-xl font-semibold leading-snug">
                {question.text}
              </h2>

              {question.imageUrl && (
                <div className="rounded-2xl overflow-hidden bg-[var(--bg-stage)] border border-[var(--border-hairline)]">
                  <img
                    src={question.imageUrl}
                    alt="Иллюстрация к вопросу"
                    className="w-full max-h-44 sm:max-h-60 object-contain mx-auto"
                  />
                </div>
              )}
            </div>

            {/* Wager / Ва-банк stake selector */}
            {question.isWager && (
              <div className="surface-panel rounded-2xl p-4 space-y-2.5 border border-[var(--signal-wrong)]/40">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-[var(--signal-wrong)]">
                    🎲 Ваша ставка (риск-вопрос)
                  </span>
                  <span className="font-display tabular-nums text-sm text-[var(--accent-amber)]">
                    {wagerDraft} б.
                  </span>
                </div>
                {(() => {
                  const maxStake = Math.max(Number(question.points) || 100, me?.score || 0);
                  const presets = [
                    { label: '0', val: 0 },
                    { label: '25%', val: Math.round(maxStake * 0.25) },
                    { label: '50%', val: Math.round(maxStake * 0.5) },
                    { label: `Ва-банк (${maxStake})`, val: maxStake }
                  ];
                  return (
                    <div className="grid grid-cols-4 gap-1.5">
                      {presets.map((p) => (
                        <button
                          key={p.label}
                          type="button"
                          disabled={gameState.isPaused}
                          onClick={() => {
                            setWagerDraft(p.val);
                            if (
                              (question.type === 'single' || question.type === 'boolean') &&
                              effectiveSingleChoice !== undefined &&
                              effectiveSingleChoice !== null
                            ) {
                              sendAnswer(effectiveSingleChoice, p.val);
                            }
                          }}
                          className={`btn-tactile rounded-xl py-2 px-1.5 text-xs font-medium border tabular-nums min-h-[38px] ${
                            wagerDraft === p.val
                              ? 'bg-[var(--signal-wrong-bg)] border-[var(--signal-wrong)] text-[var(--signal-wrong)] font-semibold'
                              : 'bg-[var(--bg-input)] border-[var(--border-hairline)] text-[var(--ink-muted)]'
                          }`}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>
                  );
                })()}
                <p className="text-[11px] text-[var(--ink-muted)]">
                  Верно: +{wagerDraft} б. · Ошибка: −{wagerDraft} б.
                </p>
              </div>
            )}

            {/* Single choice & Boolean (Правда / Ложь) */}
            {(question.type === 'single' || question.type === 'boolean') && (
              <div className={question.type === 'boolean' ? 'grid grid-cols-2 gap-3' : 'space-y-2.5'}>
                {question.options.map((opt, idx) => {
                  const selected = effectiveSingleChoice === idx;
                  const confirmed = myAnswer?.value === idx;
                  return (
                    <button
                      key={idx}
                      type="button"
                      disabled={gameState.isPaused}
                      onClick={() => sendAnswer(idx)}
                      style={{ animationDelay: `${idx * 35}ms` }}
                      className={`animate-stage-in btn-tactile option-card w-full ${
                        question.type === 'boolean'
                          ? 'min-h-[92px] flex-col justify-center text-center'
                          : 'min-h-[58px] text-left'
                      } rounded-2xl px-4 py-3.5 border flex items-center gap-3.5 ${
                        selected
                          ? 'bg-[var(--accent-surface)] border-[var(--accent-amber)] text-[var(--ink-primary)]'
                          : 'surface-panel text-[var(--ink-primary)]'
                      }`}
                    >
                      {question.type !== 'boolean' && (
                        <span
                          className={`font-display text-xs w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                            selected
                              ? 'bg-[var(--accent-amber)] text-[var(--accent-amber-ink)]'
                              : 'bg-[var(--bg-elevated)] text-[var(--ink-muted)]'
                          }`}
                        >
                          {LETTERS[idx] || idx + 1}
                        </span>
                      )}
                      <span
                        className={`${
                          question.type === 'boolean'
                            ? 'font-display text-base sm:text-lg break-words'
                            : 'text-base flex-1'
                        } leading-snug`}
                      >
                        {opt}
                      </span>
                      {selected && (
                        <Check
                          className={`w-5 h-5 text-[var(--accent-amber)] shrink-0 ${
                            sendingAnswer && !confirmed ? 'opacity-50' : ''
                          }`}
                        />
                      )}
                    </button>
                  );
                })}
                {(myAnswer || sendingAnswer) && (
                  <p
                    role="status"
                    className={`${
                      question.type === 'boolean' ? 'col-span-2' : ''
                    } text-xs text-center text-[var(--ink-muted)] pt-1`}
                  >
                    {sendingAnswer && optimisticSingle !== myAnswer?.value
                      ? 'Отправляем ответ…'
                      : 'Ответ принят. Можно изменить до окончания таймера.'}
                  </p>
                )}
              </div>
            )}

            {/* Order / Sorting question */}
            {question.type === 'order' && (
              <div className="space-y-3">
                <div className="space-y-2">
                  {orderDraft.map((optIdx, pos) => (
                    <div
                      key={optIdx}
                      className="surface-panel rounded-2xl px-3.5 py-3 flex items-center gap-3"
                    >
                      <span className="font-display tabular-nums text-xs w-7 h-7 rounded-lg bg-[var(--accent-surface)] text-[var(--accent-amber)] flex items-center justify-center shrink-0">
                        {pos + 1}
                      </span>
                      <span className="text-sm font-medium flex-1 leading-snug">
                        {question.options[optIdx]}
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={gameState.isPaused || pos === 0}
                          onClick={() => moveOrderItem(pos, -1)}
                          aria-label="Поднять выше"
                          className="btn-tactile btn-secondary rounded-xl min-w-[40px] min-h-[40px] flex items-center justify-center disabled:opacity-30"
                        >
                          <ChevronUp className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          disabled={gameState.isPaused || pos === orderDraft.length - 1}
                          onClick={() => moveOrderItem(pos, 1)}
                          aria-label="Опустить ниже"
                          className="btn-tactile btn-secondary rounded-xl min-w-[40px] min-h-[40px] flex items-center justify-center disabled:opacity-30"
                        >
                          <ChevronDown className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
                <button
                  type="button"
                  disabled={gameState.isPaused || sendingAnswer}
                  onClick={() => sendAnswer(orderDraft)}
                  className="btn-tactile btn-primary w-full rounded-2xl py-3.5 text-sm min-h-[48px] flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  <Check className="w-4 h-4" />
                  {myAnswer ? (isOrderDirty ? 'Обновить порядок •' : 'Обновить порядок') : 'Подтвердить порядок'}
                </button>
                <p
                  role="status"
                  className={`text-xs text-center ${
                    isOrderDirty
                      ? 'text-[var(--accent-amber)] font-medium'
                      : myAnswer
                        ? 'text-[var(--signal-correct)]'
                        : 'text-[var(--ink-muted)]'
                  }`}
                >
                  {isOrderDirty
                    ? 'Порядок изменён — нажмите «Обновить порядок», чтобы сохранить'
                    : myAnswer
                      ? 'Порядок сохранён на сервере. Можно изменить до окончания таймера.'
                      : 'Расставьте элементы и нажмите «Подтвердить порядок»'}
                </p>
              </div>
            )}

            {/* Multiple choice */}
            {question.type === 'multiple' && (
              <div className="space-y-3">
                <div className="space-y-2.5">
                  {question.options.map((opt, idx) => {
                    const checked = multiDraft.includes(idx);
                    return (
                      <button
                        key={idx}
                        type="button"
                        disabled={gameState.isPaused}
                        onClick={() => toggleMultiOption(idx)}
                        style={{ animationDelay: `${idx * 35}ms` }}
                        className={`animate-stage-in btn-tactile option-card w-full min-h-[58px] rounded-2xl px-4 py-3.5 border text-left flex items-center gap-3.5 ${
                          checked
                            ? 'bg-[var(--accent-surface)] border-[var(--accent-amber)]'
                            : 'surface-panel'
                        }`}
                      >
                        <span
                          className={`w-6 h-6 rounded-lg border flex items-center justify-center shrink-0 ${
                            checked
                              ? 'bg-[var(--accent-amber)] border-[var(--accent-amber)] text-[var(--accent-amber-ink)]'
                              : 'border-[var(--border-strong)] bg-[var(--bg-stage)]'
                          }`}
                        >
                          {checked && <Check className="w-4 h-4 stroke-[2.5]" />}
                        </span>
                        <span className="text-base leading-snug flex-1">{opt}</span>
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  disabled={gameState.isPaused || multiDraft.length === 0 || sendingAnswer}
                  onClick={() => sendAnswer(multiDraft)}
                  className="btn-tactile btn-primary w-full rounded-2xl py-4 text-base flex items-center justify-center gap-2 disabled:opacity-45"
                >
                  <Send className="w-4 h-4" />
                  {sendingAnswer
                    ? 'Отправляем…'
                    : myAnswer
                      ? 'Обновить ответ'
                      : 'Отправить ответ'}
                </button>

                {myAnswer && (
                  <p
                    role="status"
                    className={`text-xs text-center font-medium ${
                      isMultiDirty ? 'text-[var(--accent-amber)]' : 'text-[var(--signal-correct)]'
                    }`}
                  >
                    {isMultiDirty
                      ? 'Вы изменили выбор — нажмите «Обновить ответ»'
                      : 'Ответ сохранён на сервере'}
                  </p>
                )}
              </div>
            )}

            {/* Text input */}
            {question.type === 'text' && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (textDraft.trim()) sendAnswer(textDraft.trim());
                }}
                className="space-y-3"
              >
                <input
                  type="text"
                  aria-label="Ваш текстовый ответ"
                  enterKeyHint="send"
                  disabled={gameState.isPaused}
                  value={textDraft}
                  onFocus={(e) => {
                    setTimeout(() => {
                      e.target.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    }, 220);
                  }}
                  onChange={(e) => {
                    setAnswerError('');
                    setTextDraft(e.target.value);
                  }}
                  placeholder="Напишите ваш ответ…"
                  className="input-field w-full rounded-2xl px-4 py-4"
                />
                <button
                  type="submit"
                  disabled={gameState.isPaused || !textDraft.trim() || sendingAnswer}
                  className="btn-tactile btn-primary w-full rounded-2xl py-4 text-base flex items-center justify-center gap-2 disabled:opacity-45"
                >
                  <Send className="w-4 h-4" />
                  {sendingAnswer
                    ? 'Отправляем…'
                    : myAnswer
                      ? 'Обновить ответ'
                      : 'Отправить ответ'}
                </button>
                {myAnswer && (
                  <p
                    role="status"
                    className={`text-xs text-center font-medium ${
                      isTextDirty ? 'text-[var(--accent-amber)]' : 'text-[var(--signal-correct)]'
                    }`}
                  >
                    {isTextDirty
                      ? `Текст изменён — нажмите «Обновить ответ» (сейчас: «${myAnswer.value}»)`
                      : `Ответ сохранён: «${myAnswer.value}»`}
                  </p>
                )}
              </form>
            )}
          </div>
        )}

        {phase === 'REVIEW' && question && (
          <div className="space-y-4 animate-stage-in">
            {/* Result banner */}
            {myAnswer ? (
              <div
                className={`rounded-3xl p-5 border flex items-center justify-between gap-3 ${
                  myAnswer.isCorrect
                    ? 'bg-[var(--signal-correct-bg)] border-[var(--signal-correct)]/60'
                    : 'bg-[var(--signal-wrong-bg)] border-[var(--signal-wrong)]/60'
                }`}
              >
                <div className="flex items-center gap-3">
                  <div
                    className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${
                      myAnswer.isCorrect
                        ? 'bg-[var(--signal-correct)] text-[var(--signal-correct-ink)]'
                        : 'bg-[var(--signal-wrong)] text-[var(--signal-wrong-ink)]'
                    }`}
                  >
                    {myAnswer.isCorrect ? (
                      <Check className="w-6 h-6 stroke-[2.5]" />
                    ) : (
                      <X className="w-6 h-6 stroke-[2.5]" />
                    )}
                  </div>
                  <div>
                    <div className="font-display text-base">
                      {myAnswer.isCorrect ? 'Верно!' : 'Неверно'}
                    </div>
                    <div className="text-xs text-[var(--ink-muted)] mt-0.5 tabular-nums">
                      {myAnswer.isCorrect
                        ? `+${myAnswer.pointsEarned} б.${
                            myAnswer.speedPoints > 0 || myAnswer.streakPoints > 0
                              ? ` (база ${myAnswer.basePoints}${
                                  myAnswer.speedPoints > 0 ? ` + ${myAnswer.speedPoints} скорость` : ''
                                }${myAnswer.streakPoints > 0 ? ` + ${myAnswer.streakPoints} серия 🔥` : ''})`
                              : ''
                          }`
                        : myAnswer.pointsEarned < 0
                          ? `${myAnswer.pointsEarned} б. (ставка не сыграла)`
                          : '0 баллов за этот вопрос'}
                    </div>
                  </div>
                </div>
                <div className="text-right">
                  <div className="font-display tabular-nums text-lg">#{me?.rank}</div>
                  <div className="text-[11px] text-[var(--ink-muted)]">место</div>
                </div>
              </div>
            ) : (
              <div className="rounded-3xl p-5 surface-panel flex items-center gap-3">
                <Clock className="w-6 h-6 text-[var(--ink-muted)] shrink-0" />
                <div>
                  <div className="font-display text-base">Ответ не отправлен</div>
                  <div className="text-xs text-[var(--ink-muted)] mt-0.5">0 баллов за этот вопрос</div>
                </div>
              </div>
            )}

            {/* Question & correct answers */}
            <div className="surface-panel rounded-3xl p-5 space-y-4">
              <div className="text-base font-medium leading-snug">{question.text}</div>

              {question.type === 'order' ? (
                <div className="space-y-2">
                  <div className="text-xs text-[var(--signal-correct)] font-medium">
                    Правильный порядок:
                  </div>
                  {(question.correct || question.options.map((_, i) => i)).map((optIdx, pos) => (
                    <div
                      key={`${optIdx}-${pos}`}
                      className="rounded-2xl px-4 py-2.5 bg-[var(--signal-correct-bg)] border border-[var(--signal-correct)] flex items-center gap-3"
                    >
                      <span className="font-display text-xs text-[var(--signal-correct)] w-5">
                        {pos + 1}.
                      </span>
                      <span className="text-sm">{question.options[optIdx]}</span>
                    </div>
                  ))}
                </div>
              ) : question.type !== 'text' ? (
                <div className="space-y-2">
                  {question.options.map((opt, idx) => {
                    const isRight = (question.correct || []).includes(idx);
                    const picked =
                      question.type === 'single' || question.type === 'boolean'
                        ? myAnswer?.value === idx
                        : Array.isArray(myAnswer?.value) && myAnswer.value.includes(idx);
                    const count = gameState.optionCounts?.[idx] ?? 0;

                    return (
                      <div
                        key={idx}
                        className={`rounded-2xl px-4 py-3 border flex items-center justify-between gap-3 ${
                          isRight
                            ? 'bg-[var(--signal-correct-bg)] border-[var(--signal-correct)]'
                            : picked
                              ? 'bg-[var(--signal-wrong-bg)] border-[var(--signal-wrong)]/60'
                              : 'bg-[var(--bg-input)] border-[var(--border-hairline)]'
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <span className="font-display text-xs text-[var(--ink-muted)] w-5 shrink-0">
                            {LETTERS[idx] || idx + 1}
                          </span>
                          <span className="text-sm leading-snug">{opt}</span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-xs tabular-nums text-[var(--ink-muted)]">{count}</span>
                          {isRight && <Check className="w-4 h-4 text-[var(--signal-correct)]" />}
                          {!isRight && picked && <X className="w-4 h-4 text-[var(--signal-wrong)]" />}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="space-y-2.5 text-sm">
                  {myAnswer && (
                    <div className="rounded-2xl px-4 py-3 bg-[var(--bg-input)] border border-[var(--border-hairline)]">
                      <div className="text-xs text-[var(--ink-muted)]">Ваш ответ</div>
                      <div className="mt-0.5 font-medium">{String(myAnswer.value)}</div>
                    </div>
                  )}
                  <div className="rounded-2xl px-4 py-3 bg-[var(--signal-correct-bg)] border border-[var(--signal-correct)]">
                    <div className="text-xs text-[var(--signal-correct)]">Правильный ответ</div>
                    <div className="mt-0.5 font-medium">
                      {(question.correct || []).join(' / ')}
                    </div>
                  </div>
                </div>
              )}

              {question.explanation && (
                <div className="rounded-2xl bg-[var(--bg-input)] border border-[var(--border-hairline)] p-4 text-sm text-[var(--ink-primary)] leading-relaxed">
                  {question.explanation}
                </div>
              )}
            </div>

            <p className="text-xs text-center text-[var(--ink-muted)]">
              Ожидаем следующий шаг от ведущего…
            </p>
          </div>
        )}

        {(phase === 'LEADERBOARD' || phase === 'FINISHED') && (
          <div className="space-y-5 animate-stage-in">
            <div className="text-center space-y-1">
              <h1 className="font-display text-xl">
                {phase === 'FINISHED' ? 'Итоги квиза' : 'Текущий рейтинг'}
              </h1>
              <p className="text-xs text-[var(--ink-muted)]">{gameState.quizTitle}</p>
            </div>

            {phase === 'FINISHED' && me && (
              <div className="surface-panel rounded-3xl p-4 grid grid-cols-3 gap-2 text-center">
                <div>
                  <div className="font-display tabular-nums text-lg text-[var(--accent-amber)]">
                    #{me.rank}
                  </div>
                  <div className="text-[11px] text-[var(--ink-muted)]">Ваше место</div>
                </div>
                <div>
                  <div className="font-display tabular-nums text-lg">{me.score}</div>
                  <div className="text-[11px] text-[var(--ink-muted)]">Очков</div>
                </div>
                <div>
                  <div className="font-display tabular-nums text-lg">
                    {me.correctCount}/{totalQuestions}
                  </div>
                  <div className="text-[11px] text-[var(--ink-muted)]">Верно</div>
                </div>
              </div>
            )}

            <LeaderboardView
              leaderboard={gameState.leaderboard}
              mode={settings.mode}
              teamScoring={settings.teamScoring}
              highlightPlayerId={me?.id}
              highlightTeamId={myTeam?.id}
              isFinal={phase === 'FINISHED'}
            />

            {phase === 'FINISHED' && (
              <button
                type="button"
                onClick={confirmLeaveRoom}
                className="btn-tactile btn-secondary w-full rounded-2xl py-3.5 text-sm min-h-[48px]"
              >
                Выйти на главный экран
              </button>
            )}
          </div>
        )}
      </main>

      {/* Live Reactions Bar on non-question screens */}
      {phase !== 'QUESTION' && (
        <div className="max-w-lg w-full mx-auto px-4 pb-2">
          <div className="surface-panel rounded-2xl px-3 py-2 flex items-center justify-between gap-1">
            <span className="text-[11px] text-[var(--ink-muted)] pl-1 hidden sm:inline">
              Реакции на ТВ:
            </span>
            <div className="flex items-center justify-around flex-1 gap-1">
              {REACTIONS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => sendReaction(emoji)}
                  aria-label={`Отправить реакцию ${emoji}`}
                  className={`btn-tactile text-xl w-10 h-10 rounded-xl flex items-center justify-center hover:bg-[var(--bg-elevated)] ${
                    lastReactionSent === emoji ? 'scale-125 bg-[var(--accent-soft)]' : ''
                  }`}
                >
                  {emoji}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      <footer className="px-4 py-2.5 text-center text-[11px] text-[var(--ink-subtle)]/65 tabular-nums">
        Квиз-студия {APP_VERSION}
      </footer>

      <ConfirmDialog
        open={confirmLeaveOpen}
        title="Выйти из комнаты?"
        description="Вы покинете текущее лобби. Вернуться можно будет по коду комнаты."
        confirmLabel="Выйти"
        onConfirm={confirmLeaveRoom}
        onCancel={() => setConfirmLeaveOpen(false)}
      />
    </div>
  );
}
