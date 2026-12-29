# Bluffly

A real-time multiplayer word party game. Everyone gets the same category and starting letter, answers against the clock, and unique answers score more. Node.js, Express, Socket.IO; no database or build step.

```bash
npm install
npm start      # http://localhost:3000
npm test
```

## Scoring (fixed for every room)
Unique valid answer 10, shared answer 5, invalid or empty 0. Speed bonus up to 3 (server clock). Streak bonus 2 from the third valid round in a row.

## Checking answers
`server/data/*.txt` is the answer database, one file per category (`|` joins spellings of one answer). `server/validate.js` smooths over common Hinglish spellings and small typos. The server alone decides: unlisted answers are rejected (Chill accepts any word with the right letter). Nobody votes on or overrides answers. Answers must be typed in English letters.

## Modes
Classic and Blitz use the host's categories, Desi uses the Indian sets, Mixed uses everything. Hosts can add custom categories.

Rooms live in memory. A refreshed or dropped player keeps their seat for 60 seconds.

## Host powers
Lobby settings, start, remove a player, transfer host, end the game, and reopen the lobby after a game. No pause, skip or score control.
