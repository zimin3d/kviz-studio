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
  X
} from 'lucide-react';
import { api, getHostPin } from '../lib/api.js';
import { navigate } from '../App.jsx';

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];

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

export default function EditorPage({ quizId }) {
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

  const fileInputRef = useRef(null);

  useEffect(() => {
    if (!getHostPin()) {
      navigate('/host');
      return;
    }
    if (!quizId) return;

    api
      .getQuiz(quizId)
      .then((quiz) => {
        setTitle(quiz.title);
        setDescription(quiz.description || '');
        setQuestions(quiz.questions.length ? quiz.questions : [createEmptyQuestion('single')]);
        setSelectedIndex(0);
      })
      .catch((err) => setError(err.message || 'Не удалось загрузить квиз'))
      .finally(() => setLoading(false));
  }, [quizId]);

  const activeQuestion = questions[selectedIndex] || questions[0];

  function updateQuestion(patch) {
    setIsDirty(true);
    setQuestions((prev) =>
      prev.map((q, idx) => (idx === selectedIndex ? { ...q, ...patch } : q))
    );
  }

  function changeQuestionType(newType) {
    if (!activeQuestion || activeQuestion.type === newType) return;
    if (newType === 'text') {
      updateQuestion({ type: 'text', options: [], correct: [''] });
    } else if (newType === 'single') {
      const opts = activeQuestion.options.length >= 2 ? activeQuestion.options : ['', '', '', ''];
      updateQuestion({ type: 'single', options: opts, correct: [0] });
    } else {
      const opts = activeQuestion.options.length >= 2 ? activeQuestion.options : ['', '', '', ''];
      updateQuestion({ type: 'multiple', options: opts, correct: [0] });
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
    setIsDirty(true);
    setQuestions((prev) => prev.filter((_, i) => i !== idx));
    setSelectedIndex((cur) => Math.max(0, Math.min(cur, questions.length - 2)));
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
    if (!title.trim()) return 'Введите название квиза';
    for (let i = 0; i < questions.length; i++) {
      const q = questions[i];
      if (!q.text.trim()) return `Вопрос №${i + 1}: введите текст вопроса`;
      if (q.type === 'text') {
        const valid = q.correct.map((s) => String(s).trim()).filter(Boolean);
        if (!valid.length) return `Вопрос №${i + 1}: укажите хотя бы один правильный ответ`;
      } else {
        const filled = q.options.map((s) => s.trim());
        if (filled.length < 2 || filled.some((s) => !s)) {
          return `Вопрос №${i + 1}: заполните все варианты ответа`;
        }
        if (!q.correct.length) {
          return `Вопрос №${i + 1}: отметьте правильный вариант`;
        }
      }
    }
    return '';
  }

  async function handleSave() {
    const errMsg = validateQuiz();
    if (errMsg) {
      setError(errMsg);
      return;
    }
    setError('');
    setSaving(true);
    try {
      const cleaned = {
        title: title.trim(),
        description: description.trim(),
        questions: questions.map((q) => ({
          ...q,
          text: q.text.trim(),
          explanation: q.explanation.trim(),
          options: q.type === 'text' ? [] : q.options.map((o) => o.trim()),
          correct:
            q.type === 'text'
              ? q.correct.map((s) => String(s).trim()).filter(Boolean)
              : q.correct
        }))
      };

      const saved = quizId
        ? await api.updateQuiz(quizId, cleaned)
        : await api.createQuiz(cleaned);

      setIsDirty(false);
      setSavedNotice('Сохранено');
      setTimeout(() => setSavedNotice(''), 2200);
      if (!quizId && saved?.id) {
        window.history.replaceState({}, '', `/host/editor/${saved.id}`);
      }
    } catch (err) {
      setError(err.message || 'Ошибка сохранения');
    } finally {
      setSaving(false);
    }
  }

  function handleExportJson() {
    const payload = { title, description, questions };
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
          <div className="flex items-center gap-3 flex-1 min-w-[200px]">
            <button
              type="button"
              onClick={() => {
                if (isDirty && !window.confirm('Есть несохранённые изменения. Выйти без сохранения?')) {
                  return;
                }
                navigate('/host');
              }}
              aria-label="Назад к списку квизов"
              className="btn-tactile btn-secondary rounded-xl p-2"
              title="Назад к списку квизов"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <input
              type="text"
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                setIsDirty(true);
              }}
              placeholder="Название квиза"
              className="bg-transparent font-display text-base sm:text-lg focus:outline-none border-b border-transparent focus:border-[var(--accent-amber)] py-1 flex-1 min-w-0"
            />
          </div>

          <div className="flex items-center gap-2">
            {savedNotice && (
              <span className="text-xs text-[var(--signal-correct)] flex items-center gap-1 px-2">
                <Check className="w-3.5 h-3.5" /> {savedNotice}
              </span>
            )}
            <button
              type="button"
              onClick={handleExportJson}
              className="btn-tactile btn-secondary rounded-xl px-3 py-2 text-sm flex items-center gap-1.5"
              title="Экспорт в JSON"
            >
              <Download className="w-4 h-4" />
              <span className="hidden sm:inline">JSON</span>
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handleSave}
              className="btn-tactile btn-primary rounded-xl px-4 py-2 text-sm flex items-center gap-1.5 disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              {saving ? 'Сохраняем…' : isDirty ? 'Сохранить *' : 'Сохранить'}
            </button>
          </div>
        </div>
      </header>

      {error && (
        <div className="max-w-6xl w-full mx-auto px-4 pt-4">
          <div className="rounded-2xl bg-[var(--signal-wrong-bg)] border border-[var(--signal-wrong)]/40 px-4 py-3 text-sm text-[var(--ink-primary)] flex items-center justify-between">
            <span>{error}</span>
            <button type="button" onClick={() => setError('')}>
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      <main className="max-w-6xl w-full mx-auto px-4 py-5 grid grid-cols-1 lg:grid-cols-12 gap-5 flex-1">
        {/* Left sidebar: Quiz description & Questions list */}
        <aside className="lg:col-span-4 space-y-4">
          <div className="surface-panel rounded-3xl p-4 space-y-2">
            <label className="text-xs text-[var(--ink-muted)]">Описание квиза</label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => {
                setDescription(e.target.value);
                setIsDirty(true);
              }}
              placeholder="Короткое описание для себя (необязательно)"
              className="input-field w-full rounded-xl px-3 py-2 text-sm resize-none"
            />
          </div>

          <div className="surface-panel rounded-3xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold">Вопросы ({questions.length})</span>
              <button
                type="button"
                onClick={addQuestion}
                className="btn-tactile btn-primary rounded-xl px-3 py-1.5 text-xs flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" />
                Добавить
              </button>
            </div>

            <div className="space-y-2 max-h-[55dvh] overflow-y-auto pr-1">
              {questions.map((q, idx) => {
                const active = idx === selectedIndex;
                return (
                  <div
                    key={q.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => setSelectedIndex(idx)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedIndex(idx);
                      }
                    }}
                    className={`rounded-2xl p-3 border cursor-pointer transition-colors ${
                      active
                        ? 'bg-[var(--accent-surface)] border-[var(--accent-amber)]'
                        : 'bg-[var(--bg-input)] border-[var(--border-hairline)]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 text-[11px] text-[var(--ink-muted)]">
                          <span className="font-display text-[var(--accent-amber)]">#{idx + 1}</span>
                          <span>
                            {q.type === 'single'
                              ? 'Один'
                              : q.type === 'multiple'
                                ? 'Несколько'
                                : 'Текст'}
                          </span>
                          <span>· {q.timeLimit}с</span>
                        </div>
                        <div className="text-sm truncate mt-0.5">
                          {q.text.trim() || <span className="text-[var(--ink-subtle)]">Без текста</span>}
                        </div>
                      </div>

                      <div
                        className="flex items-center gap-0.5 shrink-0"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveQuestion(idx, -1)}
                          className="p-1 text-[var(--ink-muted)] disabled:opacity-25"
                          title="Вверх"
                        >
                          <ChevronUp className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === questions.length - 1}
                          onClick={() => moveQuestion(idx, 1)}
                          className="p-1 text-[var(--ink-muted)] disabled:opacity-25"
                          title="Вниз"
                        >
                          <ChevronDown className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => duplicateQuestion(idx)}
                          className="p-1 text-[var(--ink-muted)]"
                          title="Дублировать"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={questions.length <= 1}
                          onClick={() => removeQuestion(idx)}
                          className="p-1 text-[var(--signal-wrong)] disabled:opacity-25"
                          title="Удалить"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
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
              <span className="font-display text-sm text-[var(--accent-amber)]">
                Вопрос #{selectedIndex + 1}
              </span>
              <div className="inline-flex rounded-xl p-1 bg-[var(--bg-input)] border border-[var(--border-hairline)]">
                {[
                  { id: 'single', label: 'Один вариант' },
                  { id: 'multiple', label: 'Несколько' },
                  { id: 'text', label: 'Текстовый' }
                ].map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => changeQuestionType(t.id)}
                    className={`btn-tactile px-3 py-1.5 rounded-lg text-xs font-medium ${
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
              <label className="block text-xs text-[var(--ink-muted)] mb-2">Текст вопроса</label>
              <textarea
                rows={3}
                value={activeQuestion.text}
                onChange={(e) => updateQuestion({ text: e.target.value })}
                placeholder="Сформулируйте вопрос для участников…"
                className="input-field w-full rounded-2xl px-4 py-3 resize-y"
              />
            </div>

            {/* Image attachment */}
            <div className="space-y-2">
              <label className="block text-xs text-[var(--ink-muted)]">Картинка (необязательно)</label>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleImageUpload}
                className="hidden"
              />
              {activeQuestion.imageUrl ? (
                <div className="relative rounded-2xl overflow-hidden bg-[var(--bg-stage)] border border-[var(--border-hairline)] p-3 flex items-center justify-center">
                  <img
                    src={activeQuestion.imageUrl}
                    alt="Превью"
                    className="max-h-56 object-contain rounded-xl"
                  />
                  <button
                    type="button"
                    onClick={() => updateQuestion({ imageUrl: '' })}
                    className="btn-tactile absolute top-3 right-3 surface-header border border-[var(--border-hairline)] rounded-xl px-3 py-1.5 text-xs text-[var(--signal-wrong)] flex items-center gap-1"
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
                  {uploading ? 'Загружаем картинку…' : 'Выбрать картинку с устройства'}
                </button>
              )}
            </div>

            {/* Options / Answers */}
            {activeQuestion.type !== 'text' ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <label className="text-xs text-[var(--ink-muted)]">
                    Варианты ответа (отметьте правильные)
                  </label>
                  {activeQuestion.options.length < 8 && (
                    <button
                      type="button"
                      onClick={() =>
                        updateQuestion({ options: [...activeQuestion.options, ''] })
                      }
                      className="text-xs text-[var(--accent-amber)] font-medium"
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
                          value={opt}
                          onChange={(e) => {
                            const next = [...activeQuestion.options];
                            next[idx] = e.target.value;
                            updateQuestion({ options: next });
                          }}
                          placeholder={`Вариант ${LETTERS[idx] || idx + 1}`}
                          className="input-field flex-1 rounded-xl px-3.5 py-2.5"
                        />

                        {activeQuestion.options.length > 2 && (
                          <button
                            type="button"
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
                            className="p-2 text-[var(--ink-subtle)] hover:text-[var(--signal-wrong)]"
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
                  <label className="text-xs text-[var(--ink-muted)]">
                    Правильные варианты текста (регистр и буква «ё» не важны)
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      updateQuestion({ correct: [...activeQuestion.correct, ''] })
                    }
                    className="text-xs text-[var(--accent-amber)] font-medium"
                  >
                    + Добавить синоним
                  </button>
                </div>

                <div className="space-y-2">
                  {activeQuestion.correct.map((ans, idx) => (
                    <div key={idx} className="flex items-center gap-2">
                      <input
                        type="text"
                        value={ans}
                        onChange={(e) => {
                          const next = [...activeQuestion.correct];
                          next[idx] = e.target.value;
                          updateQuestion({ correct: next });
                        }}
                        placeholder="Например, Канберра"
                        className="input-field flex-1 rounded-xl px-3.5 py-2.5"
                      />
                      {activeQuestion.correct.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            updateQuestion({
                              correct: activeQuestion.correct.filter((_, i) => i !== idx)
                            })
                          }
                          className="p-2 text-[var(--ink-subtle)] hover:text-[var(--signal-wrong)]"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Timer & Points */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-[var(--border-hairline)]">
              <div>
                <label className="block text-xs text-[var(--ink-muted)] mb-2">Время на ответ (сек)</label>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={5}
                    max={300}
                    value={activeQuestion.timeLimit}
                    onChange={(e) =>
                      updateQuestion({ timeLimit: Number(e.target.value) || 30 })
                    }
                    className="input-field w-24 rounded-xl px-3 py-2 text-center font-display text-sm"
                  />
                  <div className="flex gap-1.5 flex-wrap">
                    {[30, 45, 60, 90].map((sec) => (
                      <button
                        key={sec}
                        type="button"
                        onClick={() => updateQuestion({ timeLimit: sec })}
                        className={`btn-tactile px-2.5 py-1.5 rounded-lg text-xs border ${
                          activeQuestion.timeLimit === sec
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
                <label className="block text-xs text-[var(--ink-muted)] mb-2">Базовые баллы</label>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={10}
                    max={5000}
                    step={10}
                    value={activeQuestion.points}
                    onChange={(e) => updateQuestion({ points: Number(e.target.value) || 100 })}
                    className="input-field w-24 rounded-xl px-3 py-2 text-center font-display text-sm"
                  />
                  <div className="flex gap-1.5 flex-wrap">
                    {[100, 150, 200].map((pts) => (
                      <button
                        key={pts}
                        type="button"
                        onClick={() => updateQuestion({ points: pts })}
                        className={`btn-tactile px-2.5 py-1.5 rounded-lg text-xs border ${
                          activeQuestion.points === pts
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
              <label className="block text-xs text-[var(--ink-muted)] mb-2">
                Пояснение к ответу (показывается участникам при разборе)
              </label>
              <textarea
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
    </div>
  );
}
