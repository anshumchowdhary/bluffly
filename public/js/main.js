(function () {
  'use strict';

  // ---------------------------------------------------------------------
  // Constants (display-only mirrors of server timing — server stays authoritative)
  // ---------------------------------------------------------------------
  const PHASE_DURATION_MS = { writing: 60000, voting: 20000, reveal: 9000 };

  // ---------------------------------------------------------------------
  // Tiny safe DOM builder — text always goes through textContent, never innerHTML,
  // so player names / chat / statements can never inject markup.
  // ---------------------------------------------------------------------
  function h(tag, attrs, ...children) {
    const node = document.createElement(tag);
    attrs = attrs || {};
    for (const key of Object.keys(attrs)) {
      const val = attrs[key];
      if (val == null || val === false) continue;
      if (key === 'class') node.className = val;
      else if (key === 'text') node.textContent = val;
      else if (key.slice(0, 2) === 'on' && typeof val === 'function') node.addEventListener(key.slice(2), val);
      else if (key === 'html') node.innerHTML = val; // only ever used with static trusted strings below
      else node.setAttribute(key, val);
    }
    children.flat(Infinity).forEach((c) => {
      if (c == null || c === false) return;
      node.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(c) : c);
    });
    return node;
  }
  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }

  // ---------------------------------------------------------------------
  // Element refs
  // ---------------------------------------------------------------------
  const screenLanding = document.getElementById('screen-landing');
  const screenRoom = document.getElementById('screen-room');

  const inputName = document.getElementById('input-name');
  const avatarGrid = document.getElementById('avatar-grid');
  const landingError = document.getElementById('landing-error');
  const btnShowCreate = document.getElementById('btn-show-create');
  const btnShowJoin = document.getElementById('btn-show-join');
  const joinCodeRow = document.getElementById('join-code-row');
  const inputCode = document.getElementById('input-code');
  const btnJoin = document.getElementById('btn-join');

  const topbarLeft = document.getElementById('topbar-left');
  const timerWrap = document.getElementById('timer-wrap');
  const timerRingBar = document.getElementById('timer-ring-bar');
  const timerNum = document.getElementById('timer-num');
  const btnMute = document.getElementById('btn-mute');
  const btnLeave = document.getElementById('btn-leave');
  const btnToggleSidebar = document.getElementById('btn-toggle-sidebar');
  const btnCloseSidebar = document.getElementById('btn-close-sidebar');
  const chatBadge = document.getElementById('chat-badge');
  const sidebar = document.getElementById('sidebar');
  const sidebarBackdrop = document.getElementById('sidebar-backdrop');
  const playerList = document.getElementById('player-list');
  const chatLog = document.getElementById('chat-log');
  const chatForm = document.getElementById('chat-form');
  const chatInput = document.getElementById('chat-input');
  const mainPanel = document.getElementById('main-panel');

  const ringCircumference = 2 * Math.PI * timerRingBar.r.baseVal.value;
  timerRingBar.style.strokeDasharray = String(ringCircumference);

  // ---------------------------------------------------------------------
  // Local (non-authoritative) client state
  // ---------------------------------------------------------------------
  let myId = null;
  let myRoomCode = null;
  let selectedAvatar = null;
  let currentState = null; // last roomState from server
  let prevState = null;
  let lastStageKey = null; // guards against re-rendering the writing form mid-keystroke
  let unreadChat = 0;
  let socket = null;

  // ---------------------------------------------------------------------
  // Landing: avatar picker
  // ---------------------------------------------------------------------
  function renderAvatarGrid() {
    clear(avatarGrid);
    const list = window.AVATARS || ['🙂'];
    if (!selectedAvatar) selectedAvatar = list[Math.floor(Math.random() * list.length)];
    list.forEach((emoji) => {
      const btn = h('button', {
        type: 'button',
        class: 'avatar-option' + (emoji === selectedAvatar ? ' selected' : ''),
        text: emoji,
        onclick: () => {
          selectedAvatar = emoji;
          Sounds.play('click');
          renderAvatarGrid();
        },
      });
      avatarGrid.appendChild(btn);
    });
  }
  renderAvatarGrid();

  const savedName = localStorage.getItem('ttl_name');
  if (savedName) inputName.value = savedName;

  btnShowCreate.addEventListener('click', () => {
    joinCodeRow.classList.add('hidden');
    doCreateRoom();
  });
  btnShowJoin.addEventListener('click', () => {
    landingError.textContent = '';
    joinCodeRow.classList.toggle('hidden');
    if (!joinCodeRow.classList.contains('hidden')) inputCode.focus();
  });
  btnJoin.addEventListener('click', doJoinRoom);
  inputCode.addEventListener('keydown', (e) => { if (e.key === 'Enter') doJoinRoom(); });
  inputName.addEventListener('keydown', (e) => { if (e.key === 'Enter') doCreateRoom(); });

  function readName() {
    const name = inputName.value.trim();
    if (!name) {
      landingError.textContent = 'Enter a name first.';
      inputName.focus();
      return null;
    }
    localStorage.setItem('ttl_name', name);
    return name;
  }

  function doCreateRoom() {
    const name = readName();
    if (!name) return;
    landingError.textContent = '';
    getSocket().emit('createRoom', { name, avatar: selectedAvatar }, (res) => {
      if (!res.success) { landingError.textContent = res.error; return; }
      myId = res.playerId;
      myRoomCode = res.code;
      Sounds.play('click');
      showScreen(screenRoom);
    });
  }

  function doJoinRoom() {
    const name = readName();
    if (!name) return;
    const code = inputCode.value.trim().toUpperCase();
    if (!code) { landingError.textContent = 'Enter a room code.'; return; }
    landingError.textContent = '';
    getSocket().emit('joinRoom', { code, name, avatar: selectedAvatar }, (res) => {
      if (!res.success) { landingError.textContent = res.error; Sounds.play('error'); return; }
      myId = res.playerId;
      myRoomCode = res.code;
      Sounds.play('click');
      showScreen(screenRoom);
    });
  }

  // ---------------------------------------------------------------------
  // Screen switching
  // ---------------------------------------------------------------------
  function showScreen(target) {
    [screenLanding, screenRoom].forEach((s) => s.classList.toggle('active', s === target));
  }

  // ---------------------------------------------------------------------
  // Socket wiring
  // ---------------------------------------------------------------------
  function getSocket() {
    if (socket) return socket;
    socket = io();

    socket.on('roomState', (state) => {
      prevState = currentState;
      currentState = state;
      applyState(state);
    });

    socket.on('toast', (payload) => {
      Toast.show(payload.message, payload.type);
    });

    socket.on('chatMessage', (msg) => {
      appendChatMessage(msg);
    });

    socket.on('disconnect', () => {
      if (myRoomCode) {
        Toast.show('Disconnected from the server.', 'error');
        resetToLanding();
      }
    });

    return socket;
  }

  function resetToLanding() {
    myRoomCode = null;
    currentState = null;
    prevState = null;
    lastStageKey = null;
    clear(chatLog);
    showScreen(screenLanding);
  }

  btnLeave.addEventListener('click', () => {
    if (socket) socket.emit('leaveRoom', {}, () => {});
    Sounds.play('click');
    resetToLanding();
  });

  // ---------------------------------------------------------------------
  // Mute
  // ---------------------------------------------------------------------
  function refreshMuteIcon() {
    btnMute.textContent = Sounds.isMuted() ? '🔇' : '🔊';
  }
  refreshMuteIcon();
  btnMute.addEventListener('click', () => {
    Sounds.toggleMuted();
    refreshMuteIcon();
    if (!Sounds.isMuted()) Sounds.play('click');
  });

  // ---------------------------------------------------------------------
  // Mobile sidebar toggle
  // ---------------------------------------------------------------------
  function setSidebarOpen(open) {
    sidebar.classList.toggle('open', open);
    sidebarBackdrop.classList.toggle('open', open);
    if (open) { unreadChat = 0; refreshChatBadge(); }
  }
  btnToggleSidebar.addEventListener('click', () => setSidebarOpen(true));
  btnCloseSidebar.addEventListener('click', () => setSidebarOpen(false));
  sidebarBackdrop.addEventListener('click', () => setSidebarOpen(false));

  function refreshChatBadge() {
    chatBadge.textContent = String(unreadChat);
    chatBadge.classList.toggle('hidden', unreadChat === 0);
  }

  // ---------------------------------------------------------------------
  // Chat
  // ---------------------------------------------------------------------
  function appendChatMessage(msg) {
    const row = h('div', { class: 'chat-msg' },
      h('span', { class: 'chat-name' }, (msg.avatar ? msg.avatar + ' ' : '') + msg.name + ':'),
      h('span', { text: msg.text })
    );
    chatLog.appendChild(row);
    chatLog.scrollTop = chatLog.scrollHeight;
    if (msg.id !== myId) {
      Sounds.play('click');
      if (!sidebar.classList.contains('open') && window.innerWidth <= 900) {
        unreadChat += 1;
        refreshChatBadge();
      }
    }
  }

  chatForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = chatInput.value.trim();
    if (!text || !socket) return;
    socket.emit('chatMessage', { text });
    chatInput.value = '';
  });

  // ---------------------------------------------------------------------
  // Main state application
  // ---------------------------------------------------------------------
  function applyState(state) {
    renderTopbar(state);
    renderSidebarPlayers(state);
    renderMainPanel(state);
    handleTransitionSounds(prevState, state);
  }

  function renderTopbar(state) {
    clear(topbarLeft);
    if (state.state === 'lobby') {
      topbarLeft.appendChild(
        h('div', { class: 'room-code-block' },
          h('span', { class: 'room-code-label' }, 'Room'),
          h('span', {
            class: 'room-code-value',
            title: 'Click to copy',
            onclick: () => copyRoomCode(state.code),
          }, state.code)
        )
      );
      timerWrap.classList.add('hidden');
    } else if (state.state === 'gameover') {
      topbarLeft.appendChild(h('div', { class: 'round-badge' }, 'Final Results'));
      timerWrap.classList.add('hidden');
    } else {
      topbarLeft.appendChild(
        h('div', { class: 'round-badge' }, 'Round ', h('b', { text: String(state.round) }), ' / ' + state.maxRounds)
      );
      timerWrap.classList.remove('hidden');
    }
  }

  function copyRoomCode(code) {
    const done = () => Toast.show('Room code copied!', 'success');
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(code).then(done).catch(done);
    } else {
      done();
    }
    Sounds.play('click');
  }

  function renderSidebarPlayers(state) {
    clear(playerList);
    const votedSet = new Set(state.votedPlayerIds || []);
    state.players.forEach((p) => {
      const row = h('li', {
        class: 'player-row'
          + (p.isSubject ? ' is-subject' : '')
          + (p.id === state.youId ? ' you' : ''),
      },
        h('span', { class: 'avatar', text: p.avatar }),
        h('span', { class: 'pname', text: p.name }),
        p.isHost ? h('span', { class: 'crown-mini', title: 'Host', text: '👑' }) : null,
        state.state === 'voting' && votedSet.has(p.id) && p.id !== state.subjectId
          ? h('span', { class: 'voted-check', title: 'Voted', text: '✓' })
          : null,
        h('span', { class: 'pscore', text: String(p.score) })
      );
      playerList.appendChild(row);
    });
  }

  function renderMainPanel(state) {
    if (state.state === 'lobby') {
      renderLobby(state);
      return;
    }
    if (state.state === 'gameover') {
      lastStageKey = null;
      renderGameOver(state);
      return;
    }

    const key = state.state + ':' + state.round + ':' + state.subjectId;
    if (state.state === 'writing' && key === lastStageKey && mainPanel.childElementCount > 0) {
      // Same writing round already rendered — skip, so the Subject's
      // in-progress typing never gets wiped by an unrelated broadcast
      // (e.g. another player leaving mid-round).
      return;
    }
    lastStageKey = key;
    clear(mainPanel);

    if (state.state === 'writing') renderWriting(state);
    else if (state.state === 'voting') renderVoting(state);
    else if (state.state === 'reveal') renderReveal(state);
  }

  // ---------------------------------------------------------------------
  // Lobby panel
  // ---------------------------------------------------------------------
  function renderLobby(state) {
    clear(mainPanel);
    const isHost = state.youId === state.hostId;
    const count = state.players.length;

    const header = h('div', { class: 'lobby-header' },
      h('div', {},
        h('div', { class: 'lobby-players-label' }, 'Players (' + count + '/' + state.maxPlayers + ')')
      ),
      isHost ? h('div', { class: 'lobby-settings' },
        h('span', { class: 'room-code-label', style: 'margin-right:4px;' }, 'Rounds'),
        h('div', { class: 'rounds-select' },
          state.allowedRounds.map((r) => h('button', {
            type: 'button',
            class: r === state.maxRounds ? 'active' : '',
            text: String(r),
            onclick: () => socket.emit('setRounds', { rounds: r }, (res) => {
              if (!res.success) Toast.show(res.error, 'error');
            }),
          }))
        )
      ) : h('div', { class: 'room-code-label' }, String(state.maxRounds) + ' rounds')
    );

    const grid = h('div', { class: 'lobby-player-grid' },
      state.players.map((p) => h('div', { class: 'lobby-player-card' + (p.id === state.youId ? ' you' : '') },
        h('span', { class: 'avatar', text: p.avatar }),
        h('span', { class: 'name', text: p.name }),
        p.isHost ? h('span', { class: 'host-crown', title: 'Host', text: '👑' }) : null
      ))
    );

    const footer = h('div', { class: 'lobby-footer' });
    if (isHost) {
      const canStart = count >= state.minPlayers;
      footer.appendChild(h('button', {
        class: 'btn btn-primary btn-block',
        disabled: !canStart,
        text: canStart ? 'Start Game' : `Need ${state.minPlayers}+ players to start`,
        onclick: () => {
          socket.emit('startGame', {}, (res) => {
            if (!res.success) Toast.show(res.error, 'error');
          });
        },
      }));
    } else {
      footer.appendChild(h('p', { class: 'lobby-hint' }, 'Waiting for the host to start the game…'));
    }
    footer.appendChild(h('p', { class: 'lobby-hint' }, 'Share the room code with friends to have them join.'));

    mainPanel.appendChild(h('div', { style: 'width:100%;max-width:640px;margin:0 auto;' }, header, grid, footer));
  }

  // ---------------------------------------------------------------------
  // Writing panel
  // ---------------------------------------------------------------------
  function renderWriting(state) {
    const amSubject = state.youId === state.subjectId;
    const subject = state.players.find((p) => p.id === state.subjectId);

    if (!amSubject) {
      mainPanel.appendChild(
        h('div', { class: 'waiting-panel' },
          h('div', { class: 'stage-prompt-label' }, 'This round\u2019s prompt'),
          h('p', { class: 'stage-prompt' }, state.prompt),
          h('span', { class: 'waiting-avatar-pulse' }, subject ? subject.avatar : '🤔'),
          h('p', {},
            h('b', {}, subject ? subject.name : 'The Subject'),
            ' is thinking of 3 statements ',
            h('span', { class: 'typing-dots' }, h('span'), h('span'), h('span'))
          )
        )
      );
      return;
    }

    let lieIndex = null;
    const textareas = [];

    function updateSubmitState() {
      const filled = textareas.every((t) => t.value.trim().length >= 2);
      submitBtn.disabled = !(filled && lieIndex !== null);
    }

    const fields = [0, 1, 2].map((i) => {
      const ta = h('textarea', {
        rows: '2',
        maxlength: '150',
        placeholder: 'Statement ' + (i + 1) + '…',
        oninput: updateSubmitState,
      });
      textareas.push(ta);

      const lieBtn = h('button', {
        type: 'button',
        class: 'lie-toggle',
        text: 'This is the lie',
        onclick: () => {
          lieIndex = i;
          Sounds.play('click');
          fields.forEach((f, idx) => f.lieBtnRef.classList.toggle('selected', idx === i));
          updateSubmitState();
        },
      });

      const field = h('div', { class: 'statement-field' },
        h('span', { class: 'statement-num', text: String(i + 1) }),
        ta,
        lieBtn
      );
      field.lieBtnRef = lieBtn;
      return field;
    });

    const submitBtn = h('button', {
      class: 'btn btn-primary',
      disabled: true,
      text: 'Submit Statements',
      onclick: () => {
        const statements = textareas.map((t) => t.value.trim());
        submitBtn.disabled = true;
        socket.emit('submitStatements', { statements, lieIndex }, (res) => {
          if (!res.success) {
            Toast.show(res.error, 'error');
            submitBtn.disabled = false;
          }
        });
      },
    });

    mainPanel.appendChild(
      h('div', {},
        h('div', { class: 'stage-prompt-label' }, 'Your prompt'),
        h('p', { class: 'stage-prompt' }, state.prompt),
        h('div', { class: 'statement-inputs' }, fields),
        h('div', { class: 'writing-actions' }, submitBtn),
        h('p', { class: 'writing-help' },
          'Write 2 true statements and 1 convincing lie, then mark which one is the lie. Other players will try to catch you.'
        )
      )
    );
  }

  // ---------------------------------------------------------------------
  // Voting panel
  // ---------------------------------------------------------------------
  function renderVoting(state) {
    const amSubject = state.youId === state.subjectId;
    const subject = state.players.find((p) => p.id === state.subjectId);
    const eligibleCount = state.players.length - 1;
    const votedCount = (state.votedPlayerIds || []).length;

    if (amSubject) {
      mainPanel.appendChild(
        h('div', { class: 'waiting-panel' },
          h('div', { class: 'stage-prompt-label' }, 'Players are voting on'),
          h('p', { class: 'stage-prompt' }, state.prompt),
          h('div', { class: 'vote-grid' },
            (state.statements || []).map((s, i) => h('div', { class: 'vote-card disabled' },
              h('span', { class: 'vote-letter', text: String.fromCharCode(65 + i) }),
              h('span', { class: 'vote-text', text: s })
            ))
          ),
          h('p', { class: 'voted-progress' }, h('b', { text: String(votedCount) }), ' / ' + eligibleCount + ' players have voted')
        )
      );
      return;
    }

    if (state.hasVoted) {
      mainPanel.appendChild(
        h('div', {},
          h('div', { class: 'stage-prompt-label' }, subject ? subject.name + '\u2019s statements' : 'Statements'),
          h('p', { class: 'stage-prompt' }, state.prompt),
          h('div', { class: 'vote-grid' },
            (state.statements || []).map((s, i) => h('div', { class: 'vote-card disabled' },
              h('span', { class: 'vote-letter', text: String.fromCharCode(65 + i) }),
              h('span', { class: 'vote-text', text: s })
            ))
          ),
          h('p', { class: 'vote-locked-badge' }, '✓ Vote locked in — waiting for the others…'),
          h('p', { class: 'voted-progress' }, h('b', { text: String(votedCount) }), ' / ' + eligibleCount + ' players have voted')
        )
      );
      return;
    }

    mainPanel.appendChild(
      h('div', {},
        h('div', { class: 'subject-tag' }, (subject ? subject.avatar + ' ' : '') + (subject ? subject.name : 'Subject') + ' says…'),
        h('p', { class: 'stage-prompt' }, state.prompt),
        h('div', { class: 'vote-grid' },
          (state.statements || []).map((s, i) => h('button', {
            type: 'button',
            class: 'vote-card',
            onclick: (e) => {
              const btn = e.currentTarget;
              btn.classList.add('selected');
              document.querySelectorAll('.vote-card').forEach((c) => c.classList.add('disabled'));
              Sounds.play('vote');
              socket.emit('submitVote', { index: i }, (res) => {
                if (!res.success) Toast.show(res.error, 'error');
              });
            },
          },
            h('span', { class: 'vote-letter', text: String.fromCharCode(65 + i) }),
            h('span', { class: 'vote-text', text: s })
          ))
        ),
        h('p', { class: 'writing-help' }, 'Tap the statement you think is the lie. You have 20 seconds!')
      )
    );
  }

  // ---------------------------------------------------------------------
  // Reveal panel
  // ---------------------------------------------------------------------
  function renderReveal(state) {
    const result = state.roundResult;
    if (!result) return;
    const subject = state.players.find((p) => p.id === result.subjectId);
    const playerById = new Map(state.players.map((p) => [p.id, p]));

    const cards = (result.statements || []).map((text, i) => {
      const isLie = i === result.lieIndex;
      const voters = Object.keys(result.voteBreakdown).filter((id) => result.voteBreakdown[id] === i);
      return h('div', { class: 'reveal-card ' + (isLie ? 'lie' : 'truth') },
        h('div', { class: 'reveal-top' },
          h('span', { class: 'reveal-stamp ' + (isLie ? 'lie' : 'truth'), text: isLie ? 'THE LIE' : 'TRUE' }),
        ),
        h('p', { class: 'reveal-text', text: text }),
        h('div', { class: 'reveal-voters' },
          voters.map((id) => {
            const p = playerById.get(id);
            if (!p) return null;
            return h('span', { class: 'reveal-voter-chip' },
              h('span', { class: 'avatar', text: p.avatar }),
              h('span', { text: p.name })
            );
          })
        )
      );
    });

    const summaryPills = state.players
      .filter((p) => p.id !== result.subjectId)
      .map((p) => {
        const pts = result.pointsAwarded[p.id] || 0;
        const correct = result.correctVoterIds.includes(p.id);
        return h('div', { class: 'summary-pill' },
          h('span', { text: p.avatar + ' ' + p.name }),
          h('span', { class: 'pts', text: (pts > 0 ? '+' : '') + pts }),
          h('span', { style: 'color: var(--text-dim); font-size:11.5px;' }, correct ? 'caught it' : 'fooled')
        );
      });

    const subjectPts = result.pointsAwarded[result.subjectId] || 0;
    summaryPills.unshift(
      h('div', { class: 'summary-pill', style: 'border-color: var(--accent);' },
        h('span', { text: (subject ? subject.avatar + ' ' + subject.name : 'Subject') + ' (Subject)' }),
        h('span', { class: 'pts', text: (subjectPts > 0 ? '+' : '') + subjectPts })
      )
    );

    mainPanel.appendChild(
      h('div', {},
        h('div', { class: 'stage-prompt-label' }, 'The reveal'),
        result.perfectLiar
          ? h('div', { class: 'perfect-liar-banner' }, '🎭 Perfect Liar — fooled everyone!')
          : null,
        h('div', { class: 'reveal-grid' }, cards),
        h('div', { class: 'reveal-summary' }, summaryPills),
        h('p', { class: 'next-round-hint' },
          state.round >= state.maxRounds ? 'Calculating final results…' : 'Next round starting soon…'
        )
      )
    );
  }

  // ---------------------------------------------------------------------
  // Game over panel
  // ---------------------------------------------------------------------
  function renderGameOver(state) {
    clear(mainPanel);
    const isHost = state.youId === state.hostId;
    const sorted = state.players.slice().sort((a, b) => b.score - a.score);
    const medal = ['🏆', '🥈', '🥉'];

    const rows = sorted.map((p, i) => h('div', { class: 'leader-row' + (i === 0 ? ' rank-1' : '') },
      h('span', { class: 'leader-rank', text: medal[i] || String(i + 1) }),
      h('span', { class: 'leader-avatar', text: p.avatar }),
      h('span', { class: 'leader-name', text: p.name + (p.id === state.youId ? ' (you)' : '') }),
      h('span', { class: 'leader-score', text: String(p.score) + ' pts' })
    ));

    const actions = isHost
      ? h('button', {
          class: 'btn btn-primary btn-block',
          text: 'Play Again',
          onclick: () => socket.emit('playAgain', {}, (res) => {
            if (!res.success) Toast.show(res.error, 'error');
          }),
        })
      : h('p', { class: 'lobby-hint' }, 'Waiting for the host to start a new game…');

    mainPanel.appendChild(
      h('div', { style: 'width:100%;max-width:520px;margin:0 auto;text-align:center;' },
        h('h2', { class: 'gameover-title' }, '🎉 Final Results'),
        h('p', { class: 'gameover-sub' }, 'Game complete — here\u2019s how everyone did.'),
        h('div', { class: 'leaderboard' }, rows),
        actions
      )
    );

    spawnConfetti();
  }

  function spawnConfetti() {
    const colors = ['#c7ccd6', '#3ddc97', '#ff5c7a', '#eef0f3', '#d9c9a8'];
    for (let i = 0; i < 46; i++) {
      const piece = document.createElement('div');
      piece.className = 'confetti-piece';
      const size = 6 + Math.random() * 6;
      piece.style.left = Math.random() * 100 + 'vw';
      piece.style.width = size + 'px';
      piece.style.height = size * 0.5 + 'px';
      piece.style.background = colors[Math.floor(Math.random() * colors.length)];
      piece.style.animationDuration = 2.4 + Math.random() * 1.8 + 's';
      piece.style.animationDelay = Math.random() * 0.6 + 's';
      document.body.appendChild(piece);
      setTimeout(() => piece.remove(), 5200);
    }
  }

  // ---------------------------------------------------------------------
  // Timer loop — purely cosmetic countdown; server enforces the real deadline
  // ---------------------------------------------------------------------
  setInterval(() => {
    if (!currentState || !currentState.phaseEndsAt) return;
    const total = PHASE_DURATION_MS[currentState.state];
    if (!total) return;
    const remaining = Math.max(0, currentState.phaseEndsAt - Date.now());
    const fraction = Math.max(0, Math.min(1, remaining / total));
    const offset = ringCircumference * (1 - fraction);
    timerRingBar.style.strokeDashoffset = String(offset);
    timerRingBar.classList.toggle('urgent', fraction <= 0.25);
    const secs = Math.ceil(remaining / 1000);
    timerNum.textContent = String(secs);

    if (currentState.state === 'voting' && secs <= 5 && secs !== lastTickedSecond) {
      lastTickedSecond = secs;
      Sounds.play(secs <= 3 ? 'tickUrgent' : 'tick');
    }
  }, 200);
  let lastTickedSecond = null;

  // ---------------------------------------------------------------------
  // Sound cues on state transitions
  // ---------------------------------------------------------------------
  function handleTransitionSounds(prev, next) {
    if (!next) return;
    const prevPhase = prev ? prev.state : null;
    const prevRound = prev ? prev.round : null;

    if (next.state === 'writing' && (prevPhase !== 'writing' || prevRound !== next.round)) {
      Sounds.play('start');
      lastTickedSecond = null;
    } else if (next.state === 'voting' && prevPhase !== 'voting') {
      Sounds.play('vote');
      lastTickedSecond = null;
    } else if (next.state === 'reveal' && prevPhase !== 'reveal') {
      const myPoints = (next.roundResult && next.roundResult.pointsAwarded[next.youId]) || 0;
      Sounds.play(myPoints > 0 ? 'truth' : 'lie');
      if (myPoints > 0) setTimeout(() => Sounds.play('points'), 350);
    } else if (next.state === 'gameover' && prevPhase !== 'gameover') {
      Sounds.play('gameover');
    } else if (next.state === 'lobby' && prev && prev.players && next.players.length > prev.players.length) {
      Sounds.play('join');
    }
  }
})();
