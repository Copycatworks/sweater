// Shared settings for the drawing page.
//
// The canvas size and the key format are also baked into the relay
// (relay/relay.mjs) and the Unity shader (tools/gen-shader.mjs), so change
// them in all three places or not at all.

export const CONFIG = {
  // Firebase Realtime Database URL, with no trailing slash, for example
  // "https://my-shirt-default-rtdb.firebaseio.com".
  // Left empty, the page runs in practice mode (drawings stay in this browser).
  // On localhost the page uses the dev server's stand-in database instead
  // (tools/dev-server.mjs), unless the address ends in ?live.
  databaseUrl: 'https://shirt-online-default-rtdb.firebaseio.com',

  // The model shown on the page, made from the avatar's FBX by tools/build-model.mjs.
  modelUrl: 'models/avatar.bin',

  // Where the canvas sits in the painted mesh's UV space: [x, y, width, height].
  // Must be the same four numbers as "Print area in UV space" on the avatar's
  // Shirt Online material, or the page and the avatar will disagree about
  // where a pixel goes. [0, 0, 1, 1] is the mesh's whole UV sheet.
  printRect: [0, 0, 1, 1],

  // The two colours of wool: the plain one, and the one a drawing is knitted in.
  // tools/gen-shader.mjs uses them as the defaults of the avatar's material
  // ("Wool" and "Pattern wool"); changing them on a material that already
  // exists is done in Unity.
  woolColor: '#c4161c',
  patternColor: '#f6f1e7',

  // Colour of the rest of the avatar on the page.
  bodyColor: '#6f7684',
};

export const W = 128;
export const H = 128;

// A pixel is 0 (paper: nothing drawn, plain wool) or 1 (ink: drawn, pattern wool).
export const PAPER = 0;
export const INK = 1;

// An inked pixel is stored under "p" + its index (y * 128 + x) as five octal
// digits, with the value 1. Paper pixels are simply absent. Every valid key
// matches /^p[0-3][0-7]{4}$/ and nothing else does.
export function keyOf(index) {
  return 'p' + index.toString(8).padStart(5, '0');
}

export function indexOf(key) {
  if (!/^p[0-3][0-7]{4}$/.test(key)) return -1;
  return parseInt(key.slice(1), 8);
}

export function resolveDatabaseUrl() {
  const query = new URLSearchParams(location.search);
  if (query.has('practice')) return '';
  const local = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  if (local && !query.has('live')) return location.origin + '/db';
  return CONFIG.databaseUrl.replace(/\/+$/, '');
}
