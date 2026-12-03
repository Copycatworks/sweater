// Snowflakes for the stamp tool, smallest first.
//
// They are the eight-petalled star of Norwegian knitting (the "Selbu rose"):
// solid petals in pairs, each pair split by a line of plain wool, with a
// single stitch in the middle.
//
// Each is drawn here as its top left quarter, with the middle row and the
// middle column included; the rest of the snowflake is the mirror image.
// To add one, add a quarter: it must be as wide as it is tall.

const QUARTERS = [
  ['Tiny star', [
    '..#.',
    '..#.',
    '##..',
    '...#',
  ]],
  ['Small star', [
    '..#..',
    '..##.',
    '##.#.',
    '.##..',
    '....#',
  ]],
  ['Star', [
    '...#..',
    '...##.',
    '...##.',
    '###.#.',
    '.###..',
    '.....#',
  ]],
  ['Large star', [
    '...#...',
    '...##..',
    '...###.',
    '###.##.',
    '.###.#.',
    '..###..',
    '......#',
  ]],
  ['Selbu star', [
    '....#...',
    '.#..##..',
    '....###.',
    '....###.',
    '####.##.',
    '.####.#.',
    '..####..',
    '.......#',
  ]],
  ['Selbu star with crosses', [
    '.........#',
    '..#.....##',
    '.###..#..#',
    '..#...##..',
    '......###.',
    '......###.',
    '..####.##.',
    '...####.#.',
    '.#..####..',
    '###......#',
  ]],
];

// { name, size, cells }: size is the width and height in pixels, cells the
// drawn pixels as [x, y] offsets from the middle one.
export const STAMPS = QUARTERS.map(([name, quarter]) => {
  const half = quarter.length - 1;
  const cells = [];
  for (let y = -half; y <= half; y++) {
    for (let x = -half; x <= half; x++) {
      if (quarter[half - Math.abs(y)][half - Math.abs(x)] === '#') cells.push([x, y]);
    }
  }
  return { name, size: half * 2 + 1, cells };
});
