const express = require("express");
const http = require("http");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static("public"));

const players = {};

io.on("connection", (socket) => {
  console.log("User connected:", socket.id);

  players[socket.id] = {
    id: socket.id,
    avatarPath: null
  };

  socket.emit("init", {
    id: socket.id,
    players
  });

  socket.broadcast.emit("playerJoined", players[socket.id]);

  socket.on("updateProfile", (data) => {
    if (!players[socket.id]) return;
    players[socket.id].avatarPath = data.avatarPath || null;

    io.emit("playerUpdated", players[socket.id]);
  });


  socket.on("disconnect", () => {
    console.log("User disconnected:", socket.id);
    delete players[socket.id];
    io.emit("playerLeft", socket.id);
  });
});

const PORT = 3000;
server.listen(PORT, () => {
  console.log("Server running at http://localhost:" + PORT);
});
