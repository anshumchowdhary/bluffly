// End to end: starts the real server and plays it through real sockets.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { spawn } = require('child_process');
const { io } = require('socket.io-client');
const bank = require('../server/words');

const PORT = 4100 + (process.pid % 500);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let server;
const open = [];

test.before(async () => {
  server = spawn('node', [path.join(__dirname, '..', 'server', 'index.js')], { env: { ...process.env, PORT, TIME_SCALE: '0.1', GRACE_MS: '600' }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((r) => server.stdout.once('data', r));
});
test.after(() => { open.forEach((c) => c.socket.disconnect()); server.kill(); });

function client(name, token = `token-${name}-${Math.random().toString(36).slice(2)}`.padEnd(24, 'x')) {
  const socket = io(`http://localhost:${PORT}`, { transports: ['websocket'], forceNew: true });
  const c = { socket, token, name, state: null };
  socket.on('state', (s) => { c.state = s; });
  c.send = (event, data = {}) => new Promise((resolve, reject) => socket.timeout(1500).emit(event, data, (error, reply) => (error ? reject(new Error(`no reply to ${event}`)) : resolve(reply))));
  c.host = (action, id) => c.send('host', { action, id });
  c.until = async (ok, label, ms = 8000) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(15)) if (c.state && ok(c.state)) return c.state;
    throw new Error(`${name} timed out: ${label}`);
  };
  c.phase = (p) => c.until((s) => s.phase === p, p);
  open.push(c);
  return c;
}
async function room(names, settings = {}) {
  const players = names.map((n) => client(n));
  const { code } = await players[0].send('createRoom', { name: names[0], token: players[0].token });
  for (const p of players.slice(1)) assert.ok((await p.send('joinRoom', { code, name: p.name, token: p.token })).success);
  await players[0].send('settings', { categories: ['Animals'], ...settings });
  await Promise.all(players.map((p) => p.until((s) => s.players.length === names.length, 'all joined')));
  return { code, players };
}
const known = (s) => bank.Animals.words.find((f) => f[0][0].toUpperCase() === s.letter)[0];
const score = (s, name) => s.players.find((p) => p.name === name).score;

test('state is shared, answers stay hidden, simultaneous submissions score correctly, rematch resets', async () => {
  const { players: [a, b, c] } = await room(['Asha', 'Ben', 'Cal'], { rounds: 1 });
  await a.host('start');
  await Promise.all([a, b, c].map((p) => p.phase('answer')));
  assert.strictEqual(new Set([a, b, c].map((p) => p.state.category + p.state.letter)).size, 1);
  const word = known(a.state);
  const replies = await Promise.all([a.send('submit', { text: word }), a.send('submit', { text: word }), b.send('submit', { text: word })]);
  assert.strictEqual(replies.filter((r) => r.success).length, 2, 'a double submit is refused');
  await b.until((s) => s.players.filter((p) => p.ready).length === 2, 'ready flags');
  assert.strictEqual(c.state.results, null);
  assert.ok(!JSON.stringify(c.state).includes(word), 'answer leaked early');
  await c.send('submit', { text: `${c.state.letter}qxzzy`, points: 999 });
  const review = await a.phase('review');
  const by = Object.fromEntries(review.results.map((r) => [r.name, r]));
  assert.match(by.Asha.reason, /Shared by 2 \+5/);
  assert.strictEqual(by.Cal.points, 0, 'standard mode rejects unlisted');
  assert.ok(by.Asha.points >= 5 && by.Asha.points <= 8);
  await a.phase('over');
  assert.strictEqual(score(a.state, 'Cal'), 0);
  assert.strictEqual((await b.host('restart')).success, false);
  await a.host('restart');
  const lobby = await b.phase('lobby');
  assert.ok(lobby.players.every((p) => p.score === 0 && p.streak === 0));
});

test('the answer timer ends the round and late answers are refused', async () => {
  const { players: [a, b] } = await room(['A', 'B']);
  await a.host('start');
  await a.phase('answer');
  const review = await a.phase('review');
  assert.ok(review.results.every((r) => r.points === 0 && r.reason === 'No answer'));
  assert.strictEqual((await b.send('submit', { text: 'x' })).success, false);
  await a.host('end');
});

test('host powers are limited and scoring cannot be changed', async () => {
  const { players: [a, b, c] } = await room(['H', 'P', 'Q'], { unique: 30, speed: false, custom: ['Animals: zzz', 'Gang: Riya'] });
  await a.until((s) => s.settings.custom.length === 1, 'custom');
  assert.deepStrictEqual(a.state.settings.custom, ['Gang: Riya']);
  assert.strictEqual(a.state.settings.unique, undefined);
  assert.strictEqual(a.state.settings.speed, undefined);
  assert.strictEqual((await b.send('settings', { rounds: 3 })).success, false);
  assert.strictEqual((await b.host('start')).success, false);
  await a.host('start');
  await a.phase('answer');
  for (const action of ['pause', 'resume', 'skip', 'restart']) assert.strictEqual((await a.host(action)).success, false, action);
  assert.strictEqual((await a.send('settings', { rounds: 9 })).success, false);
  await assert.rejects(a.send('vote', { ok: true }), /no reply/, 'there is no voting event');
  assert.ok((await a.host('transfer', b.state.you)).success);
  await b.until((s) => s.host === s.you, 'transfer');
  assert.strictEqual((await a.host('end')).success, false);
  assert.ok((await b.host('kick', c.state.you)).success);
  await b.until((s) => s.players.length === 2, 'kick');
  assert.ok((await b.host('end')).success);
  await a.phase('over');
});

test('reconnecting keeps seat, score and submitted answer; an expired seat is removed', async () => {
  const { code, players: [a, b] } = await room(['R1', 'R2'], { rounds: 2 });
  await a.host('start');
  await b.phase('answer');
  const word = known(b.state);
  await b.send('submit', { text: word });
  b.socket.disconnect();
  await a.until((s) => s.players.some((p) => !p.online), 'offline');
  const back = client('R2', b.token);
  assert.ok((await back.send('joinRoom', { code, token: back.token })).success);
  await back.until((s) => s.mine === word, 'answer kept');
  await a.send('submit', { text: word });
  await back.phase('board');
  const before = score(back.state, 'R2');
  assert.ok(before > 0);
  back.socket.disconnect();
  await sleep(900); // past the lobby grace, inside the in-game grace
  const again = client('R2', b.token);
  await again.send('joinRoom', { code, token: again.token });
  await again.until((s) => s.players.length === 2, 'rejoined');
  assert.strictEqual(score(again.state, 'R2'), before);
  await a.host('end');
  await a.phase('over');
  again.socket.disconnect();
  await a.until((s) => s.players.length === 1, 'seat expires');
});
