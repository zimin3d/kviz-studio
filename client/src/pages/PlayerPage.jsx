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
  AlertCircle
} from 'lucide-react';
import { api } from '../lib/api.js';
import { getSocket } from '../lib/socket.js';
import { useCountdown } from '../lib/useCountdown.js';
import { navigate } from '../App.jsx';
import LeaderboardView from '../components/LeaderboardView.jsx';
import { applyTheme, getSavedTheme } from '../lib/themes.js';

const SESSION_KEY = 'kviz_player_session';
const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];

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

export default function PlayerPage() {
  const [step, setStep] = useState('code'); // 'code' | 'profile' | 'game'
  const [roomCode, setRoomCode] = useState('');
  const [roomInfo, setRoomInfo] = useState(null);
  const [name, setName] = useState('');
  const [selectedTeamId, setSelectedTeamId] = useState('');
  const [creatingTeam, setCreatingTeam] = useState(false);
  const [newTeamName, setNewTeamName] = useState('');

  const [gameState, setGameState] = useState(null);
  const [playerId, setPlayerId] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [connected, setConnected] = useState(true);

  // Answer drafts per question
  const [multiDraft, setMultiDraft] = useState([]);
  const [textDraft, setTextDraft] = useState('');
  const [submittedNotice, setSubmittedNotice] = useState(false);

  const lastQuestionIdRef = useRef(null);

  const displayMs = useCountdown(
    gameState?.remainingMs,
    gameState?.isPaused,
    gameState?.phase,
    gameState?.serverTime
  );

  // Apply synchronized room theme (falls back to local saved theme outside room)
  useEffect(() => {
    const activeTheme = gameState?.settings?.theme || roomInfo?.theme || getSavedTheme();
    applyTheme(activeTheme, false);
  }, [gameState?.settings?.theme, roomInfo?.theme]);

  // Sync draft state when question changes
  useEffect(() => {
    const qId = gameState?.question?.id || null;
    if (qId !== lastQuestionIdRef.current) {
      lastQuestionIdRef.current = qId;
      setSubmittedNotice(false);
      if (gameState?.question?.type === 'multiple') {
        setMultiDraft(Array.isArray(gameState?.myAnswer?.value) ? gameState.myAnswer.value : []);
      } else if (gameState?.question?.type === 'text') {
        setTextDraft(typeof gameState?.myAnswer?.value === 'string' ? gameState.myAnswer.value : '');
      }
    }
  }, [gameState?.question?.id, gameState?.question?.type, gameState?.myAnswer?.value]);

  // Initial URL room param & reconnect check
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const urlRoom = (params.get('room') || '').trim();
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
      if (info.mode === 'team' && info.teams.length === 0) {
        setCreatingTeam(true);
      } else {
        setCreatingTeam(false);
      }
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
        setStep('game');
      }
    );
  }

  function leaveRoom() {
    clearSession();
    setGameState(null);
    setPlayerId(null);
    setRoomInfo(null);
    setStep('code');
    window.history.replaceState({}, '', '/');
  }

  function sendAnswer(value) {
    if (!gameState || gameState.phase !== 'QUESTION' || gameState.isPaused) return;
    const socket = getSocket();
    socket.emit(
      'player:answer',
      { code: gameState.code, playerId, value },
      (res) => {
        if (res?.ok) {
          setSubmittedNotice(true);
        }
      }
    );
  }

  function toggleMultiOption(idx) {
    setMultiDraft((prev) =>
      prev.includes(idx) ? prev.filter((i) => i !== idx) : [...prev, idx]
    );
  }

  // ---- STEP 1 & 2: JOIN FLOW ----
  if (step !== 'game' || !gameState) {
    return (
      <div className="app-shell flex flex-col justify-between px-5 py-6 max-w-md mx-auto">
        <header className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[var(--accent-amber)]" />
            <span className="font-display text-sm tracking-tight">Квиз-студия</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => navigate('/screen')}
              className="text-xs text-[var(--ink-muted)] underline underline-offset-4 py-1 px-2"
            >
              Экран ТВ
            </button>
            <button
              type="button"
              onClick={() => navigate('/host')}
              className="text-xs text-[var(--ink-muted)] underline underline-offset-4 py-1 px-2"
            >
              Я ведущий
            </button>
          </div>
        </header>

        <main className="my-auto py-8 animate-stage-in">
          {step === 'code' ? (
            <div className="space-y-6">
              <div>
                <h1 className="font-display text-2xl sm:text-3xl leading-snug">
                  Подключиться к игре
                </h1>
                <p className="text-sm text-[var(--ink-muted)] mt-2">
                  Введите код комнаты, который назвал ведущий, или перейдите по его ссылке.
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
                  <label className="block text-xs text-[var(--ink-muted)] mb-2">Код комнаты</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    autoCorrect="off"
                    enterKeyHint="go"
                    maxLength={6}
                    value={roomCode}
                    onChange={(e) => setRoomCode(e.target.value.replace(/\D/g, ''))}
                    placeholder="4829"
                    className="input-field w-full rounded-2xl px-4 py-4 font-display text-2xl text-center tracking-[0.25em]"
                  />
                </div>

                {error && (
                  <div className="flex items-center gap-2 text-sm text-[var(--signal-wrong)] bg-[var(--signal-wrong-bg)] border border-[var(--signal-wrong)]/30 rounded-xl px-3.5 py-2.5">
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
                  className="text-xs text-[var(--ink-muted)] mb-3 inline-block"
                >
                  ← Другой код ({roomInfo?.code})
                </button>
                <h1 className="font-display text-xl sm:text-2xl leading-snug">
                  {roomInfo?.quizTitle}
                </h1>
                <p className="text-sm text-[var(--ink-muted)] mt-1.5">
                  {roomInfo?.mode === 'team'
                    ? 'Командная игра — укажите имя и выберите или создайте команду.'
                    : 'Индивидуальная игра — представьтесь, чтобы войти в лобби.'}
                </p>
              </div>

              <form onSubmit={handleJoinGame} className="space-y-5">
                <div>
                  <label className="block text-xs text-[var(--ink-muted)] mb-2">Ваше имя</label>
                  <input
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
                      <label className="text-xs text-[var(--ink-muted)]">Команда</label>
                      {roomInfo.teams.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setCreatingTeam((v) => !v);
                            setSelectedTeamId('');
                          }}
                          className="text-xs text-[var(--accent-amber)] font-medium flex items-center gap-1"
                        >
                          {creatingTeam ? 'Выбрать существующую' : '+ Создать новую'}
                        </button>
                      )}
                    </div>

                    {!creatingTeam && roomInfo.teams.length > 0 ? (
                      <div className="grid grid-cols-1 gap-2">
                        {roomInfo.teams.map((t) => {
                          const active = selectedTeamId === t.id;
                          return (
                            <button
                              key={t.id}
                              type="button"
                              onClick={() => setSelectedTeamId(t.id)}
                              className={`btn-tactile flex items-center justify-between rounded-2xl px-4 py-3.5 border text-left ${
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
                      <div className="relative">
                        <input
                          type="text"
                          maxLength={32}
                          enterKeyHint="go"
                          value={newTeamName}
                          onChange={(e) => setNewTeamName(e.target.value)}
                          placeholder="Название новой команды"
                          className="input-field w-full rounded-2xl px-4 py-3.5"
                        />
                        <Plus className="w-4 h-4 text-[var(--ink-muted)] absolute right-4 top-1/2 -translate-y-1/2 pointer-events-none" />
                      </div>
                    )}
                  </div>
                )}

                {error && (
                  <div className="flex items-center gap-2 text-sm text-[var(--signal-wrong)] bg-[var(--signal-wrong-bg)] border border-[var(--signal-wrong)]/30 rounded-xl px-3.5 py-2.5">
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

        <footer className="text-center text-xs text-[var(--ink-subtle)]">
          Работает прямо в браузере смартфона
        </footer>
      </div>
    );
  }

  // ---- STEP 3: LIVE GAME VIEWS ----
  const { phase, question, myAnswer, me, myTeam, settings, totalQuestions, questionIndex } = gameState;
  const secondsLeft = Math.ceil(displayMs / 1000);
  const progressPct =
    gameState.timeLimitMs > 0 ? Math.max(0, Math.min(100, (displayMs / gameState.timeLimitMs) * 100)) : 0;
  const isLowTime = phase === 'QUESTION' && secondsLeft <= 5 && !gameState.isPaused;

  return (
    <div className="app-shell flex flex-col max-w-lg mx-auto">
      {/* Top status bar */}
      <header className="sticky top-0 z-20 surface-header backdrop-blur border-b border-[var(--border-hairline)]">
        <div className="px-4 py-3 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="font-medium text-sm truncate">{me?.name}</span>
              {myTeam && (
                <span
                  className="inline-flex items-center gap-1.5 text-[11px] px-2 py-0.5 rounded-full bg-[var(--bg-panel)] border border-[var(--border-hairline)] truncate max-w-[130px]"
                >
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

          <div className="flex items-center gap-3 shrink-0">
            {phase === 'QUESTION' && (
              <div
                className={`font-display tabular-nums text-base px-3 py-1 rounded-xl flex items-center gap-1.5 ${
                  gameState.isPaused
                    ? 'bg-[var(--bg-elevated)] text-[var(--ink-muted)]'
                    : isLowTime
                      ? 'bg-[var(--signal-wrong-bg)] text-[var(--signal-wrong)]'
                      : 'bg-[var(--bg-panel)] text-[var(--accent-amber)]'
                }`}
              >
                {gameState.isPaused ? <Pause className="w-3.5 h-3.5" /> : <Clock className="w-3.5 h-3.5" />}
                <span>{secondsLeft}</span>
              </div>
            )}

            <div className="text-right">
              <div className="font-display tabular-nums text-sm text-[var(--ink-primary)]">{me?.score ?? 0}</div>
              <div className="text-[10px] text-[var(--ink-muted)]">очков</div>
            </div>
          </div>
        </div>

        {/* Thin timer progress bar */}
        {phase === 'QUESTION' && (
          <div className="h-1 bg-[var(--bg-panel)] w-full overflow-hidden">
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
          <div className="bg-[var(--signal-wrong-bg)] text-[var(--ink-primary)] text-xs text-center py-1.5 px-3">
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

              <div className="pt-2 flex items-center justify-center gap-2 text-sm text-[var(--ink-primary)]">
                <Users className="w-4 h-4 text-[var(--ink-muted)]" />
                <span>Участников в лобби: {gameState.lobbyCount}</span>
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
              onClick={leaveRoom}
              className="btn-tactile btn-secondary w-full rounded-2xl py-3 text-sm text-[var(--ink-muted)] flex items-center justify-center gap-2"
            >
              <LogOut className="w-4 h-4" />
              Выйти из комнаты
            </button>
          </div>
        )}

        {phase === 'QUESTION' && question && (
          <div className="space-y-5 flex-1 flex flex-col animate-stage-in">
            {gameState.isPaused && (
              <div className="rounded-2xl bg-[var(--accent-soft)] border border-[var(--accent-amber)]/40 px-4 py-3 text-sm text-[var(--accent-amber)] flex items-center gap-2">
                <Pause className="w-4 h-4 shrink-0" />
                <span>Ведущий поставил таймер на паузу</span>
              </div>
            )}

            <div className="surface-panel rounded-3xl p-5 space-y-4">
              <div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
                <span>
                  {question.type === 'single'
                    ? 'Выберите один вариант'
                    : question.type === 'multiple'
                      ? 'Выберите все верные варианты'
                      : 'Введите текстовый ответ'}
                </span>
                <span>{question.points} б.</span>
              </div>

              <h2 className="text-lg sm:text-xl font-semibold leading-snug">
                {question.text}
              </h2>

              {question.imageUrl && (
                <div className="rounded-2xl overflow-hidden bg-[var(--bg-stage)] border border-[var(--border-hairline)]">
                  <img
                    src={question.imageUrl}
                    alt="Иллюстрация к вопросу"
                    className="w-full max-h-60 object-contain mx-auto"
                  />
                </div>
              )}
            </div>

            {/* Single choice */}
            {question.type === 'single' && (
              <div className="space-y-2.5">
                {question.options.map((opt, idx) => {
                  const selected = myAnswer?.value === idx;
                  return (
                    <button
                      key={idx}
                      type="button"
                      disabled={gameState.isPaused}
                      onClick={() => sendAnswer(idx)}
                      className={`btn-tactile option-card w-full min-h-[58px] rounded-2xl px-4 py-3.5 border text-left flex items-center gap-3.5 ${
                        selected
                          ? 'bg-[var(--accent-surface)] border-[var(--accent-amber)] text-[var(--ink-primary)]'
                          : 'surface-panel text-[var(--ink-primary)]'
                      }`}
                    >
                      <span
                        className={`font-display text-xs w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                          selected
                            ? 'bg-[var(--accent-amber)] text-[var(--accent-amber-ink)]'
                            : 'bg-[var(--bg-elevated)] text-[var(--ink-muted)]'
                        }`}
                      >
                        {LETTERS[idx] || idx + 1}
                      </span>
                      <span className="text-base leading-snug flex-1">{opt}</span>
                      {selected && <Check className="w-5 h-5 text-[var(--accent-amber)] shrink-0" />}
                    </button>
                  );
                })}
                {myAnswer && (
                  <p className="text-xs text-center text-[var(--ink-muted)] pt-1">
                    Ответ принят. Можно изменить до окончания таймера.
                  </p>
                )}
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
                        className={`btn-tactile option-card w-full min-h-[58px] rounded-2xl px-4 py-3.5 border text-left flex items-center gap-3.5 ${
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
                  disabled={gameState.isPaused || multiDraft.length === 0}
                  onClick={() => sendAnswer(multiDraft)}
                  className="btn-tactile btn-primary w-full rounded-2xl py-4 text-base flex items-center justify-center gap-2 disabled:opacity-45"
                >
                  <Send className="w-4 h-4" />
                  {myAnswer ? 'Обновить ответ' : 'Отправить ответ'}
                </button>

                {submittedNotice && (
                  <p className="text-xs text-center text-[var(--signal-correct)]">
                    Ответ сохранён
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
                  enterKeyHint="send"
                  disabled={gameState.isPaused}
                  value={textDraft}
                  onChange={(e) => setTextDraft(e.target.value)}
                  placeholder="Напишите ваш ответ…"
                  className="input-field w-full rounded-2xl px-4 py-4"
                />
                <button
                  type="submit"
                  disabled={gameState.isPaused || !textDraft.trim()}
                  className="btn-tactile btn-primary w-full rounded-2xl py-4 text-base flex items-center justify-center gap-2 disabled:opacity-45"
                >
                  <Send className="w-4 h-4" />
                  {myAnswer ? 'Обновить ответ' : 'Отправить ответ'}
                </button>
                {myAnswer && (
                  <p className="text-xs text-center text-[var(--signal-correct)]">
                    Ваш текущий ответ: «{myAnswer.value}»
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
                    ? 'bg-[var(--signal-correct-bg)] border-[var(--signal-correct)]/50'
                    : 'bg-[var(--signal-wrong-bg)] border-[var(--signal-wrong)]/50'
                }`}
              >
                <div className="flex items-center gap-3">
                  <div
                    className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${
                      myAnswer.isCorrect ? 'bg-[var(--signal-correct)] text-[var(--signal-correct-ink)]' : 'bg-[var(--signal-wrong)] text-white'
                    }`}
                  >
                    {myAnswer.isCorrect ? <Check className="w-6 h-6 stroke-[2.5]" /> : <X className="w-6 h-6 stroke-[2.5]" />}
                  </div>
                  <div>
                    <div className="font-display text-base">
                      {myAnswer.isCorrect ? 'Верно!' : 'Неверно'}
                    </div>
                    <div className="text-xs text-[var(--ink-muted)] mt-0.5">
                      {myAnswer.isCorrect
                        ? `+${myAnswer.pointsEarned} баллов`
                        : '0 баллов за этот вопрос'}
                    </div>
                  </div>
                </div>
                <div className="text-right">
                  <div className="font-display text-lg">#{me?.rank}</div>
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

              {question.type !== 'text' ? (
                <div className="space-y-2">
                  {question.options.map((opt, idx) => {
                    const isRight = (question.correct || []).includes(idx);
                    const picked =
                      question.type === 'single'
                        ? myAnswer?.value === idx
                        : Array.isArray(myAnswer?.value) && myAnswer.value.includes(idx);
                    const count = gameState.optionCounts?.[idx] ?? 0;

                    return (
                      <div
                        key={idx}
                        className={`rounded-2xl px-4 py-3 border flex items-center justify-between gap-3 ${
                          isRight
                            ? 'bg-[var(--signal-correct-bg)] border-[var(--signal-correct)]/60'
                            : picked
                              ? 'bg-[var(--signal-wrong-bg)] border-[var(--signal-wrong)]/50'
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
                          <span className="text-xs text-[var(--ink-muted)]">{count}</span>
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
                  <div className="rounded-2xl px-4 py-3 bg-[var(--signal-correct-bg)] border border-[var(--signal-correct)]/50">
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
                  <div className="font-display text-lg text-[var(--accent-amber)]">#{me.rank}</div>
                  <div className="text-[11px] text-[var(--ink-muted)]">Ваше место</div>
                </div>
                <div>
                  <div className="font-display text-lg">{me.score}</div>
                  <div className="text-[11px] text-[var(--ink-muted)]">Очков</div>
                </div>
                <div>
                  <div className="font-display text-lg">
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
                onClick={leaveRoom}
                className="btn-tactile btn-secondary w-full rounded-2xl py-3.5 text-sm"
              >
                Выйти на главный экран
              </button>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
