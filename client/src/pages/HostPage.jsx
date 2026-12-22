import React, { useEffect, useState, useRef } from 'react';
import {
  Play,
  Pause,
  SkipForward,
  Trophy,
  Plus,
  Edit3,
  Copy,
  Trash2,
  Users,
  Check,
  X,
  Upload,
  Download,
  LogOut,
  Clock,
  CheckCircle2,
  XCircle,
  History,
  LayoutGrid,
  ExternalLink,
  Tv
} from 'lucide-react';
import { api, getHostPin, setHostPin, clearHostPin } from '../lib/api.js';
import { getSocket } from '../lib/socket.js';
import { useCountdown } from '../lib/useCountdown.js';
import { navigate } from '../App.jsx';
import LeaderboardView from '../components/LeaderboardView.jsx';
import { applyTheme, getSavedTheme } from '../lib/themes.js';
import { ThemeSelect, ThemeGrid } from '../components/ThemePicker.jsx';

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];

function exportCsv(roomState) {
  const rows = [['Место', 'Игрок', 'Команда', 'Очки', 'Верных ответов']];
  for (const p of roomState.leaderboard.players) {
    rows.push([p.rank, p.name, p.teamName || '', p.score, p.correctCount]);
  }
  const csv =
    '\uFEFF' +
    rows
      .map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(';'))
      .join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `kviz-${roomState.code}-results.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export default function HostPage() {
  const [authed, setAuthed] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState('');

  const [tab, setTab] = useState('quizzes'); // 'quizzes' | 'history'
  const [quizzes, setQuizzes] = useState([]);
  const [activeRooms, setActiveRooms] = useState([]);
  const [history, setHistory] = useState([]);
  const [serverInfo, setServerInfo] = useState(null);

  // Launch modal
  const [launchQuiz, setLaunchQuiz] = useState(null);
  const [launchMode, setLaunchMode] = useState('solo');
  const [launchTeamScoring, setLaunchTeamScoring] = useState('average');
  const [launchSpeedBonus, setLaunchSpeedBonus] = useState(true);
  const [launchTheme, setLaunchTheme] = useState(getSavedTheme);
  const [uiTheme, setUiTheme] = useState(getSavedTheme);

  // Live room state
  const [roomState, setRoomState] = useState(null);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [selectedJoinOrigin, setSelectedJoinOrigin] = useState(window.location.origin);
  const [copiedLink, setCopiedLink] = useState(false);
  const [toast, setToast] = useState('');

  const importInputRef = useRef(null);

  const displayMs = useCountdown(
    roomState?.remainingMs,
    roomState?.isPaused,
    roomState?.phase,
    roomState?.serverTime
  );

  // Keep host UI synced with active room theme (or local preferred theme)
  useEffect(() => {
    const active = roomState?.settings?.theme || uiTheme;
    applyTheme(active, false);
  }, [roomState?.settings?.theme, uiTheme]);

  function showToast(msg) {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? '' : cur)), 2600);
  }

  // Auto-verify saved PIN on mount
  useEffect(() => {
    const saved = getHostPin();
    if (!saved) return;
    api
      .verifyPin(saved)
      .then(() => setAuthed(true))
      .catch(() => clearHostPin());
  }, []);

  // Load dashboard data once authed
  useEffect(() => {
    if (!authed) return;
    refreshDashboard();
  }, [authed]);

  // Socket listener for live room
  useEffect(() => {
    if (!authed) return;
    const socket = getSocket();

    const onHostState = (state) => {
      setRoomState(state);
    };

    const onConnect = () => {
      if (roomState?.code) {
        socket.emit('host:join', { code: roomState.code, pin: getHostPin() }, (res) => {
          if (res?.ok) setRoomState(res.state);
        });
      }
    };

    socket.on('host:state', onHostState);
    socket.on('connect', onConnect);

    return () => {
      socket.off('host:state', onHostState);
      socket.off('connect', onConnect);
    };
  }, [authed, roomState?.code]);

  // Default QR/invite base URL to LAN IP when opened via localhost
  useEffect(() => {
    const isLocalhost =
      window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
    if (isLocalhost && serverInfo?.lanUrl) {
      setSelectedJoinOrigin(serverInfo.lanUrl);
    } else {
      setSelectedJoinOrigin(window.location.origin);
    }
  }, [serverInfo?.lanUrl]);

  // Close launch modal on Escape
  useEffect(() => {
    if (!launchQuiz) return;
    const onKey = (e) => {
      if (e.key === 'Escape') setLaunchQuiz(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [launchQuiz]);

  // Generate QR when entering a room or switching LAN network
  useEffect(() => {
    if (!roomState?.code) {
      setQrDataUrl('');
      return;
    }
    const inviteUrl = `${selectedJoinOrigin}/?room=${roomState.code}`;
    api
      .getQrCode(inviteUrl)
      .then((res) => setQrDataUrl(res.dataUrl))
      .catch(() => setQrDataUrl(''));
  }, [roomState?.code, selectedJoinOrigin]);

  async function refreshDashboard() {
    try {
      const [qList, rList, hList, info] = await Promise.all([
        api.listQuizzes(),
        api.listRooms(),
        api.listHistory(),
        api.getServerInfo()
      ]);
      setQuizzes(qList);
      setActiveRooms(rList);
      setHistory(hList);
      setServerInfo(info);
    } catch (err) {
      if (err.status === 401) {
        clearHostPin();
        setAuthed(false);
      }
    }
  }

  async function handlePinSubmit(e) {
    e.preventDefault();
    setPinError('');
    try {
      await api.verifyPin(pinInput.trim());
      setHostPin(pinInput.trim());
      setAuthed(true);
    } catch (err) {
      setPinError(err.message || 'Неверный PIN');
    }
  }

  function attachToRoom(code) {
    const socket = getSocket();
    socket.emit('host:join', { code, pin: getHostPin() }, (res) => {
      if (res?.ok) {
        setRoomState(res.state);
      } else {
        showToast(res?.error || 'Не удалось открыть комнату');
        refreshDashboard();
      }
    });
  }

  async function handleStartRoom() {
    if (!launchQuiz) return;
    try {
      const created = await api.createRoom({
        quizId: launchQuiz.id,
        mode: launchMode,
        teamScoring: launchTeamScoring,
        speedBonus: launchSpeedBonus,
        theme: launchTheme
      });
      setLaunchQuiz(null);
      attachToRoom(created.code);
    } catch (err) {
      showToast(err.message || 'Не удалось создать комнату');
    }
  }

  function emitHost(event, extra = {}) {
    if (!roomState?.code) return;
    const socket = getSocket();
    socket.emit(event, { code: roomState.code, ...extra }, (res) => {
      if (res && !res.ok && res.error) showToast(res.error);
    });
  }

  async function handleCloseRoom() {
    if (!roomState?.code) return;
    if (!window.confirm('Закрыть комнату и отключить участников?')) return;
    try {
      await api.deleteRoom(roomState.code);
      setRoomState(null);
      refreshDashboard();
    } catch (err) {
      showToast(err.message || 'Не удалось закрыть комнату');
    }
  }

  async function handleDuplicateQuiz(id) {
    try {
      await api.duplicateQuiz(id);
      showToast('Копия квиза создана');
      refreshDashboard();
    } catch (err) {
      showToast(err.message || 'Не удалось создать копию');
    }
  }

  async function handleDeleteQuiz(quiz) {
    if (!window.confirm(`Удалить квиз «${quiz.title}»?`)) return;
    try {
      await api.deleteQuiz(quiz.id);
      showToast('Квиз удалён');
      refreshDashboard();
    } catch (err) {
      showToast(err.message || 'Не удалось удалить квиз');
    }
  }

  async function handleImportJson(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (!parsed.title || !Array.isArray(parsed.questions)) {
        throw new Error('Неверный формат файла квиза');
      }
      await api.createQuiz({
        title: parsed.title,
        description: parsed.description || '',
        questions: parsed.questions
      });
      showToast('Квиз импортирован');
      refreshDashboard();
    } catch (err) {
      showToast(err.message || 'Ошибка импорта JSON');
    }
  }

  function copyInviteLink() {
    if (!roomState?.code) return;
    const url = `${selectedJoinOrigin}/?room=${roomState.code}`;
    navigator.clipboard?.writeText(url);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2000);
  }

  // ---- PIN AUTH SCREEN ----
  if (!authed) {
    return (
      <div className="app-shell flex flex-col justify-between px-5 py-6 max-w-md mx-auto">
        <header className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[var(--accent-amber)]" />
            <span className="font-display text-sm">Квиз-студия</span>
          </div>
          <button
            type="button"
            onClick={() => navigate('/')}
            className="text-xs text-[var(--ink-muted)] underline underline-offset-4"
          >
            Вход для игрока
          </button>
        </header>

        <main className="my-auto py-8 animate-stage-in">
          <div className="surface-panel rounded-3xl p-6 space-y-5">
            <div>
              <h1 className="font-display text-xl">Панель ведущего</h1>
              <p className="text-sm text-[var(--ink-muted)] mt-1.5">
                Введите PIN-код для доступа к редактору и управлению играми.
              </p>
            </div>

            <form onSubmit={handlePinSubmit} className="space-y-4">
              <input
                type="password"
                inputMode="numeric"
                enterKeyHint="go"
                value={pinInput}
                onChange={(e) => setPinInput(e.target.value)}
                placeholder="Введите PIN"
                className="input-field w-full rounded-2xl px-4 py-3.5 text-center font-display tracking-[0.2em] placeholder:font-sans placeholder:tracking-normal"
                autoFocus
              />
              {pinError && <p className="text-sm text-[var(--signal-wrong)]">{pinError}</p>}
              <button
                type="submit"
                className="btn-tactile btn-primary w-full rounded-2xl py-3.5 text-base"
              >
                Войти
              </button>
            </form>
          </div>
        </main>

        <footer className="text-center text-xs text-[var(--ink-subtle)]">
          PIN задаётся переменной окружения HOST_PIN
        </footer>
      </div>
    );
  }

  // ---- LIVE HOST CONSOLE ----
  if (roomState) {
    const { phase, question, stats, leaderboard, settings, questionIndex, totalQuestions } = roomState;
    const isLastQuestion = questionIndex >= totalQuestions - 1;
    const secondsLeft = Math.ceil(displayMs / 1000);
    const inviteUrl = `${selectedJoinOrigin}/?room=${roomState.code}`;
    const isLocalhostHost =
      window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';

    return (
      <div className="app-shell flex flex-col">
        {/* Top Console Bar */}
        <header className="sticky top-0 z-20 surface-header backdrop-blur border-b border-[var(--border-hairline)]">
          <div className="max-w-6xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => {
                  setRoomState(null);
                  refreshDashboard();
                }}
                className="btn-tactile btn-secondary rounded-xl px-3 py-2 text-xs text-[var(--ink-muted)]"
              >
                ← Квизы
              </button>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-display text-sm text-[var(--accent-amber)] bg-[var(--accent-soft)] px-2.5 py-0.5 rounded-lg">
                    {roomState.code}
                  </span>
                  <span className="font-medium text-sm truncate">{roomState.quizTitle}</span>
                </div>
                <div className="text-xs text-[var(--ink-muted)] mt-0.5">
                  {settings.mode === 'team' ? 'Командный режим' : 'Индивидуальный режим'}
                  {phase !== 'LOBBY' && phase !== 'FINISHED'
                    ? ` · Вопрос ${questionIndex + 1} из ${totalQuestions}`
                    : ''}
                </div>
              </div>
            </div>

            {/* Stage controls */}
            <div className="flex items-center gap-2 flex-wrap">
              {phase === 'LOBBY' && (
                <button
                  type="button"
                  onClick={() => emitHost('host:start')}
                  className="btn-tactile btn-primary rounded-xl px-4 py-2.5 text-sm flex items-center gap-2"
                >
                  <Play className="w-4 h-4 fill-current" />
                  Начать квиз
                </button>
              )}

              {phase === 'QUESTION' && (
                <>
                  <button
                    type="button"
                    onClick={() => emitHost('host:toggle-pause')}
                    className="btn-tactile btn-secondary rounded-xl px-3.5 py-2.5 text-sm flex items-center gap-1.5"
                  >
                    {roomState.isPaused ? (
                      <>
                        <Play className="w-4 h-4" /> Продолжить
                      </>
                    ) : (
                      <>
                        <Pause className="w-4 h-4" /> Пауза
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => emitHost('host:end-question')}
                    className="btn-tactile btn-primary rounded-xl px-4 py-2.5 text-sm flex items-center gap-1.5"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    Показать ответ
                  </button>
                </>
              )}

              {phase === 'REVIEW' && (
                <>
                  <button
                    type="button"
                    onClick={() => emitHost('host:leaderboard')}
                    className="btn-tactile btn-secondary rounded-xl px-3.5 py-2.5 text-sm flex items-center gap-1.5"
                  >
                    <Trophy className="w-4 h-4" />
                    Рейтинг
                  </button>
                  <button
                    type="button"
                    onClick={() => emitHost(isLastQuestion ? 'host:finish' : 'host:next')}
                    className="btn-tactile btn-primary rounded-xl px-4 py-2.5 text-sm flex items-center gap-1.5"
                  >
                    <SkipForward className="w-4 h-4" />
                    {isLastQuestion ? 'Итоги на экраны' : 'Следующий вопрос'}
                  </button>
                </>
              )}

              {phase === 'LEADERBOARD' && (
                <button
                  type="button"
                  onClick={() => emitHost(isLastQuestion ? 'host:finish' : 'host:next')}
                  className="btn-tactile btn-primary rounded-xl px-4 py-2.5 text-sm flex items-center gap-1.5"
                >
                  <SkipForward className="w-4 h-4" />
                  {isLastQuestion ? 'Итоги на экраны' : 'Следующий вопрос'}
                </button>
              )}

              {phase === 'FINISHED' && (
                <button
                  type="button"
                  onClick={() => exportCsv(roomState)}
                  className="btn-tactile btn-primary rounded-xl px-4 py-2.5 text-sm flex items-center gap-1.5"
                >
                  <Download className="w-4 h-4" />
                  Скачать CSV
                </button>
              )}

              <ThemeSelect
                value={settings.theme || 'studio'}
                label="Тема комнаты (применяется у всех игроков и на ТВ)"
                onChange={(t) => emitHost('host:set-theme', { theme: t })}
              />

              <a
                href={`/screen?room=${roomState.code}`}
                target="_blank"
                rel="noreferrer"
                className="btn-tactile btn-secondary rounded-xl px-3.5 py-2.5 text-sm flex items-center gap-1.5"
                title="Открыть экран для проектора или ТВ в новой вкладке"
              >
                <Tv className="w-4 h-4 text-[var(--accent-amber)]" />
                <span className="hidden sm:inline">Экран ТВ</span>
              </a>

              <button
                type="button"
                onClick={handleCloseRoom}
                aria-label="Закрыть комнату"
                className="btn-tactile btn-secondary rounded-xl px-3 py-2.5 text-sm text-[var(--signal-wrong)]"
                title="Закрыть комнату"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          </div>
        </header>

        <main className="max-w-6xl w-full mx-auto px-4 py-6 grid grid-cols-1 lg:grid-cols-12 gap-6 flex-1">
          {/* Left main stage (8 cols) */}
          <div className="lg:col-span-8 space-y-5">
            {phase === 'LOBBY' && (
              <div className="surface-panel rounded-3xl p-6 sm:p-8 flex flex-col sm:flex-row items-center gap-6 animate-stage-in">
                {qrDataUrl && (
                  <div className="bg-[#f2efe9] p-3 rounded-2xl shrink-0">
                    <img src={qrDataUrl} alt="QR-код комнаты" className="w-44 h-44 block" />
                  </div>
                )}
                <div className="space-y-4 text-center sm:text-left min-w-0 flex-1">
                  <div>
                    <div className="text-xs text-[var(--ink-muted)]">Код комнаты для входа</div>
                    <div className="font-display text-4xl sm:text-5xl text-[var(--accent-amber)] tracking-[0.12em] mt-1">
                      {roomState.code}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="text-xs text-[var(--ink-muted)] break-all bg-[var(--bg-input)] border border-[var(--border-hairline)] rounded-xl px-3 py-2">
                      {inviteUrl}
                    </div>
                    <div className="flex flex-wrap gap-2 justify-center sm:justify-start">
                      <button
                        type="button"
                        onClick={copyInviteLink}
                        className="btn-tactile btn-secondary rounded-xl px-3.5 py-2 text-sm flex items-center gap-1.5"
                      >
                        {copiedLink ? <Check className="w-4 h-4 text-[var(--signal-correct)]" /> : <Copy className="w-4 h-4" />}
                        {copiedLink ? 'Ссылка скопирована' : 'Скопировать ссылку'}
                      </button>
                      <a
                        href={`/screen?room=${roomState.code}`}
                        target="_blank"
                        rel="noreferrer"
                        className="btn-tactile btn-secondary rounded-xl px-3.5 py-2 text-sm flex items-center gap-1.5"
                      >
                        <Tv className="w-4 h-4 text-[var(--accent-amber)]" />
                        Экран ТВ / Проектор
                      </a>
                      <a
                        href={inviteUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="btn-tactile btn-secondary rounded-xl px-3.5 py-2 text-sm flex items-center gap-1.5"
                      >
                        <ExternalLink className="w-4 h-4" />
                        Открыть как игрок
                      </a>
                    </div>
                  </div>

                  {isLocalhostHost && serverInfo?.lanUrls?.length > 0 && (
                    <div className="pt-1 flex flex-wrap items-center gap-2 justify-center sm:justify-start text-xs text-[var(--ink-muted)]">
                      <span>Адрес для смартфонов (Wi-Fi):</span>
                      <select
                        aria-label="Выбор сетевого адреса для QR-кода"
                        value={selectedJoinOrigin}
                        onChange={(e) => setSelectedJoinOrigin(e.target.value)}
                        className="bg-[var(--bg-input)] border border-[var(--border-hairline)] rounded-lg px-2.5 py-1 text-xs text-[var(--ink-primary)]"
                      >
                        {serverInfo.lanUrls.map((net) => (
                          <option key={net.url} value={net.url}>
                            {net.address} ({net.name}
                            {net.isVirtual ? ' · вирт.' : ''})
                          </option>
                        ))}
                        <option value={window.location.origin}>localhost (только этот ПК)</option>
                      </select>
                    </div>
                  )}
                </div>
              </div>
            )}

            {(phase === 'QUESTION' || phase === 'REVIEW') && question && (
              <div className="space-y-5 animate-stage-in">
                {/* Question Card */}
                <div className="surface-panel rounded-3xl p-6 space-y-4">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 text-xs text-[var(--ink-muted)]">
                      <span className="px-2.5 py-1 rounded-lg bg-[var(--bg-elevated)] text-[var(--ink-primary)]">
                        Вопрос {questionIndex + 1} / {totalQuestions}
                      </span>
                      <span>
                        {question.type === 'single'
                          ? 'Один вариант'
                          : question.type === 'multiple'
                            ? 'Несколько вариантов'
                            : 'Текстовый ответ'}
                      </span>
                      <span>· {question.points} б.</span>
                    </div>

                    {phase === 'QUESTION' && (
                      <div className="font-display tabular-nums text-xl text-[var(--accent-amber)] flex items-center gap-1.5">
                        <Clock className="w-5 h-5" />
                        <span>{secondsLeft}с</span>
                      </div>
                    )}
                  </div>

                  <h2 className="text-xl font-semibold leading-snug">{question.text}</h2>

                  {question.imageUrl && (
                    <div className="rounded-2xl overflow-hidden bg-[var(--bg-stage)] border border-[var(--border-hairline)]">
                      <img
                        src={question.imageUrl}
                        alt=""
                        className="max-h-64 object-contain mx-auto"
                      />
                    </div>
                  )}

                  {/* Option distribution */}
                  {question.type !== 'text' && (
                    <div className="space-y-2.5 pt-2">
                      {question.options.map((opt, idx) => {
                        const isCorrect = (question.correct || []).includes(idx);
                        const count = stats?.optionCounts?.[idx] ?? 0;
                        const total = Math.max(1, stats?.answeredCount || 0);
                        const pct = Math.round((count / total) * 100);

                        return (
                          <div
                            key={idx}
                            className={`rounded-2xl p-3.5 border relative overflow-hidden ${
                              isCorrect
                                ? 'border-[var(--signal-correct)]/60 bg-[var(--signal-correct-bg)]'
                                : 'border-[var(--border-hairline)] bg-[var(--bg-input)]'
                            }`}
                          >
                            <div
                              className="absolute inset-y-0 left-0 opacity-15 transition-[width] duration-300"
                              style={{
                                width: `${stats?.answeredCount ? pct : 0}%`,
                                backgroundColor: isCorrect ? '#34c77b' : '#f2a93b'
                              }}
                            />
                            <div className="relative flex items-center justify-between gap-3">
                              <div className="flex items-center gap-3 min-w-0">
                                <span className="font-display text-xs text-[var(--ink-muted)] w-5">
                                  {LETTERS[idx] || idx + 1}
                                </span>
                                <span className="text-sm font-medium">{opt}</span>
                                {isCorrect && (
                                  <Check className="w-4 h-4 text-[var(--signal-correct)] shrink-0" />
                                )}
                              </div>
                              <span className="font-display text-xs text-[var(--ink-muted)] shrink-0">
                                {count} ({stats?.answeredCount ? pct : 0}%)
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {question.type === 'text' && (
                    <div className="rounded-2xl bg-[var(--signal-correct-bg)] border border-[var(--signal-correct)]/40 px-4 py-3 text-sm">
                      <span className="text-[var(--signal-correct)]">Эталонные ответы: </span>
                      <span className="font-medium">{(question.correct || []).join(' / ')}</span>
                    </div>
                  )}
                </div>

                {/* Live responses & manual override */}
                <div className="surface-panel rounded-3xl p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold">
                      Ответы участников ({stats?.answeredCount ?? 0} из {stats?.totalPlayers ?? 0})
                    </h3>
                    <span className="text-xs text-[var(--signal-correct)]">
                      Верно: {stats?.correctCount ?? 0}
                    </span>
                  </div>

                  {!stats?.responses?.length ? (
                    <p className="text-sm text-[var(--ink-muted)] py-3">Пока никто не ответил…</p>
                  ) : (
                    <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                      {stats.responses.map((r) => {
                        const formattedVal =
                          question.type === 'single'
                            ? LETTERS[r.value] || String(r.value)
                            : question.type === 'multiple'
                              ? (Array.isArray(r.value) ? r.value : [])
                                  .map((i) => LETTERS[i] || i)
                                  .join(', ')
                              : String(r.value);

                        return (
                          <div
                            key={r.playerId}
                            className="rounded-xl bg-[var(--bg-input)] border border-[var(--border-hairline)] px-3.5 py-2.5 flex items-center justify-between gap-3"
                          >
                            <div className="min-w-0">
                              <div className="text-sm font-medium truncate">
                                {r.playerName}
                                {r.teamName && (
                                  <span className="text-xs text-[var(--ink-muted)] ml-2">
                                    ({r.teamName})
                                  </span>
                                )}
                              </div>
                              <div className="text-xs text-[var(--ink-muted)] mt-0.5 break-words">
                                Ответ: <span className="text-[var(--ink-primary)]">{formattedVal}</span> ·{' '}
                                {(r.elapsedMs / 1000).toFixed(1)}с
                              </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              <span
                                className={`font-display text-xs ${
                                  r.isCorrect ? 'text-[var(--signal-correct)]' : 'text-[var(--ink-muted)]'
                                }`}
                              >
                                +{r.pointsEarned}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  emitHost('host:override', {
                                    questionId: question.id,
                                    playerId: r.playerId,
                                    isCorrect: !r.isCorrect
                                  })
                                }
                                className={`btn-tactile rounded-lg px-2.5 py-1.5 text-xs flex items-center gap-1 border ${
                                  r.isCorrect
                                    ? 'bg-[var(--signal-correct-bg)] border-[var(--signal-correct)]/50 text-[var(--signal-correct)]'
                                    : 'bg-[var(--signal-wrong-bg)] border-[var(--signal-wrong)]/50 text-[var(--signal-wrong)]'
                                }`}
                                title="Нажмите, чтобы вручную засчитать или отклонить ответ"
                              >
                                {r.isCorrect ? (
                                  <>
                                    <CheckCircle2 className="w-3.5 h-3.5" /> Зачтено
                                  </>
                                ) : (
                                  <>
                                    <XCircle className="w-3.5 h-3.5" /> Не зачтено
                                  </>
                                )}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}

            {(phase === 'LEADERBOARD' || phase === 'FINISHED') && (
              <div className="surface-panel rounded-3xl p-6 space-y-4 animate-stage-in">
                <h2 className="font-display text-xl">
                  {phase === 'FINISHED' ? 'Итоговые результаты (выведены участникам)' : 'Промежуточный рейтинг'}
                </h2>
                <LeaderboardView
                  leaderboard={leaderboard}
                  mode={settings.mode}
                  teamScoring={settings.teamScoring}
                  isFinal={phase === 'FINISHED'}
                />
              </div>
            )}
          </div>

          {/* Right sidebar: Connected Players & Teams (4 cols) */}
          <aside className="lg:col-span-4 space-y-4">
            <div className="surface-panel rounded-3xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold flex items-center gap-2">
                  <Users className="w-4 h-4 text-[var(--accent-amber)]" />
                  Участники ({leaderboard.players.length})
                </h3>
                {settings.mode === 'team' && (
                  <span className="text-xs text-[var(--ink-muted)]">
                    Команд: {leaderboard.teams.length}
                  </span>
                )}
              </div>

              {leaderboard.players.length === 0 ? (
                <p className="text-sm text-[var(--ink-muted)] py-4 text-center">
                  Ждём подключения игроков по коду {roomState.code}…
                </p>
              ) : (
                <div className="space-y-2 max-h-[60dvh] overflow-y-auto pr-1">
                  {leaderboard.players.map((p) => (
                    <div
                      key={p.id}
                      className="rounded-xl bg-[var(--bg-input)] border border-[var(--border-hairline)] px-3 py-2.5 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${
                              p.connected ? 'bg-[var(--signal-correct)]' : 'bg-[#626d84]'
                            }`}
                          />
                          <span className="text-sm font-medium truncate">{p.name}</span>
                        </div>
                        {settings.mode === 'team' && leaderboard.teams.length > 0 && (
                          <select
                            value={p.teamId || ''}
                            onChange={(e) =>
                              emitHost('host:move-team', {
                                playerId: p.id,
                                teamId: e.target.value
                              })
                            }
                            className="mt-1.5 bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-lg px-2 py-1 text-xs text-[var(--ink-muted)] max-w-full"
                          >
                            {leaderboard.teams.map((t) => (
                              <option key={t.id} value={t.id}>
                                {t.name}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-display text-xs text-[var(--ink-primary)]">{p.score}</span>
                        <button
                          type="button"
                          onClick={() => emitHost('host:kick', { playerId: p.id })}
                          className="p-1 text-[var(--ink-subtle)] hover:text-[var(--signal-wrong)]"
                          title="Удалить из комнаты"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </aside>
        </main>

        {toast && (
          <div className="fixed bottom-5 left-1/2 -translate-x-1/2 bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm px-4 py-2.5 rounded-2xl shadow-xl z-50">
            {toast}
          </div>
        )}
      </div>
    );
  }

  // ---- HOST DASHBOARD (QUIZ LIBRARY & HISTORY) ----
  return (
    <div className="app-shell flex flex-col">
      <header className="border-b border-[var(--border-hairline)] surface-header backdrop-blur sticky top-0 z-20">
        <div className="max-w-5xl mx-auto px-4 py-3.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[var(--accent-amber)]" />
            <span className="font-display text-sm">Квиз-студия · Ведущий</span>
          </div>

          <div className="flex items-center gap-2">
            <ThemeSelect
              value={uiTheme}
              onChange={(t) => {
                setUiTheme(t);
                setLaunchTheme(t);
                applyTheme(t, true);
              }}
            />
            <button
              type="button"
              onClick={() => navigate('/')}
              className="btn-tactile btn-secondary rounded-xl px-3 py-2 text-xs"
            >
              Экран игрока
            </button>
            <button
              type="button"
              onClick={() => {
                clearHostPin();
                setAuthed(false);
              }}
              className="btn-tactile btn-secondary rounded-xl p-2 text-[var(--ink-muted)]"
              title="Выйти"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-5xl w-full mx-auto px-4 py-6 space-y-6 flex-1">
        {/* Active rooms banner */}
        {activeRooms.length > 0 && (
          <div className="rounded-3xl bg-[var(--accent-surface)] border border-[var(--accent-amber)]/50 p-4 space-y-2.5">
            <div className="text-xs font-medium text-[var(--accent-amber)]">Активные комнаты</div>
            <div className="flex flex-wrap gap-2.5">
              {activeRooms.map((r) => (
                <button
                  key={r.code}
                  type="button"
                  onClick={() => attachToRoom(r.code)}
                  className="btn-tactile surface-panel rounded-2xl px-4 py-2.5 text-left flex items-center gap-3"
                >
                  <span className="font-display text-base text-[var(--accent-amber)]">{r.code}</span>
                  <div>
                    <div className="text-sm font-medium">{r.quizTitle}</div>
                    <div className="text-xs text-[var(--ink-muted)]">
                      {r.playerCount} уч. · Вернуться в пульт
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Tabs & primary actions */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex rounded-xl p-1 surface-panel">
            <button
              type="button"
              onClick={() => setTab('quizzes')}
              className={`btn-tactile flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-medium ${
                tab === 'quizzes' ? 'bg-[var(--bg-elevated)] text-[var(--ink-primary)]' : 'text-[var(--ink-muted)]'
              }`}
            >
              <LayoutGrid className="w-4 h-4" />
              Квизы ({quizzes.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('history')}
              className={`btn-tactile flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-medium ${
                tab === 'history' ? 'bg-[var(--bg-elevated)] text-[var(--ink-primary)]' : 'text-[var(--ink-muted)]'
              }`}
            >
              <History className="w-4 h-4" />
              История ({history.length})
            </button>
          </div>

          <div className="flex items-center gap-2">
            <input
              ref={importInputRef}
              type="file"
              accept="application/json"
              onChange={handleImportJson}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              className="btn-tactile btn-secondary rounded-xl px-3.5 py-2.5 text-sm flex items-center gap-1.5"
            >
              <Upload className="w-4 h-4" />
              Импорт JSON
            </button>
            <button
              type="button"
              onClick={() => navigate('/host/editor')}
              className="btn-tactile btn-primary rounded-xl px-4 py-2.5 text-sm flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4" />
              Новый квиз
            </button>
          </div>
        </div>

        {/* Quiz list */}
        {tab === 'quizzes' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {quizzes.length === 0 ? (
              <div className="md:col-span-2 surface-panel rounded-3xl p-10 text-center space-y-3">
                <p className="text-base font-medium">Квизов пока нет</p>
                <p className="text-sm text-[var(--ink-muted)]">
                  Создайте свой первый квиз в редакторе или импортируйте JSON-файл.
                </p>
              </div>
            ) : (
              quizzes.map((quiz) => (
                <div
                  key={quiz.id}
                  className="surface-panel rounded-3xl p-5 flex flex-col justify-between gap-4"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <h2 className="font-display text-base leading-snug">{quiz.title}</h2>
                      <span className="text-xs px-2.5 py-1 rounded-lg bg-[var(--bg-elevated)] text-[var(--ink-muted)] shrink-0">
                        {quiz.questionCount} вопр.
                      </span>
                    </div>
                    {quiz.description && (
                      <p className="text-sm text-[var(--ink-muted)] line-clamp-2">{quiz.description}</p>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--border-hairline)]">
                    <button
                      type="button"
                      disabled={quiz.questionCount === 0}
                      onClick={() => setLaunchQuiz(quiz)}
                      className="btn-tactile btn-primary rounded-xl px-4 py-2 text-sm flex items-center gap-1.5 disabled:opacity-40"
                    >
                      <Play className="w-4 h-4 fill-current" />
                      Запустить
                    </button>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => navigate(`/host/editor/${quiz.id}`)}
                        className="btn-tactile btn-secondary rounded-xl p-2"
                        title="Редактировать"
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDuplicateQuiz(quiz.id)}
                        className="btn-tactile btn-secondary rounded-xl p-2"
                        title="Дублировать"
                      >
                        <Copy className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteQuiz(quiz)}
                        className="btn-tactile btn-secondary rounded-xl p-2 text-[var(--signal-wrong)]"
                        title="Удалить"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {/* History list */}
        {tab === 'history' && (
          <div className="space-y-3">
            {history.length === 0 ? (
              <div className="surface-panel rounded-3xl p-10 text-center text-sm text-[var(--ink-muted)]">
                Здесь появятся завершённые игры и итоговые таблицы
              </div>
            ) : (
              history.map((item) => {
                const winner =
                  item.mode === 'team'
                    ? item.results?.teams?.[0]
                    : item.results?.players?.[0];
                return (
                  <div
                    key={item.id}
                    className="surface-panel rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div>
                      <div className="font-medium">{item.quizTitle}</div>
                      <div className="text-xs text-[var(--ink-muted)] mt-0.5">
                        {new Date(item.finishedAt).toLocaleString('ru-RU')} ·{' '}
                        {item.mode === 'team' ? 'Командный' : 'Индивидуальный'} · Участников:{' '}
                        {item.results?.players?.length || 0}
                      </div>
                    </div>
                    {winner && (
                      <div className="flex items-center gap-2 text-sm bg-[var(--accent-surface)] border border-[var(--accent-amber)]/40 px-3 py-1.5 rounded-xl">
                        <Trophy className="w-4 h-4 text-[var(--accent-amber)]" />
                        <span>{winner.name}</span>
                        <span className="font-display text-xs text-[var(--accent-amber)]">
                          {winner.score}
                        </span>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}
      </main>

      {/* Launch Game Modal */}
      {launchQuiz && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Настройки запуска игры"
          onClick={(e) => {
            if (e.target === e.currentTarget) setLaunchQuiz(null);
          }}
          className="fixed inset-0 z-40 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="surface-panel rounded-3xl p-6 max-w-lg w-full max-h-[90dvh] overflow-y-auto space-y-5 animate-stage-in">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="font-display text-lg">Настройки игры</h2>
                <p className="text-sm text-[var(--ink-muted)] mt-0.5">{launchQuiz.title}</p>
              </div>
              <button
                type="button"
                onClick={() => setLaunchQuiz(null)}
                className="p-1 text-[var(--ink-muted)]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-4">
              <div>
                <label className="block text-xs text-[var(--ink-muted)] mb-2">Формат участия</label>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    { id: 'solo', label: 'Каждый за себя' },
                    { id: 'team', label: 'Командный' }
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setLaunchMode(opt.id)}
                      className={`btn-tactile rounded-2xl py-3 px-3 text-sm font-medium border ${
                        launchMode === opt.id
                          ? 'bg-[var(--accent-surface)] border-[var(--accent-amber)] text-[var(--ink-primary)]'
                          : 'bg-[var(--bg-input)] border-[var(--border-hairline)] text-[var(--ink-muted)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {launchMode === 'team' && (
                <div>
                  <label className="block text-xs text-[var(--ink-muted)] mb-2">
                    Подсчёт очков команды
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      { id: 'average', label: 'Средний балл' },
                      { id: 'sum', label: 'Сумма баллов' }
                    ].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setLaunchTeamScoring(opt.id)}
                        className={`btn-tactile rounded-2xl py-2.5 px-3 text-sm border ${
                          launchTeamScoring === opt.id
                            ? 'bg-[var(--accent-surface)] border-[var(--accent-amber)] text-[var(--ink-primary)]'
                            : 'bg-[var(--bg-input)] border-[var(--border-hairline)] text-[var(--ink-muted)]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  <p className="text-xs text-[var(--ink-subtle)] mt-1.5">
                    Участники сами создают команды или выбирают существующую при входе.
                  </p>
                </div>
              )}

              <label className="flex items-center justify-between gap-3 rounded-2xl bg-[var(--bg-input)] border border-[var(--border-hairline)] px-4 py-3 cursor-pointer">
                <div>
                  <div className="text-sm font-medium">Бонус за скорость</div>
                  <div className="text-xs text-[var(--ink-muted)]">До +50% баллов за быстрый верный ответ</div>
                </div>
                <input
                  type="checkbox"
                  checked={launchSpeedBonus}
                  onChange={(e) => setLaunchSpeedBonus(e.target.checked)}
                  className="w-5 h-5 accent-[var(--accent-amber)]"
                />
              </label>

              <div>
                <label className="block text-xs text-[var(--ink-muted)] mb-2">
                  Тема оформления (для всех участников и ТВ-экрана)
                </label>
                <ThemeGrid
                  value={launchTheme}
                  onChange={(t) => {
                    setLaunchTheme(t);
                    setUiTheme(t);
                    applyTheme(t, true);
                  }}
                />
              </div>
            </div>

            <button
              type="button"
              onClick={handleStartRoom}
              className="btn-tactile btn-primary w-full rounded-2xl py-3.5 text-base"
            >
              Открыть комнату
            </button>
          </div>
        </div>
      )}

      {toast && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm px-4 py-2.5 rounded-2xl shadow-xl z-50">
          {toast}
        </div>
      )}
    </div>
  );
}
