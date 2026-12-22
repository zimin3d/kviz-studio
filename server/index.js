import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { exec } from 'node:child_process';
import express from 'express';
import cors from 'cors';
import multer from 'multer';
import QRCode from 'qrcode';
import { Server as SocketIOServer } from 'socket.io';
import {
  UPLOADS_DIR,
  listQuizzes,
  getQuiz,
  saveQuiz,
  duplicateQuiz,
  deleteQuiz,
  listGameHistory
} from './db.js';
import { GameManager } from './gameManager.js';

const PORT = Number(process.env.PORT) || 3000;
const HOST_PIN = String(process.env.HOST_PIN || '1234').trim();

const app = express();
const server = http.createServer(app);
const io = new SocketIOServer(server, {
  cors: { origin: '*' }
});

const gameManager = new GameManager(io);

app.use(cors());
app.use(express.json({ limit: '5mb' }));
app.use('/uploads', express.static(UPLOADS_DIR));

function getLocalNetworkUrl(port) {
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        return `http://${net.address}:${port}`;
      }
    }
  }
  return `http://localhost:${port}`;
}

function requireHostAuth(req, res, next) {
  const pin = String(req.headers['x-host-pin'] || '').trim();
  if (pin !== HOST_PIN) {
    return res.status(401).json({ error: 'Неверный PIN ведущего' });
  }
  next();
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase() || '.png';
    const safeExt = ['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext) ? ext : '.png';
    cb(null, `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${safeExt}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype && file.mimetype.startsWith('image/')) {
      cb(null, true);
    } else {
      cb(new Error('Разрешены только изображения'));
    }
  }
});

// Public endpoints
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, time: Date.now() });
});

app.get('/api/rooms/:code', (req, res) => {
  const info = gameManager.getPublicRoomInfo(req.params.code);
  if (!info) return res.status(404).json({ error: 'Комната не найдена' });
  res.json(info);
});

app.get('/api/rooms/:code/qr', async (req, res) => {
  const room = gameManager.getRoom(req.params.code);
  if (!room) return res.status(404).json({ error: 'Комната не найдена' });
  const proto = req.headers['x-forwarded-proto'] || req.protocol || 'http';
  const base = String(req.query.origin || `${proto}://${req.get('host')}`).replace(/\/+$/, '');
  const joinUrl = `${base}/?room=${room.code}`;
  try {
    const dataUrl = await QRCode.toDataURL(joinUrl, {
      margin: 2,
      width: 360,
      color: {
        dark: '#12151C',
        light: '#F2EFE9'
      }
    });
    res.json({ dataUrl, joinUrl });
  } catch {
    res.status(500).json({ error: 'Не удалось сгенерировать QR-код' });
  }
});

app.post('/api/host/verify', (req, res) => {
  const pin = String(req.body?.pin || '').trim();
  if (pin !== HOST_PIN) {
    return res.status(401).json({ error: 'Неверный PIN-код' });
  }
  res.json({ ok: true });
});

// Host-protected endpoints
app.get('/api/host/server-info', requireHostAuth, (req, res) => {
  const origin = req.headers.origin || `${req.protocol}://${req.get('host')}`;
  res.json({
    origin,
    lanUrl: getLocalNetworkUrl(PORT)
  });
});

app.get('/api/host/qr', requireHostAuth, async (req, res) => {
  const url = String(req.query.url || '').trim();
  if (!url) return res.status(400).json({ error: 'URL обязателен' });
  try {
    const dataUrl = await QRCode.toDataURL(url, {
      margin: 2,
      width: 280,
      color: {
        dark: '#12151C',
        light: '#F2EFE9'
      }
    });
    res.json({ dataUrl });
  } catch {
    res.status(500).json({ error: 'Не удалось сгенерировать QR-код' });
  }
});

app.get('/api/host/quizzes', requireHostAuth, (_req, res) => {
  res.json(listQuizzes());
});

app.get('/api/host/quizzes/:id', requireHostAuth, (req, res) => {
  const quiz = getQuiz(req.params.id);
  if (!quiz) return res.status(404).json({ error: 'Квиз не найден' });
  res.json(quiz);
});

app.post('/api/host/quizzes', requireHostAuth, (req, res) => {
  try {
    const saved = saveQuiz(req.body);
    res.json(saved);
  } catch (err) {
    res.status(400).json({ error: err.message || 'Ошибка сохранения квиза' });
  }
});

app.put('/api/host/quizzes/:id', requireHostAuth, (req, res) => {
  try {
    const saved = saveQuiz({ ...req.body, id: req.params.id });
    res.json(saved);
  } catch (err) {
    res.status(400).json({ error: err.message || 'Ошибка обновления квиза' });
  }
});

app.post('/api/host/quizzes/:id/duplicate', requireHostAuth, (req, res) => {
  const copy = duplicateQuiz(req.params.id);
  if (!copy) return res.status(404).json({ error: 'Квиз не найден' });
  res.json(copy);
});

app.delete('/api/host/quizzes/:id', requireHostAuth, (req, res) => {
  const ok = deleteQuiz(req.params.id);
  if (!ok) return res.status(404).json({ error: 'Квиз не найден' });
  res.json({ ok: true });
});

app.post('/api/host/upload', requireHostAuth, upload.single('image'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Файл не загружен' });
  res.json({ url: `/uploads/${req.file.filename}` });
});

app.get('/api/host/rooms', requireHostAuth, (_req, res) => {
  res.json(gameManager.listRooms());
});

app.post('/api/host/rooms', requireHostAuth, (req, res) => {
  const { quizId, mode, teamScoring, speedBonus } = req.body || {};
  const quiz = getQuiz(quizId);
  if (!quiz) return res.status(404).json({ error: 'Квиз не найден' });
  if (!quiz.questions.length) {
    return res.status(400).json({ error: 'Добавьте хотя бы один вопрос перед запуском' });
  }

  const room = gameManager.createRoom(quiz, { mode, teamScoring, speedBonus });
  res.json(gameManager.buildHostState(room));
});

app.delete('/api/host/rooms/:code', requireHostAuth, (req, res) => {
  const ok = gameManager.deleteRoom(req.params.code);
  res.json({ ok });
});

app.get('/api/host/history', requireHostAuth, (_req, res) => {
  res.json(listGameHistory(30));
});

// Socket.IO real-time events
io.on('connection', (socket) => {
  // Player joins or reconnects to room
  socket.on('player:join', (payload, cb) => {
    try {
      const { code, playerId, name, teamId, newTeamName } = payload || {};
      const { room, player } = gameManager.joinPlayer(code, {
        playerId,
        name,
        teamId,
        newTeamName,
        socketId: socket.id
      });
      socket.join(`room:${room.code}`);
      socket.data.role = 'player';
      socket.data.roomCode = room.code;
      socket.data.playerId = player.id;

      cb?.({
        ok: true,
        playerId: player.id,
        state: gameManager.buildPlayerState(room, player.id)
      });
    } catch (err) {
      cb?.({ ok: false, error: err.message || 'Не удалось войти в комнату' });
    }
  });

  socket.on('player:answer', ({ code, playerId, value }, cb) => {
    try {
      gameManager.submitAnswer(code, playerId, value);
      cb?.({ ok: true });
    } catch (err) {
      cb?.({ ok: false, error: err.message });
    }
  });

  // TV / Projector big screen attaches to a room (read-only, no spoilers)
  socket.on('screen:join', ({ code }, cb) => {
    const room = gameManager.getRoom(code);
    if (!room) return cb?.({ ok: false, error: 'Комната с таким кодом не найдена' });

    socket.join(`screen:${room.code}`);
    socket.join(`room:${room.code}`);
    socket.data.role = 'screen';
    socket.data.roomCode = room.code;

    cb?.({ ok: true, state: gameManager.buildScreenState(room) });
  });

  // Host attaches to a room
  socket.on('host:join', ({ code, pin }, cb) => {
    if (String(pin || '').trim() !== HOST_PIN) {
      return cb?.({ ok: false, error: 'Неверный PIN ведущего' });
    }
    const room = gameManager.getRoom(code);
    if (!room) return cb?.({ ok: false, error: 'Комната не найдена' });

    socket.join(`host:${room.code}`);
    socket.data.role = 'host';
    socket.data.roomCode = room.code;
    socket.data.hostAuthed = true;

    cb?.({ ok: true, state: gameManager.buildHostState(room) });
  });

  const withHostAuth = (handler) => (payload, cb) => {
    if (!socket.data.hostAuthed) {
      return cb?.({ ok: false, error: 'Нет прав ведущего' });
    }
    try {
      handler(payload || {});
      cb?.({ ok: true });
    } catch (err) {
      cb?.({ ok: false, error: err.message || 'Ошибка действия' });
    }
  };

  socket.on('host:start', withHostAuth(({ code }) => gameManager.startGame(code)));
  socket.on('host:next', withHostAuth(({ code }) => gameManager.nextQuestion(code)));
  socket.on('host:end-question', withHostAuth(({ code }) => gameManager.enterReview(code)));
  socket.on('host:toggle-pause', withHostAuth(({ code }) => gameManager.togglePause(code)));
  socket.on('host:leaderboard', withHostAuth(({ code }) => gameManager.showLeaderboard(code)));
  socket.on('host:finish', withHostAuth(({ code }) => gameManager.finishGame(code)));
  socket.on('host:kick', withHostAuth(({ code, playerId }) => gameManager.kickPlayer(code, playerId)));
  socket.on(
    'host:move-team',
    withHostAuth(({ code, playerId, teamId }) => gameManager.movePlayerTeam(code, playerId, teamId))
  );
  socket.on(
    'host:override',
    withHostAuth(({ code, questionId, playerId, isCorrect }) =>
      gameManager.setManualOverride(code, questionId, playerId, isCorrect)
    )
  );

  socket.on('disconnect', () => {
    gameManager.handleDisconnect(socket.id);
  });
});

// Serve built frontend in production
const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const CLIENT_DIST = path.join(ROOT_DIR, 'client', 'dist');
if (fs.existsSync(CLIENT_DIST)) {
  app.use(express.static(CLIENT_DIST));
  app.get('/{*splat}', (_req, res) => {
    res.sendFile(path.join(CLIENT_DIST, 'index.html'));
  });
}

server.listen(PORT, '0.0.0.0', () => {
  const lanUrl = getLocalNetworkUrl(PORT);
  const hostUrl = `http://localhost:${PORT}/host`;
  console.log(`\n  ====================================================`);
  console.log(`  Квиз-студия запущена!`);
  console.log(`  ----------------------------------------------------`);
  console.log(`  Игроки (на этом ПК):   http://localhost:${PORT}`);
  console.log(`  Игроки (по Wi-Fi):     ${lanUrl}`);
  console.log(`  Экран ТВ / Проектор:   http://localhost:${PORT}/screen`);
  console.log(`  Пульт ведущего:        ${hostUrl}  (PIN: ${HOST_PIN})`);
  console.log(`  ====================================================\n`);

  if (process.env.AUTO_OPEN_BROWSER === '1' && process.platform === 'win32') {
    exec(`start "" "${hostUrl}"`);
  }
});
