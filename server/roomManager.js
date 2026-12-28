// Authoritative game logic: rooms, settings, phases, timers, scoring, permissions.
const crypto = require('crypto');
const BANK = require('./words');
const { key, check } = require('./validate');

const rooms = new Map();
const GRACE_MS = Number(process.env.GRACE_MS) || 60000;
const HOST_GRACE_MS = Math.min(15000, GRACE_MS);
const NAMES = Object.keys(BANK);
const DEFAULTS = {
  name: 'Bluffly room', public: false, password: '', accent: 'blue',
  mode: 'classic', rounds: 7, time: 22, difficulty: 'standard', limit: 12,
  unique: 10, duplicate: 5, speed: true, streaks: true,
  categories: NAMES.filter((n) => !BANK[n].desi), custom: [],
};
const NUMBERS = { rounds: [1, 15], time: [8, 45], limit: [2, 16], unique: [5, 30], duplicate: [0, 30] };
const ENUMS = { mode: ['classic', 'blitz', 'desi', 'mixed'], difficulty: ['chill', 'standard', 'strict'], accent: ['blue', 'silver', 'violet', 'mint'] };

const text = (v, max) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };

function clean(current, patch) {
  const s = { ...current };
  for (const [k, v] of Object.entries(patch || {})) {
    if (NUMBERS[k] && Number.isFinite(v)) s[k] = Math.round(Math.min(NUMBERS[k][1], Math.max(NUMBERS[k][0], v)));
    else if (ENUMS[k] && ENUMS[k].includes(v)) s[k] = v;
    else if (['public', 'speed', 'streaks'].includes(k)) s[k] = !!v;
    else if (k === 'name') s.name = text(v, 30) || DEFAULTS.name;
    else if (k === 'password') s.password = text(v, 24);
    else if (k === 'categories' && Array.isArray(v)) s.categories = NAMES.filter((c) => v.includes(c));
    // Custom category lines look like "Name: word, word, word"
    else if (k === 'custom' && Array.isArray(v)) s.custom = v.map((l) => text(l, 600)).filter((l) => text(l.split(':')[0], 30)).slice(0, 10);
  }
  s.duplicate = Math.min(s.duplicate, s.unique);
  return s;
}

const online = (room) => [...room.players.values()].filter((p) => p.online);

// Categories in play for the chosen mode, as { name: words }
function pool(s) {
  const custom = Object.fromEntries(s.custom.map((line) => {
    const [name, ...rest] = line.split(':');
    return [text(name, 30), rest.join(':').split(',').map((w) => w.split('|').map((f) => text(f, 40)).filter(Boolean)).filter((w) => w.length)];
  }));
  const names = s.mode === 'desi' ? NAMES.filter((n) => BANK[n].desi) : s.mode === 'mixed' ? NAMES : s.categories;
  return { ...Object.fromEntries(names.map((n) => [n, BANK[n].words])), ...custom };
}

function view(room, me) {
  const { password, ...settings } = room.settings;
  const open = ['review', 'board', 'over'].includes(room.phase);
  return {
    code: room.code, phase: room.phase, round: room.round,
    paused: room.paused != null,
    msLeft: room.paused != null ? room.paused : Math.max(0, room.endsAt - Date.now()),
    duration: room.duration,
    settings: { ...settings, hasPassword: !!password },
    categories: NAMES.filter((n) => !BANK[n].desi), allCategories: NAMES.length,
    you: me.id, host: room.host,
    players: [...room.players.values()].map((p) => ({ id: p.id, name: p.name, avatar: p.avatar, score: p.score, streak: p.streak, online: p.online, ready: room.phase === 'answer' && !!room.answers[p.id] })),
    category: room.category, letter: room.letter,
    // Answers stay on the server until everyone's time is up
    mine: room.answers[me.id]?.text ?? null,
    results: open ? room.results.map((r) => ({ ...r, votes: undefined, myVote: r.votes?.[me.id] ?? null })) : null,
  };
}

function broadcast(io, room) {
  for (const p of room.players.values()) if (p.online) io.to(p.socket).emit('state', view(room, p));
}
const toast = (io, room, message, type = 'info') => io.to(room.code).emit('toast', { message, type });

function phase(io, room, name, secs, next) {
  clearTimeout(room.timer);
  Object.assign(room, { phase: name, paused: null, duration: secs * 1000, endsAt: Date.now() + secs * 1000, next });
  if (next) room.timer = setTimeout(next, secs * 1000);
  broadcast(io, room);
}

function startRound(io, room) {
  const s = room.settings;
  if (room.round >= s.rounds) return finish(io, room);
  room.round += 1;
  const categories = pool(s);
  const names = Object.keys(categories);
  let fresh = names.filter((n) => !room.used.has(n));
  if (!fresh.length) { room.used.clear(); fresh = names; }
  const category = fresh[crypto.randomInt(fresh.length)];
  room.used.add(category);
  // Only deal letters that have enough known answers for this category
  const counts = {};
  for (const forms of categories[category]) {
    const c = forms[0][0].toUpperCase();
    if (/[A-Z]/.test(c)) counts[c] = (counts[c] || 0) + 1;
  }
  const minimum = { chill: 5, standard: 3, strict: 1 }[s.difficulty];
  let letters = Object.keys(counts).filter((c) => counts[c] >= minimum);
  if (!letters.length) letters = Object.keys(counts);
  if (!letters.length) letters = [...'ABCDGKMPRST'];
  if (letters.length > 1) letters = letters.filter((c) => c !== room.letter);
  Object.assign(room, { category, words: categories[category], letter: letters[crypto.randomInt(letters.length)], answers: {}, results: [] });
  phase(io, room, 'intro', s.mode === 'blitz' ? 2 : 3.5, () => {
    const secs = s.mode === 'blitz' ? Math.max(8, Math.round(s.time * 0.55)) : s.time;
    phase(io, room, 'answer', secs, () => review(io, room));
  });
}

// Reveal every answer at once. Unlisted ones may be put to the room.
function review(io, room) {
  const { difficulty } = room.settings;
  room.results = [...room.players.values()].map((p) => {
    const a = room.answers[p.id];
    const found = check(a?.text || '', room.letter, room.words);
    let status = found.status;
    if (status === 'unlisted') status = difficulty === 'chill' ? 'valid' : difficulty === 'strict' ? 'rejected' : online(room).some((o) => o.id !== p.id) ? 'vote' : 'valid';
    return { player: p.id, name: p.name, avatar: p.avatar, answer: a?.text || '', id: found.id, status, left: a?.left || 0, votes: {} };
  });
  const voting = room.results.some((r) => r.status === 'vote');
  phase(io, room, 'review', voting ? 14 : 6, () => score(io, room));
}

function score(io, room) {
  const s = room.settings;
  for (const r of room.results) {
    if (r.status !== 'vote') continue;
    const votes = Object.values(r.votes);
    // Benefit of the doubt: a tie, or nobody voting, accepts the answer
    r.status = votes.filter(Boolean).length >= votes.filter((v) => !v).length ? 'valid' : 'rejected';
  }
  const counts = {};
  for (const r of room.results) if (r.status === 'valid') counts[r.id] = (counts[r.id] || 0) + 1;
  for (const r of room.results) {
    const p = room.players.get(r.player);
    const valid = r.status === 'valid';
    const duplicate = valid && counts[r.id] > 1;
    const base = valid ? (duplicate ? s.duplicate : s.unique) : 0;
    const speed = valid && s.speed ? Math.round(3 * r.left) : 0;
    if (p) p.streak = valid ? p.streak + 1 : 0;
    const streak = valid && s.streaks && p && p.streak >= 3 ? 2 : 0;
    r.points = base + speed + streak;
    r.reason = valid ? [`${duplicate ? `Shared by ${counts[r.id]}` : 'Unique'} +${base}`, speed && `speed +${speed}`, streak && `streak +${streak}`].filter(Boolean).join(' · ')
      : { empty: 'No answer', letter: `Doesn’t start with ${room.letter}`, rejected: `Not accepted as ${room.category}` }[r.status];
    if (p) p.score += r.points;
  }
  room.results.sort((a, b) => b.points - a.points);
  phase(io, room, 'board', 8, () => startRound(io, room));
}

function finish(io, room) { phase(io, room, 'over', 0, null); }

function toLobby(io, room) {
  for (const p of room.players.values()) Object.assign(p, { score: 0, streak: 0 });
  Object.assign(room, { round: 0, category: null, letter: null, answers: {}, results: [] });
  phase(io, room, 'lobby', 0, null);
}

// Move on early once every connected player has acted
function checkDone(io, room) {
  if (room.paused != null) return;
  if (room.phase === 'answer' && online(room).every((p) => room.answers[p.id])) review(io, room);
  else if (room.phase === 'review' && room.results.some((r) => r.status === 'vote')
    && room.results.every((r) => r.status !== 'vote' || online(room).every((p) => p.id === r.player || p.id in r.votes))) score(io, room);
}

function passHost(io, room) {
  const next = online(room).find((p) => p.id !== room.host);
  if (!next) return;
  room.host = next.id;
  toast(io, room, `${next.name} is now the host.`);
}

function removePlayer(io, room, id) {
  const p = room.players.get(id);
  if (!p) return;
  clearTimeout(p.drop);
  if (room.host === id) passHost(io, room);
  room.players.delete(id);
  delete room.answers[id];
  if (!room.players.size) { clearTimeout(room.timer); clearTimeout(room.hostTimer); rooms.delete(room.code); return; }
  checkDone(io, room);
  broadcast(io, room);
}

function registerHandlers(io, socket) {
  const context = () => {
    const room = rooms.get(socket.data.code);
    const me = room && room.players.get(socket.data.id);
    return me && me.socket === socket.id ? { room, me } : {};
  };
  // Every event answers { success } so the client can show the reason for a refusal
  const on = (event, handler) => socket.on(event, (payload, reply) => {
    let error;
    try { error = handler(payload || {}); } catch (e) { console.error(e); error = 'Something went wrong.'; }
    if (typeof reply === 'function') reply(typeof error === 'string' ? { success: false, error } : { success: true, ...error });
  });
  const inRoom = (event, handler) => on(event, (d) => { const c = context(); return c.room ? handler(d, c.room, c.me) : 'You are not in a room.'; });

  function enter(room, d) {
    const token = text(d.token, 64);
    if (token.length < 16) return 'Missing player token. Reload the page.';
    let p = [...room.players.values()].find((x) => x.token === token);
    if (!p) {
      if (room.banned.has(token)) return 'The host removed you from this room.';
      if (room.settings.password && d.password !== room.settings.password) return 'That room needs the correct password.';
      if (room.players.size >= room.settings.limit) return 'That room is full.';
      p = { id: crypto.randomBytes(6).toString('hex'), token, name: text(d.name, 16) || 'Player', avatar: [...text(d.avatar, 8)].slice(0, 2).join('') || '🦊', score: 0, streak: 0 };
      room.players.set(p.id, p);
      if (!room.host) room.host = p.id;
    }
    clearTimeout(p.drop);
    if (p.id === room.host) clearTimeout(room.hostTimer);
    Object.assign(p, { socket: socket.id, online: true });
    Object.assign(socket.data, { code: room.code, id: p.id });
    socket.join(room.code);
    broadcast(io, room);
    return { code: room.code };
  }

  on('createRoom', (d) => {
    if (context().room) return 'You are already in a room.';
    let code;
    do code = Array.from({ length: 5 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[crypto.randomInt(32)]).join(''); while (rooms.has(code));
    const room = { code, players: new Map(), banned: new Set(), used: new Set(), host: null, phase: 'lobby', paused: null, endsAt: 0, duration: 0, round: 0, answers: {}, results: [], settings: clean(DEFAULTS, { name: `${text(d.name, 16) || 'Player'}’s room` }) };
    rooms.set(code, room);
    const result = enter(room, d);
    if (typeof result === 'string') rooms.delete(code);
    return result;
  });
  on('joinRoom', (d) => {
    if (context().room) return 'You are already in a room.';
    const room = rooms.get(text(d.code, 8).toUpperCase());
    return room ? enter(room, d) : 'Room not found. Check the code.';
  });
  on('listRooms', () => ({ rooms: [...rooms.values()].filter((r) => r.settings.public).slice(0, 12).map((r) => ({ code: r.code, name: r.settings.name, players: r.players.size, limit: r.settings.limit, locked: !!r.settings.password, phase: r.phase })) }));

  inRoom('settings', (d, room, me) => {
    if (me.id !== room.host) return 'Only the host can change settings.';
    if (room.phase !== 'lobby') return 'Settings are locked during a game.';
    const next = clean(room.settings, d);
    if (!Object.keys(pool(next)).length) return 'Keep at least one category.';
    if (next.limit < room.players.size) return 'The limit cannot be below the current player count.';
    room.settings = next;
    broadcast(io, room);
  });

  inRoom('host', (d, room, me) => {
    if (me.id !== room.host) return 'Only the host can do that.';
    const playing = !['lobby', 'over'].includes(room.phase);
    const target = d.id !== me.id && room.players.get(d.id);
    if (d.action === 'start') {
      if (room.phase !== 'lobby') return 'The game has already started.';
      if (online(room).length < 2) return 'You need at least 2 players.';
      room.round = 0; room.used.clear(); startRound(io, room);
    } else if (d.action === 'pause' && playing && room.paused == null) {
      clearTimeout(room.timer);
      room.paused = Math.max(1, room.endsAt - Date.now());
      broadcast(io, room);
    } else if (d.action === 'resume' && room.paused != null) {
      room.endsAt = Date.now() + room.paused;
      room.timer = setTimeout(room.next, room.paused);
      room.paused = null;
      checkDone(io, room);
      broadcast(io, room);
    } else if (d.action === 'skip' && playing) {
      clearTimeout(room.timer);
      room.next();
    } else if (d.action === 'restart' && room.phase !== 'lobby') toLobby(io, room);
    else if (d.action === 'end' && playing) finish(io, room);
    else if (d.action === 'transfer' && target && target.online) { room.host = target.id; toast(io, room, `${target.name} is now the host.`); broadcast(io, room); }
    else if (d.action === 'kick' && target) {
      room.banned.add(target.token);
      io.to(target.socket).emit('kicked');
      io.in(target.socket).socketsLeave(room.code);
      removePlayer(io, room, target.id);
    } else return 'That action is not available right now.';
  });

  inRoom('submit', (d, room, me) => {
    if (room.phase !== 'answer' || room.paused != null) return 'Time is up.';
    if (room.answers[me.id]) return 'You already answered.';
    const answer = text(d.text, 40);
    if (!key(answer)) return 'Type an answer in English letters.';
    // Speed is measured from the server clock only
    room.answers[me.id] = { text: answer, left: Math.max(0, (room.endsAt - Date.now()) / room.duration) };
    broadcast(io, room);
    checkDone(io, room);
  });

  inRoom('vote', (d, room, me) => {
    if (room.phase !== 'review' || room.paused != null) return 'Voting is closed.';
    const r = room.results.find((x) => x.player === d.player);
    if (!r || r.status !== 'vote' || r.player === me.id) return 'You cannot vote on that answer.';
    if (me.id in r.votes) return 'You already voted.';
    r.votes[me.id] = !!d.ok;
    broadcast(io, room);
    checkDone(io, room);
  });

  inRoom('chat', (d, room, me) => {
    const message = text(d.text, 200);
    if (message) io.to(room.code).emit('chat', { name: me.name, avatar: me.avatar, text: message });
  });
  inRoom('leave', (d, room, me) => {
    socket.leave(room.code);
    socket.data.code = null;
    removePlayer(io, room, me.id);
  });

  socket.on('disconnect', () => {
    const { room, me } = context();
    if (!room) return;
    me.online = false;
    me.drop = setTimeout(() => removePlayer(io, room, me.id), GRACE_MS);
    if (room.host === me.id) room.hostTimer = setTimeout(() => { passHost(io, room); broadcast(io, room); }, HOST_GRACE_MS);
    checkDone(io, room);
    broadcast(io, room);
  });
}

module.exports = { registerHandlers, rooms };
