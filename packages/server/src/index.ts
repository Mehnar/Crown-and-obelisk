import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import type { C2SMessage, S2CMessage } from './protocol.js';
import { RoomManager } from './room.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 4080);
const CLIENT_DIST = path.resolve(__dirname, '../../client/dist');

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.wasm': 'application/wasm',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function getCacheControl(relPath: string, ext: string): string {
  if (ext === '.html' || relPath.endsWith('manifest.json')) return 'no-store';
  if (relPath.startsWith('assets/')) return 'public, max-age=31536000, immutable';
  if (relPath.startsWith('sprites/') || relPath.startsWith('portraits/') || relPath.startsWith('models/')) {
    return 'public, max-age=0, must-revalidate';
  }
  return 'public, max-age=3600';
}

const roomManager = new RoomManager();

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];

  if (urlPath === '/health') {
    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    });
    if (req.method === 'HEAD') {
      res.end();
    } else {
      res.end(JSON.stringify({ ok: true, service: 'crown-and-obelisk' }));
    }
    return;
  }

  // Serve built static client files
  if (fs.existsSync(CLIENT_DIST)) {
    const safePath = path.normalize(urlPath).replace(/^(\.\.[/\\])+/, '');
    let filePath = path.join(CLIENT_DIST, safePath === '/' ? 'index.html' : safePath);

    if (
      !filePath.startsWith(CLIENT_DIST + path.sep) ||
      !fs.existsSync(filePath) ||
      fs.statSync(filePath).isDirectory()
    ) {
      filePath = path.join(CLIENT_DIST, 'index.html');
    }

    if (fs.existsSync(filePath)) {
      const stat = fs.statSync(filePath);
      if (stat.isFile()) {
        const ext = path.extname(filePath).toLowerCase();
        const relPath = path.relative(CLIENT_DIST, filePath).replace(/\\/g, '/');
        const cacheControl = getCacheControl(relPath, ext);
        const etag = `W/"${stat.size.toString(16)}-${Math.trunc(stat.mtimeMs).toString(16)}"`;
        const lastModified = stat.mtime.toUTCString();
        const ifNoneMatch = req.headers['if-none-match'];
        const matchesEtag =
          cacheControl !== 'no-store' &&
          typeof ifNoneMatch === 'string' &&
          ifNoneMatch.split(',').some((t) => t.trim() === etag);

        if (matchesEtag) {
          res.writeHead(304, {
            'Cache-Control': cacheControl,
            ETag: etag,
            'Last-Modified': lastModified,
          });
          res.end();
          return;
        }

        res.writeHead(200, {
          'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
          'Cache-Control': cacheControl,
          ETag: etag,
          'Last-Modified': lastModified,
        });
        if (req.method === 'HEAD') {
          res.end();
        } else {
          fs.createReadStream(filePath).pipe(res);
        }
        return;
      }
    }
  }

  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Crown & Obelisk server is running. Build packages/client to serve the UI.');
});

const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', (ws) => {
  ws.on('message', (data) => {
    let msg: C2SMessage;
    try {
      msg = JSON.parse(data.toString()) as C2SMessage;
    } catch {
      return;
    }

    if (msg.type === 'ping') {
      ws.send(JSON.stringify({ type: 'pong' } satisfies S2CMessage));
      return;
    }

    if (msg.type === 'leave_room') {
      roomManager.leaveRoom(ws);
      return;
    }

    if (msg.type === 'create_room') {
      roomManager.createRoom(ws, msg.name, msg.playerCount ?? 3, msg.sessionToken, msg.faction);
      return;
    }

    if (msg.type === 'join_room' || msg.type === 'reconnect') {
      roomManager.joinRoom(
        ws,
        msg.roomCode,
        msg.type === 'join_room' ? msg.name : 'Игрок',
        msg.sessionToken,
        msg.type === 'reconnect',
        msg.type === 'join_room' ? msg.faction : undefined,
      );
      return;
    }

    const ctx = roomManager.getRoomForSocket(ws);
    if (!ctx) return;

    const { room, playerId } = ctx;
    if (msg.type === 'set_faction') {
      const err = room.setFaction(playerId, msg.faction);
      if (err) room.sendTo(playerId, { type: 'toast', level: 'warn', text: err });
    } else if (msg.type === 'set_lobby_ready') {
      const err = room.setLobbyReady(playerId, msg.ready);
      if (err) room.sendTo(playerId, { type: 'toast', level: 'warn', text: err });
    } else if (msg.type === 'set_player_count') {
      const err = room.setPlayerCount(playerId, msg.playerCount);
      if (err) room.sendTo(playerId, { type: 'toast', level: 'warn', text: err });
    } else if (msg.type === 'add_bot') {
      const err = room.addBot(playerId);
      if (err) room.sendTo(playerId, { type: 'toast', level: 'warn', text: err });
    } else if (msg.type === 'set_slot_faction') {
      const err = room.setSlotFaction(playerId, msg.slotIndex, msg.faction);
      if (err) room.sendTo(playerId, { type: 'toast', level: 'warn', text: err });
    } else if (msg.type === 'toggle_bot') {
      const err = room.toggleBot(playerId, msg.slotIndex);
      if (err) room.sendTo(playerId, { type: 'toast', level: 'warn', text: err });
    } else if (msg.type === 'start_match') {
      const err = room.startMatch(playerId);
      if (err) room.sendTo(playerId, { type: 'toast', level: 'warn', text: err });
    } else if (msg.type === 'return_to_lobby' || msg.type === 'restart_match') {
      const err = room.returnToLobby(playerId);
      if (err) room.sendTo(playerId, { type: 'toast', level: 'warn', text: err });
    } else if (msg.type === 'planning_cmd') {
      room.handlePlanningCmd(playerId, msg.cmd);
    } else if (msg.type === 'battle_cmd') {
      room.handleBattleCmd(playerId, msg.cmd);
    } else if (msg.type === 'emote_dance') {
      room.handleEmoteDance(playerId);
    } else if (msg.type === 'toggle_pause') {
      room.handleTogglePause(playerId);
    }
  });

  ws.on('close', () => {
    roomManager.handleDisconnect(ws);
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[Crown & Obelisk] Server listening on http://0.0.0.0:${PORT} (ws: /ws)`);
});

const shutdown = () => {
  wss.close();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
