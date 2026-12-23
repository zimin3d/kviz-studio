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
const TRUST_PROXY = process.env.TRUST_PROXY === '1';

function isAllowedDevOrigin(origin) {
  if (!origin) return true;
  try {
    const u = new URL(origin);
    return u.hostname === 'localhost' || u.hostname === '127.0.0.1';
  } catch {
    return false;
  }
}

const corsOptions = {
  origin: (origin, cb) => {
    if (!origin || isAllowedDevOrigin(origin)) return cb(null, true);
    return cb(null, false);
  }
};

const app = express();
app.disable('x-powered-by');
const server = http.createServer(app);
const io = new SocketIOServer(server, {
  cors: corsOptions
});

const gameManager = new GameManager(io);

if (TRUST_PROXY) {
  app.set('trust proxy', 1);
}
app.use(cors(corsOptions));
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'same-origin');
  next();
});
app.use(express.json({ limit: '5mb' }));
app.use(
  '/uploads',
  (_req, res, next) => {
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox"
    );
    next();
  },
  express.static(UPLOADS_DIR)
);

const VIRTUAL_IFACE_RE =
  /(vethernet|wsl|docker|virtualbox|vmware|hyper-v|vbox|tailscale|zerotier|hamachi|tun|tap|wg\d|loopback)/i;

function getLocalNetworkAddresses(port) {
  const nets = os.networkInterfaces();
  const candidates = [];

  for (const [name, addrs] of Object.entries(nets)) {
    for (const net of addrs || []) {
      if (net.family !== 'IPv4' || net.internal) continue;
      if (net.address.startsWith('169.254.')) continue; // link-local APIPA

      const isVirtual = VIRTUAL_IFACE_RE.test(name);
      let score = 0;
      if (!isVirtual) score += 100;
      if (net.address.startsWith('192.168.')) score += 40;
      else if (net.address.startsWith('10.')) score += 30;
      else if (/^172\.(1[6-9]|2\d|3[01])\./.test(net.address)) score += 10;
      if (/(wi-fi|wifi|wlan|беспровод|ethernet|en0|eth0)/i.test(name)) score += 20;

      candidates.push({
        name,
        address: net.address,
        url: `http://${net.address}:${port}`,
        isVirtual,
        score
      });
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates;
}

function getLocalNetworkUrl(port) {
  const list = getLocalNetworkAddresses(port);
  return list[0]?.url || `http://localhost:${port}`;
}

function isPinValid(candidate) {
  const a = crypto.createHash('sha256').update(String(candidate || '').trim()).digest();
  const b = crypto.createHash('sha256').update(HOST_PIN).digest();
  return crypto.timingSafeEqual(a, b);
}

// In-memory brute-force protection for Host PIN (safe against X-Forwarded-For spoofing)
const PIN_MAX_FAILS = 5;
const PIN_LOCK_MS = 5 * 60 * 1000;
const GLOBAL_MAX_FAILS = 20;
const GLOBAL_LOCK_MS = 45 * 1000;
const pinAttempts = new Map();
let globalPinState = { fails: 0, windowStart: Date.now(), blockedUntil: 0 };

function isLoopbackIp(ip) {
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
}

function getClientIp(reqOrSocket) {
  // Express HTTP request
  if (reqOrSocket.socket && typeof reqOrSocket.get === 'function') {
    if (TRUST_PROXY) {
      return reqOrSocket.ip || reqOrSocket.socket.remoteAddress || 'unknown';
    }
    return reqOrSocket.socket.remoteAddress || 'unknown';
  }

  // Socket.IO connection (never trust unverified x-real-ip)
  if (TRUST_PROXY) {
    const xff = reqOrSocket.handshake?.headers?.['x-forwarded-for'];
    if (xff) {
      const parts = String(xff)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (parts.length > 0) return parts[parts.length - 1];
    }
  }
  return (
    reqOrSocket.conn?.remoteAddress ||
    reqOrSocket.handshake?.address ||
    'unknown'
  );
}

function checkPinRateLimit(ip) {
  const now = Date.now();
  if (!isLoopbackIp(ip)) {
    if (globalPinState.blockedUntil && now < globalPinState.blockedUntil) {
      const secs = Math.ceil((globalPinState.blockedUntil - now) / 1000);
      return { allowed: false, retryAfterSec: secs };
    }
    if (globalPinState.blockedUntil && now >= globalPinState.blockedUntil) {
      globalPinState = { fails: 0, windowStart: now, blockedUntil: 0 };
    }
  }
  const rec = pinAttempts.get(ip);
  if (!rec) return { allowed: true };
  if (rec.blockedUntil && now < rec.blockedUntil) {
    const secs = Math.ceil((rec.blockedUntil - now) / 1000);
    return { allowed: false, retryAfterSec: secs };
  }
  if (rec.blockedUntil && now >= rec.blockedUntil) {
    pinAttempts.delete(ip);
  }
  return { allowed: true };
}

function recordPinFailure(ip) {
  const now = Date.now();
  if (pinAttempts.size > 2000) {
    for (const [k, v] of pinAttempts.entries()) {
      if (v.blockedUntil && now >= v.blockedUntil) pinAttempts.delete(k);
    }
  }
  const rec = pinAttempts.get(ip) || { fails: 0, blockedUntil: 0 };
  rec.fails += 1;
  if (rec.fails >= PIN_MAX_FAILS) {
    rec.blockedUntil = now + PIN_LOCK_MS;
  }
  pinAttempts.set(ip, rec);

  if (!isLoopbackIp(ip)) {
    if (now - globalPinState.windowStart > PIN_LOCK_MS) {
      globalPinState = { fails: 0, windowStart: now, blockedUntil: 0 };
    }
    globalPinState.fails += 1;
    if (globalPinState.fails >= GLOBAL_MAX_FAILS) {
      globalPinState.blockedUntil = now + GLOBAL_LOCK_MS;
    }
  }
}

function clearPinFailures(ip) {
  pinAttempts.delete(ip);
}

function requireHostAuth(req, res, next) {
  const ip = getClientIp(req);
  const limit = checkPinRateLimit(ip);
  if (!limit.allowed) {
    return res
      .status(429)
      .json({ error: `Слишком много неверных попыток. Повторите через ${limit.retryAfterSec} с.` });
  }
  const pin = req.headers['x-host-pin'];
  if (!isPinValid(pin)) {
    recordPinFailure(ip);
    return res.status(401).json({ error: 'Неверный PIN ведущего' });
  }
  clearPinFailures(ip);
  next();
}

function getSafeProto(req) {
  const raw = TRUST_PROXY ? String(req.headers['x-forwarded-proto'] || req.protocol || 'http') : String(req.protocol || 'http');
  return raw.split(',')[0].trim().toLowerCase() === 'https' ? 'https' : 'http';
}

function resolveSafeJoinBaseUrl(req, requestedOrigin) {
  const proto = getSafeProto(req);
  const defaultOrigin = `${proto}://${req.get('host')}`;
  if (!requestedOrigin) return defaultOrigin;

  try {
    const parsed = new URL(String(requestedOrigin));
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return defaultOrigin;
    }
    const allowedHosts = new Set([
      req.hostname,
      'localhost',
      '127.0.0.1',
      ...getLocalNetworkAddresses(PORT).map((a) => a.address)
    ]);
    if (!allowedHosts.has(parsed.hostname)) {
      return defaultOrigin;
    }
    return parsed.origin;
  } catch {
    return defaultOrigin;
  }
}

const ALLOWED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const ALLOWED_MEDIA_MIMES = {
  'audio/mpeg': { ext: '.mp3', type: 'audio' },
  'audio/mp3': { ext: '.mp3', type: 'audio' },
  'audio/wav': { ext: '.wav', type: 'audio' },
  'audio/x-wav': { ext: '.wav', type: 'audio' },
  'audio/ogg': { ext: '.ogg', type: 'audio' },
  'audio/mp4': { ext: '.m4a', type: 'audio' },
  'audio/x-m4a': { ext: '.m4a', type: 'audio' },
  'audio/webm': { ext: '.webm', type: 'audio' },
  'video/mp4': { ext: '.mp4', type: 'video' },
  'video/webm': { ext: '.webm', type: 'video' }
};

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
  filename: (_req, file, cb) => {
    const extByMime = {
      'image/png': '.png',
      'image/jpeg': '.jpg',
      'image/webp': '.webp',
      'image/gif': '.gif'
    };
    const safeExt = extByMime[file.mimetype] || ALLOWED_MEDIA_MIMES[file.mimetype]?.ext || '.bin';
    cb(null, `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${safeExt}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype && ALLOWED_IMAGE_MIMES.has(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Разрешены только PNG, JPEG, WebP и GIF'));
    }
  }
});

const uploadMedia = multer({
  storage,
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype && ALLOWED_MEDIA_MIMES[file.mimetype]) {
      cb(null, true);
    } else {
      cb(new Error('Разрешены только MP3, WAV, OGG, M4A, MP4 и WebM (до 25 МБ)'));
    }
  }
});

function verifyFileMagicBytes(filePath, mimetype) {
  try {
    const fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(16);
    const bytesRead = fs.readSync(fd, buf, 0, 16, 0);
    fs.closeSync(fd);
    if (bytesRead < 4) return false;

    switch (mimetype) {
      case 'image/png':
        return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
      case 'image/jpeg':
        return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
      case 'image/gif':
        return buf.subarray(0, 4).toString('ascii') === 'GIF8';
      case 'image/webp':
        return (
          buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
          buf.subarray(8, 12).toString('ascii') === 'WEBP'
        );
      case 'audio/mpeg':
      case 'audio/mp3':
        return (
          buf.subarray(0, 3).toString('ascii') === 'ID3' ||
          (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)
        );
      case 'audio/wav':
      case 'audio/x-wav':
        return (
          buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
          buf.subarray(8, 12).toString('ascii') === 'WAVE'
        );
      case 'audio/ogg':
        return buf.subarray(0, 4).toString('ascii') === 'OggS';
      case 'audio/mp4':
      case 'audio/x-m4a':
      case 'video/mp4':
        return buf.subarray(4, 8).toString('ascii') === 'ftyp';
      case 'audio/webm':
      case 'video/webm':
        return buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;
      default:
        return false;
    }
  } catch {
    return false;
  }
}

function parsePlainTextQuiz(rawText, fallbackTitle = 'Импортированный квиз') {
  const safeText = String(rawText || '').slice(0, 512 * 1024);
  const lines = safeText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .slice(0, 4000)
    .map((l) => l.trim());

  let title = String(fallbackTitle || 'Импортированный квиз').trim();
  const blocks = [];
  let current = [];

  for (const line of lines) {
    if (!line) {
      if (current.length) {
        blocks.push(current);
        current = [];
      }
      continue;
    }
    if (!blocks.length && !current.length && line.startsWith('# ')) {
      title = line.slice(2).trim() || title;
      continue;
    }
    current.push(line);
  }
  if (current.length) blocks.push(current);

  const questions = [];
  for (const block of blocks) {
    const qText = block[0].replace(/^(?:Q\d*[:.)]\s*|\d+[.)]\s*)/i, '').trim();
    if (!qText) continue;

    const options = [];
    const correct = [];
    let explanation = '';
    let hostNotes = '';
    const textAnswers = [];

    for (let i = 1; i < block.length; i++) {
      const line = block[i];
      if (/^(?:Пояснение|Объяснение|Explanation|Info)\s*:/i.test(line)) {
        explanation = line.replace(/^[^:]+:\s*/, '').trim();
      } else if (/^(?:Заметка|Ведущему|Note)\s*:/i.test(line)) {
        hostNotes = line.replace(/^[^:]+:\s*/, '').trim();
      } else if (/^(?:Ответ|Answer)\s*:/i.test(line)) {
        const ans = line.replace(/^[^:]+:\s*/, '').trim();
        if (ans) {
          ans.split(/[;|]/).forEach((part) => {
            const cleaned = part.trim();
            if (cleaned) textAnswers.push(cleaned);
          });
        }
      } else {
        const isMarkedCorrect =
          /^(?:\*|\+|\[x\]|✓|✔)/i.test(line) || /(?:\*|✓|✔|\(верно\)|\(правильно\))$/i.test(line);
        const optText = line
          .replace(/^(?:\*|\+|\[x\]|\[ \]|-|•|✓|✔|[A-Ha-hА-Да-д\d][.)])\s*/i, '')
          .replace(/(?:\*|✓|✔|\(верно\)|\(правильно\))$/i, '')
          .trim();
        if (optText) {
          if (isMarkedCorrect) correct.push(options.length);
          options.push(optText);
        }
      }
    }

    if (options.length >= 2) {
      const type =
        options.length === 2 &&
        options.every((o) => /^(правда|ложь|да|нет|true|false)$/i.test(o))
          ? 'boolean'
          : correct.length > 1
            ? 'multiple'
            : 'single';
      questions.push({
        type,
        text: qText,
        options,
        correct: correct.length ? correct : [0],
        explanation,
        hostNotes,
        timeLimit: type === 'boolean' ? 25 : 45,
        points: 100
      });
    } else if (textAnswers.length > 0) {
      questions.push({
        type: 'text',
        text: qText,
        options: [],
        correct: textAnswers,
        explanation,
        hostNotes,
        timeLimit: 60,
        points: 150
      });
    }
  }

  return { title, description: 'Импортировано из текста', questions };
}

// Public endpoints
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, time: Date.now() });
});

app.get('/api/network-info', (req, res) => {
  const ip = getClientIp(req);
  const proto = req.headers['x-forwarded-proto'] || req.protocol || 'http';
  const origin = `${proto}://${req.get('host')}`;
  if (!isLoopbackIp(ip)) {
    return res.json({ origin, lanUrl: origin, lanUrls: [] });
  }
  const addresses = getLocalNetworkAddresses(PORT);
  res.json({
    origin,
    lanUrl: addresses[0]?.url || origin,
    lanUrls: addresses.map((a) => ({
      name: a.name,
      address: a.address,
      url: a.url,
      isVirtual: a.isVirtual
    }))
  });
});

app.get('/api/rooms/:code', (req, res) => {
  const info = gameManager.getPublicRoomInfo(req.params.code);
  if (!info) return res.status(404).json({ error: 'Комната не найдена' });
  res.json(info);
});

app.get('/api/rooms/:code/qr', async (req, res) => {
  const room = gameManager.getRoom(req.params.code);
  if (!room) return res.status(404).json({ error: 'Комната не найдена' });
  const base = resolveSafeJoinBaseUrl(req, req.query.origin).replace(/\/+$/, '');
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
  const ip = getClientIp(req);
  const limit = checkPinRateLimit(ip);
  if (!limit.allowed) {
    return res
      .status(429)
      .json({ error: `Слишком много неверных попыток. Повторите через ${limit.retryAfterSec} с.` });
  }
  if (!isPinValid(req.body?.pin)) {
    recordPinFailure(ip);
    return res.status(401).json({ error: 'Неверный PIN-код' });
  }
  clearPinFailures(ip);
  res.json({ ok: true });
});

// Host-protected endpoints
app.get('/api/host/server-info', requireHostAuth, (req, res) => {
  const addresses = getLocalNetworkAddresses(PORT);
  const proto = req.headers['x-forwarded-proto'] || req.protocol || 'http';
  res.json({
    origin: req.headers.origin || `${proto}://${req.get('host')}`,
    lanUrl: addresses[0]?.url || `${proto}://${req.get('host')}`,
    lanUrls: addresses.map((a) => ({
      name: a.name,
      address: a.address,
      url: a.url,
      isVirtual: a.isVirtual
    }))
  });
});

app.get('/api/host/qr', requireHostAuth, async (req, res) => {
  const rawUrl = String(req.query.url || '').trim();
  if (!rawUrl) return res.status(400).json({ error: 'URL обязателен' });
  try {
    const parsed = new URL(rawUrl);
    const safeOrigin = resolveSafeJoinBaseUrl(req, parsed.origin);
    const safeUrl = `${safeOrigin}${parsed.pathname}${parsed.search}`;
    const dataUrl = await QRCode.toDataURL(safeUrl, {
      margin: 2,
      width: 280,
      color: {
        dark: '#12151C',
        light: '#F2EFE9'
      }
    });
    res.json({ dataUrl, url: safeUrl });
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
    const body = req.body && typeof req.body === 'object' ? { ...req.body } : {};
    delete body.id;
    const saved = saveQuiz(body);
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

app.post('/api/host/upload', requireHostAuth, (req, res) => {
  upload.single('image')(req, res, (err) => {
    if (err) {
      return res.status(400).json({ error: err.message || 'Ошибка загрузки изображения' });
    }
    if (!req.file) return res.status(400).json({ error: 'Файл не загружен' });
    if (!verifyFileMagicBytes(req.file.path, req.file.mimetype)) {
      try {
        fs.unlinkSync(req.file.path);
      } catch {}
      return res.status(400).json({ error: 'Содержимое файла не соответствует формату изображения' });
    }
    res.json({ url: `/uploads/${req.file.filename}` });
  });
});

app.post('/api/host/upload-media', requireHostAuth, (req, res) => {
  uploadMedia.single('media')(req, res, (err) => {
    if (err) {
      return res.status(400).json({ error: err.message || 'Ошибка загрузки медиафайла' });
    }
    if (!req.file) return res.status(400).json({ error: 'Медиафайл не загружен' });
    if (!verifyFileMagicBytes(req.file.path, req.file.mimetype)) {
      try {
        fs.unlinkSync(req.file.path);
      } catch {}
      return res.status(400).json({ error: 'Содержимое файла не соответствует аудио/видео формату' });
    }
    const meta = ALLOWED_MEDIA_MIMES[req.file.mimetype] || { type: 'audio' };
    res.json({ url: `/uploads/${req.file.filename}`, mediaType: meta.type });
  });
});

app.get('/api/host/quizzes/:id/export', requireHostAuth, (req, res) => {
  const quiz = getQuiz(req.params.id);
  if (!quiz) return res.status(404).json({ error: 'Квиз не найден' });
  const exportPayload = {
    format: 'kviz-studio-v2',
    exportedAt: new Date().toISOString(),
    title: quiz.title,
    description: quiz.description,
    questions: quiz.questions.map(({ id: _id, ...q }) => q)
  };
  const safeFileId = String(quiz.id || 'quiz').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 12) || 'quiz';
  res.setHeader('Content-Disposition', `attachment; filename="quiz-${safeFileId}.json"`);
  res.json(exportPayload);
});

app.post('/api/host/quizzes/import', requireHostAuth, (req, res) => {
  try {
    const { json, rawText, title } = req.body || {};
    let parsed = null;
    if (json && typeof json === 'object') {
      parsed = json;
    } else if (typeof rawText === 'string' && rawText.trim()) {
      const trimmed = rawText.slice(0, 512 * 1024).trim();
      if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
        const obj = JSON.parse(trimmed);
        parsed = Array.isArray(obj) ? { title: title || 'Импортированный квиз', questions: obj } : obj;
      } else {
        parsed = parsePlainTextQuiz(trimmed, title);
      }
    }
    if (!parsed || !Array.isArray(parsed.questions) || !parsed.questions.length) {
      return res.status(400).json({
        error: 'Не удалось распознать ни одного вопроса. Проверьте JSON или текстовый формат.'
      });
    }
    const saved = saveQuiz({
      title: parsed.title || title || 'Импортированный квиз',
      description: parsed.description || '',
      questions: parsed.questions.map(({ id: _id, ...q }) => q)
    });
    res.json(saved);
  } catch (err) {
    res.status(400).json({ error: err.message || 'Ошибка импорта квиза' });
  }
});

app.get('/api/host/rooms', requireHostAuth, (_req, res) => {
  res.json(gameManager.listRooms());
});

app.post('/api/host/rooms', requireHostAuth, (req, res) => {
  const { quizId, mode, teamScoring, speedBonus, streakBonus, theme, music } = req.body || {};
  const quiz = getQuiz(quizId);
  if (!quiz) return res.status(404).json({ error: 'Квиз не найден' });
  if (!quiz.questions.length) {
    return res.status(400).json({ error: 'Добавьте хотя бы один вопрос перед запуском' });
  }

  const room = gameManager.createRoom(quiz, {
    mode,
    teamScoring,
    speedBonus,
    streakBonus,
    theme,
    music
  });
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
const leavePreviousSocketRooms = (socket) => {
  const oldCode = socket.data.roomCode;
  if (oldCode) {
    socket.leave(`room:${oldCode}`);
    socket.leave(`host:${oldCode}`);
    socket.leave(`screen:${oldCode}`);
  }
  socket.data.hostAuthed = false;
  socket.data.role = null;
  socket.data.roomCode = null;
  socket.data.playerId = null;
};

io.on('connection', (socket) => {
  // Player joins or reconnects to room
  socket.on('player:join', (payload, cb) => {
    try {
      const data = payload && typeof payload === 'object' ? payload : {};
      const { code, playerId, secretToken, name, teamId, newTeamName } = data;
      leavePreviousSocketRooms(socket);
      const { room, player } = gameManager.joinPlayer(code, {
        playerId,
        secretToken,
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
        secretToken: player.secretToken,
        state: gameManager.buildPlayerState(room, player.id)
      });
    } catch (err) {
      cb?.({ ok: false, error: err.message || 'Не удалось войти в комнату' });
    }
  });

  socket.on('player:answer', (payload, cb) => {
    if (socket.data.role !== 'player' || !socket.data.roomCode || !socket.data.playerId) {
      return cb?.({ ok: false, error: 'Сессия игрока не найдена' });
    }
    try {
      const data = payload && typeof payload === 'object' ? payload : {};
      gameManager.submitAnswer(socket.data.roomCode, socket.data.playerId, data.value, data.wager);
      cb?.({ ok: true });
    } catch (err) {
      cb?.({ ok: false, error: err.message });
    }
  });

  socket.on('player:reaction', (payload, cb) => {
    if (socket.data.role !== 'player' || !socket.data.roomCode || !socket.data.playerId) {
      return cb?.({ ok: false });
    }
    try {
      const data = payload && typeof payload === 'object' ? payload : {};
      const ok = gameManager.sendReaction(socket.data.roomCode, socket.data.playerId, data.emoji);
      cb?.({ ok });
    } catch {
      cb?.({ ok: false });
    }
  });

  socket.on('player:leave', (_payload, cb) => {
    if (socket.data.role === 'player' && socket.data.roomCode && socket.data.playerId) {
      const code = socket.data.roomCode;
      const pid = socket.data.playerId;
      leavePreviousSocketRooms(socket);
      gameManager.leavePlayer(code, pid);
    } else {
      leavePreviousSocketRooms(socket);
    }
    cb?.({ ok: true });
  });

  // TV / Projector big screen attaches to a room (read-only, no spoilers)
  socket.on('screen:join', (payload, cb) => {
    try {
      const data = payload && typeof payload === 'object' ? payload : {};
      const room = gameManager.getRoom(data.code);
      if (!room) return cb?.({ ok: false, error: 'Комната с таким кодом не найдена' });

      leavePreviousSocketRooms(socket);
      socket.join(`screen:${room.code}`);
      socket.join(`room:${room.code}`);
      socket.data.role = 'screen';
      socket.data.roomCode = room.code;

      cb?.({ ok: true, state: gameManager.buildScreenState(room) });
    } catch {
      cb?.({ ok: false, error: 'Не удалось подключиться к экрану' });
    }
  });

  // Host attaches to a room
  socket.on('host:join', (payload, cb) => {
    try {
      const data = payload && typeof payload === 'object' ? payload : {};
      const ip = getClientIp(socket);
      const limit = checkPinRateLimit(ip);
      if (!limit.allowed) {
        leavePreviousSocketRooms(socket);
        return cb?.({
          ok: false,
          error: `Слишком много неверных попыток. Повторите через ${limit.retryAfterSec} с.`
        });
      }
      if (!isPinValid(data.pin)) {
        recordPinFailure(ip);
        leavePreviousSocketRooms(socket);
        return cb?.({ ok: false, error: 'Неверный PIN ведущего' });
      }
      clearPinFailures(ip);
      const room = gameManager.getRoom(data.code);
      if (!room) {
        leavePreviousSocketRooms(socket);
        return cb?.({ ok: false, error: 'Комната не найдена' });
      }

      leavePreviousSocketRooms(socket);
      socket.join(`host:${room.code}`);
      socket.data.role = 'host';
      socket.data.roomCode = room.code;
      socket.data.hostAuthed = true;

      cb?.({ ok: true, state: gameManager.buildHostState(room) });
    } catch {
      leavePreviousSocketRooms(socket);
      cb?.({ ok: false, error: 'Не удалось подключиться как ведущий' });
    }
  });

  const withHostAuth = (handler) => (payload, cb) => {
    if (!socket.data.hostAuthed || !socket.data.roomCode) {
      return cb?.({ ok: false, error: 'Нет прав ведущего' });
    }
    const boundPayload = { ...(payload || {}), code: socket.data.roomCode };
    try {
      handler(boundPayload);
      cb?.({ ok: true });
    } catch (err) {
      cb?.({ ok: false, error: err.message || 'Ошибка действия' });
    }
  };

  socket.on('host:start', withHostAuth(({ code }) => gameManager.startGame(code)));
  socket.on('host:next', withHostAuth(({ code }) => gameManager.nextQuestion(code)));
  socket.on('host:end-question', withHostAuth(({ code }) => gameManager.enterReview(code)));
  socket.on('host:toggle-pause', withHostAuth(({ code }) => gameManager.togglePause(code)));
  socket.on(
    'host:extend-timer',
    withHostAuth(({ code, seconds }) => gameManager.extendTimer(code, seconds))
  );
  socket.on('host:leaderboard', withHostAuth(({ code }) => gameManager.showLeaderboard(code)));
  socket.on('host:finish', withHostAuth(({ code }) => gameManager.finishGame(code)));
  socket.on('host:kick', withHostAuth(({ code, playerId }) => gameManager.kickPlayer(code, playerId)));
  socket.on(
    'host:move-team',
    withHostAuth(({ code, playerId, teamId }) => gameManager.movePlayerTeam(code, playerId, teamId))
  );
  socket.on(
    'host:set-theme',
    withHostAuth(({ code, theme }) => gameManager.setRoomTheme(code, theme))
  );
  socket.on(
    'host:set-music',
    withHostAuth(({ code, enabled }) => gameManager.setRoomMusic(code, enabled))
  );
  socket.on(
    'host:override',
    withHostAuth(({ code, questionId, playerId, playerIds, isCorrect }) => {
      const ids = Array.isArray(playerIds) ? playerIds : playerId ? [playerId] : [];
      gameManager.setBatchManualOverride(code, questionId, ids, isCorrect);
    })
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

// Global JSON error handler (prevents leaking stack traces on malformed JSON/multipart)
app.use((err, _req, res, _next) => {
  const status = err?.status || 400;
  res.status(status).json({ error: err?.message || 'Ошибка обработки запроса' });
});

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
