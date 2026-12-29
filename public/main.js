(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const app = $('#app');
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const socket = io();
  const store = (k, v) => (v === undefined ? sessionStorage.getItem(k) : sessionStorage.setItem(k, v));
  const token = store('token') || Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
  store('token', token);
  let state = null, key = '', deadline = 0, lastTick = 0, shown = {}, avatar = window.AVATARS[0], name = store('name') || '';

  const send = (event, data, then) => socket.emit(event, data, (r) => {
    if (r.success) return then && then(r);
    Toast.show(r.error, 'error'); Sounds.play('error'); key = ''; if (state) render();
  });
  const act = (action, id) => send('host', { action, id });
  const btn = (label, a, extra = '') => `<button type="button" data-a="${a}" ${extra}>${label}</button>`;

  function home() {
    state = null; key = ''; app.dataset.phase = ''; $('#leave').hidden = $('#chat').hidden = $('#reactions').hidden = true;
    document.body.dataset.accent = 'blue';
    const code = new URLSearchParams(location.search).get('room') || '';
    app.innerHTML = `<section class="home"><div class="deck" aria-hidden="true"><i>B</i><i>K</i><i>P</i></div>
      <h1>One letter.<br>Twenty seconds.</h1><p>Name it before time runs out. Unique answers win. Great minds only get half.</p>
      <form id="enter" class="panel"><label>Your name<input name="name" maxlength="16" required value="${esc(name)}"></label>
      <div class="avatars" role="group" aria-label="Avatar">${window.AVATARS.slice(0, 12).map((a) => btn(a, 'avatar', `data-v="${a}" aria-pressed="${a === avatar}"`)).join('')}</div>
      <button class="primary" name="create" value="1">Play now</button>
      <div class="row"><input name="code" maxlength="5" placeholder="CODE" aria-label="Room code" value="${esc(code)}"><input name="password" maxlength="24" placeholder="Password, if any" aria-label="Room password"><button>Join</button></div></form>
      <div id="public"></div></section>`;
    send('listRooms', {}, (r) => { const el = $('#public'); if (el && r.rooms.length) el.innerHTML = '<h2>Open rooms</h2>' + r.rooms.map((x) => btn(`<b>${esc(x.name)}</b> ${x.players}/${x.limit} ${x.locked ? '🔒' : ''} ${x.phase === 'lobby' ? '' : '· playing'}`, 'pick', `data-v="${x.code}"`)).join(''); });
  }

  const roster = (host) => state.players.map((p) => `<li class="${p.online ? '' : 'away'} ${p.ready ? 'ready' : ''}"><span>${esc(p.avatar)}</span><b>${esc(p.name)}${p.id === state.you ? ' (you)' : ''}</b><small>${p.id === state.host ? 'Host' : ''} ${p.online ? '' : 'Reconnecting'} ${p.ready ? '✓' : ''}</small>${host && p.id !== state.you ? btn('Make host', 'transfer', `data-v="${p.id}"`) + btn('Remove', 'kick', `data-v="${p.id}"`) : ''}</li>`).join('');
  const board = () => `<ol class="ranks">${[...state.players].sort((a, b) => b.score - a.score).map((p, i) => `<li style="--i:${i}" data-id="${p.id}"><span>${i + 1}</span><b>${esc(p.avatar)} ${esc(p.name)}</b>${p.streak >= 3 ? '<em>🔥 ${p.streak} in a row</em>' : ''}<strong data-n="${p.score}">${p.score}</strong></li>`).join('')}</ol>`;

  function controlCenter() {
    const s = state.settings;
    const range = (k, label, min, max, unit = '') => `<label class="card">${label} <output>${s[k]}${unit}</output><input type="range" data-k="${k}" data-unit="${unit}" min="${min}" max="${max}" value="${s[k]}"></label>`;
    const pick = (k, label, options) => `<label class="card">${label}<select data-k="${k}">${options.map(([v, t]) => `<option value="${v}" ${s[k] === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>`;
    const toggle = (k, label) => `<label class="card toggle">${label}<input type="checkbox" data-k="${k}" ${s[k] ? 'checked' : ''}></label>`;
    const field = (k, label, value, max) => `<label class="card">${label}<input data-k="${k}" maxlength="${max}" value="${esc(value)}"></label>`;
    const own = s.mode === 'classic' || s.mode === 'blitz';
    return `<section class="panel host"><h2>Host Control Center</h2><div class="grid">
      ${pick('mode', 'Game mode', [['classic', 'Classic'], ['blitz', 'Blitz: shorter and faster'], ['desi', 'Desi: Indian life and pop culture'], ['mixed', 'Mixed: everything']])}
      ${pick('difficulty', 'Difficulty', [['chill', 'Chill: unlisted words count'], ['standard', 'Standard: listed answers'], ['strict', 'Strict: rarer letters too']])}
      ${range('rounds', 'Rounds', 1, 15)}${range('time', 'Answer time', 8, 45, 's')}${range('limit', 'Player limit', 2, 16)}</div>
      ${s.mode === 'blitz' ? `<p class="preview">Blitz gives ${Math.max(8, Math.round(s.time * 0.55))}s per round.</p>` : ''}
      ${own ? `<fieldset><legend>Categories</legend>${state.categories.map((c) => `<label class="chip"><input type="checkbox" data-cat="${c}" ${s.categories.includes(c) ? 'checked' : ''}><span>${c}</span></label>`).join('')}</fieldset>` : '<p class="preview">This mode picks its own categories. Your custom ones are added.</p>'}
      <details data-d="adv"><summary>Scoring, custom categories and room</summary><div class="grid">
      ${range('unique', 'Unique answer', 5, 30)}${range('duplicate', 'Shared answer', 0, 30)}
      ${toggle('speed', 'Speed bonus, up to 3')}${toggle('streaks', 'Streak bonus, 2')}${toggle('public', 'List as an open room')}${s.hasPassword ? btn('Remove password', 'nopass') : ''}
      ${field('name', 'Room name', s.name, 30)}${field('password', s.hasPassword ? 'Password is set. Type to change it' : 'Password (optional)', '', 24)}
      ${pick('accent', 'Room color', [['blue', 'Electric blue'], ['silver', 'Silver'], ['violet', 'Violet'], ['mint', 'Mint']])}</div>
      <label class="card">Custom categories, one per line, as Name: word, word, word<textarea data-k="custom" rows="3" placeholder="Our gang: Riya, Kabir, maggi night">${esc(s.custom.join('\n'))}</textarea></label></details></section>`;
  }

  function answers() {
    const revealing = state.phase === 'review';
    return `<ul class="answers">${state.results.map((r, i) => `<li class="${r.status}" style="--i:${i}"><span>${esc(r.avatar)} ${esc(r.name)}</span><strong>${esc(r.answer || '—')}</strong>
      ${revealing ? `<em>${verdicts[r.status]}</em>` : `<b>+${r.points}</b><small>${esc(r.reason)}</small>`}</li>`).join('')}</ul>`;
  }

  const SHOUTS = ['Brains on!', 'No googling.', 'Think weird, score more.', 'Quick, before they do!', 'Dig deep for this one.'];
  const faces = () => `<ul class="faces">${state.players.filter((p) => p.online).map((p) => `<li class="${p.ready ? 'in' : ''}" title="${esc(p.name)}"><span>${esc(p.avatar)}</span>${esc(p.name)}<b>${p.ready ? 'done' : 'thinking'}</b></li>`).join('')}</ul>`;
  const verdicts = { valid: 'Nice!', letter: 'Wrong letter', empty: 'Too slow', rejected: 'Not on the list' };
  function headline() {
    const ok = state.results.filter((r) => r.status === 'valid');
    if (!ok.length) return 'Tumbleweeds. Nobody scored.';
    if (ok.length > 1 && new Set(ok.map((r) => r.id)).size === 1) return 'One brain, many bodies!';
    if (ok.length > new Set(ok.map((r) => r.id)).size) return 'Great minds think alike…';
    return ok.length === state.results.length ? 'Everyone nailed it, all different!' : 'Originals only!';
  }
  function awards() {
    const give = (title, k) => { const n = Math.max(...state.players.map((p) => p[k])); return n > 0 ? `<li>${title}<b>${esc(state.players.filter((p) => p[k] === n).map((p) => p.name).join(' & '))}</b><small>${n}</small></li>` : ''; };
    return `<ul class="awards">${give('Most original answers', 'uniques')}${give('Longest streak', 'best')}</ul>`;
  }

  function stage(host) {
    const s = state.settings;
    const head = `<div class="challenge"><div class="tile" aria-label="Letter ${state.letter}">${state.letter}</div><div><p class="kicker">Round ${state.round} of ${s.rounds}</p><h1>${esc(state.category)}</h1></div></div>`;
    if (state.phase === 'lobby') return `<h1>${esc(s.name)}</h1>
      <div class="invite"><strong>${state.code}</strong>${btn('Copy invite link', 'copy')}</div>
      <div class="room"><section class="panel"><h2>${state.players.length}/${s.limit} in the room</h2><ul class="roster">${roster(host)}</ul>${btn('Change my face', 'face')}
      ${host ? btn(state.players.length < 2 ? 'Invite a friend to start' : 'Start game', 'start', `class="primary" ${state.players.length < 2 ? 'disabled' : ''}`) : '<p>Waiting for the host to start.</p>'}</section>
      ${host ? controlCenter() : `<section class="panel"><h2>Tonight’s game</h2><p>${s.mode} · ${s.rounds} rounds · ${s.difficulty}${s.hasPassword ? ' · password protected' : ''}</p><p>Name something in the category that starts with the letter. Unique answers score ${s.unique}, shared ones ${s.duplicate}.</p></section>`}</div>`;
    if (state.phase === 'intro') return `<div class="reveal">${head}<p class="shout">${SHOUTS[state.round % SHOUTS.length]}</p></div>`;
    if (state.phase === 'answer') return `${head}${state.mine !== null
      ? `<p class="locked">Locked in: <strong>${esc(state.mine)}</strong></p>`
      : `<form id="answer"><input name="text" maxlength="40" autocomplete="off" autocapitalize="words" enterkeyhint="send" required placeholder="${state.letter}…" aria-label="Your answer"><button class="primary">Send</button></form>`}${faces()}`;
    if (state.phase === 'review') return `${head}<h2 class="shout">${headline()}</h2>${answers()}`;
    if (state.phase === 'board') return `<p class="kicker">${esc(state.category)} · ${state.letter}</p>${answers()}<h2>Leaderboard</h2>${board()}`;
    const top = Math.max(...state.players.map((p) => p.score));
    const winners = state.players.filter((p) => p.score === top);
    return `<div class="confetti" aria-hidden="true">${Array.from({ length: 40 }, (_, i) => `<i style="--x:${(i * 37) % 100}%;--d:${(i % 9) / 4}s"></i>`).join('')}</div>
      <p class="kicker">Final standings</p><h1>${esc(winners.map((p) => p.name).join(' & '))} ${winners.length > 1 ? 'tie' : 'wins'}.</h1>${awards()}${board()}
      ${host ? btn('Rematch with the same room', 'restart', 'class="primary"') : '<p>The host can start a rematch.</p>'} ${btn('Copy invite link', 'copy')}`;
  }

  // Count scores up from the previous value
  function countUp() {
    document.querySelectorAll('.stage.fresh .ranks strong').forEach((el) => {
      const to = Number(el.dataset.n), from = shown[el.parentNode.dataset.id] || 0, start = performance.now();
      shown[el.parentNode.dataset.id] = to;
      const step = (now) => { const k = Math.min(1, (now - start) / 900); el.textContent = Math.round(from + (to - from) * k); if (k < 1) requestAnimationFrame(step); };
      requestAnimationFrame(step);
    });
  }

  function render() {
    const host = state.you === state.host;
    // Rebuild only when the screen changes, so typing is never wiped by other players' actions
    const next = JSON.stringify(state.phase === 'answer' ? [state.phase, state.round, state.mine, host, state.paused] : { ...state, msLeft: 0 });
    $('#leave').hidden = $('#chat').hidden = false;
    $('#reactions').hidden = state.phase === 'answer';
    document.body.dataset.accent = state.settings.accent;
    if (next !== key) {
      key = next;
      const open = $('details[data-d]')?.open, fresh = app.dataset.phase !== state.phase, focus = document.activeElement?.dataset?.k;
      const playing = !['lobby', 'over'].includes(state.phase);
      const draft = $('#answer input')?.value;
      app.innerHTML = `<section class="stage ${state.phase} ${fresh ? 'fresh' : ''}">${playing ? '<div class="timer" role="timer"><span></span></div>' : ''}${state.paused ? '<p class="paused">Paused by the host</p>' : ''}${stage(host)}
        ${playing ? `<details class="players"><summary>Players and scores</summary><ul class="roster">${roster(host)}</ul>${board()}</details>` : ''}
        ${host && playing ? `<div class="controls">${btn(state.paused ? 'Resume' : 'Pause', state.paused ? 'resume' : 'pause')}${btn('Skip', 'skip')}${btn('Restart', 'restart')}${btn('End game', 'end')}</div>` : ''}</section>`;
      if (open) $('details[data-d]')?.setAttribute('open', '');
      app.dataset.phase = state.phase;
      if (focus) $(`[data-k="${focus}"]`)?.focus();
      const box = $('#answer input');
      if (box) { if (draft) box.value = draft; box.disabled = state.paused; box.focus(); }
      countUp();
    }
    const status = $('.faces');
    if (status && state.phase === 'answer') status.outerHTML = faces(); // ${state.players.filter((p) => p.ready).length} of ${state.players.filter((p) => p.online).length} answered`;
    tick();
  }

  function tick() {
    const el = $('.timer');
    if (!el || !state) return;
    const left = state.paused ? state.msLeft : Math.max(0, deadline - Date.now());
    const sec = Math.ceil(left / 1000);
    el.style.setProperty('--p', left / state.duration);
    el.firstChild.textContent = sec;
    el.classList.toggle('urgent', sec <= 5);
    if (sec <= 5 && sec > 0 && sec !== lastTick && !state.paused && state.phase === 'answer') Sounds.play('tickUrgent');
    lastTick = sec;
    // Send whatever is typed just before zero, so nothing is lost
    const box = $('#answer input');
    if (state.phase === 'answer' && !state.paused && left < 350 && box?.value.trim() && !box.dataset.sent) {
      box.dataset.sent = 1;
      send('submit', { text: box.value });
    }
  }
  setInterval(tick, 200);

  socket.on('state', (s) => {
    const before = state?.phase;
    state = s; deadline = Date.now() + s.msLeft; store('code', s.code);
    if (before !== s.phase) {
      if (s.phase === 'lobby') shown = {};
      const sound = { intro: 'start', review: 'vote', board: 'points', over: 'gameover' }[s.phase];
      if (sound) Sounds.play(sound);
      scrollTo(0, 0);
    }
    render();
  });
  socket.on('connect', () => {
    const code = store('code');
    if (!code) return home();
    socket.emit('joinRoom', { code, token, name }, (r) => { if (!r.success) { store('code', ''); home(); Toast.show(r.error, 'warn'); } });
  });
  socket.on('disconnect', () => Toast.show('Connection lost. Reconnecting…', 'warn'));
  socket.on('toast', (t) => Toast.show(t.message, t.type));
  socket.on('kicked', () => { store('code', ''); home(); Toast.show('The host removed you.', 'warn'); });
  socket.on('chat', (m) => {
    const li = document.createElement('li'); li.textContent = `${m.avatar} ${m.name}: ${m.text}`;
    $('#log').append(li); li.scrollIntoView({ block: 'nearest' });
    if (!$('#chat details').open) $('#unread').textContent = '•';
  });

  socket.on('react', (r) => {
    const el = document.createElement('div');
    el.className = 'float';
    el.style.left = `${10 + Math.random() * 75}%`;
    el.textContent = r.emoji;
    el.append(Object.assign(document.createElement('small'), { textContent: r.name }));
    document.body.append(el);
    setTimeout(() => el.remove(), 2200);
  });
  $('#reactions').onclick = (e) => { if (e.target.tagName === 'BUTTON') socket.emit('react', { emoji: e.target.textContent }, () => {}); };

  app.addEventListener('click', (e) => {
    const b = e.target.closest('[data-a]');
    if (!b) return;
    const { a, v } = b.dataset;
    Sounds.play('click');
    if (a === 'avatar') { avatar = v; document.querySelectorAll('[data-a=avatar]').forEach((x) => x.setAttribute('aria-pressed', x === b)); }
    else if (a === 'pick') { $('[name=code]').value = v; $('[name=name]').focus(); }
    else if (a === 'face') { const me = state.players.find((p) => p.id === state.you); send('avatar', { avatar: window.AVATARS[(window.AVATARS.indexOf(me.avatar) + 1) % window.AVATARS.length] }); }
    else if (a === 'nopass') send('settings', { password: '' });
    else if (a === 'judge') send('vote', { player: v, ok: !!b.dataset.ok });
    else if (a === 'copy') { const link = `${location.origin}/?room=${state.code}`; navigator.clipboard.writeText(link).then(() => Toast.show('Invite link copied', 'success'), () => prompt('Copy this link', link)); }
    else if (!['kick', 'end', 'restart'].includes(a) || state.phase === 'over' || confirm(`${a === 'kick' ? 'Remove this player' : a === 'end' ? 'End the game' : 'Restart from the lobby'}?`)) act(a, v);
  });
  app.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    if (e.target.id === 'answer') return send('submit', { text: f.get('text') }, () => Sounds.play('join'));
    name = f.get('name').trim(); store('name', name);
    const create = e.submitter?.name === 'create';
    send(create ? 'createRoom' : 'joinRoom', { name, avatar, token, code: f.get('code'), password: f.get('password') }, () => history.replaceState(null, '', '/'));
  });
  app.addEventListener('input', (e) => { if (e.target.type === 'range') e.target.parentNode.querySelector('output').textContent = e.target.value + e.target.dataset.unit; });
  app.addEventListener('change', (e) => {
    const el = e.target, k = el.dataset.k;
    if (el.dataset.cat) return send('settings', { categories: [...document.querySelectorAll('[data-cat]:checked')].map((x) => x.dataset.cat) });
    if (k) send('settings', { [k]: el.type === 'checkbox' ? el.checked : el.type === 'range' ? Number(el.value) : k === 'custom' ? el.value.split('\n') : el.value });
  });

  $('#leave').onclick = () => send('leave', {}, () => { store('code', ''); home(); });
  const mute = () => { $('#mute').textContent = Sounds.isMuted() ? 'Sound off' : 'Sound on'; };
  $('#mute').onclick = () => { Sounds.toggleMuted(); mute(); }; mute();
  $('#chat details').ontoggle = () => { $('#unread').textContent = ''; };
  $('#say').onsubmit = (e) => { e.preventDefault(); const i = e.target.elements[0]; socket.emit('chat', { text: i.value }, () => {}); i.value = ''; };
})();
