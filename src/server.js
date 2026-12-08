/**
 * DispatchPulse — Zero-Dependency Node.js Twilio ConversationRelay HTTP + RFC-6455 WebSocket Server
 * Endpoints:
 *   GET  /                    -> Live Dispatch Telemetry & ConversationRelay Call Simulator Dashboard
 *   POST /twiml               -> Twilio Voice Webhook returning <Connect><ConversationRelay .../></Connect>
 *   POST /api/simulate        -> Simulate ConversationRelay event from dashboard UI
 *   GET  /api/state           -> Live active sessions & dispatched technician tickets
 *   WS   /ws/conversation     -> Real Twilio ConversationRelay WebSocket endpoint (RFC 6455)
 */

import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { VoiceSessionManager } from './voice-agent.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.resolve(__dirname, '../public');
const manager = new VoiceSessionManager();

// Minimal RFC 6455 WebSocket Frame Helpers (Zero npm dependencies!)
function encodeWsTextFrame(str) {
  const payload = Buffer.from(str, 'utf8');
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.from([0x81, len]);
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function decodeWsFrames(buffer) {
  const messages = [];
  let offset = 0;
  while (offset + 2 <= buffer.length) {
    const opcode = buffer[offset] & 0x0f;
    const masked = (buffer[offset + 1] & 0x80) !== 0;
    let payloadLen = buffer[offset + 1] & 0x7f;
    let cursor = offset + 2;

    if (payloadLen === 126) {
      if (cursor + 2 > buffer.length) break;
      payloadLen = buffer.readUInt16BE(cursor);
      cursor += 2;
    } else if (payloadLen === 127) {
      if (cursor + 8 > buffer.length) break;
      payloadLen = Number(buffer.readBigUInt64BE(cursor));
      cursor += 8;
    }

    const maskLen = masked ? 4 : 0;
    if (cursor + maskLen + payloadLen > buffer.length) break;

    const mask = masked ? buffer.subarray(cursor, cursor + 4) : null;
    cursor += maskLen;
    const payload = Buffer.from(buffer.subarray(cursor, cursor + payloadLen));
    if (mask) {
      for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
    }
    offset = cursor + payloadLen;
    if (opcode === 0x01) messages.push(payload.toString('utf8'));
    if (opcode === 0x08) messages.push('__CLOSE__');
  }
  return { messages, remaining: buffer.subarray(offset) };
}

export function createDispatchServer() {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

    if (req.method === 'POST' && url.pathname === '/twiml') {
      const host = req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000';
      const proto = req.headers['x-forwarded-proto'] === 'https' ? 'wss' : 'ws';
      const twiml = VoiceSessionManager.buildConversationRelayTwiml(`${proto}://${host}/ws/conversation`);
      res.writeHead(200, { 'Content-Type': 'text/xml; charset=utf-8' });
      res.end(twiml);
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/state') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        activeSessions: Array.from(manager.sessions.values()),
        dispatches: manager.dispatches
      }));
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/simulate') {
      let body = '';
      for await (const chunk of req) body += chunk;
      try {
        const { callSid = 'CA_DEMO_001', event } = JSON.parse(body || '{}');
        const out = await manager.handleRelayEvent(callSid, event);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(out));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
      return;
    }

    // Serve static dashboard UI
    const fp = path.join(publicDir, url.pathname === '/' ? 'index.html' : url.pathname.slice(1));
    if (fs.existsSync(fp) && fs.statSync(fp).isFile()) {
      const ext = path.extname(fp);
      const mime = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.css': 'text/css' };
      res.writeHead(200, { 'Content-Type': mime[ext] || 'application/octet-stream' });
      fs.createReadStream(fp).pipe(res);
      return;
    }

    res.writeHead(404);
    res.end('Not found');
  });

  // Real Twilio ConversationRelay WebSocket Upgrade Handler
  server.on('upgrade', (req, socket) => {
    const key = req.headers['sec-websocket-key'];
    if (!key) { socket.destroy(); return; }
    const accept = crypto
      .createHash('sha1')
      .update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
      .digest('base64');

    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
    );

    let callSid = `CA_${Date.now()}`;
    let rxBuf = Buffer.alloc(0);

    socket.on('data', async (chunk) => {
      rxBuf = Buffer.concat([rxBuf, chunk]);
      const { messages, remaining } = decodeWsFrames(rxBuf);
      rxBuf = remaining;

      for (const msg of messages) {
        if (msg === '__CLOSE__') { socket.end(); return; }
        try {
          const event = JSON.parse(msg);
          if (event.callSid) callSid = event.callSid;
          const { outboundFrames } = await manager.handleRelayEvent(callSid, event);
          for (const frame of outboundFrames) {
            socket.write(encodeWsTextFrame(JSON.stringify(frame)));
          }
        } catch (err) {
          socket.write(encodeWsTextFrame(JSON.stringify({ type: 'text', token: 'Sorry, could you repeat that?', last: true })));
        }
      }
    });
  });

  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 3000);
  createDispatchServer().listen(port, () => {
    console.log(`DispatchPulse Twilio ConversationRelay server listening on http://127.0.0.1:${port}`);
    console.log(`  TwiML Webhook : POST http://127.0.0.1:${port}/twiml`);
    console.log(`  WebSocket URL : ws://127.0.0.1:${port}/ws/conversation`);
  });
}
