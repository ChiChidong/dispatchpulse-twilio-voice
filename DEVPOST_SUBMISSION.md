# Twilio Voice AI Hackathon Submission Kit — `DispatchPulse` (\$30,000 USD)

- **Hackathon:** Twilio Voice AI Hackathon (Devpost)
- **Deadline:** **January 25, 2027, 5:00 PM PST**
- **Prizes:** Track 1 1st \$7,500 / 2nd \$3,000 + **6 Honorable Mentions × \$1,500** (10 cash winners!)
- **Track:** **Track 1: The Voice AI Agent**

---

## 1. Go-Live with Real Twilio Phone Number (3 Minutes)
1. Start the zero-dependency server: `node src/server.js` (runs on port `3000`).
2. Expose via Cloudflare Tunnel (`cloudflared tunnel --url http://localhost:3000`) or deploy to Railway/Render/Fly.io.
3. In Twilio Console → Phone Numbers → Active Numbers → Voice Configuration → "A call comes in" Webhook: set `POST https://<your-public-host>/twiml`.
4. Call your Twilio number and speak *"There's a burst pipe in unit 304!"* — watch the live dashboard (`https://<your-public-host>/`) log the ConversationRelay stream, tenant lookup, and technician dispatch ticket!

## 2. Copy-Paste Devpost Overview
- **Project Name:** `DispatchPulse — 24/7 Emergency Property Maintenance Voice AI via Twilio ConversationRelay`
- **What it does:** Connects inbound tenant emergency phone calls over **Twilio ConversationRelay WebSockets** (`Deepgram` STT + `ElevenLabs` TTS + barge-in interruption + DTMF keypad fallback) to a deterministic safety-gated voice dispatch engine. Automatically enforces immediate 911 evacuation guidance on P0 gas/fire calls, verifies tenant unit records, dispatches the matching specialty technician (plumbing/electrical/HVAC) with ETA, provides verbal shutoff-valve instructions, and routes DTMF `0` directly to human supervisors.
