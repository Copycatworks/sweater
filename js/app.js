// The drawing page: tools, the two colours of wool, the canvas itself, and keeping it
// in step with everyone else through net.js.

import { CONFIG, W, H, PAPER, INK, resolveDatabaseUrl } from './config.js';
import { createNet } from './net.js';
import { createModelView } from './view3d.js';
import { knitInto, stitchTable } from './knit.js';
import { STAMPS } from './stamps.js';

const SCALE = 8; // the print canvas has 8 px per drawing pixel: room for the shape of a stitch
const UNDO_LIMIT = 40;

const pixels = new Uint8Array(W * H); // PAPER or INK
const printCanvas = document.getElementById('print');
printCanvas.width = W * SCALE;
printCanvas.height = H * SCALE;
const ctx = printCanvas.getContext('2d');

// The drawing as knitting, one stitch per drawing pixel, the way the avatar's shader shows it.
// Kept apart from the print canvas so that moving the hover outline doesn't mean knitting it again.
const knit = document.createElement('canvas');
knit.width = printCanvas.width;
knit.height = printCanvas.height;
const knitCtx = knit.getContext('2d');
const knitImage = knitCtx.createImageData(knit.width, knit.height);
const STITCH = stitchTable(SCALE);
const rgb = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
const WOOL = rgb(CONFIG.woolColor);
const PATTERN = rgb(CONFIG.patternColor);
let knitStale = true; // set whenever a pixel changes

const state = {
  tool: 'pen',
  color: INK,
  size: 1,
  stamp: 4, // which of STAMPS the stamp tool puts down
  hover: null,
  stroke: null, // Map of index -> { before, after } while a stroke is in progress
  last: null,
  view: 'shirt',
};
const undoStack = [];

// ---------- drawing the print ----------

let redrawQueued = false;

// A stitch is a V that reaches into the rows above and below its own, so each screen pixel
// mixes the yarn of up to three stitches of its column with the shadow beside each of them,
// which is a darker shade of that stitch's own colour.
function drawKnit() {
  knitInto(knitImage.data, pixels, W, H, SCALE, STITCH, WOOL, PATTERN);
  knitCtx.putImageData(knitImage, 0, 0);
}

function redraw() {
  redrawQueued = false;
  if (knitStale) {
    knitStale = false;
    drawKnit();
  }
  ctx.drawImage(knit, 0, 0);

  if (state.hover && state.tool === 'stamp') {
    // Show the snowflake where it would land.
    ctx.fillStyle = state.color === INK ? 'rgba(255, 255, 255, 0.8)' : 'rgba(96, 8, 12, 0.8)';
    for (const [dx, dy] of STAMPS[state.stamp].cells) {
      ctx.fillRect((state.hover.x + dx) * SCALE + 1, (state.hover.y + dy) * SCALE + 1, SCALE - 2, SCALE - 2);
    }
  } else if (state.hover && state.tool !== 'fill') {
    const [x0, y0, size] = footprint(state.hover);
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.95)';
    ctx.strokeRect(x0 * SCALE + 1, y0 * SCALE + 1, size * SCALE - 2, size * SCALE - 2);
    ctx.strokeStyle = 'rgba(17, 19, 24, 0.9)';
    ctx.strokeRect(x0 * SCALE - 1, y0 * SCALE - 1, size * SCALE + 2, size * SCALE + 2);
  }
  view.printChanged();
}

function queueRedraw() {
  if (redrawQueued) return;
  redrawQueued = true;
  requestAnimationFrame(redraw);
}

// ---------- painting ----------

function footprint(pixel) {
  const offset = Math.floor((state.size - 1) / 2);
  return [pixel.x - offset, pixel.y - offset, state.size];
}

function setPixel(index, color, outgoing) {
  const before = pixels[index];
  if (before === color) return;
  pixels[index] = color;
  outgoing.set(index, color);
  const entry = state.stroke.get(index);
  if (entry) entry.after = color;
  else state.stroke.set(index, { before, after: color });
}

function stamp(pixel, outgoing) {
  const [x0, y0, size] = footprint(pixel);
  const color = state.color;
  for (let y = y0; y < y0 + size; y++) {
    for (let x = x0; x < x0 + size; x++) {
      if (x >= 0 && x < W && y >= 0 && y < H) setPixel(y * W + x, color, outgoing);
    }
  }
}

// A snowflake, with the given pixel in its middle. Parts that fall off the canvas are left out.
function stampFlake(pixel, outgoing) {
  const color = state.color;
  for (const [dx, dy] of STAMPS[state.stamp].cells) {
    const x = pixel.x + dx;
    const y = pixel.y + dy;
    if (x >= 0 && x < W && y >= 0 && y < H) setPixel(y * W + x, color, outgoing);
  }
}

function line(from, to, outgoing) {
  let { x, y } = from;
  const dx = Math.abs(to.x - x);
  const dy = -Math.abs(to.y - y);
  const sx = x < to.x ? 1 : -1;
  const sy = y < to.y ? 1 : -1;
  let error = dx + dy;
  for (;;) {
    stamp({ x, y }, outgoing);
    if (x === to.x && y === to.y) break;
    const doubled = 2 * error;
    if (doubled >= dy) { error += dy; x += sx; }
    if (doubled <= dx) { error += dx; y += sy; }
  }
}

function flood(pixel, outgoing) {
  const target = pixels[pixel.y * W + pixel.x];
  const color = state.color;
  if (target === color) return;
  const stack = [pixel.y * W + pixel.x];
  while (stack.length) {
    const index = stack.pop();
    if (pixels[index] !== target) continue;
    setPixel(index, color, outgoing);
    const x = index % W;
    if (x > 0) stack.push(index - 1);
    if (x < W - 1) stack.push(index + 1);
    if (index >= W) stack.push(index - W);
    if (index < W * (H - 1)) stack.push(index + W);
  }
}

function commit(outgoing) {
  if (!outgoing.size) return;
  net.send(outgoing);
  knitStale = true;
  queueRedraw();
}

const handlers = {
  paintStart(pixel) {
    state.stroke = new Map();
    state.hover = null;
    const outgoing = new Map();
    if (state.tool === 'fill') flood(pixel, outgoing);
    else if (state.tool === 'stamp') stampFlake(pixel, outgoing);
    else stamp(pixel, outgoing);
    state.last = pixel;
    commit(outgoing);
  },
  paintMove(pixel) {
    if (!state.stroke || state.tool !== 'pen') return; // a fill or a snowflake goes down once, where the pointer went down
    if (!pixel) {
      state.last = null;
      return;
    }
    const outgoing = new Map();
    if (state.last && !pixel.jump) line(state.last, pixel, outgoing);
    else stamp(pixel, outgoing);
    state.last = pixel;
    commit(outgoing);
  },
  paintEnd() {
    if (state.stroke && state.stroke.size) {
      undoStack.push(state.stroke);
      if (undoStack.length > UNDO_LIMIT) undoStack.shift();
      undoButton.disabled = false;
    }
    state.stroke = null;
    state.last = null;
  },
  hover(pixel) {
    const same = pixel && state.hover && pixel.x === state.hover.x && pixel.y === state.hover.y;
    if (same || (!pixel && !state.hover)) return;
    state.hover = pixel;
    queueRedraw();
  },
};

function undo() {
  const stroke = undoStack.pop();
  undoButton.disabled = undoStack.length === 0;
  if (!stroke) return;
  const outgoing = new Map();
  for (const [index, { before, after }] of stroke) {
    // Leave alone anything somebody has painted over since.
    if (pixels[index] !== after) continue;
    pixels[index] = before;
    outgoing.set(index, before);
  }
  commit(outgoing);
}

// ---------- views ----------

const view = createModelView(document.getElementById('view3d'), printCanvas, {
  modelUrl: CONFIG.modelUrl,
  printRect: CONFIG.printRect,
  bodyColor: CONFIG.bodyColor,
  handlers,
});

// In the flat view, grey out the parts of the canvas that are not on the
// sweater. They can still be drawn on; it just never shows anywhere.
view.ready.then(() => {
  const mask = document.getElementById('mask');
  mask.width = printCanvas.width;
  mask.height = printCanvas.height;
  const maskCtx = mask.getContext('2d');
  maskCtx.fillStyle = 'rgba(126, 130, 142, 0.86)'; // strong enough to read as grey over the red wool
  maskCtx.fillRect(0, 0, mask.width, mask.height);
  maskCtx.globalCompositeOperation = 'destination-out';
  maskCtx.fillStyle = '#000'; // opaque, so the cut goes all the way through
  maskCtx.beginPath();
  view.traceIslands(maskCtx, mask.width, mask.height);
  maskCtx.fill();
  maskCtx.lineWidth = 2; // closes the hairlines between neighbouring triangles
  maskCtx.stroke();
}).catch(() => { /* the 3D view already reports a model that fails to load */ });

const flat = document.getElementById('flat');
const view3d = document.getElementById('view3d');
const hint = document.getElementById('hint');

function flatPixel(event) {
  const box = printCanvas.getBoundingClientRect();
  const x = Math.floor(((event.clientX - box.left) / box.width) * W);
  const y = Math.floor(((event.clientY - box.top) / box.height) * H);
  return x >= 0 && x < W && y >= 0 && y < H ? { x, y } : null;
}

let flatPainting = false;
printCanvas.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 && event.pointerType === 'mouse') return;
  const pixel = flatPixel(event);
  if (!pixel) return;
  printCanvas.setPointerCapture(event.pointerId);
  flatPainting = true;
  handlers.paintStart(pixel);
});
printCanvas.addEventListener('pointermove', (event) => {
  if (flatPainting) handlers.paintMove(flatPixel(event));
  else if (event.pointerType === 'mouse') handlers.hover(flatPixel(event));
});
function flatRelease() {
  if (flatPainting) handlers.paintEnd();
  flatPainting = false;
}
printCanvas.addEventListener('pointerup', flatRelease);
printCanvas.addEventListener('pointercancel', flatRelease);
printCanvas.addEventListener('pointerleave', () => {
  if (!flatPainting) handlers.hover(null);
});

function showHint() {
  if (state.view === 'flat') hint.textContent = 'The pieces of the sweater, laid flat. The grey parts are not on the sweater.';
  else if (state.tool === 'stamp') hint.textContent = 'Click on the sweater to stamp a snowflake. Drag elsewhere to turn. Scroll to zoom.';
  else hint.textContent = 'Drag on the sweater to draw. Drag elsewhere, or right-drag, to turn. Scroll to zoom.';
}

function selectView(name) {
  state.view = name;
  const isFlat = name === 'flat';
  flat.hidden = !isFlat;
  view3d.hidden = isFlat;
  document.getElementById('viewShirt').setAttribute('aria-pressed', String(!isFlat));
  document.getElementById('viewFlat').setAttribute('aria-pressed', String(isFlat));
  showHint();
  if (!isFlat) view.resize();
  queueRedraw();
}
document.getElementById('viewShirt').addEventListener('click', () => selectView('shirt'));
document.getElementById('viewFlat').addEventListener('click', () => selectView('flat'));

// ---------- tools ----------

const toolButtons = [...document.querySelectorAll('.tool')];
const sizeButtons = [...document.querySelectorAll('.size')];
const undoButton = document.getElementById('undo');
const palette = document.getElementById('palette');
const stampRow = document.getElementById('stamps');

function selectTool(tool) {
  state.tool = tool;
  for (const button of toolButtons) button.setAttribute('aria-pressed', String(button.dataset.tool === tool));
  document.body.dataset.tool = tool;
  // The stamp has snowflakes to choose from where the others have a brush size.
  document.getElementById('sizeGroup').hidden = tool === 'stamp';
  document.getElementById('stampGroup').hidden = tool !== 'stamp';
  showHint();
  queueRedraw();
}

function selectColor(color) {
  state.color = color;
  for (const swatch of palette.children) swatch.setAttribute('aria-pressed', String(Number(swatch.dataset.color) === color));
}

function selectStamp(index) {
  state.stamp = index;
  for (const button of stampRow.children) button.setAttribute('aria-pressed', String(Number(button.dataset.stamp) === index));
  queueRedraw();
}

function selectSize(size) {
  state.size = size;
  for (const button of sizeButtons) button.setAttribute('aria-pressed', String(Number(button.dataset.size) === size));
}

for (const [color, name, hex] of [[INK, 'White', CONFIG.patternColor], [PAPER, 'Red', CONFIG.woolColor]]) {
  const swatch = document.createElement('button');
  swatch.type = 'button';
  swatch.className = 'swatch';
  swatch.dataset.color = color;
  swatch.style.setProperty('--swatch', hex);
  swatch.textContent = name;
  swatch.addEventListener('click', () => selectColor(color));
  palette.append(swatch);
}

// A button per snowflake, each showing its shape pixel for pixel on a grid the size of the biggest.
const SVG = 'http://www.w3.org/2000/svg';
const stampGrid = Math.max(...STAMPS.map((stamp) => stamp.size));
STAMPS.forEach((stamp, index) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'stamp';
  button.dataset.stamp = index;
  button.title = stamp.name + ', ' + stamp.size + ' stitches wide';
  button.setAttribute('aria-label', button.title);
  const picture = document.createElementNS(SVG, 'svg');
  picture.setAttribute('viewBox', '0 0 ' + stampGrid + ' ' + stampGrid);
  picture.setAttribute('aria-hidden', 'true');
  const shape = document.createElementNS(SVG, 'path');
  const middle = (stampGrid - 1) / 2;
  shape.setAttribute('d', stamp.cells.map(([x, y]) => 'M' + (middle + x) + ' ' + (middle + y) + 'h1v1h-1z').join(''));
  picture.append(shape);
  button.append(picture);
  button.addEventListener('click', () => selectStamp(index));
  stampRow.append(button);
});

for (const button of toolButtons) button.addEventListener('click', () => selectTool(button.dataset.tool));
for (const button of sizeButtons) button.addEventListener('click', () => selectSize(Number(button.dataset.size)));
undoButton.addEventListener('click', undo);

window.addEventListener('keydown', (event) => {
  if (event.target instanceof HTMLInputElement) return;
  const key = event.key.toLowerCase();
  if ((event.ctrlKey || event.metaKey) && key === 'z') {
    event.preventDefault();
    undo();
  } else if (!event.ctrlKey && !event.metaKey && !event.altKey) {
    const tool = { b: 'pen', g: 'fill', s: 'stamp' }[key];
    if (tool) selectTool(tool);
    else if (key === 'x') selectColor(state.color === INK ? PAPER : INK);
  }
});

// ---------- network ----------

const statusElement = document.getElementById('status');
const STATUS_TEXT = {
  connecting: 'Connecting…',
  live: 'Live: your drawing goes to the sweater',
  retrying: 'Connection lost. Trying again…',
  practice: 'Practice mode: drawings stay in this browser',
};

const net = createNet({
  url: resolveDatabaseUrl(),
  onFull(full) {
    pixels.set(full);
    knitStale = true;
    queueRedraw();
  },
  onChange(changes) {
    for (const [index, color] of changes) pixels[index] = color;
    knitStale = true;
    queueRedraw();
  },
  onStatus(status) {
    statusElement.dataset.state = status;
    statusElement.textContent = STATUS_TEXT[status];
  },
});

selectTool('pen');
selectColor(INK);
selectSize(1);
selectStamp(state.stamp);
queueRedraw();
