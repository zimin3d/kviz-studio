import test from 'node:test';
import assert from 'node:assert/strict';
import { GameManager } from './gameManager.js';

function createMockIo() {
  const emitted = [];
  return {
    emitted,
    to(target) {
      return {
        emit(event, payload) {
          emitted.push({ target, event, payload });
        }
      };
    }
  };
}

const SAMPLE_QUIZ = {
  id: 'quiz-test-1',
  title: 'Тестовый квиз',
  questions: [
    {
      id: 'q1',
      type: 'single',
      text: 'Столица Франции?',
      options: ['Берлин', 'Париж', 'Рим'],
      correct: [1],
      explanation: 'Париж.',
      timeLimit: 45,
      points: 100
    },
    {
      id: 'q2',
      type: 'text',
      text: 'Столица Австралии?',
      options: [],
      correct: ['Канберра', 'Canberra'],
      explanation: 'Канберра.',
      timeLimit: 60,
      points: 150
    }
  ]
};

test('GameManager: team scoring, anti-spoiler during QUESTION, secretToken guard, and batch override', () => {
  const io = createMockIo();
  const gm = new GameManager(io, { persist: false });

  const room = gm.createRoom(SAMPLE_QUIZ, {
    mode: 'team',
    teamScoring: 'average',
    speedBonus: true,
    theme: 'newyear'
  });

  assert.equal(room.settings.theme, 'newyear');

  const { player: p1 } = gm.joinPlayer(room.code, {
    name: 'Алиса',
    newTeamName: 'Совы',
    socketId: 'sock-1'
  });
  const { player: p2 } = gm.joinPlayer(room.code, {
    name: 'Борис',
    newTeamName: 'совы', // case-insensitive reuse of existing team
    socketId: 'sock-2'
  });

  assert.equal(p1.teamId, p2.teamId);

  // Hijack attempt without secretToken must fail
  assert.throws(() => {
    gm.joinPlayer(room.code, {
      playerId: p1.id,
      secretToken: 'wrong-token',
      name: 'Хакер',
      socketId: 'sock-evil'
    });
  }, /Недействительный токен/);

  // Legitimate reconnect with valid secretToken succeeds
  const reconnected = gm.joinPlayer(room.code, {
    playerId: p1.id,
    secretToken: p1.secretToken,
    name: 'Алиса',
    socketId: 'sock-1b'
  });
  assert.equal(reconnected.player.id, p1.id);

  // Start Question 1
  gm.startGame(room.code);
  assert.equal(room.phase, 'QUESTION');

  // Screen state must NEVER expose correct answers during QUESTION
  const screenDuringQ = gm.buildScreenState(room);
  assert.equal(screenDuringQ.question.correct, undefined);

  // Alice answers right, Boris answers wrong
  gm.submitAnswer(room.code, p1.id, 1);
  gm.submitAnswer(room.code, p2.id, 0);

  // Anti-spoiler: Alice's visible score during QUESTION must still be 0
  const aliceDuringQ = gm.buildPlayerState(room, p1.id);
  assert.equal(aliceDuringQ.me.score, 0);
  assert.equal(aliceDuringQ.myAnswer.isCorrect, undefined);

  // Reveal answer
  gm.enterReview(room.code);
  const aliceReview = gm.buildPlayerState(room, p1.id);
  assert.equal(aliceReview.myAnswer.isCorrect, true);
  assert.ok(aliceReview.me.score >= 100 && aliceReview.me.score <= 150);
  assert.equal(aliceReview.myAnswer.basePoints, 100);
  assert.equal(
    aliceReview.myAnswer.pointsEarned,
    aliceReview.myAnswer.basePoints + aliceReview.myAnswer.speedPoints
  );

  // Team average score = round((aliceScore + 0) / 2)
  assert.equal(aliceReview.myTeam.score, Math.round(aliceReview.me.score / 2));

  // Question 2: Text question with typos -> batch manual override
  gm.nextQuestion(room.code);
  gm.submitAnswer(room.code, p1.id, 'Канбера'); // typo
  gm.submitAnswer(room.code, p2.id, 'Канбера'); // same typo
  gm.enterReview(room.code);

  assert.equal(gm.buildPlayerState(room, p1.id).myAnswer.isCorrect, false);

  // Host approves both typos at once
  gm.setBatchManualOverride(room.code, 'q2', [p1.id, p2.id], true);
  assert.equal(gm.buildPlayerState(room, p1.id).myAnswer.isCorrect, true);
  assert.equal(gm.buildPlayerState(room, p2.id).myAnswer.isCorrect, true);

  gm.clearTimer(room);
});

test('GameManager: leavePlayer removes player cleanly in LOBBY', () => {
  const io = createMockIo();
  const gm = new GameManager(io, { persist: false });
  const room = gm.createRoom(SAMPLE_QUIZ, { mode: 'team' });

  const { player } = gm.joinPlayer(room.code, {
    name: 'Дмитрий',
    newTeamName: 'Лисы',
    socketId: 'sock-d'
  });
  assert.equal(room.players.size, 1);
  assert.equal(room.teams.size, 1);

  gm.leavePlayer(room.code, player.id);
  assert.equal(room.players.size, 0);
  assert.equal(room.teams.size, 0);
});

test('GameManager v2: boolean, order, multiplier x2, streakBonus, wager, extendTimer, rankDelta, reactions & persistence', () => {
  const io = createMockIo();
  const gm = new GameManager(io, { persist: true });

  const quiz = {
    id: 'quiz-v2-test',
    title: 'v2 тест',
    questions: [
      {
        id: 'qb',
        type: 'boolean',
        text: 'Земля круглая?',
        options: ['Правда', 'Ложь'],
        correct: [0],
        timeLimit: 30,
        points: 100,
        multiplier: 1
      },
      {
        id: 'qo',
        type: 'order',
        text: 'Расставьте числа по возрастанию',
        options: ['1', '2', '3'],
        correct: [0, 1, 2],
        timeLimit: 45,
        points: 100,
        multiplier: 2
      },
      {
        id: 'qw',
        type: 'single',
        text: 'Финал ва-банк!',
        options: ['A', 'B'],
        correct: [1],
        timeLimit: 30,
        points: 100,
        isWager: true
      }
    ]
  };

  const room = gm.createRoom(quiz, { mode: 'solo', streakBonus: true });
  const { player: a } = gm.joinPlayer(room.code, { name: 'Аня', socketId: 'sa' });
  const { player: b } = gm.joinPlayer(room.code, { name: 'Боря', socketId: 'sb' });

  // Q1: boolean
  gm.startGame(room.code);
  const initialLimit = room.timeLimitMs;
  gm.extendTimer(room.code, 15);
  assert.equal(room.timeLimitMs, initialLimit + 15000);

  gm.submitAnswer(room.code, a.id, 0); // correct: +100
  gm.submitAnswer(room.code, b.id, 1); // wrong: 0
  gm.enterReview(room.code);

  const statsQ1 = gm.buildScreenState(room).stats;
  assert.equal(statsQ1.fastestCorrect.playerId, a.id);

  // Q2: order + x2 + streakBonus
  gm.nextQuestion(room.code);
  const screenQ2 = gm.buildScreenState(room);
  assert.equal(screenQ2.question.initialOrder.length, 3);
  gm.submitAnswer(room.code, a.id, [0, 1, 2]); // base 200 + streak(1)->20 = 220 -> total 320
  gm.submitAnswer(room.code, b.id, [0, 2, 1]); // wrong -> total 0
  gm.enterReview(room.code);

  const aAfterQ2 = gm.buildPlayerState(room, a.id);
  assert.equal(aAfterQ2.me.score, 320);
  assert.equal(aAfterQ2.me.streak, 2);

  // Q3: wager (all-in!)
  gm.nextQuestion(room.code);
  gm.submitAnswer(room.code, a.id, 0, 200); // wrong: -200 -> 120
  gm.submitAnswer(room.code, b.id, 1, 100); // right: +100 -> 100
  gm.enterReview(room.code);

  const board = gm.buildLeaderboard(room);
  assert.equal(board.players.find((p) => p.id === a.id).score, 120);
  assert.equal(board.players.find((p) => p.id === b.id).score, 100);

  // Reactions
  assert.equal(gm.sendReaction(room.code, a.id, '🔥'), true);
  assert.equal(gm.sendReaction(room.code, a.id, '🔥'), false); // cooldown
  assert.equal(gm.sendReaction(room.code, a.id, 'invalid'), false);

  // SQLite persistence restore check
  const gm2 = new GameManager(createMockIo(), { persist: true });
  const restored = gm2.getRoom(room.code);
  assert.ok(restored);
  assert.equal(restored.players.size, 2);
  assert.equal(restored.quiz.id, 'quiz-v2-test');

  // Cleanup test room from SQLite
  gm.deleteRoom(room.code);
  gm2.clearTimer(restored);
});
