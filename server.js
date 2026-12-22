const express = require('express');
const http = require('http');
const path = require('path');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 10_000 });
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'index.html')));

const ROOMS = ['chill', 'music', 'gaming', 'study'];
const EMOJIS = ['🔥', '😂', '💜', '💀'];
const history = Object.fromEntries(ROOMS.map(r => [r, []])); // resets on restart
let nextId = 1;

const clean = (v, max) => String(v ?? '').trim().slice(0, max);
const online = room => io.sockets.adapter.rooms.get(room)?.size || 0;
const sendCount = room => io.to(room).emit('online', online(room));

io.on('connection', socket => {
  let last = 0;

  socket.on('join', data => {
    const room = ROOMS.includes(data?.room) ? data.room : 'chill';
    const old = socket.data.room;
    if (old) { socket.leave(old); sendCount(old); }
    socket.data = { room, name: clean(data?.name, 20) || 'anon', avatar: clean(data?.avatar, 4) || '👾' };
    socket.join(room);
    socket.emit('history', history[room]);
    sendCount(room);
  });

  socket.on('message', value => {
    const { room, name, avatar } = socket.data;
    const text = clean(value, 500);
    if (!room || !text || Date.now() - last < 500) return; // simple anti-spam
    last = Date.now();
    const msg = { id: nextId++, from: socket.id, name, avatar, text, time: last, reactions: {} };
    history[room].push(msg);
    if (history[room].length > 100) history[room].shift();
    io.to(room).emit('message', msg);
  });

  socket.on('react', data => {
    const { room } = socket.data;
    const msg = history[room]?.find(m => m.id === data?.id);
    if (!msg || !EMOJIS.includes(data.emoji)) return;
    const users = new Set(msg.reactions[data.emoji]);
    users.has(socket.id) ? users.delete(socket.id) : users.add(socket.id);
    msg.reactions[data.emoji] = [...users];
    io.to(room).emit('reactions', { id: msg.id, reactions: msg.reactions });
  });

  socket.on('typing', () => {
    const { room, name } = socket.data;
    if (room) socket.to(room).emit('typing', name);
  });

  socket.on('disconnect', () => socket.data.room && sendCount(socket.data.room));
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Vibe Chat running on http://localhost:${PORT}`));
