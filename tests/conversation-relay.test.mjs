import assert from 'node:assert/strict';
import net from 'node:net';
import crypto from 'node:crypto';
import { createDispatchServer } from '../src/server.js';

console.log('Running DispatchPulse (Twilio Voice AI Hackathon) Integration Tests...');

const server = createDispatchServer();
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();

try {
  // Test 1: TwiML webhook returns valid Twilio ConversationRelay XML
  const twimlRes = await fetch(`http://127.0.0.1:${port}/twiml`, { method: 'POST' });
  assert.equal(twimlRes.status, 200);
  const xml = await twimlRes.text();
  assert.match(xml, /<ConversationRelay/);
  assert.match(xml, /ws:\/\/127\.0\.0\.1:\d+\/ws\/conversation/);
  console.log('  [PASS] Test 1: POST /twiml returns valid Twilio ConversationRelay TwiML');

  // Test 2: Full burst-pipe call triage + unit lookup + dispatch ticket via HTTP simulator
  const r1 = await fetch(`http://127.0.0.1:${port}/api/simulate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ callSid: 'CA_TEST_1', event: { type: 'prompt', voicePrompt: 'Burst pipe leaking fast in unit 304!' } })
  }).then(r => r.json());
  assert.equal(r1.session.unit, '304');
  assert.equal(r1.session.bookedTicket.technician, 'Marcus Chen');
  assert.equal(r1.outboundFrames[0].type, 'text');
  assert.match(r1.outboundFrames[0].token, /DP-1001/);
  console.log('  [PASS] Test 2: Unit lookup + P0 plumbing dispatch booked (Marcus Chen)');

  // Test 3: P0 Gas Leak enforces immediate 911 evacuation warning
  const r2 = await fetch(`http://127.0.0.1:${port}/api/simulate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ callSid: 'CA_TEST_GAS', event: { type: 'prompt', voicePrompt: 'I smell gas in unit 1108' } })
  }).then(r => r.json());
  assert.equal(r2.session.triage.require911Warning, true);
  assert.match(r2.outboundFrames[0].token, /911/);
  console.log('  [PASS] Test 3: Life-safety gas leak triggers immediate 911 warning');

  // Test 4: DTMF 0 triggers human supervisor escalation
  const r3 = await fetch(`http://127.0.0.1:${port}/api/simulate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ callSid: 'CA_TEST_DTMF', event: { type: 'dtmf', digit: '0' } })
  }).then(r => r.json());
  assert.match(r3.outboundFrames[0].token, /supervisor/i);
  console.log('  [PASS] Test 4: DTMF "0" keypad routes to human supervisor');

  // Test 5: Real RFC-6455 WebSocket handshake + ConversationRelay prompt round-trip
  await new Promise((resolve, reject) => {
    const sock = net.connect(port, '127.0.0.1', () => {
      const wsKey = crypto.randomBytes(16).toString('base64');
      sock.write(
        `GET /ws/conversation HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\n` +
        `Upgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${wsKey}\r\nSec-WebSocket-Version: 13\r\n\r\n`
      );
    });
    let upgraded = false;
    sock.on('data', (buf) => {
      if (!upgraded) {
        const head = buf.toString('utf8');
        assert.match(head, /101 Switching Protocols/);
        upgraded = true;
        // Send masked client text frame
        const msg = Buffer.from(JSON.stringify({ type: 'prompt', callSid: 'CA_WS_1', voicePrompt: 'AC broken in unit 512' }));
        const mask = crypto.randomBytes(4);
        const masked = Buffer.from(msg);
        for (let i = 0; i < masked.length; i++) masked[i] ^= mask[i % 4];
        const hdr = Buffer.from([0x81, 0x80 | msg.length]);
        sock.write(Buffer.concat([hdr, mask, masked]));
      } else {
        // Unmasked server frame
        const lenByte = buf[1] & 0x7f;
        const offset = lenByte === 126 ? 4 : 2;
        const json = JSON.parse(buf.subarray(offset).toString('utf8'));
        assert.equal(json.type, 'text');
        assert.match(json.token, /David Kim/);
        sock.destroy();
        resolve();
      }
    });
    sock.on('error', reject);
  });
  console.log('  [PASS] Test 5: Real RFC-6455 WebSocket ConversationRelay prompt round-trip passed');

  console.log('\nALL 5 TWILIO VOICE AI CONVERSATIONRELAY TESTS PASSED!');
} finally {
  server.close();
}
