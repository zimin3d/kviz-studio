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
  const gm = new GameManager(io);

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
  const gm = new GameManager(io);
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
