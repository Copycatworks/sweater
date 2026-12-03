// The trim across the top of the page: a band of Fair Isle knitting in the sweater's own two
// wools, made with the same stitches the sweater is drawn with (knit.js).

import { CONFIG } from './config.js';
import { knitInto, stitchTable } from './knit.js';

const ROWS = 11;
const COLUMNS = 12; // the pattern repeats every 6; two repeats make the tile
const STITCH_PX = 4; // CSS pixels per stitch

// Dots, a row of diamonds with a dot in each, dots.
function drawn(x, y) {
  if (y === 1 || y === 9) return x % 2 === 0;
  const fromMiddle = y - 5;
  if (Math.abs(fromMiddle) > 2) return false;
  if (fromMiddle === 0 && x % 6 === 3) return true;
  return (x + fromMiddle + 6) % 6 === 0 || (x - fromMiddle + 6) % 6 === 0;
}

const trim = document.querySelector('.trim');
if (trim) {
  const scale = Math.round(STITCH_PX * Math.min(Math.max(window.devicePixelRatio || 1, 1), 3));
  const pixels = new Uint8Array(COLUMNS * ROWS);
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLUMNS; x++) pixels[y * COLUMNS + x] = drawn(x, y) ? 1 : 0;

  const canvas = document.createElement('canvas');
  canvas.width = COLUMNS * scale;
  canvas.height = ROWS * scale;
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(canvas.width, canvas.height);
  const rgb = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
  knitInto(image.data, pixels, COLUMNS, ROWS, scale, stitchTable(scale), rgb(CONFIG.woolColor), rgb(CONFIG.patternColor));
  ctx.putImageData(image, 0, 0);

  trim.style.backgroundImage = `url(${canvas.toDataURL()})`;
  trim.style.backgroundSize = `${COLUMNS * STITCH_PX}px ${ROWS * STITCH_PX}px`;
}
