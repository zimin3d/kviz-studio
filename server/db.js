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
`);

function parseJsonSafe(str, fallback) {
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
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
      `SELECT id, position, type, text, image_url, options_json, correct_json, explanation, time_limit, points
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
      options: parseJsonSafe(row.options_json, []),
      correct: parseJsonSafe(row.correct_json, []),
      explanation: row.explanation,
      timeLimit: row.time_limit,
      points: row.points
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
  const id = payload.id && typeof payload.id === 'string' ? payload.id : crypto.randomUUID();
  const title = (payload.title || 'Новый квиз').trim();
  const description = (payload.description || '').trim();
  const questions = Array.isArray(payload.questions) ? payload.questions : [];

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
        (id, quiz_id, position, type, text, image_url, options_json, correct_json, explanation, time_limit, points)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    questions.forEach((q, idx) => {
      const qId = q.id && typeof q.id === 'string' ? q.id : crypto.randomUUID();
      const type = ['single', 'multiple', 'text'].includes(q.type) ? q.type : 'single';
      const options = Array.isArray(q.options) ? q.options : [];
      const correct = Array.isArray(q.correct) ? q.correct : [];
      const timeLimit = Math.max(5, Math.min(300, Number(q.timeLimit) || 30));
      const points = Math.max(10, Math.min(10000, Number(q.points) || 100));

      insertQ.run(
        qId,
        id,
        idx,
        type,
        (q.text || '').trim(),
        (q.imageUrl || '').trim(),
        JSON.stringify(options),
        JSON.stringify(correct),
        (q.explanation || '').trim(),
        timeLimit,
        points
      );
    });

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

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

function hasSeedRun(key) {
  return Boolean(db.prepare('SELECT 1 FROM seed_log WHERE key = ?').get(key));
}

function markSeedRun(key) {
  db.prepare('INSERT OR IGNORE INTO seed_log (key, applied_at) VALUES (?, ?)').run(
    key,
    Date.now()
  );
}

export const NEW_YEAR_QUIZ = {
  title: 'Новогодний квиз',
  description:
    'Праздничная игра на 10 вопросов для друзей и коллег: традиции мира, кино, музыка, застолье и зимние факты.',
  questions: [
    {
      type: 'single',
      text: 'Жители какого островного государства встречают Новый год самыми первыми на планете (в часовом поясе UTC+14)?',
      options: ['Япония', 'Кирибати (острова Лайн)', 'Фиджи', 'Новая Зеландия'],
      correct: [1],
      explanation:
        'На Острове Рождества (Киритимати), входящем в состав Кирибати, действует самый ранний часовой пояс Земли — UTC+14.',
      timeLimit: 25,
      points: 100
    },
    {
      type: 'single',
      text: 'С какого года в России Новый год начали отмечать 1 января по указу Петра I (вместо 1 сентября)?',
      options: ['1699', '1700', '1703', '1712'],
      correct: [1],
      explanation:
        'Указ Петра I вышел в декабре 1699 года и предписывал вести летоисчисление от Рождества Христова и праздновать Новый год с 1 января 1700 года.',
      timeLimit: 25,
      points: 100
    },
    {
      type: 'multiple',
      text: 'Какие из этих новогодних традиций действительно существуют в указанных странах?',
      options: [
        'В Испании под бой часов съедают 12 виноградин',
        'В Шотландии первый гость после полуночи приносит кусочек угля на удачу',
        'В Японии в новогоднюю ночь колокола буддийских храмов звонят 108 раз',
        'В Исландии в полночь принято выбрасывать из окна старый холодильник'
      ],
      correct: [0, 1, 2],
      explanation:
        '12 виноградин в Испании, шотландский обычай First-Footing с углём и 108 ударов колокола (Дзёя-но канэ) в Японии — настоящие традиции, а про холодильники в Исландии — выдумка.',
      timeLimit: 35,
      points: 150
    },
    {
      type: 'text',
      text: 'Как в 1975 году назывался город, куда по ошибке улетел Женя Лукашин в фильме «Ирония судьбы, или С лёгким паром!»?',
      options: [],
      correct: ['Ленинград', 'г. Ленинград', 'город Ленинград', 'В Ленинград'],
      explanation:
        'Женя Лукашин улетел из Москвы в Ленинград на 3-ю улицу Строителей, дом 25, квартира 12.',
      timeLimit: 30,
      points: 150
    },
    {
      type: 'single',
      text: 'Что входило в оригинальный ресторанный рецепт салата Люсьена Оливье в XIX веке вместо привычной варёной колбасы?',
      options: [
        'Рябчики и раковые шейки',
        'Копчёная утка и чернослив',
        'Запечённая форель и икра',
        'Буженина с белыми грибами'
      ],
      correct: [0],
      explanation:
        'В классическом рецепте конца XIX века основой служили филе жареных рябчиков, раковые шейки, телячий язык, каперсы и соус провансаль.',
      timeLimit: 25,
      points: 100
    },
    {
      type: 'single',
      text: 'К какому празднику изначально в 1857 году была написана знаменитая песня «Jingle Bells»?',
      options: [
        'Рождество',
        'День благодарения',
        'Хэллоуин',
        'День святого Валентина'
      ],
      correct: [1],
      explanation:
        'Джеймс Лорд Пьерпонт написал «One Horse Open Sleigh» ко Дню благодарения как весёлую песню о катании на санях — в её тексте ни разу не упоминаются ни Рождество, ни Новый год.',
      timeLimit: 25,
      points: 100
    },
    {
      type: 'multiple',
      text: 'Кто из этих персонажей действительно является зимним или новогодним волшебником в фольклоре разных народов?',
      options: [
        'Йоулупукки (Финляндия)',
        'Пер-Ноэль (Франция)',
        'Чысхаан (Якутия)',
        'Крампус — добрый даритель сладостей в Греции'
      ],
      correct: [0, 1, 2],
      explanation:
        'Йоулупукки, Пер-Ноэль и якутский властелин холода Чысхаан — настоящие зимние персонажи. А Крампус — грозный альпийский антипод Святого Николая (в Греции же подарки на Новый год приносит Святой Василий).',
      timeLimit: 35,
      points: 150
    },
    {
      type: 'text',
      text: 'За какими цветами мачеха отправила падчерицу в зимний лес под Новый год в сказке Самуила Маршака «Двенадцать месяцев»?',
      options: [],
      correct: ['Подснежники', 'Подснежник', 'За подснежниками'],
      explanation:
        'Юная королева пообещала целую корзину золота тому, кто принесёт во дворец корзину свежих подснежников к Новому году.',
      timeLimit: 30,
      points: 150
    },
    {
      type: 'single',
      text: 'Какое примерно давление держится внутри закрытой бутылки классического шампанского (для сравнения: в шине легкового авто около 2,2 атм)?',
      options: [
        'Около 1,5 атмосфер',
        'Около 5–6 атмосфер',
        'Около 15 атмосфер',
        'Около 25 атмосфер'
      ],
      correct: [1],
      explanation:
        'Давление в бутылке игристого достигает 5–6 атмосфер — в 2,5 раза выше, чем в автомобильной шине, поэтому пробка может вылетать со скоростью до 40–50 км/ч.',
      timeLimit: 25,
      points: 100
    },
    {
      type: 'single',
      text: 'Сколько раз экипаж Международной космической станции (МКС) за одни земные сутки пролетает над часовыми поясами, где наступает полночь 1 января?',
      options: ['1 раз (только по Гринвичу)', '4 раза', '15–16 раз', '24 раза'],
      correct: [2],
      explanation:
        'МКС делает виток вокруг Земли примерно за 90 минут, поэтому за сутки станция пересекает линию новогодней полуночи 15–16 раз.',
      timeLimit: 25,
      points: 150
    }
  ]
};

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
          timeLimit: 25,
          points: 100
        },
        {
          type: 'multiple',
          text: 'Какие из этих языков программирования появились раньше 1995 года?',
          options: ['Python', 'JavaScript', 'C++', 'Go'],
          correct: [0, 2],
          explanation:
            'C++ появился в 1983 году, Python — в 1991-м. JavaScript вышел в 1995-м, а Go — только в 2009-м.',
          timeLimit: 30,
          points: 150
        },
        {
          type: 'text',
          text: 'Как называется столица Австралии? (введите одно слово)',
          options: [],
          correct: ['Канберра', 'Canberra'],
          explanation:
            'Канберру выбрали компромиссной столицей в 1908 году, чтобы положить конец спору между Сиднеем и Мельбурном.',
          timeLimit: 30,
          points: 150
        },
        {
          type: 'single',
          text: 'Сколько клеток на стандартной шахматной доске?',
          options: ['48', '56', '64', '72'],
          correct: [2],
          explanation: 'Доска 8 × 8 состоит из 64 клеток.',
          timeLimit: 15,
          points: 100
        }
      ]
    });
    markSeedRun('demo_warmup_v1');
  } else if (!hasSeedRun('demo_warmup_v1')) {
    markSeedRun('demo_warmup_v1');
  }

  if (!hasSeedRun('new_year_quiz_10_v1')) {
    const existingNy = db
      .prepare('SELECT id FROM quizzes WHERE title = ?')
      .get(NEW_YEAR_QUIZ.title);
    if (!existingNy) {
      saveQuiz(NEW_YEAR_QUIZ);
    }
    markSeedRun('new_year_quiz_10_v1');
  }
}

seedInitialQuizzes();
