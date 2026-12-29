'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { URL } = require('url');
const WebSocket = require('ws');
const QRCode = require('qrcode');

const RoomManager = require('./roomManager');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function getLanIp() {
  const ifaces = os.networkInterfaces();
  for (const name of Object.keys(ifaces)) {
    for (const net of ifaces[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        return net.address;
      }
    }
  }
  return '127.0.0.1';
}

function createApp() {
  const roomManager = new RoomManager();

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = reqUrl.pathname;

    // Health check endpoint (used by Render)
    if (pathname === '/health' && req.method === 'GET') {
      const stats = roomManager.getStats();
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: true, ...stats, uptime: Math.round(process.uptime()) }));
      return;
    }

    // Info endpoint for Teacher Dashboard QR suggestion
    if (pathname === '/api/info' && req.method === 'GET') {
      const lanIp = getLanIp();
      const port = server.address() ? server.address().port : (process.env.PORT || 3000);
      const host = req.headers.host || `localhost:${port}`;
      const isLocal = host.startsWith('localhost') || host.startsWith('127.0.0.1');
      const proto = req.headers['x-forwarded-proto'] || 'http';
      const suggestedUrl = isLocal ? `http://${lanIp}:${port}` : `${proto}://${host}`;
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ lanIp, port, suggestedUrl }));
      return;
    }

    // QR Code SVG generator endpoint
    if (pathname === '/api/qr' && req.method === 'GET') {
      const targetUrl = reqUrl.searchParams.get('url') || `http://${getLanIp()}:${process.env.PORT || 3000}`;
      try {
        const svg = await QRCode.toString(targetUrl.slice(0, 300), {
          type: 'svg',
          margin: 2,
          color: { dark: '#060914', light: '#ffffff' },
        });
        res.writeHead(200, { 'Content-Type': 'image/svg+xml; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(svg);
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Không tạo được mã QR' }));
      }
      return;
    }

    // Teacher Reset All Rooms endpoint
    if (pathname === '/api/reset' && req.method === 'POST') {
      roomManager.resetAllRooms();
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: true }));
      return;
    }

    // Static file serving
    let relPath = pathname;
    if (relPath === '/' || relPath === '/index.html') relPath = 'index.html';
    else if (relPath === '/teacher' || relPath === '/teacher/') relPath = 'teacher.html';
    else relPath = relPath.replace(/^\/+/, '');

    const resolved = path.resolve(PUBLIC_DIR, relPath);
    if (!resolved.startsWith(PUBLIC_DIR)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }

    fs.readFile(resolved, (err, content) => {
      if (err) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not found');
        return;
      }
      const ext = path.extname(resolved).toLowerCase();
      const mime = MIME_TYPES[ext] || 'application/octet-stream';
      const cache = ext === '.html' ? 'no-cache' : 'public, max-age=300';
      res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': cache });
      res.end(content);
    });
  });

  const wss = new WebSocket.Server({
    server,
    path: '/ws',
    perMessageDeflate: false,
    maxPayload: 16384,
  });

  wss.on('connection', (ws, req) => {
    const reqUrl = new URL(req.url || '/ws', 'http://localhost');
    const isTeacher = reqUrl.searchParams.get('role') === 'teacher';
    ws.isAlive = true;
    ws.isTeacher = isTeacher;

    ws.on('pong', () => {
      ws.isAlive = true;
    });

    if (isTeacher) {
      roomManager.addTeacher(ws);
    }

    ws.on('message', (data) => {
      if (ws.isTeacher) return;
      let msg;
      try {
        msg = JSON.parse(data.toString());
      } catch {
        return;
      }
      roomManager.handlePlayerMessage(ws, msg);
    });

    ws.on('close', () => {
      if (ws.isTeacher) {
        roomManager.removeTeacher(ws);
      } else if (ws.playerId) {
        roomManager.removePlayer(ws.playerId);
      }
    });

    ws.on('error', () => {
      if (ws.isTeacher) {
        roomManager.removeTeacher(ws);
      } else if (ws.playerId) {
        roomManager.removePlayer(ws.playerId);
      }
    });
  });

  // Keepalive ping/pong every 25s (prevents proxy/Render idle drops)
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      ws.ping();
    }
  }, 25000);

  wss.on('close', () => clearInterval(heartbeat));

  return {
    server,
    wss,
    roomManager,
    start(port = Number(process.env.PORT) || 3000, host = '0.0.0.0') {
      roomManager.start();
      return new Promise((resolve) => {
        server.listen(port, host, () => resolve(server.address()));
      });
    },
    close() {
      roomManager.stop();
      clearInterval(heartbeat);
      return new Promise((resolve) => {
        for (const ws of wss.clients) ws.terminate();
        wss.close(() => {
          server.close(() => resolve());
        });
      });
    },
  };
}

if (require.main === module) {
  const app = createApp();
  const port = Number(process.env.PORT) || 3000;
  app.start(port, '0.0.0.0').then((addr) => {
    const lanIp = getLanIp();
    console.log(`🚀 NEON TANK Server đang chạy!`);
    console.log(`   Local:   http://localhost:${addr.port}`);
    console.log(`   LAN:     http://${lanIp}:${addr.port}`);
    console.log(`   Teacher: http://localhost:${addr.port}/teacher`);
  });

  const shutdown = () => {
    console.log('\nĐang tắt server...');
    app.close().then(() => process.exit(0));
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

module.exports = { createApp, getLanIp };
