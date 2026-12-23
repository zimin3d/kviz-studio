import crypto from 'node:crypto';
import { saveGameHistory } from './db.js';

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
const MAX_TEXT_ANSWER_LEN = 200;
const FINISHED_ROOM_TTL_MS = 6 * 60 * 60 * 1000;
const VALID_THEMES = new Set(['studio', 'newyear', 'velvet', 'arctic', 'paper']);

function normalizeTheme(theme) {
  return VALID_THEMES.has(theme) ? theme : 'studio';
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
    const code = String(Math.floor(1000 + Math.random() * 9000));
    if (!existingRooms.has(code)) return code;
  }
  return String(Math.floor(10000 + Math.random() * 90000));
}

export class GameManager {
  constructor(io) {
    this.io = io;
    this.rooms = new Map();
    this.cleanupInterval = setInterval(() => this.cleanupStaleRooms(), 15 * 60 * 1000);
    this.cleanupInterval.unref?.();
  }

  cleanupStaleRooms() {
    const now = Date.now();
    for (const [code, room] of this.rooms.entries()) {
      const age = now - (room.finishedAt || room.createdAt);
      if (room.phase === 'FINISHED' && age > FINISHED_ROOM_TTL_MS) {
        this.clearTimer(room);
        this.rooms.delete(code);
      }
    }
  }

  createRoom(quiz, settings = {}) {
    const code = generateRoomCode(this.rooms);
    const room = {
      code,
      quiz,
      settings: {
        mode: settings.mode === 'team' ? 'team' : 'solo',
        teamScoring: settings.teamScoring === 'sum' ? 'sum' : 'average',
        speedBonus: Boolean(settings.speedBonus),
        theme: normalizeTheme(settings.theme)
      },
      phase: 'LOBBY',
      questionIndex: -1,
      questionStartedAt: null,
      timeLimitMs: 0,
      timeRemainingMs: 0,
      isPaused: false,
      timerHandle: null,
      hostSyncHandle: null,
      teams: new Map(),
      players: new Map(),
      createdAt: Date.now(),
      historySaved: false
    };

    this.rooms.set(code, room);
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
      if (!secretToken || existing.secretToken !== secretToken) {
        throw new Error('Недействительный токен сессии — войдите в комнату заново');
      }
      existing.socketId = socketId;
      existing.connected = true;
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
  }

  startQuestion(room, index) {
    if (index < 0 || index >= room.quiz.questions.length) {
      return this.finishGame(room.code);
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
      const elapsed = Date.now() - room.questionStartedAt;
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
    if (question.type === 'single') {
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

    if (question.type === 'text') {
      const normalized = normalizeText(value);
      if (!normalized) return false;
      return (question.correct || []).some((ans) => normalizeText(ans) === normalized);
    }

    return false;
  }

  computePointsBreakdown(room, question, isCorrect, elapsedMs) {
    if (!isCorrect) return { pointsEarned: 0, basePoints: 0, speedPoints: 0 };
    const base = Number(question.points) || 100;
    if (!room.settings.speedBonus) {
      return { pointsEarned: base, basePoints: base, speedPoints: 0 };
    }
    const limitMs = Math.max(1000, (question.timeLimit || 30) * 1000);
    const ratio = Math.max(0, Math.min(1, 1 - elapsedMs / limitMs));
    const speedPoints = Math.round(base * 0.5 * ratio);
    return {
      pointsEarned: base + speedPoints,
      basePoints: base,
      speedPoints
    };
  }

  computePoints(room, question, isCorrect, elapsedMs) {
    return this.computePointsBreakdown(room, question, isCorrect, elapsedMs).pointsEarned;
  }

  submitAnswer(code, playerId, value) {
    const room = this.getRoom(code);
    if (!room || room.phase !== 'QUESTION' || room.isPaused) return;
    const player = room.players.get(playerId);
    if (!player) return;

    const question = room.quiz.questions[room.questionIndex];
    if (!question) return;

    let sanitizedValue = value;
    if (question.type === 'single') {
      const idx = Number(value);
      if (!Number.isInteger(idx) || idx < 0 || idx >= question.options.length) return;
      sanitizedValue = idx;
    } else if (question.type === 'multiple') {
      if (!Array.isArray(value)) return;
      sanitizedValue = [...new Set(value.map(Number))].filter(
        (idx) => Number.isInteger(idx) && idx >= 0 && idx < question.options.length
      );
    } else if (question.type === 'text') {
      sanitizedValue = String(value || '').trim().slice(0, MAX_TEXT_ANSWER_LEN);
      if (!sanitizedValue) return;
    }

    const currentRemaining = Math.max(
      0,
      room.timeRemainingMs - (Date.now() - room.questionStartedAt)
    );
    const elapsedMs = Math.max(0, room.timeLimitMs - currentRemaining);

    const isCorrect = this.evaluateAnswer(question, sanitizedValue);
    const { pointsEarned, basePoints, speedPoints } = this.computePointsBreakdown(
      room,
      question,
      isCorrect,
      elapsedMs
    );

    player.answers[question.id] = {
      value: sanitizedValue,
      submittedAt: Date.now(),
      elapsedMs,
      isCorrect,
      manualOverride: null,
      pointsEarned,
      basePoints,
      speedPoints
    };

    // O(1) immediate confirmation to the answering player + coalesced host/screen sync
    const pre = this.prepareBroadcastSnapshot(room);
    if (player.connected && player.socketId) {
      this.io.to(player.socketId).emit('player:state', this.buildPlayerState(room, player.id, pre));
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
      const record = player?.answers?.[questionId];
      if (!record) continue;
      record.manualOverride = Boolean(isCorrect);
      record.isCorrect = Boolean(isCorrect);
      const breakdown = this.computePointsBreakdown(room, question, record.isCorrect, record.elapsedMs);
      record.pointsEarned = breakdown.pointsEarned;
      record.basePoints = breakdown.basePoints;
      record.speedPoints = breakdown.speedPoints;
      changed = true;
    }

    if (changed) {
      this.broadcastState(room);
    }
  }

  getPlayerScore(player, excludeQuestionId = null) {
    let score = 0;
    let correctCount = 0;
    let answeredCount = 0;
    for (const [qId, ans] of Object.entries(player.answers)) {
      if (excludeQuestionId && qId === excludeQuestionId) continue;
      answeredCount += 1;
      score += ans.pointsEarned || 0;
      if (ans.isCorrect) correctCount += 1;
    }
    return { score, correctCount, answeredCount };
  }

  buildLeaderboard(room, excludeQuestionId = null) {
    const players = Array.from(room.players.values())
      .map((p) => {
        const stats = this.getPlayerScore(p, excludeQuestionId);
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

        return {
          id: t.id,
          name: t.name,
          color: t.color,
          score,
          totalScore,
          correctCount,
          memberCount: members.length,
          members: members.map((m) => ({
            id: m.id,
            name: m.name,
            score: m.score,
            connected: m.connected
          }))
        };
      })
      .sort((a, b) => b.score - a.score || b.correctCount - a.correctCount || a.name.localeCompare(b.name));

    teams.forEach((t, idx) => {
      t.rank = idx + 1;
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

    for (const player of room.players.values()) {
      const ans = player.answers[question.id];
      if (!ans) continue;
      answeredCount += 1;
      if (ans.isCorrect) correctCount += 1;

      if (question.type === 'single' && typeof ans.value === 'number' && optionCounts[ans.value] !== undefined) {
        optionCounts[ans.value] += 1;
      } else if (question.type === 'multiple' && Array.isArray(ans.value)) {
        ans.value.forEach((idx) => {
          if (optionCounts[idx] !== undefined) optionCounts[idx] += 1;
        });
      }

      const team = player.teamId ? room.teams.get(player.teamId) : null;
      responses.push({
        playerId: player.id,
        playerName: player.name,
        teamName: team ? team.name : null,
        teamColor: team ? team.color : null,
        value: ans.value,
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
        options: question.options,
        timeLimit: question.timeLimit,
        points: question.points,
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
          ...(revealCorrect
            ? {
                isCorrect: ans.isCorrect,
                pointsEarned: ans.pointsEarned,
                basePoints: ans.basePoints ?? (ans.isCorrect ? question.points : 0),
                speedPoints: ans.speedPoints ?? 0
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
        options: question.options,
        timeLimit: question.timeLimit,
        points: question.points,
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
