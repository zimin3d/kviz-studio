import React, { useEffect, useState, useRef, useMemo } from 'react';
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
  CheckCircle2,
  XCircle,
  History,
  LayoutGrid,
  ExternalLink,
  Tv,
  Eye,
  EyeOff,
  Volume2,
  VolumeX,
  MoreHorizontal,
  ChevronDown,
  ChevronUp,
  FileJson,
  QrCode,
  Music,
  Zap,
  StickyNote,
  Image as ImageIcon,
  Clock
} from 'lucide-react';
import { api, getHostPin, setHostPin, clearHostPin } from '../lib/api.js';
import { getSocket } from '../lib/socket.js';
import { navigate } from '../App.jsx';
import LeaderboardView from '../components/LeaderboardView.jsx';
import ConfirmDialog from '../components/ConfirmDialog.jsx';
import ResultCardModal from '../components/ResultCardModal.jsx';
import { ThemeSelect, ThemeGrid } from '../components/ThemePicker.jsx';
import { CountdownBadge, CountdownProgressBar } from '../components/CountdownWidgets.jsx';
import { applyTheme, getSavedTheme } from '../lib/themes.js';
import { getSoundEnabled, setSoundEnabled, playSound } from '../lib/sound.js';

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const APP_VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '';

function sanitizeCsvCell(value) {
  const str = String(value ?? '');
  const guarded = /^(?:[=+\-@\t\r\n]|\s+[=+\-@])/.test(str) ? `'${str}` : str;
  return `"${guarded.replace(/"/g, '""')}"`;
}

function exportLeaderboardCsv(players, filename) {
  const rows = [['Место', 'Игрок', 'Команда', 'Очки', 'Верных ответов']];
  for (const p of players || []) {
    rows.push([p.rank, p.name, p.teamName || '', p.score, p.correctCount]);
  }
  const csv = '\uFEFF' + rows.map((r) => r.map(sanitizeCsvCell).join(';')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function downloadSampleQuizJson() {
  const sample = {
    title: 'Пример викторины',
    description: 'Шаблон JSON для импорта в Квиз-студию',
    questions: [
      {
        type: 'single',
        text: 'Какая планета ближе всего к Солнцу?',
        options: ['Венера', 'Меркурий', 'Марс', 'Земля'],
        correct: [1],
        explanation: 'Меркурий — ближайшая к Солнцу планета.',
        timeLimit: 45,
        points: 100
      },
      {
        type: 'text',
        text: 'Столица Японии?',
        options: [],
        correct: ['Токио', 'Tokyo'],
        explanation: 'Токио.',
        timeLimit: 60,
        points: 150
      }
    ]
  };
  const blob = new Blob([JSON.stringify(sample, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'quiz-template.json';
  a.click();
  URL.revokeObjectURL(url);
}

function normalizeAnswerKey(val) {
  return String(val || '')
    .trim()
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/\s+/g, ' ');
}

export default function HostPage() {
  const [authed, setAuthed] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [pinLoading, setPinLoading] = useState(false);
  const [pinError, setPinError] = useState('');

  const [tab, setTab] = useState('quizzes'); // 'quizzes' | 'history'
  const [quizzes, setQuizzes] = useState([]);
  const [activeRooms, setActiveRooms] = useState([]);
  const [history, setHistory] = useState([]);
  const [expandedHistoryId, setExpandedHistoryId] = useState(null);
  const [serverInfo, setServerInfo] = useState(null);

  // Launch modal
  const [launchQuiz, setLaunchQuiz] = useState(null);
  const [launchMode, setLaunchMode] = useState('solo');
  const [launchTeamScoring, setLaunchTeamScoring] = useState('average');
  const [launchSpeedBonus, setLaunchSpeedBonus] = useState(true);
  const [launchStreakBonus, setLaunchStreakBonus] = useState(true);
  const [launchMusic, setLaunchMusic] = useState(false);
  const [launchTheme, setLaunchTheme] = useState(getSavedTheme);
  const [uiTheme, setUiTheme] = useState(getSavedTheme);

  // Live room state & host UX controls
  const [roomState, setRoomState] = useState(null);
  const [connected, setConnected] = useState(true);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [selectedJoinOrigin, setSelectedJoinOrigin] = useState(window.location.origin);
  const [copiedLink, setCopiedLink] = useState(false);
  const [hideAnswerSpoiler, setHideAnswerSpoiler] = useState(true);
  const [roomMenuOpen, setRoomMenuOpen] = useState(false);
  const [resultCardOpen, setResultCardOpen] = useState(false);
  const [pendingKickId, setPendingKickId] = useState(null);
  const [confirmDialog, setConfirmDialog] = useState(null);
  const [hostSoundOn, setHostSoundOn] = useState(() => getSoundEnabled('host'));
  const [toast, setToast] = useState('');

  const importInputRef = useRef(null);
  const prevPhaseRef = useRef(null);

  // Keep host UI synced with active room theme (or local preferred theme)
  useEffect(() => {
    const active = roomState?.settings?.theme || uiTheme;
    applyTheme(active, false);
  }, [roomState?.settings?.theme, uiTheme]);

  function showToast(msg) {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? '' : cur)), 3200);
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

  // Socket listener for live room + disconnect alert (F2)
  useEffect(() => {
    if (!authed) return;
    const socket = getSocket();

    const onHostState = (state) => {
      setRoomState(state);
    };

    const onConnect = () => {
      setConnected(true);
      if (roomState?.code) {
        socket.emit('host:join', { code: roomState.code, pin: getHostPin() }, (res) => {
          if (res?.ok) setRoomState(res.state);
        });
      }
    };

    const onDisconnect = () => setConnected(false);

    socket.on('host:state', onHostState);
    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);

    return () => {
      socket.off('host:state', onHostState);
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
    };
  }, [authed, roomState?.code]);

  // Host optional sound cues when enabled
  useEffect(() => {
    if (!roomState) return;
    const curKey = `${roomState.phase}:${roomState.questionIndex}`;
    const prevKey = prevPhaseRef.current;
    prevPhaseRef.current = curKey;
    if (!prevKey || prevKey === curKey) return;

    if (roomState.phase === 'QUESTION') playSound('questionStart', 'host');
    else if (roomState.phase === 'REVIEW') playSound('reveal', 'host');
    else if (roomState.phase === 'LEADERBOARD') playSound('leaderboard', 'host');
    else if (roomState.phase === 'FINISHED') playSound('fanfare', 'host');
  }, [roomState?.phase, roomState?.questionIndex]);

  // Keyboard / Presentation Clicker shortcuts for live room (F20)
  useEffect(() => {
    if (!roomState) return;
    const onKeyDown = (e) => {
      if (confirmDialog || roomMenuOpen || resultCardOpen) return;
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.code === 'Space' && roomState.phase === 'QUESTION') {
        e.preventDefault();
        emitHost('host:toggle-pause');
      } else if (e.key === 'ArrowRight' || e.key === 'PageDown') {
        e.preventDefault();
        const isLast = roomState.questionIndex >= roomState.totalQuestions - 1;
        if (roomState.phase === 'LOBBY') {
          emitHost('host:start');
        } else if (roomState.phase === 'QUESTION') {
          emitHost('host:end-question');
        } else if (roomState.phase === 'REVIEW' || roomState.phase === 'LEADERBOARD') {
          emitHost(isLast ? 'host:finish' : 'host:next');
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [roomState, confirmDialog, roomMenuOpen, resultCardOpen]);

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

  // Close launch modal / room menu on Escape
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') {
        if (launchQuiz) setLaunchQuiz(null);
        if (roomMenuOpen) setRoomMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [launchQuiz, roomMenuOpen]);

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
    if (!pinInput.trim()) return;
    setPinError('');
    setPinLoading(true);
    try {
      await api.verifyPin(pinInput.trim());
      setHostPin(pinInput.trim());
      setAuthed(true);
    } catch (err) {
      setPinError(err.message || 'Неверный PIN');
    } finally {
      setPinLoading(false);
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
        streakBonus: launchStreakBonus,
        music: launchMusic,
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
    let acked = false;
    const timer = setTimeout(() => {
      if (!acked) {
        showToast('Сервер не ответил вовремя — проверьте подключение');
      }
    }, 4000);

    socket.emit(event, { code: roomState.code, ...extra }, (res) => {
      acked = true;
      clearTimeout(timer);
      if (res && !res.ok && res.error) showToast(res.error);
    });
  }

  function requestCloseRoom() {
    if (!roomState?.code) return;
    setRoomMenuOpen(false);
    setConfirmDialog({
      title: `Закрыть комнату ${roomState.code}?`,
      description: 'Все подключённые участники и ТВ-экран будут отключены от этой сессии.',
      confirmLabel: 'Закрыть комнату',
      danger: true,
      onConfirm: async () => {
        setConfirmDialog(null);
        try {
          await api.deleteRoom(roomState.code);
          setRoomState(null);
          refreshDashboard();
        } catch (err) {
          showToast(err.message || 'Не удалось закрыть комнату');
        }
      }
    });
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

  function requestDeleteQuiz(quiz) {
    setConfirmDialog({
      title: `Удалить квиз «${quiz.title}»?`,
      description: 'Квиз и все его вопросы будут удалены без возможности восстановления.',
      confirmLabel: 'Удалить квиз',
      danger: true,
      onConfirm: async () => {
        setConfirmDialog(null);
        try {
          await api.deleteQuiz(quiz.id);
          showToast('Квиз удалён');
          refreshDashboard();
        } catch (err) {
          showToast(err.message || 'Не удалось удалить квиз');
        }
      }
    });
  }

  async function handleImportJson(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (!parsed || typeof parsed.title !== 'string' || !parsed.title.trim()) {
        throw new Error('В JSON отсутствует строковое поле "title" (название квиза)');
      }
      if (!Array.isArray(parsed.questions) || parsed.questions.length === 0) {
        throw new Error('В JSON отсутствует непустой массив "questions"');
      }
      const badIdx = parsed.questions.findIndex((q) => !q || typeof q.text !== 'string' || !q.text.trim());
      if (badIdx !== -1) {
        throw new Error(`Вопрос №${badIdx + 1}: отсутствует текст вопроса ("text")`);
      }
      await api.createQuiz({
        title: parsed.title,
        description: parsed.description || '',
        questions: parsed.questions
      });
      showToast(`Квиз «${parsed.title}» импортирован`);
      refreshDashboard();
    } catch (err) {
      showToast(err.message || 'Ошибка чтения JSON-файла');
    }
  }

  function copyInviteLink() {
    if (!roomState?.code) return;
    const url = `${selectedJoinOrigin}/?room=${roomState.code}`;
    navigator.clipboard?.writeText(url);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2000);
  }

  function toggleHostSound() {
    const next = !hostSoundOn;
    setHostSoundOn(next);
    setSoundEnabled('host', next);
    if (next) playSound('questionStart', 'host');
  }

  function handleKickClick(playerId) {
    if (pendingKickId === playerId) {
      setPendingKickId(null);
      emitHost('host:kick', { playerId });
    } else {
      setPendingKickId(playerId);
      setTimeout(() => {
        setPendingKickId((cur) => (cur === playerId ? null : cur));
      }, 3200);
    }
  }

  // Group identical text responses for 1-click batch grading (F7)
  const groupedTextResponses = useMemo(() => {
    if (!roomState?.question || roomState.question.type !== 'text' || !roomState.stats?.responses) {
      return [];
    }
    const groups = new Map();
    for (const r of roomState.stats.responses) {
      const key = normalizeAnswerKey(r.value);
      if (!groups.has(key)) {
        groups.set(key, {
          key,
          displayValue: String(r.value).trim(),
          playerIds: [],
          players: [],
          allCorrect: true,
          anyCorrect: false
        });
      }
      const g = groups.get(key);
      g.playerIds.push(r.playerId);
      g.players.push(r);
      if (!r.isCorrect) g.allCorrect = false;
      if (r.isCorrect) g.anyCorrect = true;
    }
    return Array.from(groups.values()).sort((a, b) => b.playerIds.length - a.playerIds.length);
  }, [roomState?.question, roomState?.stats?.responses]);

  // ---- PIN AUTH SCREEN ----
  if (!authed) {
    return (
      <div className="app-shell safe-padded-y flex flex-col justify-between px-5 max-w-md w-full mx-auto">
        <header className="flex items-center justify-between gap-2 w-full">
          <div className="flex items-center gap-2.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[var(--accent-amber)]" />
            <span className="font-display text-sm">Квиз-студия</span>
          </div>
          <button
            type="button"
            onClick={() => navigate('/')}
            className="text-xs text-[var(--ink-muted)] underline underline-offset-4 px-2 py-2 min-h-[40px]"
          >
            Вход для игрока
          </button>
        </header>

        <main className="my-auto py-6 animate-stage-in w-full">
          <div className="surface-panel rounded-3xl p-6 space-y-5 overflow-hidden">
            <div>
              <h1 className="font-display text-xl">Панель ведущего</h1>
              <p className="text-sm text-[var(--ink-muted)] mt-1.5">
                Введите код доступа для управления играми и редактора квизов.
              </p>
            </div>

            <form onSubmit={handlePinSubmit} className="space-y-4">
              <div className="relative">
                <input
                  type={showPin ? 'text' : 'password'}
                  aria-label="Код доступа ведущего"
                  size={10}
                  enterKeyHint="go"
                  value={pinInput}
                  onChange={(e) => setPinInput(e.target.value)}
                  placeholder="Введите PIN"
                  className="input-field min-w-0 w-full rounded-2xl px-11 py-3.5 text-center font-display tracking-[0.2em] placeholder:font-sans placeholder:tracking-normal"
                  autoFocus
                />
                <button
                  type="button"
                  onClick={() => setShowPin((v) => !v)}
                  aria-label={showPin ? 'Скрыть PIN' : 'Показать PIN'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 p-2 text-[var(--ink-muted)]"
                >
                  {showPin ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              {pinError && (
                <p role="alert" className="text-sm text-[var(--signal-wrong)]">
                  {pinError}
                </p>
              )}
              <button
                type="submit"
                disabled={!pinInput.trim() || pinLoading}
                className="btn-tactile btn-primary w-full rounded-2xl py-3.5 text-base disabled:opacity-45"
              >
                {pinLoading ? 'Проверяем…' : 'Войти'}
              </button>
            </form>
          </div>
        </main>

        <footer className="text-center text-xs text-[var(--ink-subtle)]">
          Код ведущего настраивается в config.env (по умолчанию 1234)
        </footer>
      </div>
    );
  }

  // ---- LIVE HOST CONSOLE ----
  if (roomState) {
    const { phase, question, stats, leaderboard, settings, questionIndex, totalQuestions } = roomState;
    const isLastQuestion = questionIndex >= totalQuestions - 1;
    const inviteUrl = `${selectedJoinOrigin}/?room=${roomState.code}`;
    const isLocalhostHost =
      window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
    const showCorrectOnConsole = phase === 'REVIEW' || !hideAnswerSpoiler;

    const phaseMeta =
      phase === 'LOBBY'
        ? { label: 'Сбор в лобби', dot: 'bg-[var(--accent-amber)]' }
        : phase === 'QUESTION'
          ? {
              label: roomState.isPaused ? 'Таймер на паузе' : 'Идёт приём ответов',
              dot: roomState.isPaused ? 'bg-[var(--ink-muted)]' : 'bg-[var(--signal-correct)] animate-pulse'
            }
          : phase === 'REVIEW'
            ? { label: 'Ответ открыт на экранах', dot: 'bg-[var(--accent-amber)]' }
            : phase === 'LEADERBOARD'
              ? { label: 'Рейтинг на экранах', dot: 'bg-[var(--accent-amber)]' }
              : { label: 'Финал выведен на экраны', dot: 'bg-[var(--signal-correct)]' };

    return (
      <div className="app-shell flex flex-col">
        {/* Focused Director Console Bar */}
        <header className="sticky top-0 z-30 surface-header backdrop-blur border-b border-[var(--border-hairline)]">
          <div className="max-w-6xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => {
                  setRoomState(null);
                  refreshDashboard();
                }}
                className="btn-tactile btn-secondary rounded-xl px-3 py-2 text-xs text-[var(--ink-muted)] min-h-[38px]"
              >
                ← Квизы
              </button>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-display tabular-nums text-sm text-[var(--accent-amber)] bg-[var(--accent-soft)] px-2.5 py-0.5 rounded-lg">
                    {roomState.code}
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-xs px-2.5 py-0.5 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-hairline)]">
                    <span className={`w-2 h-2 rounded-full ${phaseMeta.dot}`} />
                    <span>{phaseMeta.label}</span>
                  </span>
                </div>
                <div className="text-xs text-[var(--ink-muted)] mt-0.5 truncate">
                  {roomState.quizTitle}
                  {phase !== 'LOBBY' && phase !== 'FINISHED'
                    ? ` · Вопрос ${questionIndex + 1} из ${totalQuestions}`
                    : ''}
                </div>
              </div>
            </div>

            {/* Primary Stage Action + Secondary Menu */}
            <div className="flex items-center gap-2 flex-wrap">
              {phase === 'LOBBY' && (
                <button
                  type="button"
                  onClick={() => emitHost('host:start')}
                  title="Клавиша: Стрелка вправо (→)"
                  className="btn-tactile btn-primary rounded-xl px-4 py-2.5 text-sm flex items-center gap-2 min-h-[40px]"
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
                    title="Клавиша: Пробел"
                    className="btn-tactile btn-secondary rounded-xl px-3.5 py-2.5 text-sm flex items-center gap-1.5 min-h-[40px]"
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
                    onClick={() => {
                      emitHost('host:extend-timer', { seconds: 15 });
                      showToast('+15 сек к таймеру');
                    }}
                    title="Добавить 15 секунд к текущему таймеру"
                    className="btn-tactile btn-secondary rounded-xl px-3 py-2.5 text-sm flex items-center gap-1 min-h-[40px] tabular-nums"
                  >
                    <Clock className="w-4 h-4 text-[var(--accent-amber)]" />
                    +15с
                  </button>
                  <button
                    type="button"
                    onClick={() => emitHost('host:end-question')}
                    title="Клавиша: Стрелка вправо (→)"
                    className="btn-tactile btn-primary rounded-xl px-4 py-2.5 text-sm flex items-center gap-1.5 min-h-[40px]"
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
                    className="btn-tactile btn-secondary rounded-xl px-3.5 py-2.5 text-sm flex items-center gap-1.5 min-h-[40px]"
                  >
                    <Trophy className="w-4 h-4" />
                    Рейтинг
                  </button>
                  <button
                    type="button"
                    onClick={() => emitHost(isLastQuestion ? 'host:finish' : 'host:next')}
                    title="Клавиша: Стрелка вправо (→)"
                    className="btn-tactile btn-primary rounded-xl px-4 py-2.5 text-sm flex items-center gap-1.5 min-h-[40px]"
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
                  title="Клавиша: Стрелка вправо (→)"
                  className="btn-tactile btn-primary rounded-xl px-4 py-2.5 text-sm flex items-center gap-1.5 min-h-[40px]"
                >
                  <SkipForward className="w-4 h-4" />
                  {isLastQuestion ? 'Итоги на экраны' : 'Следующий вопрос'}
                </button>
              )}

              {phase === 'FINISHED' && (
                <>
                  <button
                    type="button"
                    onClick={() => setResultCardOpen(true)}
                    className="btn-tactile btn-secondary rounded-xl px-3.5 py-2.5 text-sm flex items-center gap-1.5 min-h-[40px]"
                  >
                    <ImageIcon className="w-4 h-4 text-[var(--accent-amber)]" />
                    Карточка PNG
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      exportLeaderboardCsv(
                        roomState.leaderboard.players,
                        `kviz-${roomState.code}-results.csv`
                      )
                    }
                    className="btn-tactile btn-primary rounded-xl px-4 py-2.5 text-sm flex items-center gap-1.5 min-h-[40px]"
                  >
                    <Download className="w-4 h-4" />
                    Скачать CSV
                  </button>
                </>
              )}

              <a
                href={`/screen?room=${roomState.code}`}
                target="_blank"
                rel="noreferrer"
                className="btn-tactile btn-secondary rounded-xl px-3 py-2 text-sm hidden sm:flex items-center gap-1.5 min-h-[40px]"
                title="Открыть экран для проектора или ТВ в новой вкладке"
              >
                <Tv className="w-4 h-4 text-[var(--accent-amber)]" />
                <span>ТВ</span>
              </a>

              {/* Secondary / Danger Options Menu (isolates Close Room from stage buttons) */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setRoomMenuOpen((v) => !v)}
                  aria-label="Опции комнаты и эфира"
                  aria-expanded={roomMenuOpen}
                  className="btn-tactile btn-secondary rounded-xl px-3 py-2 min-h-[40px] flex items-center gap-1 text-sm"
                >
                  <MoreHorizontal className="w-4 h-4" />
                </button>

                {roomMenuOpen && (
                  <div className="modal-card absolute right-0 top-full mt-2 w-72 surface-panel rounded-2xl p-3 shadow-2xl space-y-2.5 z-40">
                    <div className="space-y-1">
                      <div className="text-[11px] text-[var(--ink-muted)] px-1">
                        Тема комнаты (у всех игроков и ТВ)
                      </div>
                      <ThemeSelect
                        value={settings.theme || 'studio'}
                        onChange={(t) => emitHost('host:set-theme', { theme: t })}
                      />
                    </div>

                    <button
                      type="button"
                      onClick={() => setHideAnswerSpoiler((v) => !v)}
                      className="btn-tactile surface-input w-full rounded-xl px-3 py-2.5 text-xs flex items-center justify-between gap-2"
                    >
                      <span className="flex items-center gap-2">
                        {hideAnswerSpoiler ? (
                          <EyeOff className="w-4 h-4 text-[var(--accent-amber)]" />
                        ) : (
                          <Eye className="w-4 h-4 text-[var(--signal-correct)]" />
                        )}
                        Скрывать ответ до разбора
                      </span>
                      <span className="text-[var(--ink-muted)]">
                        {hideAnswerSpoiler ? 'Вкл' : 'Выкл'}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={toggleHostSound}
                      className="btn-tactile surface-input w-full rounded-xl px-3 py-2.5 text-xs flex items-center justify-between gap-2"
                    >
                      <span className="flex items-center gap-2">
                        {hostSoundOn ? (
                          <Volume2 className="w-4 h-4 text-[var(--accent-amber)]" />
                        ) : (
                          <VolumeX className="w-4 h-4 text-[var(--ink-muted)]" />
                        )}
                        Звук таймера на этом пульте
                      </span>
                      <span className="text-[var(--ink-muted)]">
                        {hostSoundOn ? 'Вкл' : 'Выкл'}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        emitHost('host:set-music', { enabled: !roomState.settings?.music })
                      }
                      className="btn-tactile surface-input w-full rounded-xl px-3 py-2.5 text-xs flex items-center justify-between gap-2"
                    >
                      <span className="flex items-center gap-2">
                        <Music
                          className={`w-4 h-4 ${
                            roomState.settings?.music
                              ? 'text-[var(--accent-amber)]'
                              : 'text-[var(--ink-muted)]'
                          }`}
                        />
                        Фоновая музыка на ТВ
                      </span>
                      <span className="text-[var(--ink-muted)]">
                        {roomState.settings?.music ? 'Вкл' : 'Выкл'}
                      </span>
                    </button>

                    <a
                      href={`/screen?room=${roomState.code}`}
                      target="_blank"
                      rel="noreferrer"
                      onClick={() => setRoomMenuOpen(false)}
                      className="btn-tactile surface-input w-full rounded-xl px-3 py-2.5 text-xs flex sm:hidden items-center gap-2"
                    >
                      <Tv className="w-4 h-4 text-[var(--accent-amber)]" />
                      Открыть экран ТВ / Проектор
                    </a>

                    <div className="pt-1 border-t border-[var(--border-hairline)]">
                      <button
                        type="button"
                        onClick={requestCloseRoom}
                        className="btn-tactile w-full rounded-xl px-3 py-2.5 text-xs font-medium bg-[var(--signal-wrong-bg)] text-[var(--signal-wrong)] flex items-center gap-2"
                      >
                        <Trash2 className="w-4 h-4" />
                        Закрыть комнату и завершить сессию
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          <CountdownProgressBar
            remainingMs={roomState.remainingMs}
            timeLimitMs={roomState.timeLimitMs}
            isPaused={roomState.isPaused}
            phase={phase}
            serverTime={roomState.serverTime}
            heightClass="h-1"
          />

          {!connected && (
            <div
              role="alert"
              className="bg-[var(--signal-wrong)] text-[var(--signal-wrong-ink)] text-xs font-medium text-center py-2 px-4"
            >
              Потеряна связь с сервером — переподключаем пульт ведущего…
            </div>
          )}
        </header>

        <main className="max-w-6xl w-full mx-auto px-4 py-6 grid grid-cols-1 lg:grid-cols-12 gap-6 flex-1">
          {/* Left main stage (8 cols) */}
          <div className="lg:col-span-8 space-y-5">
            {phase === 'LOBBY' && (
              <div className="surface-panel rounded-3xl p-6 sm:p-8 flex flex-col sm:flex-row items-center gap-6 animate-stage-in">
                <div
                  style={{ backgroundColor: 'var(--qr-bg)' }}
                  className="p-3 rounded-2xl border border-[var(--border-hairline)] w-48 h-48 flex items-center justify-center shrink-0"
                >
                  {qrDataUrl ? (
                    <img src={qrDataUrl} alt="QR-код комнаты" className="w-full h-full object-contain block" />
                  ) : (
                    <QrCode className="w-10 h-10 text-[#12151c]/25 animate-pulse" />
                  )}
                </div>

                <div className="space-y-4 text-center sm:text-left min-w-0 flex-1">
                  <div>
                    <div className="text-xs text-[var(--ink-muted)]">Код комнаты для входа</div>
                    <div className="font-display tabular-nums text-4xl sm:text-5xl text-[var(--accent-amber)] tracking-[0.12em] mt-1">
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
                        className="btn-tactile btn-secondary rounded-xl px-3.5 py-2 text-sm flex items-center gap-1.5 min-h-[40px]"
                      >
                        {copiedLink ? (
                          <Check className="w-4 h-4 text-[var(--signal-correct)]" />
                        ) : (
                          <Copy className="w-4 h-4" />
                        )}
                        {copiedLink ? 'Ссылка скопирована' : 'Скопировать ссылку'}
                      </button>
                      <a
                        href={`/screen?room=${roomState.code}`}
                        target="_blank"
                        rel="noreferrer"
                        className="btn-tactile btn-secondary rounded-xl px-3.5 py-2 text-sm flex items-center gap-1.5 min-h-[40px]"
                      >
                        <Tv className="w-4 h-4 text-[var(--accent-amber)]" />
                        Экран ТВ / Проектор
                      </a>
                      <a
                        href={inviteUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="btn-tactile btn-secondary rounded-xl px-3.5 py-2 text-sm flex items-center gap-1.5 min-h-[40px]"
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
                        className="bg-[var(--bg-input)] border border-[var(--border-hairline)] rounded-lg px-2.5 py-1.5 sm:text-xs text-[var(--ink-primary)] min-h-[36px]"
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
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <div className="flex items-center gap-2 text-xs text-[var(--ink-muted)] flex-wrap">
                      <span className="px-2.5 py-1 rounded-lg bg-[var(--bg-elevated)] text-[var(--ink-primary)]">
                        Вопрос {questionIndex + 1} / {totalQuestions}
                      </span>
                      <span>
                        {question.type === 'single'
                          ? 'Один вариант'
                          : question.type === 'multiple'
                            ? 'Несколько вариантов'
                            : question.type === 'boolean'
                              ? 'Правда / Ложь'
                              : question.type === 'order'
                                ? 'Сортировка по порядку'
                                : 'Текстовый ответ'}
                      </span>
                      <span className="tabular-nums">· {question.points} б.</span>
                      {Number(question.multiplier) === 2 && (
                        <span className="px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent-amber)] font-semibold">
                          ×2 очки
                        </span>
                      )}
                      {question.isWager && (
                        <span className="px-2 py-0.5 rounded-full bg-[var(--signal-wrong-bg)] text-[var(--signal-wrong)] font-semibold">
                          🎲 Ва-банк
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      {phase === 'QUESTION' && (
                        <button
                          type="button"
                          onClick={() => setHideAnswerSpoiler((v) => !v)}
                          className="btn-tactile btn-secondary rounded-xl px-2.5 py-1.5 text-xs flex items-center gap-1.5"
                          title="Показать или скрыть правильный ответ на экране ведущего во время таймера"
                        >
                          {hideAnswerSpoiler ? (
                            <>
                              <Eye className="w-3.5 h-3.5" /> Подсмотреть ответ
                            </>
                          ) : (
                            <>
                              <EyeOff className="w-3.5 h-3.5" /> Скрыть ответ
                            </>
                          )}
                        </button>
                      )}

                      <CountdownBadge
                        remainingMs={roomState.remainingMs}
                        isPaused={roomState.isPaused}
                        phase={phase}
                        serverTime={roomState.serverTime}
                        questionId={question.id}
                        size="md"
                        soundSurface={hostSoundOn ? 'host' : null}
                        fullTick={true}
                      />
                    </div>
                  </div>

                  <h2 className="text-xl font-semibold leading-snug">{question.text}</h2>

                  {question.hostNotes && (
                    <div className="rounded-2xl bg-[var(--accent-surface)] border border-[var(--accent-amber)]/40 px-4 py-3 text-sm flex items-start gap-2.5">
                      <StickyNote className="w-4 h-4 text-[var(--accent-amber)] shrink-0 mt-0.5" />
                      <div>
                        <div className="text-[11px] uppercase tracking-wider text-[var(--accent-amber)] font-semibold mb-0.5">
                          Заметка ведущего (скрыто от игроков)
                        </div>
                        <div className="text-[var(--ink-primary)] leading-snug">
                          {question.hostNotes}
                        </div>
                      </div>
                    </div>
                  )}

                  {phase === 'REVIEW' && stats?.fastestCorrect && (
                    <div className="rounded-2xl bg-[var(--signal-correct-bg)] border border-[var(--signal-correct)]/40 px-4 py-2.5 text-xs flex items-center gap-2 text-[var(--signal-correct)]">
                      <Zap className="w-4 h-4 shrink-0" />
                      <span>
                        Самый быстрый верный ответ: <strong>{stats.fastestCorrect.playerName}</strong>
                        {stats.fastestCorrect.teamName ? ` (${stats.fastestCorrect.teamName})` : ''} —{' '}
                        <span className="tabular-nums">
                          {(stats.fastestCorrect.elapsedMs / 1000).toFixed(1)} с
                        </span>
                      </span>
                    </div>
                  )}

                  {question.imageUrl && (
                    <div className="rounded-2xl overflow-hidden bg-[var(--bg-stage)] border border-[var(--border-hairline)]">
                      <img
                        src={question.imageUrl}
                        alt="Иллюстрация к вопросу"
                        className="max-h-64 object-contain mx-auto"
                      />
                    </div>
                  )}

                  {/* Option distribution (uses semantic theme tokens & GPU scaleX) */}
                  {question.type === 'order' ? (
                    <div className="space-y-2 pt-2">
                      {(showCorrectOnConsole
                        ? question.correct || question.options.map((_, i) => i)
                        : question.options.map((_, i) => i)
                      ).map((optIdx, pos) => (
                        <div
                          key={`${optIdx}-${pos}`}
                          className={`rounded-2xl p-3 border flex items-center gap-3 ${
                            showCorrectOnConsole
                              ? 'border-[var(--signal-correct)] bg-[var(--signal-correct-bg)]'
                              : 'border-[var(--border-hairline)] bg-[var(--bg-input)]'
                          }`}
                        >
                          <span className="font-display tabular-nums text-xs w-7 h-7 rounded-lg bg-[var(--bg-elevated)] text-[var(--accent-amber)] flex items-center justify-center shrink-0">
                            {showCorrectOnConsole ? pos + 1 : '•'}
                          </span>
                          <span className="text-sm font-medium">{question.options?.[optIdx]}</span>
                        </div>
                      ))}
                    </div>
                  ) : question.type !== 'text' && (
                    <div className="space-y-2.5 pt-2">
                      {question.options.map((opt, idx) => {
                        const isCorrect =
                          showCorrectOnConsole && (question.correct || []).includes(idx);
                        const count = stats?.optionCounts?.[idx] ?? 0;
                        const total = Math.max(1, stats?.answeredCount || 0);
                        const pct = stats?.answeredCount ? Math.round((count / total) * 100) : 0;

                        return (
                          <div
                            key={idx}
                            className={`rounded-2xl p-3.5 border relative overflow-hidden ${
                              isCorrect
                                ? 'border-[var(--signal-correct)] bg-[var(--signal-correct-bg)]'
                                : 'border-[var(--border-hairline)] bg-[var(--bg-input)]'
                            }`}
                          >
                            <div
                              className="absolute inset-0 origin-left opacity-18 transition-transform duration-250 ease-[cubic-bezier(0.23,1,0.32,1)]"
                              style={{
                                transform: `scaleX(${pct / 100})`,
                                backgroundColor: isCorrect
                                  ? 'var(--signal-correct)'
                                  : 'var(--accent-amber)'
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
                              <span className="font-display tabular-nums text-xs text-[var(--ink-muted)] shrink-0">
                                {count} ({pct}%)
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {question.type === 'text' && showCorrectOnConsole && (
                    <div className="rounded-2xl bg-[var(--signal-correct-bg)] border border-[var(--signal-correct)]/50 px-4 py-3 text-sm">
                      <span className="text-[var(--signal-correct)] font-medium">
                        Эталонные ответы:{' '}
                      </span>
                      <span className="font-medium">{(question.correct || []).join(' / ')}</span>
                    </div>
                  )}
                </div>

                {/* Live responses & grouped text moderation (F7) */}
                <div className="surface-panel rounded-3xl p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold tabular-nums">
                      Ответы участников ({stats?.answeredCount ?? 0} из {stats?.totalPlayers ?? 0})
                    </h3>
                    {showCorrectOnConsole && (
                      <span className="text-xs tabular-nums text-[var(--signal-correct)]">
                        Верно: {stats?.correctCount ?? 0}
                      </span>
                    )}
                  </div>

                  {!stats?.responses?.length ? (
                    <p className="text-sm text-[var(--ink-muted)] py-3">Пока никто не ответил…</p>
                  ) : question.type === 'text' ? (
                    <div className="space-y-2.5 max-h-96 overflow-y-auto pr-1">
                      {groupedTextResponses.map((g) => (
                        <div
                          key={g.key}
                          className="rounded-2xl bg-[var(--bg-input)] border border-[var(--border-hairline)] px-4 py-3 flex flex-wrap items-center justify-between gap-3"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-base font-semibold text-[var(--ink-primary)] break-words">
                                «{g.displayValue}»
                              </span>
                              <span className="text-xs px-2 py-0.5 rounded-full bg-[var(--bg-elevated)] text-[var(--ink-muted)]">
                                {g.playerIds.length} уч.
                              </span>
                            </div>
                            <div className="text-xs text-[var(--ink-muted)] mt-1 truncate">
                              {g.players.map((p) => p.playerName).join(', ')}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                emitHost('host:override', {
                                  questionId: question.id,
                                  playerIds: g.playerIds,
                                  isCorrect: true
                                })
                              }
                              className={`btn-tactile rounded-xl px-3 py-2 text-xs font-medium flex items-center gap-1 border min-h-[36px] ${
                                g.allCorrect
                                  ? 'bg-[var(--signal-correct)] border-[var(--signal-correct)] text-[var(--signal-correct-ink)]'
                                  : 'bg-[var(--bg-elevated)] border-[var(--border-hairline)] text-[var(--ink-primary)]'
                              }`}
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              {g.playerIds.length > 1
                                ? `Зачесть всем (${g.playerIds.length})`
                                : 'Зачесть'}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                emitHost('host:override', {
                                  questionId: question.id,
                                  playerIds: g.playerIds,
                                  isCorrect: false
                                })
                              }
                              className={`btn-tactile rounded-xl px-2.5 py-2 text-xs font-medium flex items-center gap-1 border min-h-[36px] ${
                                !g.anyCorrect
                                  ? 'bg-[var(--signal-wrong-bg)] border-[var(--signal-wrong)]/60 text-[var(--signal-wrong)]'
                                  : 'bg-[var(--bg-elevated)] border-[var(--border-hairline)] text-[var(--ink-muted)]'
                              }`}
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              Отклонить
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                      {stats.responses.map((r) => {
                        const formattedVal =
                          question.type === 'single' || question.type === 'boolean'
                            ? `${LETTERS[r.value] || r.value} — ${question.options?.[r.value] || ''}`
                            : question.type === 'order'
                              ? (Array.isArray(r.value) ? r.value : [])
                                  .map((i, p) => `${p + 1}. ${question.options?.[i] || ''}`)
                                  .join(' → ')
                              : (Array.isArray(r.value) ? r.value : [])
                                  .map((i) => `${LETTERS[i] || i} (${question.options?.[i] || ''})`)
                                  .join(', ');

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
                              <div className="text-xs text-[var(--ink-muted)] mt-0.5 break-words tabular-nums">
                                {showCorrectOnConsole ? (
                                  <>
                                    Ответ: <span className="text-[var(--ink-primary)]">{formattedVal}</span> ·{' '}
                                  </>
                                ) : (
                                  <span>Ответ получен · </span>
                                )}
                                {(r.elapsedMs / 1000).toFixed(1)}с
                              </div>
                            </div>

                            {showCorrectOnConsole && (
                              <div className="flex items-center gap-2 shrink-0">
                                <span
                                  className={`font-display tabular-nums text-xs ${
                                    r.isCorrect
                                      ? 'text-[var(--signal-correct)]'
                                      : r.pointsEarned < 0
                                        ? 'text-[var(--signal-wrong)]'
                                        : 'text-[var(--ink-muted)]'
                                  }`}
                                >
                                  {r.pointsEarned > 0 ? `+${r.pointsEarned}` : r.pointsEarned}
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    emitHost('host:override', {
                                      questionId: question.id,
                                      playerIds: [r.playerId],
                                      isCorrect: !r.isCorrect
                                    })
                                  }
                                  className={`btn-tactile rounded-lg px-2.5 py-1.5 text-xs flex items-center gap-1 border min-h-[34px] ${
                                    r.isCorrect
                                      ? 'bg-[var(--signal-correct-bg)] border-[var(--signal-correct)]/50 text-[var(--signal-correct)]'
                                      : 'bg-[var(--signal-wrong-bg)] border-[var(--signal-wrong)]/50 text-[var(--signal-wrong)]'
                                  }`}
                                >
                                  {r.isCorrect ? (
                                    <>
                                      <CheckCircle2 className="w-3.5 h-3.5" /> Зачтено
                                    </>
                                  ) : (
                                    <>
                                      <XCircle className="w-3.5 h-3.5" /> Зачесть
                                    </>
                                  )}
                                </button>
                              </div>
                            )}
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
                  {phase === 'FINISHED'
                    ? 'Итоговые результаты (выведены участникам и на ТВ)'
                    : 'Промежуточный рейтинг'}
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
                <h3 className="text-sm font-semibold flex items-center gap-2 tabular-nums">
                  <Users className="w-4 h-4 text-[var(--accent-amber)]" />
                  Участники ({leaderboard.players.length})
                </h3>
                {settings.mode === 'team' && (
                  <span className="text-xs text-[var(--ink-muted)] tabular-nums">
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
                  {leaderboard.players.map((p) => {
                    const isConfirmingKick = pendingKickId === p.id;
                    return (
                      <div
                        key={p.id}
                        className="rounded-xl bg-[var(--bg-input)] border border-[var(--border-hairline)] px-3 py-2.5 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span
                              className={`w-2 h-2 rounded-full shrink-0 ${
                                p.connected
                                  ? 'bg-[var(--signal-correct)]'
                                  : 'bg-[var(--ink-subtle)]'
                              }`}
                            />
                            <span className="text-sm font-medium truncate">{p.name}</span>
                          </div>
                          {settings.mode === 'team' && leaderboard.teams.length > 0 && (
                            <select
                              aria-label={`Команда игрока ${p.name}`}
                              value={p.teamId || ''}
                              onChange={(e) =>
                                emitHost('host:move-team', {
                                  playerId: p.id,
                                  teamId: e.target.value
                                })
                              }
                              className="mt-1.5 bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-lg px-2 py-1 sm:text-xs text-[var(--ink-muted)] max-w-full min-h-[32px]"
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
                          <span className="font-display tabular-nums text-xs text-[var(--ink-primary)]">
                            {p.score}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleKickClick(p.id)}
                            aria-label={
                              isConfirmingKick
                                ? `Подтвердить удаление ${p.name}`
                                : `Удалить ${p.name} из комнаты`
                            }
                            className={`btn-tactile rounded-lg px-2 py-1.5 text-xs min-h-[32px] flex items-center justify-center ${
                              isConfirmingKick
                                ? 'bg-[var(--signal-wrong)] text-[var(--signal-wrong-ink)] font-medium'
                                : 'text-[var(--ink-subtle)] hover:text-[var(--signal-wrong)]'
                            }`}
                          >
                            {isConfirmingKick ? 'Удалить?' : <X className="w-4 h-4" />}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </aside>
        </main>

        <footer className="max-w-6xl w-full mx-auto px-4 py-3 pb-24 sm:pb-3 text-[11px] text-[var(--ink-subtle)]/70 flex items-center justify-end tabular-nums">
          <span>Квиз-студия {APP_VERSION}</span>
        </footer>

        {/* Compact Mobile Remote Control Bar (so host can walk around with phone) */}
        <div className="sm:hidden fixed bottom-0 inset-x-0 z-30 surface-header backdrop-blur border-t border-[var(--border-hairline)] px-3 pt-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom,0px))] flex items-center gap-2">
          {phase === 'LOBBY' && (
            <button
              type="button"
              onClick={() => emitHost('host:start')}
              className="btn-tactile btn-primary flex-1 rounded-xl py-3 text-sm flex items-center justify-center gap-2"
            >
              <Play className="w-4 h-4 fill-current" /> Начать квиз
            </button>
          )}
          {phase === 'QUESTION' && (
            <>
              <button
                type="button"
                aria-label={roomState.isPaused ? 'Продолжить таймер' : 'Поставить на паузу'}
                onClick={() => emitHost('host:toggle-pause')}
                className="btn-tactile btn-secondary rounded-xl px-3.5 py-3 text-xs flex items-center gap-1"
              >
                {roomState.isPaused ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
              </button>
              <button
                type="button"
                onClick={() => {
                  emitHost('host:extend-timer', { seconds: 15 });
                  showToast('+15 сек к таймеру');
                }}
                className="btn-tactile btn-secondary rounded-xl px-3 py-3 text-xs tabular-nums"
              >
                +15с
              </button>
              <button
                type="button"
                onClick={() => emitHost('host:end-question')}
                className="btn-tactile btn-primary flex-1 rounded-xl py-3 text-sm flex items-center justify-center gap-1.5"
              >
                <CheckCircle2 className="w-4 h-4" /> Показать ответ
              </button>
            </>
          )}
          {phase === 'REVIEW' && (
            <>
              <button
                type="button"
                onClick={() => emitHost('host:leaderboard')}
                className="btn-tactile btn-secondary rounded-xl px-3.5 py-3 text-xs flex items-center gap-1"
              >
                <Trophy className="w-4 h-4" /> Рейтинг
              </button>
              <button
                type="button"
                onClick={() => emitHost(isLastQuestion ? 'host:finish' : 'host:next')}
                className="btn-tactile btn-primary flex-1 rounded-xl py-3 text-sm flex items-center justify-center gap-1.5"
              >
                <SkipForward className="w-4 h-4" /> {isLastQuestion ? 'Итоги' : 'Далее'}
              </button>
            </>
          )}
          {phase === 'LEADERBOARD' && (
            <button
              type="button"
              onClick={() => emitHost(isLastQuestion ? 'host:finish' : 'host:next')}
              className="btn-tactile btn-primary flex-1 rounded-xl py-3 text-sm flex items-center justify-center gap-1.5"
            >
              <SkipForward className="w-4 h-4" /> {isLastQuestion ? 'Итоги на экраны' : 'Следующий вопрос'}
            </button>
          )}
          {phase === 'FINISHED' && (
            <button
              type="button"
              onClick={() => setResultCardOpen(true)}
              className="btn-tactile btn-primary flex-1 rounded-xl py-3 text-sm flex items-center justify-center gap-1.5"
            >
              <ImageIcon className="w-4 h-4" /> Карточка итогов PNG
            </button>
          )}
        </div>

        <ResultCardModal
          open={resultCardOpen}
          onClose={() => setResultCardOpen(false)}
          quizTitle={roomState.quizTitle}
          leaderboard={roomState.leaderboard}
          mode={roomState.settings?.mode}
        />

        <ConfirmDialog
          open={Boolean(confirmDialog)}
          title={confirmDialog?.title}
          description={confirmDialog?.description}
          confirmLabel={confirmDialog?.confirmLabel}
          danger={confirmDialog?.danger}
          onConfirm={confirmDialog?.onConfirm}
          onCancel={() => setConfirmDialog(null)}
        />

        {toast && (
          <div
            role="status"
            className="toast-pill fixed bottom-20 sm:bottom-5 left-1/2 bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm px-4 py-2.5 rounded-2xl shadow-xl z-50"
          >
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
        <div className="max-w-5xl mx-auto px-4 py-3.5 flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[var(--accent-amber)]" />
            <span className="font-display text-sm">Квиз-студия · Ведущий</span>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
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
              className="btn-tactile btn-secondary rounded-xl px-3 py-2 text-xs min-h-[38px]"
            >
              Экран игрока
            </button>
            <button
              type="button"
              onClick={() => {
                clearHostPin();
                setAuthed(false);
              }}
              aria-label="Выйти из панели ведущего"
              className="btn-tactile btn-secondary rounded-xl p-2 min-h-[38px] min-w-[38px] flex items-center justify-center text-[var(--ink-muted)]"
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
                  <span className="font-display tabular-nums text-base text-[var(--accent-amber)]">
                    {r.code}
                  </span>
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
          <div role="tablist" aria-label="Разделы панели ведущего" className="inline-flex rounded-xl p-1 surface-panel">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'quizzes'}
              onClick={() => setTab('quizzes')}
              className={`btn-tactile flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-medium min-h-[40px] ${
                tab === 'quizzes'
                  ? 'bg-[var(--bg-elevated)] text-[var(--ink-primary)]'
                  : 'text-[var(--ink-muted)]'
              }`}
            >
              <LayoutGrid className="w-4 h-4" />
              Квизы ({quizzes.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'history'}
              onClick={() => setTab('history')}
              className={`btn-tactile flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-medium min-h-[40px] ${
                tab === 'history'
                  ? 'bg-[var(--bg-elevated)] text-[var(--ink-primary)]'
                  : 'text-[var(--ink-muted)]'
              }`}
            >
              <History className="w-4 h-4" />
              История ({history.length})
            </button>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <input
              ref={importInputRef}
              type="file"
              accept="application/json"
              onChange={handleImportJson}
              className="hidden"
            />
            <button
              type="button"
              onClick={downloadSampleQuizJson}
              className="btn-tactile btn-secondary rounded-xl px-3 py-2.5 text-xs flex items-center gap-1.5 min-h-[40px] text-[var(--ink-muted)]"
              title="Скачать пример структуры JSON-файла квиза"
            >
              <FileJson className="w-4 h-4" />
              Пример JSON
            </button>
            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              className="btn-tactile btn-secondary rounded-xl px-3.5 py-2.5 text-sm flex items-center gap-1.5 min-h-[40px]"
            >
              <Upload className="w-4 h-4" />
              Импорт JSON
            </button>
            <button
              type="button"
              onClick={() => navigate('/host/editor')}
              className="btn-tactile btn-primary rounded-xl px-4 py-2.5 text-sm flex items-center gap-1.5 min-h-[40px]"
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
                      <span className="text-xs px-2.5 py-1 rounded-lg bg-[var(--bg-elevated)] text-[var(--ink-muted)] shrink-0 tabular-nums">
                        {quiz.questionCount} вопр.
                      </span>
                    </div>
                    {quiz.description && (
                      <p className="text-sm text-[var(--ink-muted)] line-clamp-2">
                        {quiz.description}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--border-hairline)]">
                    <button
                      type="button"
                      disabled={quiz.questionCount === 0}
                      onClick={() => setLaunchQuiz(quiz)}
                      className="btn-tactile btn-primary rounded-xl px-4 py-2.5 text-sm flex items-center gap-1.5 min-h-[40px] disabled:opacity-40"
                    >
                      <Play className="w-4 h-4 fill-current" />
                      Запустить
                    </button>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => navigate(`/host/editor/${quiz.id}`)}
                        aria-label={`Редактировать квиз ${quiz.title}`}
                        className="btn-tactile btn-secondary rounded-xl p-2.5 min-h-[40px] min-w-[40px] flex items-center justify-center"
                        title="Редактировать"
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDuplicateQuiz(quiz.id)}
                        aria-label={`Дублировать квиз ${quiz.title}`}
                        className="btn-tactile btn-secondary rounded-xl p-2.5 min-h-[40px] min-w-[40px] flex items-center justify-center"
                        title="Дублировать"
                      >
                        <Copy className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => requestDeleteQuiz(quiz)}
                        aria-label={`Удалить квиз ${quiz.title}`}
                        className="btn-tactile btn-secondary rounded-xl p-2.5 min-h-[40px] min-w-[40px] flex items-center justify-center text-[var(--signal-wrong)]"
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

        {/* History list — expandable with full leaderboard and CSV export (F12) */}
        {tab === 'history' && (
          <div className="space-y-3">
            {history.length === 0 ? (
              <div className="surface-panel rounded-3xl p-10 text-center text-sm text-[var(--ink-muted)]">
                Здесь появятся завершённые игры, полные итоговые таблицы и выгрузка в CSV
              </div>
            ) : (
              history.map((item) => {
                const winner =
                  item.mode === 'team'
                    ? item.results?.teams?.[0]
                    : item.results?.players?.[0];
                const isOpen = expandedHistoryId === item.id;
                return (
                  <div key={item.id} className="surface-panel rounded-3xl p-4 sm:p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="font-medium text-base">{item.quizTitle}</div>
                        <div className="text-xs text-[var(--ink-muted)] mt-0.5">
                          {new Date(item.finishedAt).toLocaleString('ru-RU')} ·{' '}
                          {item.mode === 'team' ? 'Командный' : 'Индивидуальный'} · Участников:{' '}
                          {item.results?.players?.length || 0}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 flex-wrap">
                        {winner && (
                          <div className="flex items-center gap-2 text-sm bg-[var(--accent-surface)] border border-[var(--accent-amber)]/40 px-3 py-1.5 rounded-xl">
                            <Trophy className="w-4 h-4 text-[var(--accent-amber)]" />
                            <span>{winner.name}</span>
                            <span className="font-display tabular-nums text-xs text-[var(--accent-amber)]">
                              {winner.score}
                            </span>
                          </div>
                        )}

                        {item.results?.players?.length > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              exportLeaderboardCsv(
                                item.results.players,
                                `kviz-history-${item.id.slice(0, 6)}.csv`
                              )
                            }
                            className="btn-tactile btn-secondary rounded-xl px-3 py-2 text-xs flex items-center gap-1.5 min-h-[38px]"
                          >
                            <Download className="w-3.5 h-3.5" />
                            CSV
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => setExpandedHistoryId(isOpen ? null : item.id)}
                          className="btn-tactile btn-secondary rounded-xl px-3 py-2 text-xs flex items-center gap-1 min-h-[38px]"
                        >
                          {isOpen ? (
                            <>
                              Скрыть <ChevronUp className="w-3.5 h-3.5" />
                            </>
                          ) : (
                            <>
                              Таблица <ChevronDown className="w-3.5 h-3.5" />
                            </>
                          )}
                        </button>
                      </div>
                    </div>

                    {isOpen && item.results && (
                      <div className="pt-3 border-t border-[var(--border-hairline)]">
                        <LeaderboardView
                          leaderboard={item.results}
                          mode={item.mode}
                          teamScoring={item.teamScoring}
                          isFinal={false}
                        />
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}
      </main>

      <footer className="max-w-5xl w-full mx-auto px-4 py-3 text-[11px] text-[var(--ink-subtle)]/70 flex items-center justify-end tabular-nums">
        <span>Квиз-студия {APP_VERSION}</span>
      </footer>

      {/* Launch Game Modal */}
      {launchQuiz && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Настройки запуска игры"
          onClick={(e) => {
            if (e.target === e.currentTarget) setLaunchQuiz(null);
          }}
          style={{ backgroundColor: 'var(--scrim-bg)' }}
          className="fixed inset-0 z-40 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="modal-card surface-panel rounded-3xl p-6 max-w-lg w-full max-h-[90dvh] overflow-y-auto space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="font-display text-lg">Настройки игры</h2>
                <p className="text-sm text-[var(--ink-muted)] mt-0.5">{launchQuiz.title}</p>
              </div>
              <button
                type="button"
                aria-label="Закрыть окно настроек"
                onClick={() => setLaunchQuiz(null)}
                className="p-2 rounded-xl text-[var(--ink-muted)] min-h-[40px] min-w-[40px] flex items-center justify-center"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-4">
              <div>
                <span className="block text-xs text-[var(--ink-muted)] mb-2">Формат участия</span>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    { id: 'solo', label: 'Каждый за себя' },
                    { id: 'team', label: 'Командный' }
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setLaunchMode(opt.id)}
                      className={`btn-tactile rounded-2xl py-3 px-3 text-sm font-medium border min-h-[46px] ${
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
                  <span className="block text-xs text-[var(--ink-muted)] mb-2">
                    Подсчёт очков команды
                  </span>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      { id: 'average', label: 'Средний балл' },
                      { id: 'sum', label: 'Сумма баллов' }
                    ].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setLaunchTeamScoring(opt.id)}
                        className={`btn-tactile rounded-2xl py-2.5 px-3 text-sm border min-h-[44px] ${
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
                  <div className="text-xs text-[var(--ink-muted)]">
                    До +50% баллов за быстрый верный ответ
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={launchSpeedBonus}
                  onChange={(e) => setLaunchSpeedBonus(e.target.checked)}
                  className="w-5 h-5 accent-[var(--accent-amber)]"
                />
              </label>

              <label className="flex items-center justify-between gap-3 rounded-2xl bg-[var(--bg-input)] border border-[var(--border-hairline)] px-4 py-3 cursor-pointer">
                <div>
                  <div className="text-sm font-medium">Бонус за серию (стрик 🔥)</div>
                  <div className="text-xs text-[var(--ink-muted)]">
                    +10% за каждый верный ответ подряд (до +50%)
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={launchStreakBonus}
                  onChange={(e) => setLaunchStreakBonus(e.target.checked)}
                  className="w-5 h-5 accent-[var(--accent-amber)]"
                />
              </label>

              <label className="flex items-center justify-between gap-3 rounded-2xl bg-[var(--bg-input)] border border-[var(--border-hairline)] px-4 py-3 cursor-pointer">
                <div>
                  <div className="text-sm font-medium">Фоновая музыка на экране ТВ</div>
                  <div className="text-xs text-[var(--ink-muted)]">
                    Мягкая подложка в лобби и во время размышления
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={launchMusic}
                  onChange={(e) => setLaunchMusic(e.target.checked)}
                  className="w-5 h-5 accent-[var(--accent-amber)]"
                />
              </label>

              <div>
                <span className="block text-xs text-[var(--ink-muted)] mb-2">
                  Тема оформления (для всех участников и ТВ-экрана)
                </span>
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
              className="btn-tactile btn-primary w-full rounded-2xl py-3.5 text-base min-h-[48px]"
            >
              Открыть комнату
            </button>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmDialog)}
        title={confirmDialog?.title}
        description={confirmDialog?.description}
        confirmLabel={confirmDialog?.confirmLabel}
        danger={confirmDialog?.danger}
        onConfirm={confirmDialog?.onConfirm}
        onCancel={() => setConfirmDialog(null)}
      />

      {toast && (
        <div
          role="status"
          className="toast-pill fixed bottom-5 left-1/2 bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm px-4 py-2.5 rounded-2xl shadow-xl z-50"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
