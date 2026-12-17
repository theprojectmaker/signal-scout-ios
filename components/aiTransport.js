// Sending one AI question and waiting for its answer. No React and no native code in here, so it can be tested in Node.
//
// io.put(recordType, recordName, fields, timeoutMs) and io.get(names, timeoutMs) -> [{ recordName, ...fields }]
// io.signed: true = the signed web route (the relay's fast mailbox); false = the phone's own iCloud connection.
//
// The relay looks 16 fixed records (aiq-0..15) up by name a few times a second, because a CloudKit search only finds a
// new record ~20 s late. Nothing here ever runs twice on the relay: it remembers room + seq, so resending is safe.
const SLOTS = 16;
const PART = 300000;                 // base64 characters per record: small enough to resend quickly on slow Wi-Fi
export const MAX_FILE_B64 = PART * 20;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const NO_NET = 'Could not reach iCloud. Check the Wi-Fi and try again.';
export const NO_ANSWER = 'The AI did not answer in time. Try again.';

async function insist(fn, until, cancelled) {
  for (let i = 0; ; i++) {
    if (cancelled()) throw new Error('cancelled');
    try { return await fn(); }
    catch (e) {
      if (/could not sign|\b401\b/i.test(String(e && e.message))) throw new Error('iCloud refused the request. Check the date and time on this device.');
      if (Date.now() > until) throw new Error(NO_NET);
      await sleep(Math.min(2000, 300 * (i + 1)));
    }
  }
}

// job: { room, seq, q, h: [{ r: 'u'|'a', t }], b64, mime }. onStage('sending' | 'sent' | 'thinking').
// Resolves { text } or { error }.
export async function runQuestion(io, job, onStage = () => {}, cancelled = () => false, resumeOnly = false) {
  const { room, seq } = job;
  const answerName = `airesp-${room}-${seq}`;
  let lastWrite = 0, body = null;
  const ask = (until) => {
    lastWrite = Date.now();
    const name = io.signed ? `aiq-${Math.floor(Math.random() * SLOTS)}` : `aireq-${room}-${seq}`;
    return insist(() => io.put('AIReq', name, { room, seq, text: body, ts: io.signed ? 0 : Date.now(), mime: job.mime || '' }, 8000), until, cancelled);
  };
  try {
    if (!resumeOnly) {
      onStage('sending');
      const parts = [];
      for (let i = 0; job.b64 && i < job.b64.length; i += PART) parts.push(job.b64.slice(i, i + PART));
      const until = Date.now() + 30000 + parts.length * 15000;
      let next = 0;
      const worker = async () => {
        while (next < parts.length) {
          const i = next++;
          await insist(() => io.put('AIReq', `aip-${room}-${i}`, { room, seq, text: parts[i], ts: 0, mime: '' }, 25000), until, cancelled);
        }
      };
      await Promise.all([worker(), worker(), worker()]);
      body = JSON.stringify({ v: 2, q: job.q || '', h: job.h || [], ...(parts.length ? { file: { n: parts.length, mime: job.mime || 'image/jpeg' } } : {}) });
      await ask(until);
      onStage('sent');
    }
    let deadline = Date.now() + 60000, acked = false, reads = 0;
    while (Date.now() < deadline) {
      await sleep(450);
      if (cancelled()) return { error: 'cancelled' };
      let rec = null;
      try { rec = (await io.get([answerName], 6000))[0]; reads++; } catch (e) { continue; }
      if (rec && Number(rec.done)) return rec.error ? { error: String(rec.error) } : { text: String(rec.text || '') };
      if (rec && !acked) { acked = true; onStage('thinking'); deadline = Math.max(deadline, Date.now() + 75000); }
      if (!rec && io.signed && body && Date.now() - lastWrite > 6000) { try { await ask(Date.now()); } catch (e) { /* next round */ } }
    }
    return { error: reads ? NO_ANSWER : NO_NET };
  } catch (e) { return { error: String((e && e.message) || e) }; }
}

// The last few turns, trimmed, so follow-up questions make sense without slowing the answer down.
export function historyFor(messages) {
  return messages.filter((m) => !m.pending && !m.error && (m.text || m.imageUri)).slice(-6)
    .map((m) => ({ r: m.role === 'assistant' ? 'a' : 'u', t: (m.text || '(sent a photo)').slice(0, 1200) }));
}
