const { AVATARS } = require('../shared/avatars');
const { getRandomPrompt, FALLBACK_STATEMENTS, FALLBACK_LIE_INDEX } = require('./prompts');

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------
const MIN_PLAYERS = 2;
const MAX_PLAYERS = 12;
const CODE_LENGTH = 5;
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I ambiguity

const DEFAULT_ROUNDS = 8;
const ALLOWED_ROUNDS = [6, 8, 10];

const WRITE_TIME_MS = 120 * 1000;
const VOTE_TIME_MS = 30 * 1000;
const REVEAL_TIME_MS = 9 * 1000;

const CORRECT_BASE_POINTS = 100;
const CORRECT_TIME_BONUS_MAX = 50;
const FOOL_POINTS = 75;
const PERFECT_LIAR_BONUS = 100;

const NAME_MAX_LEN = 16;
const STATEMENT_MIN_LEN = 2;
const STATEMENT_MAX_LEN = 150;
const CHAT_MAX_LEN = 200;

// ---------------------------------------------------------------------------
// In-memory state — this IS the database.
// ---------------------------------------------------------------------------
const rooms = new Map(); // code -> room

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------
function sanitizeName(raw) {
  let name = typeof raw === 'string' ? raw.trim().slice(0, NAME_MAX_LEN) : '';
  // strip control/HTML-ish characters just in case; client renders via textContent anyway
  name = name.replace(/[<>]/g, '');
  if (!name) name = 'Player' + Math.floor(100 + Math.random() * 900);
  return name;
}

function sanitizeAvatar(raw) {
  if (typeof raw === 'string' && AVATARS.includes(raw)) return raw;
  return AVATARS[Math.floor(Math.random() * AVATARS.length)];
}

function sanitizeCode(raw) {
  return typeof raw === 'string' ? raw.trim().toUpperCase().slice(0, 8) : '';
}

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function generateRoomCode() {
  let code;
  do {
    code = '';
    for (let i = 0; i < CODE_LENGTH; i++) {
      code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
    }
  } while (rooms.has(code));
  return code;
}

function ok(callback, data) {
  if (typeof callback === 'function') callback(Object.assign({ success: true }, data || {}));
}
function fail(callback, error) {
  if (typeof callback === 'function') callback({ success: false, error });
}

function broadcastToast(io, code, type, message) {
  io.to(code).emit('toast', { type, message });
}

function clearPhaseTimer(room) {
  if (room.phaseTimer) {
    clearTimeout(room.phaseTimer);
    room.phaseTimer = null;
  }
}

function createRoomState(code) {
  return {
    code,
    players: new Map(), // id -> { id, name, avatar, score }
    hostId: null,
    state: 'lobby', // lobby | writing | voting | reveal | gameover
    round: 0,
    maxRounds: DEFAULT_ROUNDS,
    order: [], // shuffled player ids for subject rotation
    subjectIndex: -1,
    subjectId: null,
    prompt: null,
    statements: null, // [text, text, text]
    lieIndex: null,
    votes: {}, // playerId -> { index, votedAt }
    usedPrompts: new Set(),
    lastRoundResult: null,
    phaseEndsAt: null,
    phaseTimer: null,
    createdAt: Date.now(),
  };
}

// ---------------------------------------------------------------------------
// State broadcasting — tailored per-socket so the lie is never leaked early.
// ---------------------------------------------------------------------------
function buildPublicState(room, forId) {
  const players = [...room.players.values()].map((p) => ({
    id: p.id,
    name: p.name,
    avatar: p.avatar,
    score: p.score,
    isHost: p.id === room.hostId,
    isSubject: p.id === room.subjectId,
  }));

  const knowsLie = room.state === 'reveal' || room.state === 'gameover' || forId === room.subjectId;

  return {
    code: room.code,
    state: room.state,
    round: room.round,
    maxRounds: room.maxRounds,
    hostId: room.hostId,
    subjectId: room.subjectId,
    prompt: room.prompt,
    players,
    statements: room.statements,
    lieIndex: knowsLie ? room.lieIndex : null,
    votedPlayerIds: room.state === 'voting' ? Object.keys(room.votes) : [],
    hasVoted: Object.prototype.hasOwnProperty.call(room.votes, forId),
    roundResult: room.state === 'reveal' ? room.lastRoundResult : null,
    phaseEndsAt: room.phaseEndsAt,
    youId: forId,
    minPlayers: MIN_PLAYERS,
    maxPlayers: MAX_PLAYERS,
    allowedRounds: ALLOWED_ROUNDS,
  };
}

function broadcastState(io, room) {
  for (const id of room.players.keys()) {
    io.to(id).emit('roomState', buildPublicState(room, id));
  }
}

// ---------------------------------------------------------------------------
// Round flow
// ---------------------------------------------------------------------------
function beginRound(io, room) {
  clearPhaseTimer(room);

  let subjectId = null;
  const total = room.order.length;
  for (let attempts = 0; attempts < total; attempts++) {
    room.subjectIndex = (room.subjectIndex + 1) % total;
    const candidate = room.order[room.subjectIndex];
    if (room.players.has(candidate)) {
      subjectId = candidate;
      break;
    }
  }

  if (!subjectId) {
    endGame(io, room);
    return;
  }

  room.round += 1;
  room.subjectId = subjectId;
  room.prompt = getRandomPrompt(room.usedPrompts);
  room.statements = null;
  room.lieIndex = null;
  room.votes = {};
  room.lastRoundResult = null;
  room.state = 'writing';
  room.phaseEndsAt = Date.now() + WRITE_TIME_MS;

  const subjectPlayer = room.players.get(subjectId);
  broadcastToast(io, room.code, 'info', `Round ${room.round} of ${room.maxRounds}: ${subjectPlayer.name} is the Subject!`);
  broadcastState(io, room);

  room.phaseTimer = setTimeout(() => {
    if (room.state !== 'writing') return;
    room.statements = FALLBACK_STATEMENTS.slice();
    room.lieIndex = FALLBACK_LIE_INDEX;
    const p = room.players.get(subjectId);
    broadcastToast(io, room.code, 'warn', `${p ? p.name : 'The Subject'} ran out of time — auto-filled statements.`);
    startVoting(io, room);
  }, WRITE_TIME_MS);
}

function startVoting(io, room) {
  clearPhaseTimer(room);
  room.state = 'voting';
  room.votes = {};
  room.phaseEndsAt = Date.now() + VOTE_TIME_MS;
  broadcastState(io, room);
  room.phaseTimer = setTimeout(() => revealAnswer(io, room), VOTE_TIME_MS);
}

function checkAllVoted(io, room) {
  if (room.state !== 'voting') return;
  const eligible = [...room.players.keys()].filter((id) => id !== room.subjectId);
  const votedCount = Object.keys(room.votes).length;
  if (eligible.length > 0 && votedCount >= eligible.length) {
    revealAnswer(io, room);
  }
}

function revealAnswer(io, room) {
  if (room.state !== 'voting') return;
  clearPhaseTimer(room);

  const votingStartedAt = room.phaseEndsAt - VOTE_TIME_MS;
  const subjectId = room.subjectId;
  const lieIndex = room.lieIndex;
  const eligible = [...room.players.keys()].filter((id) => id !== subjectId);

  const pointsAwarded = {};
  const correctVoterIds = [];
  const voteBreakdown = {};

  eligible.forEach((id) => {
    const vote = room.votes[id];
    voteBreakdown[id] = vote ? vote.index : null;
    if (vote && vote.index === lieIndex) {
      correctVoterIds.push(id);
      const elapsed = Math.max(0, vote.votedAt - votingStartedAt);
      const remainingRatio = Math.max(0, Math.min(1, 1 - elapsed / VOTE_TIME_MS));
      const bonus = Math.round(remainingRatio * CORRECT_TIME_BONUS_MAX);
      const points = CORRECT_BASE_POINTS + bonus;
      pointsAwarded[id] = points;
      const player = room.players.get(id);
      if (player) player.score += points;
    } else {
      pointsAwarded[id] = 0;
    }
  });

  const fooledCount = eligible.length - correctVoterIds.length;
  let subjectPoints = fooledCount * FOOL_POINTS;
  let perfectLiar = false;
  if (eligible.length > 0 && fooledCount === eligible.length) {
    subjectPoints += PERFECT_LIAR_BONUS;
    perfectLiar = true;
  }
  const subjectPlayer = room.players.get(subjectId);
  if (subjectPlayer) subjectPlayer.score += subjectPoints;
  pointsAwarded[subjectId] = subjectPoints;

  room.lastRoundResult = {
    subjectId,
    prompt: room.prompt,
    statements: room.statements,
    lieIndex,
    voteBreakdown,
    pointsAwarded,
    correctVoterIds,
    perfectLiar,
    eligibleCount: eligible.length,
  };

  room.state = 'reveal';
  room.phaseEndsAt = Date.now() + REVEAL_TIME_MS;
  broadcastState(io, room);

  room.phaseTimer = setTimeout(() => nextRoundOrEnd(io, room), REVEAL_TIME_MS);
}

function nextRoundOrEnd(io, room) {
  if (room.round >= room.maxRounds) {
    endGame(io, room);
  } else {
    beginRound(io, room);
  }
}

function endGame(io, room) {
  clearPhaseTimer(room);
  room.state = 'gameover';
  room.subjectId = null;
  room.prompt = null;
  room.statements = null;
  room.phaseEndsAt = null;
  broadcastToast(io, room.code, 'success', 'Game over! Check the final leaderboard.');
  broadcastState(io, room);
}

// ---------------------------------------------------------------------------
// Player removal (shared by explicit leave + disconnect)
// ---------------------------------------------------------------------------
function removePlayer(io, socket) {
  const code = socket.data.roomCode;
  if (!code) return;
  const room = rooms.get(code);
  socket.data.roomCode = null;
  socket.leave(code);
  if (!room) return;

  const player = room.players.get(socket.id);
  if (!player) return;

  const wasHost = room.hostId === socket.id;
  const wasSubject = room.subjectId === socket.id;
  room.players.delete(socket.id);

  if (room.players.size === 0) {
    clearPhaseTimer(room);
    rooms.delete(room.code);
    return;
  }

  if (wasHost) {
    const next = [...room.players.values()][0];
    room.hostId = next.id;
    broadcastToast(io, room.code, 'info', `${next.name} is now the host.`);
  }

  broadcastToast(io, room.code, 'warn', `${player.name} left the room.`);

  if (room.state === 'writing' && wasSubject) {
    broadcastToast(io, room.code, 'warn', 'The Subject left — moving to the next round.');
    nextRoundOrEnd(io, room);
    return; // nextRoundOrEnd already broadcasts state
  }

  if (room.state === 'voting') {
    if (wasSubject) {
      // Extremely unlikely (subject can't vote so shouldn't be mid-voting-only,
      // but guard anyway) — just push to reveal with whatever votes exist.
      revealAnswer(io, room);
      return;
    }
    checkAllVoted(io, room); // may trigger reveal if everyone remaining has voted
    if (room.state === 'voting') broadcastState(io, room);
    return;
  }

  broadcastState(io, room);
}

// ---------------------------------------------------------------------------
// Socket event registration
// ---------------------------------------------------------------------------
function registerHandlers(io, socket) {
  socket.data.roomCode = null;

  socket.on('createRoom', (payload, callback) => {
    if (socket.data.roomCode) return fail(callback, 'You are already in a room.');
    const name = sanitizeName(payload && payload.name);
    const avatar = sanitizeAvatar(payload && payload.avatar);

    const code = generateRoomCode();
    const room = createRoomState(code);
    const player = { id: socket.id, name, avatar, score: 0 };
    room.players.set(socket.id, player);
    room.hostId = socket.id;
    rooms.set(code, room);

    socket.join(code);
    socket.data.roomCode = code;

    ok(callback, { code, playerId: socket.id });
    broadcastState(io, room);
  });

  socket.on('joinRoom', (payload, callback) => {
    if (socket.data.roomCode) return fail(callback, 'You are already in a room.');
    const code = sanitizeCode(payload && payload.code);
    const room = rooms.get(code);
    if (!room) return fail(callback, 'Room not found. Check the code and try again.');
    if (room.state !== 'lobby') return fail(callback, 'That game has already started.');
    if (room.players.size >= MAX_PLAYERS) return fail(callback, `Room is full (${MAX_PLAYERS}/${MAX_PLAYERS}).`);

    const name = sanitizeName(payload && payload.name);
    const avatar = sanitizeAvatar(payload && payload.avatar);
    const player = { id: socket.id, name, avatar, score: 0 };
    room.players.set(socket.id, player);

    socket.join(code);
    socket.data.roomCode = code;

    ok(callback, { code, playerId: socket.id });
    broadcastToast(io, code, 'info', `${name} joined the room.`);
    broadcastState(io, room);
  });

  socket.on('setRounds', (payload, callback) => {
    const room = rooms.get(socket.data.roomCode);
    if (!room) return fail(callback, 'You are not in a room.');
    if (socket.id !== room.hostId) return fail(callback, 'Only the host can change this.');
    if (room.state !== 'lobby') return fail(callback, 'Cannot change settings mid-game.');
    const rounds = Number(payload && payload.rounds);
    if (!ALLOWED_ROUNDS.includes(rounds)) return fail(callback, 'Invalid round count.');
    room.maxRounds = rounds;
    ok(callback);
    broadcastState(io, room);
  });

  socket.on('startGame', (payload, callback) => {
    const room = rooms.get(socket.data.roomCode);
    if (!room) return fail(callback, 'You are not in a room.');
    if (socket.id !== room.hostId) return fail(callback, 'Only the host can start the game.');
    if (room.state !== 'lobby') return fail(callback, 'The game has already started.');
    if (room.players.size < MIN_PLAYERS) return fail(callback, `Need at least ${MIN_PLAYERS} players to start.`);

    room.order = shuffle([...room.players.keys()]);
    room.subjectIndex = -1;
    room.round = 0;
    room.usedPrompts = new Set();
    [...room.players.values()].forEach((p) => (p.score = 0));

    ok(callback);
    broadcastToast(io, room.code, 'success', 'The game is starting!');
    beginRound(io, room);
  });

  socket.on('submitStatements', (payload, callback) => {
    const room = rooms.get(socket.data.roomCode);
    if (!room) return fail(callback, 'You are not in a room.');
    if (room.state !== 'writing') return fail(callback, 'It is not time to write statements.');
    if (socket.id !== room.subjectId) return fail(callback, 'You are not the Subject this round.');

    const raw = payload && Array.isArray(payload.statements) ? payload.statements : [];
    if (raw.length !== 3) return fail(callback, 'Submit exactly 3 statements.');
    const statements = raw.map((s) => (typeof s === 'string' ? s.trim().slice(0, STATEMENT_MAX_LEN) : ''));
    if (statements.some((s) => s.length < STATEMENT_MIN_LEN)) {
      return fail(callback, `Each statement needs at least ${STATEMENT_MIN_LEN} characters.`);
    }
    const lieIndex = Number(payload && payload.lieIndex);
    if (![0, 1, 2].includes(lieIndex)) return fail(callback, 'Pick which statement is the lie.');

    clearPhaseTimer(room);
    room.statements = statements;
    room.lieIndex = lieIndex;
    ok(callback);
    startVoting(io, room);
  });

  socket.on('submitVote', (payload, callback) => {
    const room = rooms.get(socket.data.roomCode);
    if (!room) return fail(callback, 'You are not in a room.');
    if (room.state !== 'voting') return fail(callback, 'Voting is not open right now.');
    if (socket.id === room.subjectId) return fail(callback, 'The Subject cannot vote.');
    if (!room.players.has(socket.id)) return fail(callback, 'You are not in this room.');
    if (Object.prototype.hasOwnProperty.call(room.votes, socket.id)) return fail(callback, 'You already voted.');

    const index = Number(payload && payload.index);
    if (![0, 1, 2].includes(index)) return fail(callback, 'Invalid vote.');

    room.votes[socket.id] = { index, votedAt: Date.now() };
    ok(callback);
    broadcastState(io, room);
    checkAllVoted(io, room);
  });

  socket.on('chatMessage', (payload) => {
    const room = rooms.get(socket.data.roomCode);
    if (!room) return;
    const player = room.players.get(socket.id);
    if (!player) return;
    const text = typeof payload === 'object' && payload ? String(payload.text || '') : '';
    const trimmed = text.trim().slice(0, CHAT_MAX_LEN);
    if (!trimmed) return;
    io.to(room.code).emit('chatMessage', {
      id: socket.id,
      name: player.name,
      avatar: player.avatar,
      text: trimmed,
      ts: Date.now(),
    });
  });

  socket.on('playAgain', (payload, callback) => {
    const room = rooms.get(socket.data.roomCode);
    if (!room) return fail(callback, 'You are not in a room.');
    if (socket.id !== room.hostId) return fail(callback, 'Only the host can restart the game.');
    if (room.state !== 'gameover') return fail(callback, 'The game is not over yet.');

    clearPhaseTimer(room);
    room.state = 'lobby';
    room.round = 0;
    room.order = [];
    room.subjectIndex = -1;
    room.subjectId = null;
    room.prompt = null;
    room.statements = null;
    room.lieIndex = null;
    room.votes = {};
    room.lastRoundResult = null;
    room.phaseEndsAt = null;
    room.usedPrompts = new Set();
    [...room.players.values()].forEach((p) => (p.score = 0));

    ok(callback);
    broadcastToast(io, room.code, 'info', 'Back to the lobby — waiting for the host to start a new game.');
    broadcastState(io, room);
  });

  socket.on('leaveRoom', (payload, callback) => {
    removePlayer(io, socket);
    ok(callback);
  });

  socket.on('disconnect', () => {
    removePlayer(io, socket);
  });
}

module.exports = {
  registerHandlers,
  rooms,
  MIN_PLAYERS,
  MAX_PLAYERS,
  DEFAULT_ROUNDS,
  ALLOWED_ROUNDS,
};
