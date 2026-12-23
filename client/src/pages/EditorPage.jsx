import React, { useEffect, useState, useRef } from 'react';
import {
  ArrowLeft,
  Save,
  Plus,
  Trash2,
  Copy,
  ChevronUp,
  ChevronDown,
  Image as ImageIcon,
  Check,
  Download,
  X,
  Edit3,
  Eye,
  RotateCcw
} from 'lucide-react';
import { api, getHostPin } from '../lib/api.js';
import { navigate } from '../App.jsx';
import ConfirmDialog from '../components/ConfirmDialog.jsx';
import { ThemeSelect } from '../components/ThemePicker.jsx';
import { applyTheme, getSavedTheme } from '../lib/themes.js';

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const APP_VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '';

function createEmptyQuestion(type = 'single') {
  return {
    id: crypto.randomUUID(),
    type,
    text: '',
    imageUrl: '',
    options: type === 'text' ? [] : ['', '', '', ''],
    correct: type === 'text' ? [''] : [0],
    explanation: '',
    timeLimit: 45,
    points: 100
  };
}

function isQuestionValid(q) {
  if (!q || !String(q.text || '').trim()) return false;
  if (q.type === 'text') {
    return Array.isArray(q.correct) && q.correct.some((s) => String(s || '').trim());
  }
  const opts = Array.isArray(q.options) ? q.options.map((s) => String(s || '').trim()) : [];
  if (opts.length < 2 || opts.some((s) => !s)) return false;
  return Array.isArray(q.correct) && q.correct.length > 0;
}

export default function EditorPage({ quizId }) {
  // Maintain currentQuizId in state so repeated saves on a new quiz update instead of duplicating (F1)
  const [currentQuizId, setCurrentQuizId] = useState(quizId || null);
  const [title, setTitle] = useState('Новый квиз');
  const [description, setDescription] = useState('');
  const [questions, setQuestions] = useState([createEmptyQuestion('single')]);
  const [selectedIndex, setSelectedIndex] = useState(0);

  const [loading, setLoading] = useState(Boolean(quizId));
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [savedNotice, setSavedNotice] = useState('');
  const [isDirty, setIsDirty] = useState(false);
  const [error, setError] = useState('');
  const [confirmExitOpen, setConfirmExitOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [uiTheme, setUiTheme] = useState(getSavedTheme);
  const [undoDelete, setUndoDelete] = useState(null); // { question, index }

  const fileInputRef = useRef(null);
  const undoTimerRef = useRef(null);

  useEffect(() => {
    setCurrentQuizId(quizId || null);
  }, [quizId]);

  useEffect(() => {
    if (!getHostPin()) {
      navigate('/host');
      return;
    }
    if (!quizId) return;

    api
      .getQuiz(quizId)
      .then((quiz) => {
        setCurrentQuizId(quiz.id);
        setTitle(quiz.title);
        setDescription(quiz.description || '');
        setQuestions(quiz.questions.length ? quiz.questions : [createEmptyQuestion('single')]);
        setSelectedIndex(0);
      })
      .catch((err) => setError(err.message || 'Не удалось загрузить квиз'))
      .finally(() => setLoading(false));
  }, [quizId]);

  // Warn before closing/reloading browser tab with unsaved changes (F4)
  useEffect(() => {
    if (!isDirty) return;
    const onBeforeUnload = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [isDirty]);

  // Ctrl+S / Cmd+S keyboard shortcut to save (F20)
  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (!saving) handleSave();
      } else if (e.key === 'Escape' && previewOpen) {
        setPreviewOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const activeQuestion = questions[selectedIndex] || questions[0];

  function updateQuestion(patch) {
    setIsDirty(true);
    setQuestions((prev) =>
      prev.map((q, idx) => (idx === selectedIndex ? { ...q, ...patch } : q))
    );
  }

  // Non-destructive type switch — remembers previous options/correct if switching to text and back (F4)
  function changeQuestionType(newType) {
    if (!activeQuestion || activeQuestion.type === newType) return;
    if (newType === 'text') {
      updateQuestion({
        type: 'text',
        _savedOptions: activeQuestion.options,
        _savedChoiceCorrect: activeQuestion.correct,
        options: [],
        correct:
          Array.isArray(activeQuestion._savedTextCorrect) && activeQuestion._savedTextCorrect.length
            ? activeQuestion._savedTextCorrect
            : ['']
      });
    } else {
      const restoredOpts =
        activeQuestion.options.length >= 2
          ? activeQuestion.options
          : Array.isArray(activeQuestion._savedOptions) && activeQuestion._savedOptions.length >= 2
            ? activeQuestion._savedOptions
            : ['', '', '', ''];
      const prevCorrect =
        activeQuestion.type === 'text'
          ? activeQuestion._savedChoiceCorrect || [0]
          : activeQuestion.correct;
      updateQuestion({
        type: newType,
        _savedTextCorrect: activeQuestion.type === 'text' ? activeQuestion.correct : activeQuestion._savedTextCorrect,
        options: restoredOpts,
        correct: newType === 'single' ? [prevCorrect[0] ?? 0] : prevCorrect.length ? prevCorrect : [0]
      });
    }
  }

  function addQuestion() {
    setIsDirty(true);
    const next = createEmptyQuestion('single');
    setQuestions((prev) => [...prev, next]);
    setSelectedIndex(questions.length);
  }

  function duplicateQuestion(idx) {
    setIsDirty(true);
    const src = questions[idx];
    const copy = {
      ...src,
      id: crypto.randomUUID(),
      options: [...src.options],
      correct: [...src.correct]
    };
    setQuestions((prev) => {
      const list = [...prev];
      list.splice(idx + 1, 0, copy);
      return list;
    });
    setSelectedIndex(idx + 1);
  }

  function removeQuestion(idx) {
    if (questions.length <= 1) return;
    const removed = questions[idx];
    setIsDirty(true);
    setQuestions((prev) => prev.filter((_, i) => i !== idx));
    setSelectedIndex((cur) => Math.max(0, Math.min(cur, questions.length - 2)));

    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    setUndoDelete({ question: removed, index: idx });
    undoTimerRef.current = setTimeout(() => setUndoDelete(null), 6500);
  }

  function restoreDeletedQuestion() {
    if (!undoDelete) return;
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    const { question: restored, index } = undoDelete;
    setQuestions((prev) => {
      const list = [...prev];
      const pos = Math.min(index, list.length);
      list.splice(pos, 0, restored);
      setSelectedIndex(pos);
      return list;
    });
    setUndoDelete(null);
    setIsDirty(true);
  }

  function moveQuestion(idx, dir) {
    const target = idx + dir;
    if (target < 0 || target >= questions.length) return;
    setIsDirty(true);
    setQuestions((prev) => {
      const list = [...prev];
      const [item] = list.splice(idx, 1);
      list.splice(target, 0, item);
      return list;
    });
    setSelectedIndex(target);
  }

  async function handleImageUpload(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploading(true);
    setError('');
    try {
      const { url } = await api.uploadImage(file);
      updateQuestion({ imageUrl: url });
    } catch (err) {
      setError(err.message || 'Не удалось загрузить изображение');
    } finally {
      setUploading(false);
    }
  }

  function validateQuiz() {
    if (!title.trim()) return { msg: 'Введите название квиза', index: null };
    for (let i = 0; i < questions.length; i++) {
      const q = questions[i];
      if (!q.text.trim()) return { msg: `Вопрос №${i + 1}: введите текст вопроса`, index: i };
      if (q.type === 'text') {
        const valid = q.correct.map((s) => String(s).trim()).filter(Boolean);
        if (!valid.length) {
          return { msg: `Вопрос №${i + 1}: укажите хотя бы один правильный ответ`, index: i };
        }
      } else {
        const filled = q.options.map((s) => s.trim());
        if (filled.length < 2 || filled.some((s) => !s)) {
          return { msg: `Вопрос №${i + 1}: заполните все варианты ответа`, index: i };
        }
        if (!q.correct.length) {
          return { msg: `Вопрос №${i + 1}: отметьте правильный вариант`, index: i };
        }
      }
    }
    return { msg: '', index: null };
  }

  async function handleSave() {
    const { msg, index } = validateQuiz();
    if (msg) {
      setError(msg);
      if (index !== null) setSelectedIndex(index);
      return;
    }
    setError('');
    setSaving(true);
    try {
      const cleaned = {
        title: title.trim(),
        description: description.trim(),
        questions: questions.map((q) => ({
          id: q.id,
          type: q.type,
          text: q.text.trim(),
          imageUrl: q.imageUrl || '',
          explanation: q.explanation.trim(),
          timeLimit: Math.max(5, Math.min(300, Number(q.timeLimit) || 45)),
          points: Math.max(10, Math.min(10000, Number(q.points) || 100)),
          options: q.type === 'text' ? [] : q.options.map((o) => o.trim()),
          correct:
            q.type === 'text'
              ? q.correct.map((s) => String(s).trim()).filter(Boolean)
              : q.correct
        }))
      };

      const saved = currentQuizId
        ? await api.updateQuiz(currentQuizId, cleaned)
        : await api.createQuiz(cleaned);

      setIsDirty(false);
      setSavedNotice('Сохранено');
      setTimeout(() => setSavedNotice(''), 2200);
      if (!currentQuizId && saved?.id) {
        setCurrentQuizId(saved.id);
        window.history.replaceState({}, '', `/host/editor/${saved.id}`);
        window.dispatchEvent(new PopStateEvent('popstate'));
      }
    } catch (err) {
      setError(err.message || 'Ошибка сохранения');
    } finally {
      setSaving(false);
    }
  }

  function handleExportJson() {
    const payload = {
      title,
      description,
      questions: questions.map(({ _savedOptions, _savedChoiceCorrect, _savedTextCorrect, ...rest }) => rest)
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(title || 'quiz').replace(/[^\wа-яА-Я0-9-]+/g, '_')}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  if (loading) {
    return (
      <div className="app-shell flex items-center justify-center text-sm text-[var(--ink-muted)]">
        Загружаем редактор…
      </div>
    );
  }

  return (
    <div className="app-shell flex flex-col">
      {/* Top editor header */}
      <header className="sticky top-0 z-20 surface-header backdrop-blur border-b border-[var(--border-hairline)]">
        <div className="max-w-6xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 flex-1 min-w-[220px]">
            <button
              type="button"
              onClick={() => {
                if (isDirty) {
                  setConfirmExitOpen(true);
                } else {
                  navigate('/host');
                }
              }}
              aria-label="Назад к списку квизов"
              className="btn-tactile btn-secondary rounded-xl p-2 min-h-[38px] min-w-[38px] flex items-center justify-center shrink-0"
              title="Назад к списку квизов"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>

            <div className="relative flex items-center flex-1 min-w-0">
              <Edit3 className="w-3.5 h-3.5 text-[var(--ink-subtle)] absolute left-3 pointer-events-none" />
              <input
                type="text"
                aria-label="Название квиза"
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  setIsDirty(true);
                }}
                placeholder="Название квиза"
                className="input-field rounded-xl pl-8 pr-3 py-1.5 font-display text-sm sm:text-base flex-1 min-w-0"
              />
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {savedNotice && (
              <span role="status" className="text-xs text-[var(--signal-correct)] flex items-center gap-1 px-2">
                <Check className="w-3.5 h-3.5" /> {savedNotice}
              </span>
            )}

            <ThemeSelect
              value={uiTheme}
              onChange={(t) => {
                setUiTheme(t);
                applyTheme(t, true);
              }}
            />

            <button
              type="button"
              onClick={() => setPreviewOpen(true)}
              className="btn-tactile btn-secondary rounded-xl px-3 py-2 text-xs flex items-center gap-1.5 min-h-[38px]"
              title="Посмотреть, как вопрос выглядит на смартфоне участника"
            >
              <Eye className="w-4 h-4" />
              <span className="hidden md:inline">Предпросмотр</span>
            </button>

            <button
              type="button"
              onClick={handleExportJson}
              className="btn-tactile btn-secondary rounded-xl px-3 py-2 text-xs flex items-center gap-1.5 min-h-[38px]"
              title="Экспорт в JSON"
            >
              <Download className="w-4 h-4" />
              <span className="hidden sm:inline">JSON</span>
            </button>

            <button
              type="button"
              disabled={saving}
              onClick={handleSave}
              title="Сохранить квиз (Ctrl+S)"
              className="btn-tactile btn-primary rounded-xl px-4 py-2 text-sm flex items-center gap-1.5 min-h-[38px] disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              {saving ? 'Сохраняем…' : isDirty ? 'Сохранить •' : 'Сохранить'}
            </button>
          </div>
        </div>
      </header>

      {error && (
        <div className="max-w-6xl w-full mx-auto px-4 pt-4">
          <div
            role="alert"
            className="rounded-2xl bg-[var(--signal-wrong-bg)] border border-[var(--signal-wrong)]/40 px-4 py-3 text-sm text-[var(--ink-primary)] flex items-center justify-between gap-3"
          >
            <span>{error}</span>
            <button
              type="button"
              aria-label="Скрыть сообщение об ошибке"
              onClick={() => setError('')}
              className="p-1"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      <main className="max-w-6xl w-full mx-auto px-4 py-5 grid grid-cols-1 lg:grid-cols-12 gap-5 flex-1 items-start">
        {/* Left sidebar: sticky on desktop so question list stays accessible while scrolling form */}
        <aside className="lg:col-span-4 lg:sticky lg:top-20 space-y-4">
          <div className="surface-panel rounded-3xl p-4 space-y-2">
            <label htmlFor="quiz-desc-input" className="text-xs text-[var(--ink-muted)] block">
              Описание квиза
            </label>
            <textarea
              id="quiz-desc-input"
              rows={3}
              value={description}
              onChange={(e) => {
                setDescription(e.target.value);
                setIsDirty(true);
              }}
              placeholder="Короткое описание для себя (необязательно)"
              className="input-field w-full rounded-xl px-3 py-2 text-sm resize-y"
            />
          </div>

          <div className="surface-panel rounded-3xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold tabular-nums">
                Вопросы ({questions.length})
              </span>
              <button
                type="button"
                onClick={addQuestion}
                className="btn-tactile btn-primary rounded-xl px-3 py-1.5 text-xs flex items-center gap-1 min-h-[34px]"
              >
                <Plus className="w-3.5 h-3.5" />
                Добавить
              </button>
            </div>

            {/* Non-nested valid ARIA buttons + 2-line readable question text */}
            <div className="space-y-2 max-h-[54dvh] overflow-y-auto pr-1">
              {questions.map((q, idx) => {
                const active = idx === selectedIndex;
                const valid = isQuestionValid(q);
                return (
                  <div
                    key={q.id}
                    className={`rounded-2xl p-2.5 border transition-colors ${
                      active
                        ? 'bg-[var(--accent-surface)] border-[var(--accent-amber)]'
                        : 'bg-[var(--bg-input)] border-[var(--border-hairline)]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedIndex(idx)}
                      className="w-full text-left px-1 py-0.5 rounded-lg"
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--ink-muted)]">
                        <span className="flex items-center gap-1.5">
                          <span className="font-display tabular-nums text-[var(--accent-amber)]">
                            #{idx + 1}
                          </span>
                          <span>
                            {q.type === 'single'
                              ? 'Один'
                              : q.type === 'multiple'
                                ? 'Несколько'
                                : 'Текст'}
                          </span>
                          <span className="tabular-nums">· {q.timeLimit || 45}с</span>
                        </span>
                        {!valid && (
                          <span
                            className="w-2 h-2 rounded-full bg-[var(--signal-wrong)] shrink-0"
                            title="Вопрос ещё не заполнен до конца"
                          />
                        )}
                      </div>
                      <div className="text-sm line-clamp-2 mt-1 leading-snug">
                        {q.text.trim() || (
                          <span className="text-[var(--ink-subtle)]">Без текста</span>
                        )}
                      </div>
                    </button>

                    <div className="flex items-center justify-end gap-1 mt-2 pt-1.5 border-t border-[var(--border-hairline)]/60">
                      <button
                        type="button"
                        aria-label={`Переместить вопрос ${idx + 1} вверх`}
                        disabled={idx === 0}
                        onClick={() => moveQuestion(idx, -1)}
                        className="btn-tactile rounded-lg p-1.5 text-[var(--ink-muted)] disabled:opacity-25"
                        title="Вверх"
                      >
                        <ChevronUp className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Переместить вопрос ${idx + 1} вниз`}
                        disabled={idx === questions.length - 1}
                        onClick={() => moveQuestion(idx, 1)}
                        className="btn-tactile rounded-lg p-1.5 text-[var(--ink-muted)] disabled:opacity-25"
                        title="Вниз"
                      >
                        <ChevronDown className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Дублировать вопрос ${idx + 1}`}
                        onClick={() => duplicateQuestion(idx)}
                        className="btn-tactile rounded-lg p-1.5 text-[var(--ink-muted)]"
                        title="Дублировать"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Удалить вопрос ${idx + 1}`}
                        disabled={questions.length <= 1}
                        onClick={() => removeQuestion(idx)}
                        className="btn-tactile rounded-lg p-1.5 text-[var(--signal-wrong)] disabled:opacity-25"
                        title="Удалить"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </aside>

        {/* Right pane: Active Question Form */}
        {activeQuestion && (
          <section className="lg:col-span-8 surface-panel rounded-3xl p-5 sm:p-6 space-y-5">
            {/* Question type selector */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="font-display tabular-nums text-sm text-[var(--accent-amber)]">
                Вопрос #{selectedIndex + 1}
              </span>
              <div
                role="tablist"
                aria-label="Тип вопроса"
                className="inline-flex rounded-xl p-1 bg-[var(--bg-input)] border border-[var(--border-hairline)]"
              >
                {[
                  { id: 'single', label: 'Один вариант' },
                  { id: 'multiple', label: 'Несколько' },
                  { id: 'text', label: 'Текстовый' }
                ].map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    aria-selected={activeQuestion.type === t.id}
                    onClick={() => changeQuestionType(t.id)}
                    className={`btn-tactile px-3 py-1.5 rounded-lg text-xs font-medium min-h-[34px] ${
                      activeQuestion.type === t.id
                        ? 'bg-[var(--bg-elevated)] text-[var(--ink-primary)]'
                        : 'text-[var(--ink-muted)]'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Question text */}
            <div>
              <label htmlFor="question-text-input" className="block text-xs text-[var(--ink-muted)] mb-2">
                Текст вопроса
              </label>
              <textarea
                id="question-text-input"
                rows={3}
                value={activeQuestion.text}
                onChange={(e) => updateQuestion({ text: e.target.value })}
                placeholder="Сформулируйте вопрос для участников…"
                className="input-field w-full rounded-2xl px-4 py-3 resize-y"
              />
            </div>

            {/* Image attachment */}
            <div className="space-y-2">
              <span className="block text-xs text-[var(--ink-muted)]">Картинка (необязательно)</span>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                onChange={handleImageUpload}
                className="hidden"
              />
              {activeQuestion.imageUrl ? (
                <div className="relative rounded-2xl overflow-hidden bg-[var(--bg-stage)] border border-[var(--border-hairline)] p-3 flex items-center justify-center">
                  <img
                    src={activeQuestion.imageUrl}
                    alt="Превью иллюстрации"
                    className="max-h-56 object-contain rounded-xl"
                  />
                  <button
                    type="button"
                    onClick={() => updateQuestion({ imageUrl: '' })}
                    className="btn-tactile absolute top-3 right-3 bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-xl px-3 py-1.5 text-xs text-[var(--signal-wrong)] flex items-center gap-1 min-h-[34px]"
                  >
                    <X className="w-3.5 h-3.5" /> Удалить
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => fileInputRef.current?.click()}
                  className="btn-tactile w-full rounded-2xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-input)] py-5 text-sm text-[var(--ink-muted)] flex items-center justify-center gap-2"
                >
                  <ImageIcon className="w-4 h-4" />
                  {uploading ? 'Загружаем картинку…' : 'Выбрать картинку (PNG, JPG, WebP, GIF)'}
                </button>
              )}
            </div>

            {/* Options / Answers */}
            {activeQuestion.type !== 'text' ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-[var(--ink-muted)]">
                    Варианты ответа (нажмите букву слева, чтобы отметить правильный)
                  </span>
                  {activeQuestion.options.length < 8 && (
                    <button
                      type="button"
                      onClick={() =>
                        updateQuestion({ options: [...activeQuestion.options, ''] })
                      }
                      className="text-xs text-[var(--accent-amber)] font-medium py-1 px-2 min-h-[34px]"
                    >
                      + Добавить вариант
                    </button>
                  )}
                </div>

                <div className="space-y-2.5">
                  {activeQuestion.options.map((opt, idx) => {
                    const isRight = activeQuestion.correct.includes(idx);
                    return (
                      <div key={idx} className="flex items-center gap-2.5">
                        <button
                          type="button"
                          aria-label={`Отметить вариант ${LETTERS[idx]} как правильный`}
                          aria-pressed={isRight}
                          onClick={() => {
                            if (activeQuestion.type === 'single') {
                              updateQuestion({ correct: [idx] });
                            } else {
                              const next = isRight
                                ? activeQuestion.correct.filter((i) => i !== idx)
                                : [...activeQuestion.correct, idx];
                              updateQuestion({ correct: next });
                            }
                          }}
                          className={`btn-tactile w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${
                            isRight
                              ? 'bg-[var(--signal-correct)] border-[var(--signal-correct)] text-[var(--signal-correct-ink)]'
                              : 'bg-[var(--bg-input)] border-[var(--border-hairline)] text-[var(--ink-muted)]'
                          }`}
                          title="Отметить как правильный"
                        >
                          {isRight ? <Check className="w-5 h-5 stroke-[2.5]" /> : LETTERS[idx]}
                        </button>

                        <input
                          type="text"
                          aria-label={`Текст варианта ${LETTERS[idx] || idx + 1}`}
                          value={opt}
                          onChange={(e) => {
                            const next = [...activeQuestion.options];
                            next[idx] = e.target.value;
                            updateQuestion({ options: next });
                          }}
                          placeholder={`Вариант ${LETTERS[idx] || idx + 1}`}
                          className="input-field min-w-0 flex-1 rounded-xl px-3.5 py-2.5"
                        />

                        {activeQuestion.options.length > 2 && (
                          <button
                            type="button"
                            aria-label={`Удалить вариант ${LETTERS[idx] || idx + 1}`}
                            onClick={() => {
                              const nextOpts = activeQuestion.options.filter((_, i) => i !== idx);
                              const nextCorrect = activeQuestion.correct
                                .filter((i) => i !== idx)
                                .map((i) => (i > idx ? i - 1 : i));
                              updateQuestion({
                                options: nextOpts,
                                correct: nextCorrect.length ? nextCorrect : [0]
                              });
                            }}
                            className="btn-tactile p-2.5 rounded-xl text-[var(--ink-subtle)] hover:text-[var(--signal-wrong)] min-h-[40px] min-w-[40px] flex items-center justify-center"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-[var(--ink-muted)]">
                    Правильные варианты текста (регистр и буква «ё» не важны)
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      updateQuestion({ correct: [...activeQuestion.correct, ''] })
                    }
                    className="text-xs text-[var(--accent-amber)] font-medium py-1 px-2 min-h-[34px]"
                  >
                    + Добавить синоним
                  </button>
                </div>

                <div className="space-y-2">
                  {activeQuestion.correct.map((ans, idx) => (
                    <div key={idx} className="flex items-center gap-2">
                      <input
                        type="text"
                        aria-label={`Допустимый текстовый ответ ${idx + 1}`}
                        value={ans}
                        onChange={(e) => {
                          const next = [...activeQuestion.correct];
                          next[idx] = e.target.value;
                          updateQuestion({ correct: next });
                        }}
                        placeholder="Например, Канберра"
                        className="input-field min-w-0 flex-1 rounded-xl px-3.5 py-2.5"
                      />
                      {activeQuestion.correct.length > 1 && (
                        <button
                          type="button"
                          aria-label={`Удалить синоним ${idx + 1}`}
                          onClick={() =>
                            updateQuestion({
                              correct: activeQuestion.correct.filter((_, i) => i !== idx)
                            })
                          }
                          className="btn-tactile p-2.5 rounded-xl text-[var(--ink-subtle)] hover:text-[var(--signal-wrong)] min-h-[40px] min-w-[40px] flex items-center justify-center"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Timer & Points — allows clean backspace editing and clamps onBlur (F16) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-[var(--border-hairline)]">
              <div>
                <label htmlFor="question-timer-input" className="block text-xs text-[var(--ink-muted)] mb-2">
                  Время на ответ (5–300 сек)
                </label>
                <div className="flex items-center gap-2 flex-wrap">
                  <input
                    id="question-timer-input"
                    type="number"
                    min={5}
                    max={300}
                    value={activeQuestion.timeLimit}
                    onChange={(e) =>
                      updateQuestion({
                        timeLimit: e.target.value === '' ? '' : Number(e.target.value)
                      })
                    }
                    onBlur={() =>
                      updateQuestion({
                        timeLimit: Math.max(5, Math.min(300, Number(activeQuestion.timeLimit) || 45))
                      })
                    }
                    className="input-field w-24 rounded-xl px-3 py-2 text-center font-display tabular-nums sm:text-sm"
                  />
                  <div className="flex gap-1.5 flex-wrap">
                    {[30, 45, 60, 90].map((sec) => (
                      <button
                        key={sec}
                        type="button"
                        onClick={() => updateQuestion({ timeLimit: sec })}
                        className={`btn-tactile px-2.5 py-1.5 rounded-lg text-xs border min-h-[34px] tabular-nums ${
                          Number(activeQuestion.timeLimit) === sec
                            ? 'bg-[var(--accent-surface)] border-[var(--accent-amber)] text-[var(--ink-primary)]'
                            : 'bg-[var(--bg-input)] border-[var(--border-hairline)] text-[var(--ink-muted)]'
                        }`}
                      >
                        {sec}с
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div>
                <label htmlFor="question-points-input" className="block text-xs text-[var(--ink-muted)] mb-2">
                  Базовые баллы (10–10000)
                </label>
                <div className="flex items-center gap-2 flex-wrap">
                  <input
                    id="question-points-input"
                    type="number"
                    min={10}
                    max={10000}
                    step={10}
                    value={activeQuestion.points}
                    onChange={(e) =>
                      updateQuestion({
                        points: e.target.value === '' ? '' : Number(e.target.value)
                      })
                    }
                    onBlur={() =>
                      updateQuestion({
                        points: Math.max(10, Math.min(10000, Number(activeQuestion.points) || 100))
                      })
                    }
                    className="input-field w-24 rounded-xl px-3 py-2 text-center font-display tabular-nums sm:text-sm"
                  />
                  <div className="flex gap-1.5 flex-wrap">
                    {[100, 150, 200].map((pts) => (
                      <button
                        key={pts}
                        type="button"
                        onClick={() => updateQuestion({ points: pts })}
                        className={`btn-tactile px-2.5 py-1.5 rounded-lg text-xs border min-h-[34px] tabular-nums ${
                          Number(activeQuestion.points) === pts
                            ? 'bg-[var(--accent-surface)] border-[var(--accent-amber)] text-[var(--ink-primary)]'
                            : 'bg-[var(--bg-input)] border-[var(--border-hairline)] text-[var(--ink-muted)]'
                        }`}
                      >
                        {pts}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            {/* Explanation */}
            <div>
              <label htmlFor="question-expl-input" className="block text-xs text-[var(--ink-muted)] mb-2">
                Пояснение к ответу (показывается участникам и на ТВ при разборе)
              </label>
              <textarea
                id="question-expl-input"
                rows={2}
                value={activeQuestion.explanation}
                onChange={(e) => updateQuestion({ explanation: e.target.value })}
                placeholder="Интересный факт или объяснение правильного ответа…"
                className="input-field w-full rounded-2xl px-4 py-2.5 resize-y"
              />
            </div>
          </section>
        )}
      </main>

      <footer className="max-w-6xl w-full mx-auto px-4 py-3 text-[11px] text-[var(--ink-subtle)]/70 flex items-center justify-end tabular-nums">
        <span>Квиз-студия {APP_VERSION}</span>
      </footer>

      {/* Smartphone Question Preview Modal (F26) */}
      {previewOpen && activeQuestion && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Предпросмотр вопроса на смартфоне"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPreviewOpen(false);
          }}
          style={{ backgroundColor: 'var(--scrim-bg)' }}
          className="fixed inset-0 z-40 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="modal-card surface-panel rounded-[2rem] p-5 max-w-sm w-full space-y-4">
            <div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
              <span>Предпросмотр (смартфон игрока)</span>
              <button
                type="button"
                aria-label="Закрыть предпросмотр"
                onClick={() => setPreviewOpen(false)}
                className="p-1.5 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="surface-input rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
                <span>Вопрос {selectedIndex + 1}</span>
                <span className="tabular-nums">
                  {activeQuestion.timeLimit || 45}с · {activeQuestion.points || 100} б.
                </span>
              </div>
              <div className="text-base font-semibold leading-snug">
                {activeQuestion.text.trim() || 'Текст вопроса ещё не введён'}
              </div>
              {activeQuestion.imageUrl && (
                <img
                  src={activeQuestion.imageUrl}
                  alt="Превью"
                  className="max-h-40 object-contain mx-auto rounded-xl"
                />
              )}
            </div>

            {activeQuestion.type !== 'text' ? (
              <div className="space-y-2">
                {activeQuestion.options.map((opt, idx) => (
                  <div
                    key={idx}
                    className="surface-input rounded-xl px-3.5 py-2.5 flex items-center gap-3 text-sm"
                  >
                    <span className="font-display text-xs w-7 h-7 rounded-lg bg-[var(--bg-elevated)] text-[var(--accent-amber)] flex items-center justify-center shrink-0">
                      {LETTERS[idx] || idx + 1}
                    </span>
                    <span className="truncate">{opt || `Вариант ${LETTERS[idx]}`}</span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="surface-input rounded-xl px-3.5 py-3 text-sm text-[var(--ink-subtle)]">
                Напишите ваш ответ…
              </div>
            )}
          </div>
        </div>
      )}

      {/* Undo Question Delete Toast (F4) */}
      {undoDelete && (
        <div
          role="status"
          className="toast-pill fixed bottom-5 left-1/2 bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm px-4 py-2.5 rounded-2xl shadow-xl z-50 flex items-center gap-3"
        >
          <span>Вопрос #{undoDelete.index + 1} удалён</span>
          <button
            type="button"
            onClick={restoreDeletedQuestion}
            className="text-[var(--accent-amber)] font-semibold flex items-center gap-1"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Отменить
          </button>
        </div>
      )}

      <ConfirmDialog
        open={confirmExitOpen}
        title="Выйти без сохранения?"
        description="В квизе есть несохранённые изменения. Если выйти сейчас, они будут потеряны."
        confirmLabel="Выйти без сохранения"
        cancelLabel="Остаться"
        danger
        onConfirm={() => {
          setConfirmExitOpen(false);
          navigate('/host');
        }}
        onCancel={() => setConfirmExitOpen(false)}
      />
    </div>
  );
}
