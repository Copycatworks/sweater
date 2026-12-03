// Talks to the shared canvas. There is no SDK: Firebase's Realtime Database
// speaks plain HTTP, so reading is an EventSource stream and writing is a PATCH.
//
//   const net = createNet({ url, onFull, onChange, onStatus });
//   net.send(new Map([[pixelIndex, 0 or 1], ...]));
//
// onFull(Uint8Array)        the whole canvas (on connect, and after a reconnect)
// onChange(Map)             pixels someone changed (our own come back too)
// onStatus(state)           'connecting' | 'live' | 'retrying' | 'practice'

import { W, H, keyOf, indexOf } from './config.js';

const PRACTICE_KEY = 'shirt-online-practice-bw';
const FLUSH_MS = 70;

function decodeColor(value) {
  return value === 1 ? 1 : 0;
}

function practiceNet({ onFull, onStatus }) {
  const pixels = new Uint8Array(W * H);
  try {
    const saved = JSON.parse(localStorage.getItem(PRACTICE_KEY) || 'null');
    if (Array.isArray(saved) && saved.length === pixels.length) pixels.set(saved.map(decodeColor));
  } catch { /* a blank canvas is a fine fallback */ }
  queueMicrotask(() => {
    onStatus('practice');
    onFull(pixels.slice());
  });
  return {
    send(changes) {
      for (const [index, color] of changes) pixels[index] = color;
      try { localStorage.setItem(PRACTICE_KEY, JSON.stringify(Array.from(pixels))); } catch { /* storage full or blocked */ }
    },
  };
}

export function createNet({ url, onFull, onChange, onStatus }) {
  if (!url) return practiceNet({ onFull, onStatus });

  const endpoint = url + '/canvas.json';
  let pending = new Map();
  let flushTimer = 0;
  let sending = false;

  onStatus('connecting');
  const stream = new EventSource(endpoint);

  function applyEvent(raw, isPatch) {
    let message;
    try { message = JSON.parse(raw); } catch { return; }
    if (!message) return;
    const { path, data } = message;
    if (path === '/' && !isPatch) {
      const pixels = new Uint8Array(W * H);
      for (const [key, value] of Object.entries(data || {})) {
        const index = indexOf(key);
        if (index >= 0) pixels[index] = decodeColor(value);
      }
      onFull(pixels);
      return;
    }
    const changes = new Map();
    if (path === '/') {
      for (const [key, value] of Object.entries(data || {})) {
        const index = indexOf(key);
        if (index >= 0) changes.set(index, decodeColor(value));
      }
    } else {
      const index = indexOf(path.slice(1));
      if (index >= 0) changes.set(index, decodeColor(data));
    }
    if (changes.size) onChange(changes);
  }

  stream.addEventListener('open', () => onStatus('live'));
  stream.addEventListener('put', (event) => applyEvent(event.data, false));
  stream.addEventListener('patch', (event) => applyEvent(event.data, true));
  // EventSource reconnects by itself, and the server then sends the whole canvas again.
  stream.addEventListener('error', () => onStatus('retrying'));

  async function flush() {
    flushTimer = 0;
    if (sending || !pending.size) return;
    const batch = pending;
    pending = new Map();
    const body = {};
    // null deletes the key, so a paper pixel takes no space in the database.
    for (const [index, color] of batch) body[keyOf(index)] = color || null;
    sending = true;
    try {
      const response = await fetch(endpoint, { method: 'PATCH', body: JSON.stringify(body) });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      if (stream.readyState === EventSource.OPEN) onStatus('live');
    } catch {
      // Keep the pixels for the next try, unless they were painted over since.
      for (const [index, color] of batch) if (!pending.has(index)) pending.set(index, color);
      onStatus('retrying');
      flushTimer = setTimeout(flush, 2000);
    } finally {
      sending = false;
    }
    if (pending.size && !flushTimer) flushTimer = setTimeout(flush, FLUSH_MS);
  }

  return {
    send(changes) {
      for (const [index, color] of changes) pending.set(index, color);
      if (!flushTimer) flushTimer = setTimeout(flush, FLUSH_MS);
    },
  };
}
