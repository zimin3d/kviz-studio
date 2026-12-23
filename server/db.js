import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const DATA_DIR = path.join(ROOT_DIR, 'data');
export const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');

fs.mkdirSync(UPLOADS_DIR, { recursive: true });

const db = new DatabaseSync(path.join(DATA_DIR, 'kviz.sqlite'));
db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA journal_mode = WAL;');

db.exec(`
  CREATE TABLE IF NOT EXISTS quizzes (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS questions (
    id TEXT PRIMARY KEY,
    quiz_id TEXT NOT NULL,
    position INTEGER NOT NULL,
    type TEXT NOT NULL,
    text TEXT NOT NULL,
    image_url TEXT NOT NULL DEFAULT '',
    options_json TEXT NOT NULL,
    correct_json TEXT NOT NULL,
    explanation TEXT NOT NULL DEFAULT '',
    time_limit INTEGER NOT NULL DEFAULT 30,
    points INTEGER NOT NULL DEFAULT 100,
    FOREIGN KEY (quiz_id) REFERENCES quizzes(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS game_history (
    id TEXT PRIMARY KEY,
    quiz_id TEXT,
    quiz_title TEXT NOT NULL,
    mode TEXT NOT NULL,
    team_scoring TEXT NOT NULL,
    finished_at INTEGER NOT NULL,
    results_json TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS seed_log (
    key TEXT PRIMARY KEY,
    applied_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS active_rooms (
    code TEXT PRIMARY KEY,
    state_json TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );
`);

// Safe additive migrations for existing databases
const questionColumns = new Set(
  db
    .prepare('PRAGMA table_info(questions)')
    .all()
    .map((c) => c.name)
);
if (!questionColumns.has('host_notes')) {
  db.exec("ALTER TABLE questions ADD COLUMN host_notes TEXT NOT NULL DEFAULT '';");
}
if (!questionColumns.has('media_url')) {
  db.exec("ALTER TABLE questions ADD COLUMN media_url TEXT NOT NULL DEFAULT '';");
}
if (!questionColumns.has('media_type')) {
  db.exec("ALTER TABLE questions ADD COLUMN media_type TEXT NOT NULL DEFAULT '';");
}
if (!questionColumns.has('multiplier')) {
  db.exec('ALTER TABLE questions ADD COLUMN multiplier REAL NOT NULL DEFAULT 1;');
}
if (!questionColumns.has('is_wager')) {
  db.exec('ALTER TABLE questions ADD COLUMN is_wager INTEGER NOT NULL DEFAULT 0;');
}

function parseJsonSafe(str, fallback) {
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}

function sanitizeImageUrl(raw) {
  const str = String(raw || '').trim().slice(0, 500);
  if (!str) return '';
  if (/^\/uploads\/(?!\.\.?$)[a-zA-Z0-9._-]+$/.test(str)) return str;
  if (/^https:\/\/[^\s"'<>]+$/i.test(str)) return str;
  return '';
}

const RESERVED_KEYS = new Set(['__proto__', 'constructor', 'prototype', 'toString', 'valueOf']);

function sanitizeSafeId(raw) {
  if (typeof raw !== 'string') return crypto.randomUUID();
  const trimmed = raw.trim();
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(trimmed) || RESERVED_KEYS.has(trimmed)) {
    return crypto.randomUUID();
  }
  return trimmed;
}

const ORPHAN_GRACE_MS = 10 * 60 * 1000;

export function cleanupOrphanUploads() {
  try {
    const used = new Set();
    for (const r of db
      .prepare("SELECT DISTINCT image_url FROM questions WHERE image_url LIKE '/uploads/%'")
      .all()) {
      used.add(path.basename(r.image_url));
    }
    for (const r of db
      .prepare("SELECT DISTINCT media_url FROM questions WHERE media_url LIKE '/uploads/%'")
      .all()) {
      used.add(path.basename(r.media_url));
    }
    // Preserve media still referenced by active persisted rooms
    for (const r of db.prepare('SELECT state_json FROM active_rooms').all()) {
      const snap = parseJsonSafe(r.state_json, null);
      for (const q of snap?.quiz?.questions || []) {
        if (typeof q?.imageUrl === 'string' && q.imageUrl.startsWith('/uploads/')) {
          used.add(path.basename(q.imageUrl));
        }
        if (typeof q?.mediaUrl === 'string' && q.mediaUrl.startsWith('/uploads/')) {
          used.add(path.basename(q.mediaUrl));
        }
      }
    }
    const now = Date.now();
    for (const file of fs.readdirSync(UPLOADS_DIR)) {
      if (used.has(file)) continue;
      const fullPath = path.join(UPLOADS_DIR, file);
      const stat = fs.statSync(fullPath);
      if (stat.isFile() && now - stat.mtimeMs > ORPHAN_GRACE_MS) {
        fs.unlinkSync(fullPath);
      }
    }
  } catch {
    // Non-fatal background cleanup
  }
}

export function listQuizzes() {
  const rows = db
    .prepare(
      `SELECT q.id, q.title, q.description, q.created_at, q.updated_at,
              COUNT(qs.id) AS question_count
       FROM quizzes q
       LEFT JOIN questions qs ON qs.quiz_id = q.id
       GROUP BY q.id
       ORDER BY q.updated_at DESC`
    )
    .all();

  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    description: r.description,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    questionCount: r.question_count
  }));
}

export function getQuiz(id) {
  const quiz = db
    .prepare('SELECT id, title, description, created_at, updated_at FROM quizzes WHERE id = ?')
    .get(id);

  if (!quiz) return null;

  const questions = db
    .prepare(
      `SELECT id, position, type, text, image_url, media_url, media_type, options_json, correct_json, explanation, host_notes, time_limit, points, multiplier, is_wager
       FROM questions
       WHERE quiz_id = ?
       ORDER BY position ASC`
    )
    .all(id)
    .map((row) => ({
      id: row.id,
      type: row.type,
      text: row.text,
      imageUrl: row.image_url,
      mediaUrl: row.media_url || '',
      mediaType: row.media_type || '',
      options: parseJsonSafe(row.options_json, []),
      correct: parseJsonSafe(row.correct_json, []),
      explanation: row.explanation,
      hostNotes: row.host_notes || '',
      timeLimit: row.time_limit,
      points: row.points,
      multiplier: Number(row.multiplier) || 1,
      isWager: Boolean(row.is_wager)
    }));

  return {
    id: quiz.id,
    title: quiz.title,
    description: quiz.description,
    createdAt: quiz.created_at,
    updatedAt: quiz.updated_at,
    questions
  };
}

export function saveQuiz(payload) {
  const now = Date.now();
  const id = sanitizeSafeId(payload.id);
  const title = String(payload.title || 'Новый квиз').trim().slice(0, 140) || 'Новый квиз';
  const description = String(payload.description || '').trim().slice(0, 800);
  const questions = Array.isArray(payload.questions) ? payload.questions.slice(0, 200) : [];

  const existing = db.prepare('SELECT id, created_at FROM quizzes WHERE id = ?').get(id);

  db.exec('BEGIN');
  try {
    if (existing) {
      db.prepare('UPDATE quizzes SET title = ?, description = ?, updated_at = ? WHERE id = ?').run(
        title,
        description,
        now,
        id
      );
      db.prepare('DELETE FROM questions WHERE quiz_id = ?').run(id);
    } else {
      db.prepare(
        'INSERT INTO quizzes (id, title, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?)'
      ).run(id, title, description, now, now);
    }

    const insertQ = db.prepare(
      `INSERT INTO questions
        (id, quiz_id, position, type, text, image_url, media_url, media_type, options_json, correct_json, explanation, host_notes, time_limit, points, multiplier, is_wager)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    const seenQIds = new Set();
    questions.forEach((q, idx) => {
      let qId = sanitizeSafeId(q.id);
      if (seenQIds.has(qId)) qId = crypto.randomUUID();
      seenQIds.add(qId);

      const type = ['single', 'multiple', 'boolean', 'order', 'text'].includes(q.type) ? q.type : 'single';
      let options = Array.isArray(q.options)
        ? q.options.slice(0, 8).map((o) => String(o || '').trim().slice(0, 240))
        : [];
      if (type === 'boolean' && options.length < 2) {
        options = ['Правда', 'Ложь'];
      }
      const rawCorrect = Array.isArray(q.correct) ? q.correct.slice(0, 20) : [];
      let correct = [];
      if (type === 'text') {
        correct = rawCorrect
          .map((s) => String(s || '').trim().slice(0, 200))
          .filter(Boolean);
      } else if (type === 'order') {
        const uniq = [...new Set(rawCorrect.map(Number))].filter(
          (i) => Number.isInteger(i) && i >= 0 && i < options.length
        );
        correct = uniq.length === options.length ? uniq : options.map((_, i) => i);
      } else if (type === 'single' || type === 'boolean') {
        const first = rawCorrect
          .map(Number)
          .find((i) => Number.isInteger(i) && i >= 0 && i < options.length);
        correct = [first !== undefined ? first : 0];
      } else {
        correct = [...new Set(rawCorrect.map(Number))].filter(
          (i) => Number.isInteger(i) && i >= 0 && i < options.length
        );
        if (!correct.length && options.length > 0) correct = [0];
      }
      const timeLimit = Math.max(5, Math.min(300, Number(q.timeLimit) || 45));
      const points = Math.max(10, Math.min(10000, Number(q.points) || 100));
      const multiplier = Number(q.multiplier) === 2 ? 2 : 1;
      const isWager = q.isWager ? 1 : 0;
      const mediaUrl = sanitizeImageUrl(q.mediaUrl);
      const mediaType = mediaUrl && ['audio', 'video'].includes(q.mediaType) ? q.mediaType : '';

      insertQ.run(
        qId,
        id,
        idx,
        type,
        String(q.text || '').trim().slice(0, 1200),
        sanitizeImageUrl(q.imageUrl),
        mediaUrl,
        mediaType,
        JSON.stringify(options),
        JSON.stringify(correct),
        String(q.explanation || '').trim().slice(0, 1200),
        String(q.hostNotes || '').trim().slice(0, 1200),
        timeLimit,
        points,
        multiplier,
        isWager
      );
    });

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  cleanupOrphanUploads();
  return getQuiz(id);
}

export function duplicateQuiz(id) {
  const source = getQuiz(id);
  if (!source) return null;

  return saveQuiz({
    title: `${source.title} (копия)`,
    description: source.description,
    questions: source.questions.map((q) => ({
      ...q,
      id: crypto.randomUUID()
    }))
  });
}

export function deleteQuiz(id) {
  const result = db.prepare('DELETE FROM quizzes WHERE id = ?').run(id);
  cleanupOrphanUploads();
  return result.changes > 0;
}

export function saveGameHistory(record) {
  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO game_history (id, quiz_id, quiz_title, mode, team_scoring, finished_at, results_json)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    record.quizId || null,
    record.quizTitle,
    record.mode,
    record.teamScoring,
    record.finishedAt || Date.now(),
    JSON.stringify(record.results)
  );
  return id;
}

export function listGameHistory(limit = 20) {
  return db
    .prepare(
      `SELECT id, quiz_id, quiz_title, mode, team_scoring, finished_at, results_json
       FROM game_history
       ORDER BY finished_at DESC
       LIMIT ?`
    )
    .all(limit)
    .map((r) => ({
      id: r.id,
      quizId: r.quiz_id,
      quizTitle: r.quiz_title,
      mode: r.mode,
      teamScoring: r.team_scoring,
      finishedAt: r.finished_at,
      results: parseJsonSafe(r.results_json, {})
    }));
}

export function saveActiveRoom(code, snapshot) {
  try {
    db.prepare(
      `INSERT INTO active_rooms (code, state_json, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(code) DO UPDATE SET state_json = excluded.state_json, updated_at = excluded.updated_at`
    ).run(String(code), JSON.stringify(snapshot), Date.now());
  } catch (err) {
    console.error('Failed to persist active room:', err.message);
  }
}

export function deleteActiveRoom(code) {
  try {
    db.prepare('DELETE FROM active_rooms WHERE code = ?').run(String(code));
  } catch {
    // Non-fatal
  }
}

export function loadActiveRooms(maxAgeMs = 12 * 60 * 60 * 1000) {
  try {
    const cutoff = Date.now() - maxAgeMs;
    db.prepare('DELETE FROM active_rooms WHERE updated_at < ?').run(cutoff);
    return db
      .prepare('SELECT code, state_json, updated_at FROM active_rooms ORDER BY updated_at DESC')
      .all()
      .map((r) => parseJsonSafe(r.state_json, null))
      .filter(Boolean);
  } catch (err) {
    console.error('Failed to load active rooms:', err.message);
    return [];
  }
}

function hasSeedRun(key) {
  return Boolean(db.prepare('SELECT 1 FROM seed_log WHERE key = ?').get(key));
}

function markSeedRun(key) {
  db.prepare('INSERT OR IGNORE INTO seed_log (key, applied_at) VALUES (?, ?)').run(
    key,
    Date.now()
  );
}

const BUNDLED_QUIZZES_DIR = path.join(ROOT_DIR, 'quizzes');

function seedBundledQuiz(seedKey, filename) {
  if (hasSeedRun(seedKey)) return;
  const fullPath = path.join(BUNDLED_QUIZZES_DIR, filename);
  if (!fs.existsSync(fullPath)) return;
  try {
    const parsed = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
    if (!parsed?.title || !Array.isArray(parsed.questions)) return;
    const existing = db.prepare('SELECT id FROM quizzes WHERE title = ?').get(parsed.title);
    if (!existing) {
      saveQuiz(parsed);
    }
    markSeedRun(seedKey);
  } catch (err) {
    console.error(`Failed to seed ${filename}:`, err.message);
  }
}

function seedInitialQuizzes() {
  const count = db.prepare('SELECT COUNT(*) AS c FROM quizzes').get().c;

  if (count === 0 && !hasSeedRun('demo_warmup_v1')) {
    saveQuiz({
      title: 'Вечерняя разминка',
      description:
        'Короткий демонстрационный квиз на 4 вопроса: выбор одного, нескольких и текстовый ввод.',
      questions: [
        {
          type: 'single',
          text: 'Какая планета Солнечной системы вращается вокруг своей оси «лежа на боку» (наклон оси около 98°)?',
          options: ['Венера', 'Уран', 'Нептун', 'Сатурн'],
          correct: [1],
          explanation:
            'Уран — единственная планета с таким экстремальным наклоном оси, из-за чего его полюса по 42 года освещены Солнцем.',
          timeLimit: 45,
          points: 100
        },
        {
          type: 'multiple',
          text: 'Какие из этих языков программирования появились раньше 1995 года?',
          options: ['Python', 'JavaScript', 'C++', 'Go'],
          correct: [0, 2],
          explanation:
            'C++ появился в 1983 году, Python — в 1991-м. JavaScript вышел в 1995-м, а Go — только в 2009-м.',
          timeLimit: 60,
          points: 150
        },
        {
          type: 'text',
          text: 'Как называется столица Австралии? (введите одно слово)',
          options: [],
          correct: ['Канберра', 'Canberra'],
          explanation:
            'Канберру выбрали компромиссной столицей в 1908 году, чтобы положить конец спору между Сиднеем и Мельбурном.',
          timeLimit: 60,
          points: 150
        },
        {
          type: 'single',
          text: 'Сколько клеток на стандартной шахматной доске?',
          options: ['48', '56', '64', '72'],
          correct: [2],
          explanation: 'Доска 8 × 8 состоит из 64 клеток.',
          timeLimit: 45,
          points: 100
        }
      ]
    });
    markSeedRun('demo_warmup_v1');
  } else if (!hasSeedRun('demo_warmup_v1')) {
    markSeedRun('demo_warmup_v1');
  }

  seedBundledQuiz('new_year_quiz_10_v1', 'new-year-quiz.json');
  seedBundledQuiz('cinema_quiz_10_v1', 'cinema-quiz.json');
  seedBundledQuiz('world_quiz_10_v1', 'world-quiz.json');
  seedBundledQuiz('tech_games_quiz_10_v1', 'tech-games-quiz.json');
  seedBundledQuiz('showcase_v2_quiz_10_v1', 'showcase-v2-quiz.json');

  // One-time bump of short default timers on previously seeded quizzes
  if (!hasSeedRun('bump_timers_v1')) {
    db.prepare(
      `UPDATE questions
       SET time_limit = CASE WHEN type = 'single' THEN 45 ELSE 60 END
       WHERE time_limit <= 35
         AND quiz_id IN (SELECT id FROM quizzes WHERE title IN ('Новогодний квиз', 'Вечерняя разминка'))`
    ).run();
    markSeedRun('bump_timers_v1');
  }
}

seedInitialQuizzes();
