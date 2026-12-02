// AI chat over iCloud (2026-12-01) — a text/photo/file chat that works even on the restricted
// school Wi-Fi where only Apple hosts are reachable, because the actual AI call happens on an
// always-on relay (the Classroom VM, not this user's PC) reached entirely through CloudKit, the
// same container iCloud Remote already uses.
//
// No API key needed: the relay answers with a shared chain of already-deployed keys (Groq first,
// then Gemini, then OpenRouter — see ai-relay.mjs), so sending works with nothing configured.
// Settings still lets the user set a personal key (saved as a per-room AIKey record) — the relay
// tries that FIRST if present, then falls back to the shared chain — but it's optional, never a
// gate on sending.
//
//   this app  --(AIReq, + optional AIKey)-->  CloudKit public DB  <--(poll)--  ai-relay.mjs
//   this app  <--(AIResp)--------------------  CloudKit public DB  <--(write)--  ai-relay.mjs
//
// No streaming — the relay polls, answers, writes the full answer once. This hook polls for
// the matching AIResp every ~1.5s until done or timeout (~60s), surfacing a simple "Thinking…"
// status in between. Needs a build with the native CloudKitRc module (hasNativeCK) at minimum;
// file/photo attachments additionally need hasAiAsset (putRecordWithAsset).
import { useState, useRef, useCallback, useEffect } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { hasNativeCK, nativePut, nativeGet, hasAiAsset, nativePutWithAsset } from './icloudNative';

const ROOM_KEY = 'aichat.room';
const GEMINI_KEY_STORAGE = 'aichat.geminikey';
const POLL_MS = 1500;
const TIMEOUT_MS = 60000;

function newRoomId() {
  const a = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let s = ''; for (let i = 0; i < 8; i++) s += a[Math.floor(Math.random() * a.length)];
  return s;
}

export function useAiChat() {
  const [room, setRoom] = useState(null);
  const [geminiKey, setGeminiKeyState] = useState('');
  const [keySaved, setKeySaved] = useState(false);
  const [messages, setMessages] = useState([]); // {role:'user'|'assistant', text, imageUri, pending, error}
  const seqRef = useRef(0);

  useEffect(() => {
    (async () => {
      let r = await AsyncStorage.getItem(ROOM_KEY);
      if (!r) { r = newRoomId(); await AsyncStorage.setItem(ROOM_KEY, r); }
      setRoom(r);
      const k = await AsyncStorage.getItem(GEMINI_KEY_STORAGE);
      if (k) { setGeminiKeyState(k); setKeySaved(true); }
    })();
  }, []);

  // Saves the key locally AND pushes it to CloudKit (AIKey, forceReplace by room) so the relay can
  // read it once and cache it — later questions never resend the key.
  const saveGeminiKey = useCallback(async (key) => {
    const k = (key || '').trim();
    if (!room) return { ok: false, error: 'Not ready yet — try again in a moment.' };
    if (!hasNativeCK) return { ok: false, error: 'Needs the installed app (not the web preview).' };
    try {
      await nativePut('AIKey', `aikey-${room}`, { room, key: k, ts: Date.now() });
      await AsyncStorage.setItem(GEMINI_KEY_STORAGE, k);
      setGeminiKeyState(k);
      setKeySaved(!!k);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  }, [room]);

  const pollForAnswer = useCallback(async (seq, msgId) => {
    const name = `airesp-${room}-${seq}`;
    const deadline = Date.now() + TIMEOUT_MS;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, POLL_MS));
      let recs;
      try { recs = await nativeGet([name]); } catch (e) { continue; }
      const rec = recs && recs[0];
      if (!rec) continue;
      if (Number(rec.done)) {
        setMessages((prev) => prev.map((m) => (m.id === msgId
          ? { ...m, pending: false, text: rec.error ? '' : (rec.text || ''), error: rec.error || null }
          : m)));
        return;
      }
    }
    setMessages((prev) => prev.map((m) => (m.id === msgId
      ? { ...m, pending: false, error: 'No answer after 60s — the relay may be down.' }
      : m)));
  }, [room]);

  // ask(text, attachment?) — attachment: { uri, mime } from an image/document picker.
  const ask = useCallback(async (text, attachment) => {
    if (!room) return { ok: false, error: 'Not ready yet.' };
    if (!hasNativeCK) return { ok: false, error: 'Needs the installed app (not the web preview).' };
    if (attachment && !hasAiAsset) return { ok: false, error: 'This build can’t attach files yet — update the app.' };

    const seq = Date.now() + (++seqRef.current % 1000); // monotonic-ish, unique per device
    const userMsgId = `u${seq}`;
    const askMsgId = `a${seq}`;
    setMessages((prev) => [
      ...prev,
      { id: userMsgId, role: 'user', text, imageUri: attachment ? attachment.uri : null },
      { id: askMsgId, role: 'assistant', text: '', pending: true },
    ]);

    try {
      const fields = { room, seq, text: text || '', ts: Date.now(), mime: attachment ? (attachment.mime || '') : '' };
      if (attachment) {
        await nativePutWithAsset('AIReq', `aireq-${room}-${seq}`, fields, attachment.uri, 'file');
      } else {
        await nativePut('AIReq', `aireq-${room}-${seq}`, fields);
      }
      pollForAnswer(seq, askMsgId); // fire and forget — updates `messages` as it resolves
      return { ok: true };
    } catch (e) {
      const msg = String((e && e.message) || e);
      setMessages((prev) => prev.map((m) => (m.id === askMsgId ? { ...m, pending: false, error: msg } : m)));
      return { ok: false, error: msg };
    }
  }, [room, pollForAnswer]);

  const clearMessages = useCallback(() => setMessages([]), []);

  return {
    ready: !!room && hasNativeCK,
    hasNativeCK, hasAiAsset,
    room, geminiKey, keySaved, saveGeminiKey,
    messages, ask, clearMessages,
  };
}
