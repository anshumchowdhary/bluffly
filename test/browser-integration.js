// NOT SHIPPED WITH THE APP. A one-off integration harness so we can exercise
// the *actual* public/js/main.js in *actual* Chromium tabs against the
// *actual* server/roomManager.js logic, without needing `npm install`
// (this sandbox has no network access to the npm registry). The only thing
// faked is the transport: instead of real WebSockets we bridge socket
// events through Playwright's exposeFunction/evaluate, 1:1 with the
// socket.io-client API surface main.js actually uses (on/emit-with-ack).
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { registerHandlers } = require(path.join(__dirname, '..', 'server', 'roomManager'));

const ROOT = path.join(__dirname, '..');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };

function serveStatic(req, res) {
  let filePath = req.url.split('?')[0];
  if (filePath === '/') filePath = '/index.html';
  let full;
  if (filePath.startsWith('/shared/')) full = path.join(ROOT, filePath);
  else full = path.join(ROOT, 'public', filePath);
  fs.readFile(full, (err, data) => {
    if (err) { res.writeHead(404); res.end('not found: ' + filePath); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(full)] || 'application/octet-stream' });
    res.end(data);
  });
}

class FakeSocket {
  constructor(id) { this.id = id; this.data = {}; this.handlers = {}; }
  on(event, cb) { this.handlers[event] = cb; }
  join() {}
  leave() {}
}

const SHIM = `
window.__handlers = {};
window.io = function () {
  const socket = {
    on(event, cb) { (window.__handlers[event] = window.__handlers[event] || []).push(cb); },
    emit(event, payload, callback) {
      window.__bridgeEmit(event, payload).then((ack) => {
        if (typeof callback === 'function') callback(ack);
      });
    },
  };
  return socket;
};
window.__dispatch = function (event, data) {
  (window.__handlers[event] || []).forEach((cb) => cb(data));
};
`;

function log(msg) { console.log('  ' + msg); }
function assert(cond, msg) {
  if (!cond) throw new Error('ASSERTION FAILED: ' + msg);
  log('ok - ' + msg);
}

async function main() {
  const server = http.createServer(serveStatic);
  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;
  const url = `http://localhost:${port}/`;
  console.log(`Static server up at ${url}`);

  const players = []; // { id, name, page, context }
  const io = {
    to(id) {
      return {
        emit(event, data) {
          const target = players.find((p) => p.id === id);
          if (!target) return;
          target.page.evaluate(({ e, d }) => window.__dispatch(e, d), { e: event, d: data }).catch(() => {});
        },
      };
    },
  };

  const browser = await chromium.launch();

  async function addPlayer(id, name) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    page.on('console', (msg) => {
      const text = msg.text();
      if (msg.type() === 'error' && !text.includes('/socket.io/socket.io.js') && !text.includes('favicon')) {
        console.log(`  [console:${name}] ${text}`);
      }
    });
    const fakeSocket = new FakeSocket(id);
    registerHandlers(io, fakeSocket);
    await page.exposeFunction('__bridgeEmit', (event, payload) => new Promise((resolve) => {
      const handler = fakeSocket.handlers[event];
      if (!handler) return resolve({ success: false, error: 'no handler for ' + event });
      handler(payload, resolve);
    }));
    await page.addInitScript(SHIM);
    await page.goto(url);
    const rec = { id, name, page, context };
    players.push(rec);
    return rec;
  }

  console.log('\n-- launching 3 browser tabs (Alice, Bob, Cleo) --');
  const alice = await addPlayer('p1', 'Alice');
  const bob = await addPlayer('p2', 'Bob');
  const cleo = await addPlayer('p3', 'Cleo');

  async function fillLanding(rec) {
    await rec.page.fill('#input-name', rec.name);
    // avatar grid is pre-randomized; leave default selection
  }
  await fillLanding(alice);
  await fillLanding(bob);
  await fillLanding(cleo);

  console.log('\n-- Alice creates the room --');
  await alice.page.click('#btn-show-create');
  await alice.page.waitForSelector('#screen-room.active', { timeout: 5000 });
  const code = (await alice.page.textContent('.room-code-value')).trim();
  assert(/^[A-Z2-9]{5}$/.test(code), 'room code visible in Alice\u2019s topbar: ' + code);

  console.log('\n-- Bob & Cleo join with the code --');
  for (const rec of [bob, cleo]) {
    await rec.page.click('#btn-show-join');
    await rec.page.fill('#input-code', code);
    await rec.page.click('#btn-join');
    await rec.page.waitForSelector('#screen-room.active', { timeout: 5000 });
  }

  await alice.page.waitForFunction(() => document.querySelectorAll('.lobby-player-card').length === 3, { timeout: 5000 });
  assert(true, 'all 3 players visible in the lobby');

  console.log('\n-- host sets rounds to 3 and starts --');
  await alice.page.click('.rounds-select button:text("3")');
  await alice.page.waitForFunction(() => {
    const active = document.querySelector('.rounds-select button.active');
    return active && active.textContent.trim() === '3';
  });
  await alice.page.click('button:text("Start Game")');
  await alice.page.waitForSelector('.statement-inputs, .waiting-panel', { timeout: 5000 });
  assert(true, 'game started, writing phase began');

  async function findBy(check) {
    for (const rec of players) {
      const isSubject = await rec.page.$('.statement-inputs');
      if (check === 'subject' && isSubject) return rec;
      if (check === 'voter' && !isSubject) {
        const hasWaiting = await rec.page.$('.waiting-panel');
        if (hasWaiting) return rec; // only true during writing phase for non-subjects
      }
    }
    return null;
  }

  const roundsToPlay = 3;
  let lastCorrectVoterScore = null;

  for (let round = 1; round <= roundsToPlay; round++) {
    console.log(`\n-- Round ${round}: identify Subject --`);
    let subject = null;
    for (const rec of players) {
      if (await rec.page.$('.statement-inputs')) { subject = rec; break; }
    }
    assert(subject, `subject found for round ${round}: ${subject && subject.name}`);
    const voters = players.filter((p) => p !== subject);

    // non-subjects should NOT be able to see the lie yet (no DOM element exposes it,
    // and the writing waiting-panel never renders statement text at all)
    for (const v of voters) {
      const waitingPanel = await v.page.$('.waiting-panel');
      assert(!!waitingPanel, `${v.name} sees the waiting panel, not the statements, during writing`);
    }

    console.log(`-- ${subject.name} writes statements (round ${round}) --`);
    const textareas = await subject.page.$$('.statement-field textarea');
    assert(textareas.length === 3, 'three statement textareas present');
    await textareas[0].fill(`Round ${round}: I once broke a bone skateboarding.`);
    await textareas[1].fill(`Round ${round}: I have a twin sibling.`);
    await textareas[2].fill(`Round ${round}: I can speak four languages.`);
    const lieToggles = await subject.page.$$('.lie-toggle');
    await lieToggles[2].click(); // mark statement 3 (index 2) as the lie
    const submitBtn = await subject.page.$('.writing-actions .btn');
    await submitBtn.click();

    console.log('-- waiting for voting phase on voter tabs --');
    for (const v of voters) {
      await v.page.waitForSelector('.vote-card:not(.disabled)', { timeout: 5000 });
    }
    // subject should see a disabled read-only view, never the lie index
    const subjectVoteView = await subject.page.$('.waiting-panel .vote-card.disabled');
    assert(!!subjectVoteView, 'subject sees the (disabled) statements while others vote');

    console.log('-- voter 1 votes CORRECTLY (index 2), voter 2 votes WRONG (index 0) --');
    const [voter1, voter2] = voters;
    const v1Cards = await voter1.page.$$('.vote-card');
    await v1Cards[2].click();
    const v2Cards = await voter2.page.$$('.vote-card');
    await v2Cards[0].click();

    console.log('-- waiting for reveal --');
    for (const rec of players) {
      await rec.page.waitForSelector('.reveal-grid', { timeout: 5000 });
    }
    const lieCardText = await alice.page.$eval('.reveal-card.lie .reveal-text', (el) => el.textContent);
    assert(lieCardText.includes('four languages'), 'the correct statement is stamped as the lie: "' + lieCardText + '"');
    const truthCards = await alice.page.$$('.reveal-card.truth');
    assert(truthCards.length === 2, 'exactly two statements stamped as true');

    const voter1RowScore = await voter1.page.$eval(
      `.player-row.you .pscore`,
      (el) => el.textContent
    );
    log(`${voter1.name} (correct guesser) running score: ${voter1RowScore}`);
    lastCorrectVoterScore = voter1RowScore;

    if (round < roundsToPlay) {
      console.log('-- waiting for auto-advance to next round --');
      await alice.page.waitForFunction(
        (r) => {
          const badge = document.querySelector('.round-badge b');
          return badge && Number(badge.textContent) === r + 1;
        },
        round,
        { timeout: 12000 }
      );
      assert(true, `advanced to round ${round + 1}`);
    }
  }

  console.log('\n-- waiting for final leaderboard --');
  for (const rec of players) {
    await rec.page.waitForSelector('.gameover-title', { timeout: 12000 });
  }
  const leaderRows = await alice.page.$$eval('.leader-row', (rows) =>
    rows.map((r) => ({
      name: r.querySelector('.leader-name').textContent,
      score: r.querySelector('.leader-score').textContent,
    }))
  );
  assert(leaderRows.length === 3, 'final leaderboard lists all 3 players');
  log('Final standings: ' + JSON.stringify(leaderRows));
  const scoreOf = (row) => parseInt(row.score, 10);
  assert(scoreOf(leaderRows[0]) >= scoreOf(leaderRows[2]), 'leaderboard sorted highest score first');

  await alice.page.screenshot({ path: '/home/claude/2-truths-1-lie/test/screenshot-gameover.png' });

  console.log('\n-- host restarts the game (Play Again) --');
  await alice.page.click('button:text("Play Again")');
  for (const rec of players) {
    await rec.page.waitForSelector('.lobby-player-grid', { timeout: 5000 });
  }
  assert(true, 'restart returns everyone to the lobby');

  console.log('\n-- host leaves; verify host transfer --');
  await alice.page.click('#btn-leave');
  await bob.page.waitForFunction(() => {
    const cards = document.querySelectorAll('.lobby-player-card');
    return cards.length === 2;
  }, { timeout: 5000 });
  const bobIsHostNow = await bob.page.$eval('.lobby-player-card.you', (el) => !!el.querySelector('.host-crown'));
  const cleoIsHostNow = await cleo.page.$eval('.lobby-player-card:not(.you)', (el) => !!el.querySelector('.host-crown'));
  assert(bobIsHostNow || cleoIsHostNow, 'host role transferred to a remaining player after the host left');

  console.log('\nALL BROWSER INTEGRATION CHECKS PASSED ✅');
  await browser.close();
  server.close();
  process.exit(0);
}

main().catch(async (e) => {
  console.error('\nBROWSER INTEGRATION TEST FAILED:', e);
  process.exit(1);
});
