// Vibe Chat server
// Setup: npm install express socket.io
// Run:   node server.js
const path = require("path");
const http = require("http");
const express = require("express");
const { Server } = require("socket.io");

const PORT = process.env.PORT || 3000;
const MAX_NAME = 24;
const MAX_ROOM = 32;
const MAX_TEXT = 1000;
const HISTORY_LIMIT = 50;
const RATE_LIMIT = 5; // messages...
const RATE_WINDOW_MS = 3000; // ...per this window

const app = express();
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 1e4 });

// Put your frontend (index.html etc.) in ./public
app.use(express.static(path.join(__dirname, "public")));
app.get("/health", (req, res) => res.json({ ok: true }));

// In memory only: cleared on restart
const history = new Map(); // room -> messages[]

const clean = (value, max) =>
  typeof value === "string" ? value.trim().slice(0, max) : "";

const usersIn = (room) =>
  [...(io.sockets.adapter.rooms.get(room) || [])]
    .map((id) => io.sockets.sockets.get(id)?.data.name)
    .filter(Boolean);

function leaveRoom(socket) {
  const { room, name } = socket.data;
  if (!room) return;

  socket.leave(room);
  socket.data.room = null;
  socket.to(room).emit("system", `${name} left`);
  io.to(room).emit("users", usersIn(room));

  // Drop history for empty rooms so memory doesn't grow forever
  if (!io.sockets.adapter.rooms.has(room)) history.delete(room);
}

io.on("connection", (socket) => {
  let sentTimes = [];

  socket.on("join", (payload, ack) => {
    const reply = typeof ack === "function" ? ack : () => {};
    const name = clean(payload?.name, MAX_NAME);
    const room = clean(payload?.room, MAX_ROOM) || "lobby";
    if (!name) return reply({ ok: false, error: "Name is required" });

    leaveRoom(socket);

    const taken = usersIn(room).some(
      (n) => n.toLowerCase() === name.toLowerCase()
    );
    if (taken) return reply({ ok: false, error: "Name already taken" });

    socket.data.name = name;
    socket.data.room = room;
    socket.join(room);

    reply({ ok: true, room, history: history.get(room) || [] });
    socket.to(room).emit("system", `${name} joined`);
    io.to(room).emit("users", usersIn(room));
  });

  socket.on("message", (text, ack) => {
    const reply = typeof ack === "function" ? ack : () => {};
    const { room, name } = socket.data;
    const body = clean(text, MAX_TEXT);
    if (!room || !body) return reply({ ok: false, error: "Can't send" });

    const now = Date.now();
    sentTimes = sentTimes.filter((t) => now - t < RATE_WINDOW_MS);
    if (sentTimes.length >= RATE_LIMIT)
      return reply({ ok: false, error: "Slow down a bit" });
    sentTimes.push(now);

    const msg = { name, text: body, time: now };
    const log = history.get(room) || [];
    log.push(msg);
    if (log.length > HISTORY_LIMIT) log.shift();
    history.set(room, log);

    io.to(room).emit("message", msg);
    reply({ ok: true });
  });

  socket.on("typing", (isTyping) => {
    const { room, name } = socket.data;
    if (room) socket.to(room).emit("typing", { name, isTyping: !!isTyping });
  });

  socket.on("leave", () => leaveRoom(socket));
  socket.on("disconnecting", () => leaveRoom(socket));
});

server.listen(PORT, () => {
  console.log(`Vibe Chat running on http://localhost:${PORT}`);
});
