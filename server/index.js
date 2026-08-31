const path = require('path');
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const { registerHandlers } = require('./roomManager');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' },
});

const PORT = process.env.PORT || 3000;

app.use(express.static(path.join(__dirname, '..', 'public')));
app.use('/shared', express.static(path.join(__dirname, '..', 'shared')));

app.get('/health', (req, res) => {
  res.json({ ok: true });
});

io.on('connection', (socket) => {
  registerHandlers(io, socket);
});

server.listen(PORT, () => {
  console.log(`2 Truths 1 Lie server running at http://localhost:${PORT}`);
});
