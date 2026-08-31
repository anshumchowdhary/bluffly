# 2 Truths ✕ 1 Lie

A real-time multiplayer party game for 2–12 players. Each round someone
becomes the **Subject**, writes two true statements and one convincing lie,
and everyone else races a 20-second clock to catch it.

Built with plain **HTML/CSS/JavaScript** on the client and **Node.js +
Express + Socket.IO** on the server. No database, no build step, no
framework — all game state lives in server memory.

![Lobby screen](docs/images/lobby.png)
![Reveal screen](docs/images/reveal.png)

## Quick start

```bash
npm install
npm start
```

Then open **http://localhost:3000** in a few browser tabs (or share your LAN
IP with friends on the same network). Create a room in one tab, join it with
the room code from the others.

Node.js 16+ is required. No environment variables are needed to run locally;
set `PORT` if you want something other than 3000.

## How to play

1. One player **creates a room** and shares the 5-character code.
2. Everyone else **joins** with that code (2–12 players per room).
3. The host picks a round count (3 / 5 / 7) and **starts the game**.
4. Each round, the **Subject** gets a random prompt and has 60 seconds to
   write 3 statements — 2 true, 1 lie — and mark which one is the lie.
5. Everyone else gets **20 seconds** to vote for the statement they think is
   the lie.
6. The round **reveals** the lie, who voted for what, and hands out points.
7. The Subject rotates and the next round begins automatically.
8. After the final round, everyone sees the **final leaderboard**. The host
   can start a new game with the same room.

### Scoring

- Guess the lie correctly: **100 points**, plus up to **50 bonus points**
  for guessing fast (the bonus decays linearly over the 20-second window).
- Get it wrong (or don't vote in time): **0 points**.
- The Subject earns **75 points for every player they fool**, plus a
  **100-point "Perfect Liar" bonus** if they fool the entire room.

## Features

- Create/join rooms with a short code, live player list, host badge
- Host can set round count (3/5/7) and start the game; host transfers
  automatically if the host disconnects
- Random writing prompts (40+), no repeats within a single game
- Server-authoritative writing (60s), voting (20s), and reveal (9s) phases
  with visible countdown timers
- Real-time voting with a "who's voted" indicator that never leaks *what*
  anyone voted until the reveal
- Scoreboard, animated reveal ("detective board" style — true/false stamps
  and voter avatars next to each statement), and a final leaderboard with
  confetti
- Room chat
- Graceful disconnect handling: players are removed cleanly, the host role
  transfers automatically, and a round in progress skips forward instead of
  stalling
- "Play Again" to restart with the same room/players
- Dark glassmorphism UI, smooth transitions, mobile-responsive layout with
  a slide-in players/chat drawer on small screens
- Toast notifications for joins/leaves/host changes/errors
- Lightweight synthesized sound effects (WebAudio, no audio files) with a
  mute toggle that's remembered between visits

## Project structure

```
.
├── package.json
├── server/
│   ├── index.js          # Express + Socket.IO bootstrap
│   ├── roomManager.js    # All authoritative game logic & socket handlers
│   └── prompts.js        # Prompt bank + fallback statements
├── shared/
│   └── avatars.js        # Avatar emoji list, used by both server & client
├── public/
│   ├── index.html
│   ├── css/style.css
│   └── js/
│       ├── main.js       # App state machine, rendering, socket wiring
│       ├── toast.js       # Toast notifications
│       └── sounds.js      # WebAudio sound effects + mute
└── test/                  # Optional dev-only checks (see below) — not
                            # required to run the game
```

## Server-authoritative design

Everything that matters is decided and validated on the server:

- The lie's identity is **never sent** to non-Subject players until the
  reveal phase — the server builds a different payload per socket
  (`buildPublicState` in `roomManager.js`), and public voting payloads
  simply don't contain it.
- All actions (`startGame`, `submitStatements`, `submitVote`, `setRounds`,
  `playAgain`, ...) are re-validated server-side regardless of what the
  client UI allows — wrong turn, wrong phase, double voting, and
  out-of-range input are all rejected with an error, not just prevented by
  the UI.
- Phase transitions (writing → voting → reveal → next round) are driven by
  server-side timers, so a client can't skip ahead by messing with its own
  clock.
- If the Subject disconnects mid-round, the round is skipped rather than
  left hanging. If the host disconnects, host status transfers to another
  player automatically. If everyone leaves, the room is cleaned up.

## Testing

Two optional, dev-only scripts live in `test/` (they are **not** needed to
run the game):

- `node test/simulate.js` — a fast, dependency-free simulation that drives
  `server/roomManager.js` directly (create/join/start/write/vote/reveal/
  disconnect/host-transfer) and asserts on scoring and on the "lie is never
  exposed early" invariant.
- `node test/browser-integration.js` — a full end-to-end check that opens
  several real Chromium tabs (via [Playwright](https://playwright.dev)) and
  plays actual rounds through the real `public/js/main.js` UI against the
  real `roomManager.js` logic: create → join → set rounds → start → write →
  vote → reveal → score → next round → final leaderboard → play again →
  host-leave/host-transfer. It requires Playwright, which is **not** part
  of `package.json`'s dependencies (the app itself has none of it) — run
  `npm install -D playwright && npx playwright install chromium` first if
  you want to use it.

## Known limitations / possible next steps

- No reconnect-with-same-identity: if a player's connection drops, they're
  removed from the room (with a toast for everyone else); rejoining means
  creating a new room slot with the same room code, if the game hasn't
  started yet.
- Joining mid-game isn't supported by design (keeps subject rotation and
  scoring simple) — players can only join while a room is in its lobby.
- Single-process, in-memory state, matching the "no database" requirement.
  For a deployment across multiple server processes you'd want to add a
  shared store (e.g. Redis) for room state and Socket.IO's adapter.
