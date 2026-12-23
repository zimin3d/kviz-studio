import crypto from 'node:crypto';
import {
  saveGameHistory,
  saveActiveRoom,
  deleteActiveRoom,
  loadActiveRooms
} from './db.js';

const TEAM_COLORS = [
  '#F2A93B',
  '#4EA8DE',
  '#34C77B',
  '#E07A5F',
  '#B794F4',
  '#F472B6',
  '#38BDF8',
  '#A3E635'
];

const MAX_PLAYERS_PER_ROOM = 200;
const MAX_TEAMS_PER_ROOM = 50;
const MAX_ROOMS = 25;
const MAX_TEXT_ANSWER_LEN = 200;
const FINISHED_ROOM_TTL_MS = 6 * 60 * 60 * 1000;
const IDLE_ROOM_TTL_MS = 12 * 60 * 60 * 1000;
const ANSWER_COOLDOWN_MS = 200;
const ROOM_REACTION_WINDOW_MS = 1000;
const ROOM_MAX_REACTIONS_PER_WINDOW = 10;
const PERSIST_DEBOUNCE_MS = 1000;
const VALID_THEMES = new Set(['studio', 'newyear', 'velvet', 'arctic', 'paper']);
const VALID_REACTIONS = new Set(['🔥', '👏', '😂', '🤯', '🎉', '❤️']);
const REACTION_COOLDOWN_MS = 800;

function timingSafeStrEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a || '')).digest();
  const hb = crypto.createHash('sha256').update(String(b || '')).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function normalizeTheme(theme) {
  return VALID_THEMES.has(theme) ? theme : 'studio';
}

function buildShuffledOrder(length, seedStr) {
  const arr = Array.from({ length }, (_, i) => i);
  if (length < 2) return arr;
  let hash = 2166136261;
  for (let i = 0; i < seedStr.length; i++) {
    hash ^= seedStr.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const nextRand = () => {
    hash += 0x6d2b79f5;
    let t = Math.imul(hash ^ (hash >>> 15), 1 | hash);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(nextRand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  if (arr.every((v, idx) => v === idx)) {
    [arr[0], arr[1]] = [arr[1], arr[0]];
  }
  return arr;
}

function normalizeText(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/\s+/g, ' ');
}

function generateRoomCode(existingRooms) {
  for (let i = 0; i < 100; i++) {
    const code = String(crypto.randomInt(1000, 10000));
    if (!existingRooms.has(code)) return code;
  }
  return String(crypto.randomInt(10000, 100000));
}

export class GameManager {
  constructor(io, options = {}) {
    this.io = io;
    this.persist = options.persist !== false;
    this.rooms = new Map();
    if (this.persist) {
      this.restorePersistedRooms();
    }
    this.cleanupInterval = setInterval(() => this.cleanupStaleRooms(), 15 * 60 * 1000);
    this.cleanupInterval.unref?.();
  }

  serializeRoom(room) {
    return {
      code: room.code,
      quiz: room.quiz,
      settings: room.settings,
      phase: room.phase,
      questionIndex: room.questionIndex,
      timeLimitMs: room.timeLimitMs,
      timeRemainingMs: this.getEffectiveRemainingMs(room),
      isPaused: room.phase === 'QUESTION' ? true : room.isPaused,
      teams: Array.from(room.teams.values()),
      players: Array.from(room.players.values()).map((p) => ({
        id: p.id,
        secretToken: p.secretToken,
        name: p.name,
        teamId: p.teamId,
        joinedAt: p.joinedAt,
        answers: p.answers
      })),
      prevPlayerRanks: Object.fromEntries(room.prevPlayerRanks || []),
      prevTeamRanks: Object.fromEntries(room.prevTeamRanks || []),
      createdAt: room.createdAt,
      finishedAt: room.finishedAt || null,
      historySaved: Boolean(room.historySaved)
    };
  }

  persistRoom(room, immediate = false) {
    if (!this.persist || !room) return;
    if (immediate) {
      if (room.persistHandle) {
        clearTimeout(room.persistHandle);
        room.persistHandle = null;
      }
      saveActiveRoom(room.code, this.serializeRoom(room));
      return;
    }
    if (room.persistHandle) return;
    room.persistHandle = setTimeout(() => {
      room.persistHandle = null;
      if (this.rooms.has(room.code)) {
        saveActiveRoom(room.code, this.serializeRoom(room));
      }
    }, PERSIST_DEBOUNCE_MS);
    room.persistHandle.unref?.();
  }

  restorePersistedRooms() {
    const snapshots = loadActiveRooms();
    for (const snap of snapshots) {
      if (!snap?.code || !snap?.quiz || !Array.isArray(snap.quiz.questions)) continue;
      if (this.rooms.has(snap.code)) continue;
      const teams = new Map();
      for (const t of snap.teams || []) {
        if (t?.id) teams.set(t.id, t);
      }
      const players = new Map();
      for (const p of snap.players || []) {
        if (!p?.id) continue;
        players.set(p.id, {
          id: p.id,
          secretToken: p.secretToken,
          name: p.name,
          teamId: p.teamId || null,
          socketId: null,
          connected: false,
          joinedAt: p.joinedAt || Date.now(),
          lastReactionAt: 0,
          answers: p.answers || {}
        });
      }
      const room = {
        code: snap.code,
        quiz: snap.quiz,
        settings: {
          mode: snap.settings?.mode === 'team' ? 'team' : 'solo',
          teamScoring: snap.settings?.teamScoring === 'sum' ? 'sum' : 'average',
          speedBonus: Boolean(snap.settings?.speedBonus),
          streakBonus: Boolean(snap.settings?.streakBonus),
          theme: normalizeTheme(snap.settings?.theme),
          music: Boolean(snap.settings?.music)
        },
        phase: snap.phase || 'LOBBY',
        questionIndex: Number.isInteger(snap.questionIndex) ? snap.questionIndex : -1,
        questionStartedAt: null,
        timeLimitMs: Number(snap.timeLimitMs) || 0,
        timeRemainingMs: Number(snap.timeRemainingMs) || 0,
        isPaused: snap.phase === 'QUESTION' ? true : Boolean(snap.isPaused),
        timerHandle: null,
        hostSyncHandle: null,
        teams,
        players,
        prevPlayerRanks: new Map(Object.entries(snap.prevPlayerRanks || {})),
        prevTeamRanks: new Map(Object.entries(snap.prevTeamRanks || {})),
        createdAt: snap.createdAt || Date.now(),
        finishedAt: snap.finishedAt || null,
        historySaved: Boolean(snap.historySaved)
      };
      this.rooms.set(room.code, room);
    }
    if (snapshots.length > 0) {
      console.log(`  Восстановлено активных комнат из SQLite: ${this.rooms.size}`);
    }
  }

  cleanupStaleRooms() {
    const now = Date.now();
    for (const [code, room] of this.rooms.entries()) {
      const age = now - (room.finishedAt || room.lastActivityAt || room.createdAt);
      const expired =
        (room.phase === 'FINISHED' && age > FINISHED_ROOM_TTL_MS) ||
        age > IDLE_ROOM_TTL_MS;
      if (expired) {
        this.clearTimer(room);
        this.rooms.delete(code);
        if (this.persist) deleteActiveRoom(code);
      }
    }
  }

  createRoom(quiz, settings = {}) {
    this.cleanupStaleRooms();
    if (this.rooms.size >= MAX_ROOMS) {
      throw new Error('Достигнут лимит одновременно открытых комнат. Закройте старые комнаты.');
    }
    const code = generateRoomCode(this.rooms);
    const room = {
      code,
      quiz,
      settings: {
        mode: settings.mode === 'team' ? 'team' : 'solo',
        teamScoring: settings.teamScoring === 'sum' ? 'sum' : 'average',
        speedBonus: Boolean(settings.speedBonus),
        streakBonus: Boolean(settings.streakBonus),
        theme: normalizeTheme(settings.theme),
        music: Boolean(settings.music)
      },
      phase: 'LOBBY',
      questionIndex: -1,
      questionStartedAt: null,
      timeLimitMs: 0,
      timeRemainingMs: 0,
      isPaused: false,
      timerHandle: null,
      hostSyncHandle: null,
      persistHandle: null,
      reactionWindowStart: 0,
      reactionWindowCount: 0,
      teams: new Map(),
      players: new Map(),
      prevPlayerRanks: new Map(),
      prevTeamRanks: new Map(),
      createdAt: Date.now(),
      lastActivityAt: Date.now(),
      historySaved: false
    };

    this.rooms.set(code, room);
    this.persistRoom(room, true);
    return room;
  }

  getRoom(code) {
    if (!code) return null;
    return this.rooms.get(String(code).trim()) || null;
  }

  listRooms() {
    return Array.from(this.rooms.values()).map((r) => ({
      code: r.code,
      quizId: r.quiz.id,
      quizTitle: r.quiz.title,
      phase: r.phase,
      mode: r.settings.mode,
      playerCount: r.players.size,
      createdAt: r.createdAt
    }));
  }

  deleteRoom(code) {
    const room = this.getRoom(code);
    if (!room) return false;
    this.clearTimer(room);
    this.io.to(`room:${room.code}`).emit('room:closed');
    this.rooms.delete(room.code);
    if (this.persist) deleteActiveRoom(room.code);
    return true;
  }

  getPublicRoomInfo(code) {
    const room = this.getRoom(code);
    if (!room) return null;
    return {
      code: room.code,
      quizTitle: room.quiz.title,
      mode: room.settings.mode,
      teamScoring: room.settings.teamScoring,
      theme: room.settings.theme,
      phase: room.phase,
      teams: Array.from(room.teams.values()).map((t) => ({
        id: t.id,
        name: t.name,
        color: t.color,
        memberCount: this.getTeamMembers(room, t.id).length
      }))
    };
  }

  getTeamMembers(room, teamId) {
    return Array.from(room.players.values()).filter((p) => p.teamId === teamId);
  }

  ensureTeam(room, { teamId, newTeamName }) {
    if (room.settings.mode !== 'team') return null;

    if (teamId && room.teams.has(teamId)) {
      return teamId;
    }

    const cleanName = String(newTeamName || '').trim().slice(0, 32);
    if (!cleanName) {
      throw new Error('Выберите команду или введите название новой');
    }

    const existing = Array.from(room.teams.values()).find(
      (t) => normalizeText(t.name) === normalizeText(cleanName)
    );
    if (existing) return existing.id;

    if (room.teams.size >= MAX_TEAMS_PER_ROOM) {
      throw new Error('Достигнут лимит количества команд в комнате');
    }

    const id = crypto.randomUUID();
    const color = TEAM_COLORS[room.teams.size % TEAM_COLORS.length];
    room.teams.set(id, { id, name: cleanName, color });
    return id;
  }

  joinPlayer(code, { playerId, secretToken, name, teamId, newTeamName, socketId }) {
    const room = this.getRoom(code);
    if (!room) throw new Error('Комната с таким кодом не найдена');

    if (playerId && room.players.has(playerId)) {
      const existing = room.players.get(playerId);
      if (!secretToken || !timingSafeStrEqual(existing.secretToken, secretToken)) {
        throw new Error('Недействительный токен сессии — войдите в комнату заново');
      }
      existing.socketId = socketId;
      existing.connected = true;
      room.lastActivityAt = Date.now();
      this.broadcastState(room);
      return { room, player: existing };
    }

    if (room.phase === 'FINISHED') {
      throw new Error('Эта игра уже завершена');
    }

    if (room.players.size >= MAX_PLAYERS_PER_ROOM) {
      throw new Error('Комната заполнена');
    }

    const cleanName = String(name || '').trim().slice(0, 32);
    if (!cleanName) throw new Error('Введите ваше имя');

    const resolvedTeamId = this.ensureTeam(room, { teamId, newTeamName });
    const newId = crypto.randomUUID();
    const newSecret = crypto.randomBytes(24).toString('hex');

    const player = {
      id: newId,
      secretToken: newSecret,
      name: cleanName,
      teamId: resolvedTeamId,
      socketId,
      connected: true,
      joinedAt: Date.now(),
      answers: {}
    };

    room.players.set(newId, player);
    this.broadcastState(room);
    return { room, player };
  }

  handleDisconnect(socketId) {
    for (const room of this.rooms.values()) {
      for (const player of room.players.values()) {
        if (player.socketId === socketId) {
          player.connected = false;
          this.broadcastState(room);
          return;
        }
      }
    }
  }

  kickPlayer(code, playerId) {
    const room = this.getRoom(code);
    if (!room || !room.players.has(playerId)) return;
    const player = room.players.get(playerId);
    if (player.socketId) {
      this.io.to(player.socketId).emit('player:kicked');
    }
    room.players.delete(playerId);
    this.cleanupEmptyTeams(room);
    this.broadcastState(room);
  }

  leavePlayer(code, playerId) {
    const room = this.getRoom(code);
    if (!room || !room.players.has(playerId)) return;
    const player = room.players.get(playerId);
    if (room.phase === 'LOBBY' || Object.keys(player.answers).length === 0) {
      room.players.delete(playerId);
      this.cleanupEmptyTeams(room);
    } else {
      player.connected = false;
      player.socketId = null;
    }
    this.broadcastState(room);
  }

  movePlayerTeam(code, playerId, teamId) {
    const room = this.getRoom(code);
    if (!room || room.settings.mode !== 'team') return;
    const player = room.players.get(playerId);
    if (!player || !room.teams.has(teamId)) return;
    player.teamId = teamId;
    this.cleanupEmptyTeams(room);
    this.broadcastState(room);
  }

  setRoomTheme(code, theme) {
    const room = this.getRoom(code);
    if (!room) return;
    room.settings.theme = normalizeTheme(theme);
    this.broadcastState(room);
  }

  setRoomMusic(code, enabled) {
    const room = this.getRoom(code);
    if (!room) return;
    room.settings.music = Boolean(enabled);
    this.broadcastState(room);
  }

  sendReaction(code, playerId, emoji) {
    const room = this.getRoom(code);
    if (!room || room.phase === 'QUESTION' || !VALID_REACTIONS.has(emoji)) return false;
    const player = room.players.get(playerId);
    if (!player) return false;
    const now = Date.now();
    if (player.lastReactionAt && now - player.lastReactionAt < REACTION_COOLDOWN_MS) {
      return false;
    }
    if (!room.reactionWindowStart || now - room.reactionWindowStart > ROOM_REACTION_WINDOW_MS) {
      room.reactionWindowStart = now;
      room.reactionWindowCount = 0;
    }
    if (room.reactionWindowCount >= ROOM_MAX_REACTIONS_PER_WINDOW) {
      return false;
    }
    room.reactionWindowCount += 1;
    player.lastReactionAt = now;
    const team = player.teamId ? room.teams.get(player.teamId) : null;
    const payload = {
      id: crypto.randomUUID(),
      emoji,
      playerName: player.name,
      teamColor: team ? team.color : null,
      ts: now
    };
    this.io.to(`screen:${room.code}`).emit('screen:reaction', payload);
    this.io.to(`host:${room.code}`).emit('screen:reaction', payload);
    return true;
  }

  cleanupEmptyTeams(room) {
    for (const teamId of Array.from(room.teams.keys())) {
      if (this.getTeamMembers(room, teamId).length === 0) {
        room.teams.delete(teamId);
      }
    }
  }

  clearTimer(room) {
    if (room.timerHandle) {
      clearTimeout(room.timerHandle);
      room.timerHandle = null;
    }
    if (room.hostSyncHandle) {
      clearTimeout(room.hostSyncHandle);
      room.hostSyncHandle = null;
    }
    if (room.persistHandle) {
      clearTimeout(room.persistHandle);
      room.persistHandle = null;
    }
  }

  startQuestion(room, index) {
    if (index < 0 || index >= room.quiz.questions.length) {
      return this.finishGame(room.code);
    }

    // Snapshot previous ranks before advancing to the next question
    if (room.questionIndex >= 0) {
      const prevBoard = this.buildLeaderboard(room);
      room.prevPlayerRanks = new Map(prevBoard.players.map((p) => [p.id, p.rank]));
      room.prevTeamRanks = new Map(prevBoard.teams.map((t) => [t.id, t.rank]));
    } else {
      room.prevPlayerRanks = new Map();
      room.prevTeamRanks = new Map();
    }

    this.clearTimer(room);
    const question = room.quiz.questions[index];
    room.questionIndex = index;
    room.phase = 'QUESTION';
    room.isPaused = false;
    room.timeLimitMs = (question.timeLimit || 30) * 1000;
    room.timeRemainingMs = room.timeLimitMs;
    room.questionStartedAt = Date.now();

    room.timerHandle = setTimeout(() => {
      this.enterReview(room.code);
    }, room.timeRemainingMs);

    this.broadcastState(room);
  }

  startGame(code) {
    const room = this.getRoom(code);
    if (!room) return;
    if (!room.quiz.questions.length) throw new Error('В квизе нет вопросов');
    this.startQuestion(room, 0);
  }

  nextQuestion(code) {
    const room = this.getRoom(code);
    if (!room) return;
    this.startQuestion(room, room.questionIndex + 1);
  }

  togglePause(code) {
    const room = this.getRoom(code);
    if (!room || room.phase !== 'QUESTION') return;

    if (!room.isPaused) {
      const elapsed = room.questionStartedAt ? Date.now() - room.questionStartedAt : 0;
      room.timeRemainingMs = Math.max(0, room.timeRemainingMs - elapsed);
      room.isPaused = true;
      this.clearTimer(room);
    } else {
      room.isPaused = false;
      room.questionStartedAt = Date.now();
      room.timerHandle = setTimeout(() => {
        this.enterReview(room.code);
      }, room.timeRemainingMs);
    }

    this.broadcastState(room);
  }

  extendTimer(code, deltaSec = 15) {
    const room = this.getRoom(code);
    if (!room || room.phase !== 'QUESTION') return;
    const addMs = Math.max(5, Math.min(120, Number(deltaSec) || 15)) * 1000;
    const currentRemaining = this.getEffectiveRemainingMs(room);
    room.timeLimitMs += addMs;
    room.timeRemainingMs = currentRemaining + addMs;

    if (!room.isPaused) {
      this.clearTimer(room);
      room.questionStartedAt = Date.now();
      room.timerHandle = setTimeout(() => {
        this.enterReview(room.code);
      }, room.timeRemainingMs);
    }

    this.broadcastState(room);
  }

  enterReview(code) {
    const room = this.getRoom(code);
    if (!room || room.phase !== 'QUESTION') return;
    this.clearTimer(room);
    room.phase = 'REVIEW';
    room.isPaused = false;
    room.timeRemainingMs = 0;
    this.broadcastState(room);
  }

  showLeaderboard(code) {
    const room = this.getRoom(code);
    if (!room) return;
    this.clearTimer(room);
    room.phase = 'LEADERBOARD';
    this.broadcastState(room);
  }

  finishGame(code) {
    const room = this.getRoom(code);
    if (!room) return;
    this.clearTimer(room);
    room.phase = 'FINISHED';
    room.finishedAt = Date.now();

    if (!room.historySaved) {
      room.historySaved = true;
      const leaderboard = this.buildLeaderboard(room);
      saveGameHistory({
        quizId: room.quiz.id,
        quizTitle: room.quiz.title,
        mode: room.settings.mode,
        teamScoring: room.settings.teamScoring,
        finishedAt: Date.now(),
        results: leaderboard
      });
    }

    this.broadcastState(room);
  }

  evaluateAnswer(question, value) {
    if (question.type === 'single' || question.type === 'boolean') {
      const idx = Number(value);
      return Array.isArray(question.correct) && question.correct.includes(idx);
    }

    if (question.type === 'multiple') {
      if (!Array.isArray(value)) return false;
      const submitted = [...new Set(value.map(Number))].sort((a, b) => a - b);
      const expected = [...new Set((question.correct || []).map(Number))].sort((a, b) => a - b);
      return (
        submitted.length === expected.length &&
        submitted.every((val, i) => val === expected[i])
      );
    }

    if (question.type === 'order') {
      if (!Array.isArray(value)) return false;
      const expected =
        Array.isArray(question.correct) && question.correct.length === (question.options || []).length
          ? question.correct.map(Number)
          : (question.options || []).map((_, i) => i);
      return (
        value.length === expected.length &&
        value.every((val, i) => Number(val) === expected[i])
      );
    }

    if (question.type === 'text') {
      const normalized = normalizeText(value);
      if (!normalized) return false;
      return (question.correct || []).some((ans) => normalizeText(ans) === normalized);
    }

    return false;
  }

  computePointsBreakdown(room, question, isCorrect, elapsedMs, { wager = null, priorStreak = 0 } = {}) {
    const multiplier = Number(question.multiplier) === 2 ? 2 : 1;

    if (question.isWager && wager != null) {
      const stake = Math.max(0, Math.round(Number(wager) || 0));
      if (!isCorrect) {
        return { pointsEarned: -stake, basePoints: -stake, speedPoints: 0, streakPoints: 0, wager: stake };
      }
      return { pointsEarned: stake, basePoints: stake, speedPoints: 0, streakPoints: 0, wager: stake };
    }

    if (!isCorrect) return { pointsEarned: 0, basePoints: 0, speedPoints: 0, streakPoints: 0 };
    const base = (Number(question.points) || 100) * multiplier;
    let speedPoints = 0;
    if (room.settings.speedBonus) {
      const limitMs = Math.max(1000, (question.timeLimit || 30) * 1000);
      const ratio = Math.max(0, Math.min(1, 1 - elapsedMs / limitMs));
      speedPoints = Math.round(base * 0.5 * ratio);
    }
    let streakPoints = 0;
    if (room.settings.streakBonus && priorStreak >= 1) {
      const capped = Math.min(5, priorStreak);
      streakPoints = Math.round(base * 0.1 * capped);
    }
    return {
      pointsEarned: base + speedPoints + streakPoints,
      basePoints: base,
      speedPoints,
      streakPoints
    };
  }

  computePoints(room, question, isCorrect, elapsedMs) {
    return this.computePointsBreakdown(room, question, isCorrect, elapsedMs).pointsEarned;
  }

  submitAnswer(code, playerId, value, rawWager = null) {
    const room = this.getRoom(code);
    if (!room || room.phase !== 'QUESTION' || room.isPaused) return;
    const player = room.players.get(playerId);
    if (!player) return;

    const question = room.quiz.questions[room.questionIndex];
    if (!question) return;

    const now = Date.now();
    if (
      player.lastAnswerQuestionId === question.id &&
      player.lastAnswerAt &&
      now - player.lastAnswerAt < ANSWER_COOLDOWN_MS
    ) {
      return;
    }

    let sanitizedValue = value;
    if (question.type === 'single' || question.type === 'boolean') {
      const idx = Number(value);
      if (!Number.isInteger(idx) || idx < 0 || idx >= question.options.length) return;
      sanitizedValue = idx;
    } else if (question.type === 'multiple') {
      if (!Array.isArray(value) || value.length > question.options.length * 2) return;
      sanitizedValue = [...new Set(value.map(Number))].filter(
        (idx) => Number.isInteger(idx) && idx >= 0 && idx < question.options.length
      );
    } else if (question.type === 'order') {
      if (!Array.isArray(value) || value.length !== question.options.length) return;
      const unique = [...new Set(value.map(Number))].filter(
        (idx) => Number.isInteger(idx) && idx >= 0 && idx < question.options.length
      );
      if (unique.length !== question.options.length) return;
      sanitizedValue = unique;
    } else if (question.type === 'text') {
      sanitizedValue = String(value || '').trim().slice(0, MAX_TEXT_ANSWER_LEN);
      if (!sanitizedValue) return;
    }

    player.lastAnswerAt = now;
    player.lastAnswerQuestionId = question.id;
    room.lastActivityAt = now;

    const currentRemaining = this.getEffectiveRemainingMs(room);
    const elapsedMs = Math.max(0, room.timeLimitMs - currentRemaining);

    const priorStats = this.getPlayerScore(room, player, question.id);
    let sanitizedWager = null;
    if (question.isWager) {
      const maxWager = Math.max(Number(question.points) || 100, priorStats.score);
      const requested = rawWager == null ? Number(question.points) || 100 : Number(rawWager);
      sanitizedWager = Math.max(0, Math.min(maxWager, Math.round(Number.isFinite(requested) ? requested : 0)));
    }

    const isCorrect = this.evaluateAnswer(question, sanitizedValue);
    const { pointsEarned, basePoints, speedPoints, streakPoints } = this.computePointsBreakdown(
      room,
      question,
      isCorrect,
      elapsedMs,
      { wager: sanitizedWager, priorStreak: priorStats.streak }
    );

    player.answers[question.id] = {
      value: sanitizedValue,
      wager: sanitizedWager,
      submittedAt: now,
      elapsedMs,
      isCorrect,
      manualOverride: null,
      pointsEarned,
      basePoints,
      speedPoints,
      streakPoints
    };

    // O(1) immediate confirmation to the answering player without recomputing the whole room
    if (player.connected && player.socketId) {
      const team = player.teamId ? room.teams.get(player.teamId) : null;
      const lightPre = {
        question,
        leaderboard: { players: [], teams: [] },
        stats: null,
        playerById: new Map([
          [
            player.id,
            {
              id: player.id,
              name: player.name,
              connected: player.connected,
              teamId: player.teamId,
              teamName: team ? team.name : null,
              teamColor: team ? team.color : null,
              ...priorStats
            }
          ]
        ]),
        teamById: new Map(team ? [[team.id, { id: team.id, name: team.name, color: team.color }]] : [])
      };
      this.io.to(player.socketId).emit('player:state', this.buildPlayerState(room, player.id, lightPre));
    }
    this.scheduleHostAndScreenSync(room);
  }

  setManualOverride(code, questionId, playerId, isCorrect) {
    this.setBatchManualOverride(code, questionId, [playerId], isCorrect);
  }

  setBatchManualOverride(code, questionId, playerIds, isCorrect) {
    const room = this.getRoom(code);
    if (!room || !Array.isArray(playerIds) || !playerIds.length) return;
    const question = room.quiz.questions.find((q) => q.id === questionId);
    if (!question) return;

    let changed = false;
    for (const pid of playerIds) {
      const player = room.players.get(pid);
      const record = player && Object.hasOwn(player.answers, questionId) ? player.answers[questionId] : null;
      if (!record) continue;
      record.manualOverride = Boolean(isCorrect);
      record.isCorrect = Boolean(isCorrect);
      const priorStats = this.getPlayerScore(room, player, questionId);
      const breakdown = this.computePointsBreakdown(room, question, record.isCorrect, record.elapsedMs, {
        wager: record.wager ?? null,
        priorStreak: priorStats.streak
      });
      record.pointsEarned = breakdown.pointsEarned;
      record.basePoints = breakdown.basePoints;
      record.speedPoints = breakdown.speedPoints;
      record.streakPoints = breakdown.streakPoints || 0;
      changed = true;
    }

    if (changed) {
      this.broadcastState(room);
    }
  }

  getPlayerScore(room, player, excludeQuestionId = null) {
    let score = 0;
    let correctCount = 0;
    let answeredCount = 0;
    let streak = 0;
    let bestStreak = 0;

    const maxIdx =
      room?.questionIndex >= 0 ? room.questionIndex + 1 : room?.quiz?.questions?.length || 0;
    const orderedIds = room?.quiz?.questions
      ? room.quiz.questions.slice(0, maxIdx).map((q) => q.id)
      : Object.keys(player.answers);

    for (const qId of orderedIds) {
      if (excludeQuestionId && qId === excludeQuestionId) continue;
      const ans = Object.hasOwn(player.answers, qId) ? player.answers[qId] : null;
      if (!ans) {
        if (answeredCount > 0) streak = 0;
        continue;
      }
      answeredCount += 1;
      score = Math.max(0, score + (ans.pointsEarned || 0));
      if (ans.isCorrect) {
        correctCount += 1;
        streak += 1;
        if (streak > bestStreak) bestStreak = streak;
      } else {
        streak = 0;
      }
    }
    return { score, correctCount, answeredCount, streak, bestStreak };
  }

  buildLeaderboard(room, excludeQuestionId = null) {
    const players = Array.from(room.players.values())
      .map((p) => {
        const stats = this.getPlayerScore(room, p, excludeQuestionId);
        const team = p.teamId ? room.teams.get(p.teamId) : null;
        return {
          id: p.id,
          name: p.name,
          connected: p.connected,
          teamId: p.teamId,
          teamName: team ? team.name : null,
          teamColor: team ? team.color : null,
          ...stats
        };
      })
      .sort((a, b) => b.score - a.score || b.correctCount - a.correctCount || a.name.localeCompare(b.name));

    players.forEach((p, idx) => {
      p.rank = idx + 1;
      const prev = room.prevPlayerRanks?.get(p.id);
      p.rankDelta = prev != null ? prev - p.rank : 0;
    });

    const teams = Array.from(room.teams.values())
      .map((t) => {
        const members = players.filter((p) => p.teamId === t.id);
        const totalScore = members.reduce((sum, m) => sum + m.score, 0);
        const score =
          room.settings.teamScoring === 'sum'
            ? totalScore
            : members.length > 0
              ? Math.round(totalScore / members.length)
              : 0;
        const correctCount = members.reduce((sum, m) => sum + m.correctCount, 0);
        const maxStreak = members.reduce((m, p) => Math.max(m, p.streak || 0), 0);

        return {
          id: t.id,
          name: t.name,
          color: t.color,
          score,
          totalScore,
          correctCount,
          streak: maxStreak,
          memberCount: members.length,
          members: members.map((m) => ({
            id: m.id,
            name: m.name,
            score: m.score,
            streak: m.streak,
            connected: m.connected
          }))
        };
      })
      .sort((a, b) => b.score - a.score || b.correctCount - a.correctCount || a.name.localeCompare(b.name));

    teams.forEach((t, idx) => {
      t.rank = idx + 1;
      const prev = room.prevTeamRanks?.get(t.id);
      t.rankDelta = prev != null ? prev - t.rank : 0;
    });

    return { players, teams };
  }

  getEffectiveRemainingMs(room) {
    if (room.phase !== 'QUESTION') return 0;
    if (room.isPaused) return room.timeRemainingMs;
    return Math.max(0, room.timeRemainingMs - (Date.now() - room.questionStartedAt));
  }

  buildQuestionStats(room, question) {
    if (!question) return null;
    const optionCounts = Array.isArray(question.options)
      ? question.options.map(() => 0)
      : [];
    const responses = [];
    let answeredCount = 0;
    let correctCount = 0;
    let fastestCorrect = null;

    for (const player of room.players.values()) {
      const ans = player.answers[question.id];
      if (!ans) continue;
      answeredCount += 1;
      const team = player.teamId ? room.teams.get(player.teamId) : null;

      if (ans.isCorrect) {
        correctCount += 1;
        if (!fastestCorrect || ans.elapsedMs < fastestCorrect.elapsedMs) {
          fastestCorrect = {
            playerId: player.id,
            playerName: player.name,
            teamName: team ? team.name : null,
            teamColor: team ? team.color : null,
            elapsedMs: ans.elapsedMs
          };
        }
      }

      if ((question.type === 'single' || question.type === 'boolean') && typeof ans.value === 'number' && optionCounts[ans.value] !== undefined) {
        optionCounts[ans.value] += 1;
      } else if (question.type === 'multiple' && Array.isArray(ans.value)) {
        ans.value.forEach((idx) => {
          if (optionCounts[idx] !== undefined) optionCounts[idx] += 1;
        });
      }

      responses.push({
        playerId: player.id,
        playerName: player.name,
        teamName: team ? team.name : null,
        teamColor: team ? team.color : null,
        value: ans.value,
        wager: ans.wager ?? null,
        isCorrect: ans.isCorrect,
        manualOverride: ans.manualOverride,
        pointsEarned: ans.pointsEarned,
        elapsedMs: ans.elapsedMs
      });
    }

    return {
      answeredCount,
      totalPlayers: room.players.size,
      connectedPlayers: Array.from(room.players.values()).filter((p) => p.connected).length,
      correctCount,
      fastestCorrect,
      optionCounts,
      responses
    };
  }

  prepareBroadcastSnapshot(room) {
    const question =
      room.questionIndex >= 0 ? room.quiz.questions[room.questionIndex] || null : null;
    const hideCurrentScore = room.phase === 'QUESTION' && question ? question.id : null;
    const leaderboard = this.buildLeaderboard(room, hideCurrentScore);
    const stats = this.buildQuestionStats(room, question);
    const playerById = new Map(leaderboard.players.map((p) => [p.id, p]));
    const teamById = new Map(leaderboard.teams.map((t) => [t.id, t]));
    return { question, leaderboard, stats, playerById, teamById };
  }

  buildHostState(room, pre = null) {
    const { question, leaderboard, stats } = pre || this.prepareBroadcastSnapshot(room);

    return {
      code: room.code,
      quizTitle: room.quiz.title,
      totalQuestions: room.quiz.questions.length,
      questionIndex: room.questionIndex,
      phase: room.phase,
      settings: room.settings,
      isPaused: room.isPaused,
      timeLimitMs: room.timeLimitMs,
      remainingMs: this.getEffectiveRemainingMs(room),
      serverTime: Date.now(),
      question,
      stats,
      leaderboard
    };
  }

  buildPlayerState(room, playerId, pre = null) {
    const player = room.players.get(playerId);
    if (!player) return null;

    const snap = pre || this.prepareBroadcastSnapshot(room);
    const { question, leaderboard, stats, playerById, teamById } = snap;
    const meRank = playerById.get(playerId);
    const myTeam = player.teamId ? teamById.get(player.teamId) || null : null;

    let safeQuestion = null;
    let myAnswer = null;
    let optionCounts = null;

    if (question) {
      const revealCorrect = room.phase === 'REVIEW';
      safeQuestion = {
        id: question.id,
        type: question.type,
        text: question.text,
        imageUrl: question.imageUrl,
        mediaUrl: question.mediaUrl || '',
        mediaType: question.mediaType || '',
        options: question.options,
        timeLimit: question.timeLimit,
        points: question.points,
        multiplier: Number(question.multiplier) === 2 ? 2 : 1,
        isWager: Boolean(question.isWager),
        ...(question.type === 'order'
          ? { initialOrder: buildShuffledOrder(question.options.length, `${room.code}:${question.id}`) }
          : {}),
        ...(revealCorrect
          ? {
              correct: question.correct,
              explanation: question.explanation
            }
          : {})
      };

      const ans = player.answers[question.id];
      if (ans) {
        myAnswer = {
          value: ans.value,
          wager: ans.wager ?? null,
          ...(revealCorrect
            ? {
                isCorrect: ans.isCorrect,
                pointsEarned: ans.pointsEarned,
                basePoints: ans.basePoints ?? (ans.isCorrect ? question.points : 0),
                speedPoints: ans.speedPoints ?? 0,
                streakPoints: ans.streakPoints ?? 0
              }
            : {})
        };
      }

      if (revealCorrect) {
        optionCounts = stats?.optionCounts || null;
      }
    }

    return {
      code: room.code,
      quizTitle: room.quiz.title,
      totalQuestions: room.quiz.questions.length,
      questionIndex: room.questionIndex,
      phase: room.phase,
      settings: room.settings,
      isPaused: room.isPaused,
      timeLimitMs: room.timeLimitMs,
      remainingMs: this.getEffectiveRemainingMs(room),
      serverTime: Date.now(),
      me: meRank,
      myTeam,
      question: safeQuestion,
      myAnswer,
      optionCounts,
      lobbyCount: room.players.size,
      lobbyTeams: leaderboard.teams.map((t) => ({
        id: t.id,
        name: t.name,
        color: t.color,
        memberCount: t.memberCount
      })),
      leaderboard:
        room.phase === 'LEADERBOARD' || room.phase === 'FINISHED' ? leaderboard : null
    };
  }

  buildScreenState(room, pre = null) {
    const { question, leaderboard, stats } = pre || this.prepareBroadcastSnapshot(room);
    const revealCorrect = room.phase === 'REVIEW';

    let safeQuestion = null;
    if (question) {
      safeQuestion = {
        id: question.id,
        type: question.type,
        text: question.text,
        imageUrl: question.imageUrl,
        mediaUrl: question.mediaUrl || '',
        mediaType: question.mediaType || '',
        options: question.options,
        timeLimit: question.timeLimit,
        points: question.points,
        multiplier: Number(question.multiplier) === 2 ? 2 : 1,
        isWager: Boolean(question.isWager),
        ...(question.type === 'order'
          ? { initialOrder: buildShuffledOrder(question.options.length, `${room.code}:${question.id}`) }
          : {}),
        ...(revealCorrect
          ? {
              correct: question.correct,
              explanation: question.explanation
            }
          : {})
      };
    }

    return {
      code: room.code,
      quizTitle: room.quiz.title,
      totalQuestions: room.quiz.questions.length,
      questionIndex: room.questionIndex,
      phase: room.phase,
      settings: room.settings,
      isPaused: room.isPaused,
      timeLimitMs: room.timeLimitMs,
      remainingMs: this.getEffectiveRemainingMs(room),
      serverTime: Date.now(),
      question: safeQuestion,
      stats: stats
        ? {
            answeredCount: stats.answeredCount,
            totalPlayers: stats.totalPlayers,
            connectedPlayers: stats.connectedPlayers,
            ...(revealCorrect
              ? {
                  correctCount: stats.correctCount,
                  fastestCorrect: stats.fastestCorrect,
                  optionCounts: stats.optionCounts
                }
              : {})
          }
        : null,
      leaderboard
    };
  }

  scheduleHostAndScreenSync(room) {
    if (room.hostSyncHandle) return;
    room.hostSyncHandle = setTimeout(() => {
      room.hostSyncHandle = null;
      this.persistRoom(room);
      const pre = this.prepareBroadcastSnapshot(room);
      this.io.to(`host:${room.code}`).emit('host:state', this.buildHostState(room, pre));
      this.io.to(`screen:${room.code}`).emit('screen:state', this.buildScreenState(room, pre));
    }, 60);
  }

  broadcastState(room) {
    if (room.hostSyncHandle) {
      clearTimeout(room.hostSyncHandle);
      room.hostSyncHandle = null;
    }
    this.persistRoom(room, true);
    const pre = this.prepareBroadcastSnapshot(room);
    this.io.to(`host:${room.code}`).emit('host:state', this.buildHostState(room, pre));
    this.io.to(`screen:${room.code}`).emit('screen:state', this.buildScreenState(room, pre));

    for (const player of room.players.values()) {
      if (player.connected && player.socketId) {
        this.io.to(player.socketId).emit('player:state', this.buildPlayerState(room, player.id, pre));
      }
    }
  }
}
