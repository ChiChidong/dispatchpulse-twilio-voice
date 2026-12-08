/**
 * DispatchPulse — Voice AI Triage, Tool-Calling & ConversationRelay Protocol Brain
 * Handles real-time Twilio ConversationRelay events:
 *   setup | prompt | interrupt | dtmf | error
 * Supports zero-key deterministic voice tool engine OR BYOK OpenAI/Anthropic/Gemini LLM.
 */

export const TECHNICIANS = [
  { id: 'TECH-01', name: 'Marcus Chen', specialty: 'plumbing', etaMins: 28, phone: '+1-415-555-0142', available: true },
  { id: 'TECH-02', name: 'Elena Rivera', specialty: 'electrical', etaMins: 35, phone: '+1-415-555-0188', available: true },
  { id: 'TECH-03', name: 'David Kim', specialty: 'hvac', etaMins: 42, phone: '+1-415-555-0195', available: true },
  { id: 'TECH-04', name: 'Sarah Patel', specialty: 'general', etaMins: 50, phone: '+1-415-555-0177', available: true }
];

export const TENANTS = {
  '304': { unit: '304', name: 'Jordan Lee', building: 'Harborview Apartments', plan: 'Priority 24/7' },
  '512': { unit: '512', name: 'Hannah Cho', building: 'Harborview Apartments', plan: 'Standard' },
  '1108': { unit: '1108', name: 'Alex Morgan', building: 'Skyline Lofts', plan: 'Priority 24/7' }
};

export function classifyEmergency(utterance) {
  const txt = utterance.toLowerCase();
  if (/(gas\s*leak|smell\s*gas|fire|smoke|sparks|carbon\s*monoxide|flooding\s*fast|burst\s*pipe)/.test(txt)) {
    return {
      severity: 'P0_LIFE_SAFETY',
      category: /gas|fire|smoke|carbon/.test(txt) ? 'life_safety' : /spark/.test(txt) ? 'electrical' : 'plumbing',
      require911Warning: /(gas|fire|smoke|carbon\s*monoxide)/.test(txt),
      immediateDispatch: true
    };
  }
  if (/(water\s*leak|pipe|toilet|sink|flood|drain|clog)/.test(txt)) {
    return { severity: 'P1_URGENT', category: 'plumbing', require911Warning: false, immediateDispatch: true };
  }
  if (/(power\s*out|breaker|outlet|electric|shock|lights\s*dead)/.test(txt)) {
    return { severity: 'P1_URGENT', category: 'electrical', require911Warning: false, immediateDispatch: true };
  }
  if (/(heat|ac|air\s*conditioning|furnace|freezing|thermostat|hvac)/.test(txt)) {
    return { severity: 'P2_SAME_DAY', category: 'hvac', require911Warning: false, immediateDispatch: true };
  }
  return { severity: 'P3_ROUTINE', category: 'general', require911Warning: false, immediateDispatch: false };
}

export function extractUnitNumber(utterance) {
  const m = utterance.match(/(?:unit|apt|apartment|room|#)\s*([0-9]{2,4})/i) || utterance.match(/\b([1-9][0-9]{2,3})\b/);
  return m ? m[1] : null;
}

export class VoiceSessionManager {
  constructor() {
    this.sessions = new Map();
    this.dispatches = [];
  }

  createSession(callSid, from = '+1-415-555-0100') {
    const session = {
      callSid,
      from,
      startedAt: new Date().toISOString(),
      unit: null,
      tenant: null,
      issueSummary: null,
      triage: null,
      bookedTicket: null,
      interruptedCount: 0,
      turns: [],
      toolCalls: []
    };
    this.sessions.set(callSid, session);
    return session;
  }

  getSession(callSid) {
    return this.sessions.get(callSid) || this.createSession(callSid);
  }

  /**
   * Generates valid Twilio TwiML connecting an inbound call to ConversationRelay WebSocket.
   */
  static buildConversationRelayTwiml(wsUrl) {
    const escaped = wsUrl.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
    return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Connect>
    <ConversationRelay
      url="${escaped}"
      welcomeGreeting="Hi, this is DispatchPulse 24/7 Property Support. Tell me what is happening and your unit number so I can dispatch help right away."
      ttsProvider="ElevenLabs"
      transcriptionProvider="Deepgram"
      interruptible="true"
      dtmfDetection="true"
    />
  </Connect>
</Response>`;
  }

  /**
   * Processes one incoming Twilio ConversationRelay JSON message and returns outbound protocol frames.
   */
  async handleRelayEvent(callSid, event) {
    const session = this.getSession(callSid);

    if (event.type === 'setup') {
      session.from = event.from || session.from;
      session.turns.push({ role: 'system', text: `Call connected (${callSid} from ${session.from})`, ts: Date.now() });
      return { session, outboundFrames: [] };
    }

    if (event.type === 'interrupt') {
      session.interruptedCount += 1;
      session.turns.push({
        role: 'system',
        text: `Caller barged in after: "${(event.utteranceUntilInterrupt || '').slice(0, 60)}"`,
        ts: Date.now()
      });
      return { session, outboundFrames: [] };
    }

    if (event.type === 'dtmf') {
      const digit = String(event.digit || '');
      session.turns.push({ role: 'caller', text: `[DTMF Keypad: ${digit}]`, ts: Date.now() });
      let reply = `I received keypad ${digit}. Please tell me your unit number and issue, or press 0 to transfer to an on-call human supervisor.`;
      if (digit === '0') {
        session.toolCalls.push({ tool: 'escalate_to_human_supervisor', input: { callSid }, output: { status: 'queued_live_transfer' } });
        reply = 'Connecting you directly to our on-call human property supervisor now. Please stay on the line.';
      }
      session.turns.push({ role: 'agent', text: reply, ts: Date.now() });
      return {
        session,
        outboundFrames: [{ type: 'text', token: reply, last: true }]
      };
    }

    if (event.type === 'prompt') {
      const utterance = String(event.voicePrompt || '').trim();
      session.turns.push({ role: 'caller', text: utterance, ts: Date.now() });

      // Step 1: Extract unit & look up tenant record
      const detectedUnit = extractUnitNumber(utterance);
      if (detectedUnit && !session.unit) {
        session.unit = detectedUnit;
        const found = TENANTS[detectedUnit] || { unit: detectedUnit, name: 'Resident', building: 'Managed Property', plan: 'Standard' };
        session.tenant = found;
        session.toolCalls.push({ tool: 'lookup_tenant_record', input: { unit: detectedUnit }, output: found });
      }

      // Step 2: Classify emergency severity if issue mentioned
      const triaged = classifyEmergency(utterance);
      if (!session.triage || (triaged.severity === 'P0_LIFE_SAFETY') || (session.triage.severity === 'P3_ROUTINE' && triaged.severity !== 'P3_ROUTINE')) {
        if (utterance.length > 8) {
          session.triage = triaged;
          session.issueSummary = utterance;
          session.toolCalls.push({ tool: 'triage_emergency_severity', input: { utterance }, output: triaged });
        }
      }

      // Step 3: Build concise voice-first response (short sentences optimized for low-latency TTS)
      let reply = '';
      if (session.triage?.require911Warning) {
        session.toolCalls.push({ tool: 'trigger_safety_alert', input: { unit: session.unit || 'unknown', reason: 'gas_or_fire' }, output: { alerted: true } });
        reply = `Safety first: please evacuate immediately and call 911 right now. I am also alerting the building emergency supervisor${session.unit ? ` for unit ${session.unit}` : ''}. Are you safely outside?`;
      } else if (!session.unit) {
        reply = `Got it—I logged that as ${session.triage?.severity.replace('_', ' ') || 'a maintenance request'}. What is your unit number so I can verify your building and dispatch the right technician?`;
      } else if (!session.bookedTicket) {
        const tech = TECHNICIANS.find(t => t.specialty === session.triage?.category) || TECHNICIANS[3];
        const ticketId = `DP-${1000 + this.dispatches.length + 1}`;
        const ticket = {
          ticketId,
          unit: session.unit,
          resident: session.tenant?.name || 'Resident',
          severity: session.triage?.severity || 'P2_SAME_DAY',
          category: session.triage?.category || 'general',
          technician: tech.name,
          etaMins: tech.etaMins,
          issue: session.issueSummary,
          createdAt: new Date().toISOString()
        };
        session.bookedTicket = ticket;
        this.dispatches.unshift(ticket);
        session.toolCalls.push({ tool: 'book_technician_dispatch', input: { unit: session.unit, category: ticket.category }, output: ticket });
        reply = `Thank you, ${ticket.resident}. I created dispatch ticket ${ticketId} for unit ${ticket.unit}. ${tech.name} is assigned and arrives in about ${tech.etaMins} minutes. Do you need shutoff valve instructions while you wait?`;
      } else if (/(yes|valve|shutoff|where|help)/i.test(utterance)) {
        reply = `In ${session.tenant?.building || 'your building'}, the cold-water shutoff valve is under the kitchen sink on the right wall—turn it clockwise 90 degrees until it stops. ${session.bookedTicket.technician} is on the way. Anything else I can help with?`;
      } else {
        reply = `You are all set with ticket ${session.bookedTicket.ticketId}. We texted your ETA updates to your number. Have a safe evening!`;
      }

      session.turns.push({ role: 'agent', text: reply, ts: Date.now() });
      return {
        session,
        outboundFrames: [{ type: 'text', token: reply, last: true }]
      };
    }

    return { session, outboundFrames: [] };
  }
}
