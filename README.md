# DispatchPulse — 24/7 Emergency Property Maintenance Voice AI (Twilio ConversationRelay)

**Live Dashboard & Call Simulator:** https://dispatchpulse.chidong-speclab.workers.dev/  
**Live Twilio TwiML Webhook:** `POST https://dispatchpulse.chidong-speclab.workers.dev/twiml`  
**Live ConversationRelay WebSocket:** `wss://dispatchpulse.chidong-speclab.workers.dev/ws/conversation`

Built for the **Twilio Voice AI Hackathon** (Track 1: The Voice AI Agent).

## Overview
**DispatchPulse** connects inbound tenant emergency phone calls over **Twilio ConversationRelay WebSockets** (`Deepgram` STT + `ElevenLabs` TTS + barge-in interruption + DTMF keypad fallback) to a safety-gated, zero-dependency voice triage and technician dispatch engine.

## Core Capabilities
- **Twilio ConversationRelay TwiML & WebSocket:** Serves valid `<Connect><ConversationRelay .../></Connect>` TwiML at `/twiml` and handles real-time `setup`, `prompt`, `interrupt`, and `dtmf` JSON protocol frames over `WSS /ws/conversation`.
- **P0 Life-Safety Guardrail:** Immediately enforces 911 evacuation warnings and alerts building emergency supervisors on gas leak, smoke, fire, or carbon monoxide calls.
- **Automated Tenant Lookup & Technician Dispatch:** Extracts unit numbers from natural speech, verifies tenant priority plan, dispatches the matching trade specialist (plumbing / electrical / HVAC / general) with ETA, and gives verbal shutoff-valve instructions.
- **Barge-In & DTMF `0` Escalation:** Handles mid-sentence caller interruptions cleanly and immediately routes keypad `0` to an on-call human supervisor.

## Run Locally & Verify Tests
```bash
npm test          # 5/5 HTTP TwiML + RFC-6455 WebSocket E2E tests
node src/server.js
```
