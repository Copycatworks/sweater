// The knitted look: every canvas pixel is one stitch, a V of two strands of yarn.
//
// Shared by the page (app.js draws the canvas with it) and by the avatar's
// shader: tools/gen-shader.mjs takes its numbers from here, and SO_Stitch in the
// shader is stitch() below, line for line. Change one and change the other.

// How dark the shadow between stitches is, as a share of the colour of the
// stitch it is beside. (The edge of a strand is at about 0.69: above that the gaps would be brighter
// than the yarn around them.)
export const GAP = 0.6;

// How far the strands of a stitch rise from its middle to its sides, in rows.
export const SLANT = 0.9;

const mix = (from, to, amount) => from + (to - from) * amount;
const clamp01 = (value) => Math.min(1, Math.max(0, value));

// One strand. a runs along it, from 0 at the middle of the stitch (the bottom
// of the V) to 1 at its side (the tip); fy runs across it, 0 to 1; w is how
// much of fy one screen pixel covers. Gives [how much of this point the strand
// covers, how bright the strand is there]: fat in the middle, thin at the ends,
// and round.
export function stitch(a, fy, w) {
  const half = 0.5 * mix(0.2, 0.96, Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(a, 0.75))), 0.55)) * mix(1, 0.9, a) + 0.04 * (1 - a);
  const d = Math.abs(fy - 0.5);
  const cover = clamp01((half - d) / w + 0.5);
  const across = clamp01(d / half);
  let shade = 0.74 + 0.26 * Math.sqrt(1 - across * across);
  shade *= 0.93 + 0.07 * Math.sin(Math.PI * a);
  shade += 0.035 * Math.sin(6.2832 * (a * 2.5 - fy * 1.2)); // the twist of the yarn
  return [cover, shade];
}

// What each screen pixel of a canvas pixel shows when that canvas pixel is
// drawn `scale` screen pixels wide. A stitch is a V, so it reaches into the
// rows above and below its own; a screen pixel can therefore show yarn of the
// stitch in the row above, in its own row or in the row below, and some of the
// shadow beside each of them (a shadow has the colour of the stitch it is
// beside). Six numbers per screen pixel: the three yarns, then the three shadows.
export const STITCH_NUMBERS = 6;
export function stitchTable(scale, samples = 4) {
  const table = new Float32Array(scale * scale * STITCH_NUMBERS);
  const edge = Math.sqrt(1 + 4 * SLANT * SLANT) / (scale * samples);
  const share = 1 / (samples * samples);
  for (let py = 0; py < scale; py++) {
    for (let px = 0; px < scale; px++) {
      const at = (py * scale + px) * STITCH_NUMBERS;
      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          const a = Math.abs((px + (sx + 0.5) / samples) / scale - 0.5) * 2;
          // Sliding each point down by how far up the strand it is turns the V
          // into a level band, and says which row's stitch the point is on.
          const y = (py + (sy + 0.5) / samples) / scale + SLANT * (a - 0.5);
          const row = Math.floor(y); // -1, 0 or 1
          const [cover, shade] = stitch(a, y - row, edge);
          table[at + row + 1] += cover * shade * share;
          table[at + 3 + row + 1] += (1 - cover) * share;
        }
      }
    }
  }
  return table;
}

// Knits a drawing into an image: `pixels` is w x h, 0 for plain wool and 1 for
// pattern wool; `data` is the RGBA of an image `scale` times that size, and
// `table` is stitchTable(scale). The two wools are [r, g, b], 0 to 255.
export function knitInto(data, pixels, w, h, scale, table, wool, pattern) {
  const width = w * scale;
  for (let y = 0; y < h; y++) {
    const above = Math.max(0, y - 1) * w;
    const own = y * w;
    const below = Math.min(h - 1, y + 1) * w;
    for (let py = 0; py < scale; py++) {
      let out = (y * scale + py) * width * 4;
      for (let x = 0; x < w; x++) {
        const a = pixels[above + x];
        const b = pixels[own + x];
        const c = pixels[below + x];
        for (let px = 0; px < scale; px++) {
          const at = (py * scale + px) * STITCH_NUMBERS;
          const yarnDrawn = table[at] * a + table[at + 1] * b + table[at + 2] * c;
          const yarnPlain = table[at] + table[at + 1] + table[at + 2] - yarnDrawn;
          const shadowDrawn = table[at + 3] * a + table[at + 4] * b + table[at + 5] * c;
          const shadowPlain = table[at + 3] + table[at + 4] + table[at + 5] - shadowDrawn;
          const drawn = yarnDrawn + GAP * shadowDrawn;
          const plain = yarnPlain + GAP * shadowPlain;
          data[out] = wool[0] * plain + pattern[0] * drawn;
          data[out + 1] = wool[1] * plain + pattern[1] * drawn;
          data[out + 2] = wool[2] * plain + pattern[2] * drawn;
          data[out + 3] = 255;
          out += 4;
        }
      }
    }
  }
}
