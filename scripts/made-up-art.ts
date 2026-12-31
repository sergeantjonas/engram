// The posters and the wide pictures of the made-up titles, drawn here so that no art of a real film
// is in a picture. The letters are fonts of macOS, where `pnpm run pictures` runs.

/** From dark to light: the ground, two colours to draw with, and the letters. */
export type Palette = readonly [ground: string, far: string, near: string, letters: string];
type Scene = (w: number, h: number, colours: Palette) => string;

const many = (count: number, draw: (index: number) => string) =>
  Array.from({ length: count }, (_, index) => draw(index)).join('');
/** Always the same number from 0 to 1 for the same input. */
const chance = (seed: number) => {
  const value = Math.sin(seed * 127.1 + 11.7) * 43758.5453;
  return value - Math.floor(value);
};
/** A range of hills from one side to the other, down to the bottom. */
const hills = (w: number, h: number, top: number, high: number, seed: number, fill: string) => {
  const points = Array.from({ length: 9 }, (_, i) => {
    const y = top + high * (chance(seed + i) - 0.5);
    return `${((w * i) / 8).toFixed(1)} ${y.toFixed(1)}`;
  });
  return `<path d="M0 ${h} L${points.join(' L')} L${w} ${h}Z" fill="${fill}"/>`;
};

const scenes = {
  /** A sun that sinks behind lines of water. */
  sunset: (w, h, [ground, far, near]) =>
    `<circle cx="${w / 2}" cy="${h * 0.4}" r="${h * 0.2}" fill="${near}"/>` +
    many(9, (i) => {
      const y = h * (0.4 + i * 0.045);
      return `<rect y="${y}" width="${w}" height="${2 + i * 2.2}" fill="${i % 3 ? ground : far}"/>`;
    }) +
    `<rect y="${h * 0.8}" width="${w}" height="${h * 0.2}" fill="${far}" opacity=".35"/>`,
  /** Hills behind hills, under a small moon. */
  hills: (w, h, [ground, far, near]) =>
    `<circle cx="${w * 0.7}" cy="${h * 0.2}" r="${h * 0.055}" fill="${near}"/>` +
    hills(w, h, h * 0.42, h * 0.16, 3, far) +
    `<g opacity=".75">${hills(w, h, h * 0.56, h * 0.14, 17, near)}</g>` +
    hills(w, h, h * 0.68, h * 0.1, 31, ground),
  /** A street of tall houses, with some windows lit. */
  city: (w, h, [ground, far, near]) => {
    const houses = Math.round(w / 48);
    const wide = w / houses;
    return many(houses, (i) => {
      const top = h * (0.25 + chance(i + 5) * 0.32);
      const rows = Math.floor((h - top) / 26);
      return (
        `<rect x="${i * wide}" y="${top}" width="${wide - 3}" height="${h}" fill="${far}"/>` +
        many(rows * 3, (at) => {
          const x = i * wide + 7 + (at % 3) * ((wide - 14) / 3);
          const y = top + 10 + Math.floor(at / 3) * 26;
          const lit = chance(i * 53 + at) > 0.62;
          return `<rect x="${x}" y="${y}" width="8" height="13" fill="${lit ? near : ground}"/>`;
        })
      );
    });
  },
  /** Rings around a star, with a planet on some. */
  orbits: (w, h, [, far, near]) => {
    const star = `<circle cx="${w / 2}" cy="${h * 0.42}" r="${h * 0.045}" fill="${near}"/>`;
    return (
      star +
      many(7, (i) => {
        const r = h * (0.09 + i * 0.062);
        const angle = chance(i + 2) * 6.28;
        const x = w / 2 + r * Math.cos(angle);
        const y = h * 0.42 + r * Math.sin(angle);
        return (
          `<circle cx="${w / 2}" cy="${h * 0.42}" r="${r}" fill="none" stroke="${far}" stroke-width="2.5"/>` +
          `<circle cx="${x}" cy="${y}" r="${5 + chance(i) * 11}" fill="${i % 2 ? near : far}"/>`
        );
      })
    );
  },
  /** A lighthouse and its beam over the sea. */
  lighthouse: (w, h, [ground, far, near]) => {
    const x = w * 0.3;
    return (
      `<path d="M${x} ${h * 0.27} L${w} ${h * 0.08} V${h * 0.46}Z" fill="${near}" opacity=".55"/>` +
      `<path d="M${x - 17} ${h * 0.3} H${x + 17} L${x + 30} ${h * 0.72} H${x - 30}Z" fill="${near}"/>` +
      many(3, (i) => {
        const y = h * (0.37 + i * 0.12);
        const half = 20 + i * 4;
        return `<rect x="${x - half}" y="${y}" width="${half * 2}" height="${h * 0.05}" fill="${far}"/>`;
      }) +
      `<rect x="${x - 13}" y="${h * 0.235}" width="26" height="${h * 0.065}" fill="${far}"/>` +
      hills(w, h, h * 0.74, h * 0.05, 8, far) +
      `<rect y="${h * 0.82}" width="${w}" height="${h}" fill="${ground}" opacity=".6"/>`
    );
  },
  /** Rows of round trees. */
  orchard: (w, h, [ground, far, near]) =>
    many(4, (row) => {
      const r = h * (0.045 + row * 0.018);
      const y = h * (0.24 + row * 0.15);
      const gap = r * 2.5;
      return many(Math.ceil(w / gap) + 1, (i) => {
        const x = i * gap + (row % 2 ? gap / 2 : 0);
        const fill = (i + row) % 3 ? far : near;
        return (
          `<rect x="${x - 2}" y="${y}" width="4" height="${r * 1.9}" fill="${fill}"/>` +
          `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"/>` +
          `<circle cx="${x + r * 0.3}" cy="${y - r * 0.25}" r="${r * 0.2}" fill="${ground}"/>`
        );
      });
    }),
  /** Comets that all fall the same way. */
  comets: (w, h, [, far, near]) =>
    many(Math.round(w / 38), (i) => {
      const x = chance(i + 1) * w * 1.1;
      const y = h * (0.08 + chance(i + 40) * 0.58);
      const long = h * (0.12 + chance(i + 80) * 0.22);
      const fill = i % 3 ? far : near;
      const r = 4 + chance(i + 9) * 9;
      return (
        `<path d="M${x - r * 0.7} ${y - r * 0.7} L${x + long} ${y - long} L${x + r * 0.7} ${y + r * 0.7}Z" fill="${fill}" opacity=".5"/>` +
        `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"/>`
      );
    }),
  /** Lanterns on strings. */
  lanterns: (w, h, [, far, near]) =>
    many(Math.round(w / 40), (i) => {
      const x = 22 + i * 40;
      const y = h * (0.16 + chance(i + 21) * 0.4);
      const r = 15 + chance(i + 3) * 11;
      const fill = i % 3 === 1 ? near : far;
      return (
        `<path d="M${x} 0 V${y}" stroke="${far}" stroke-width="1.5"/>` +
        `<ellipse cx="${x}" cy="${y}" rx="${r * 1.7}" ry="${r * 1.9}" fill="${near}" opacity=".13"/>` +
        `<ellipse cx="${x}" cy="${y}" rx="${r * 0.85}" ry="${r}" fill="${fill}"/>` +
        `<rect x="${x - r * 0.4}" y="${y - r - 4}" width="${r * 0.8}" height="5" fill="${far}"/>`
      );
    }),
  /** Umbrellas seen from above. */
  umbrellas: (w, h, [ground, far, near]) =>
    many(Math.round((w * h) / 11000), (i) => {
      const x = ((i * 0.618) % 1) * w;
      const y = h * (0.06 + chance(i + 13) * 0.64);
      const r = 26 + chance(i + 60) * 20;
      const fill = i % 4 === 1 ? near : far;
      return (
        `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}" stroke="${ground}" stroke-width="3"/>` +
        many(4, (at) => {
          const [dx, dy] = [Math.cos(at * 0.785) * r, Math.sin(at * 0.785) * r];
          return `<path d="M${x - dx} ${y - dy} L${x + dx} ${y + dy}" stroke="${ground}" stroke-width="1.5"/>`;
        })
      );
    }),
  /** Doors in doors, to a light at the end. */
  doors: (w, h, [ground, far, near]) =>
    many(7, (i) => {
      const wide = h * (0.56 - i * 0.075);
      const high = h * (0.76 - i * 0.095);
      const fill = i === 6 ? near : i % 2 ? ground : far;
      const [x, y] = [w / 2 - wide / 2, h * 0.76 - high];
      return `<path d="M${x} ${y + high} V${y + wide / 2} A${wide / 2} ${wide / 2} 0 0 1 ${x + wide} ${y + wide / 2} V${y + high}Z" fill="${fill}"/>`;
    }),
  /** Waves from a mast. */
  waves: (w, h, [, far, near]) =>
    many(9, (i) => {
      const r = h * (0.05 + i * 0.052);
      return `<path d="M${w / 2 - r} ${h * 0.4} A${r} ${r} 0 0 1 ${w / 2 + r} ${h * 0.4}" fill="none" stroke="${i % 3 ? far : near}" stroke-width="7"/>`;
    }) +
    `<path d="M${w / 2} ${h * 0.38} L${w / 2 + 34} ${h * 0.76} H${w / 2 - 34}Z" fill="${near}"/>` +
    `<circle cx="${w / 2}" cy="${h * 0.38}" r="9" fill="${near}"/>`,
  /** One large moth. */
  moth: (w, h, [ground, far, near]) => {
    const [x, y, s] = [w / 2, h * 0.38, h / 513];
    const wing = (side: number) =>
      `<path d="M${x} ${y} C${x + side * 60 * s} ${y - 150 * s} ${x + side * 165 * s} ${y - 110 * s} ${x + side * 150 * s} ${y - 20 * s} C${x + side * 140 * s} ${y + 40 * s} ${x + side * 50 * s} ${y + 40 * s} ${x} ${y + 10 * s}Z" fill="${far}"/>` +
      `<path d="M${x} ${y + 5 * s} C${x + side * 70 * s} ${y + 30 * s} ${x + side * 120 * s} ${y + 90 * s} ${x + side * 62 * s} ${y + 130 * s} C${x + side * 30 * s} ${y + 140 * s} ${x + side * 8 * s} ${y + 70 * s} ${x} ${y + 40 * s}Z" fill="${near}"/>` +
      `<circle cx="${x + side * 96 * s}" cy="${y - 48 * s}" r="${21 * s}" fill="${near}"/>` +
      `<circle cx="${x + side * 96 * s}" cy="${y - 48 * s}" r="${10 * s}" fill="${ground}"/>`;
    return `${wing(1)}${wing(-1)}<ellipse cx="${x}" cy="${y + 20 * s}" rx="${9 * s}" ry="${58 * s}" fill="${ground}" stroke="${near}" stroke-width="3"/>`;
  },
  /** A road to a low sun. */
  road: (w, h, [ground, far, near]) =>
    `<circle cx="${w / 2}" cy="${h * 0.38}" r="${h * 0.13}" fill="${near}"/>` +
    `<rect y="${h * 0.42}" width="${w}" height="${h}" fill="${far}"/>` +
    `<path d="M${w / 2 - 5} ${h * 0.42} H${w / 2 + 5} L${w / 2 + h * 0.3} ${h} H${w / 2 - h * 0.3}Z" fill="${ground}"/>` +
    many(6, (i) => {
      const y = h * (0.45 + i * i * 0.017 + i * 0.02);
      return `<rect x="${w / 2 - 1 - i}" y="${y}" width="${2 + i * 2}" height="${5 + i * 5}" fill="${near}"/>`;
    }),
  /** Kites, each on its line. */
  kites: (w, h, [ground, far, near]) =>
    many(Math.round(w / 62), (i) => {
      const x = 36 + i * 62 + chance(i) * 16;
      const y = h * (0.14 + chance(i + 77) * 0.36);
      const s = 20 + chance(i + 6) * 20;
      return (
        `<path d="M${x} ${y} Q${x + 40} ${h * 0.6} ${w / 2} ${h * 0.9}" fill="none" stroke="${far}" stroke-width="1.5"/>` +
        `<path d="M${x} ${y - s} L${x + s * 0.7} ${y} L${x} ${y + s * 1.4} L${x - s * 0.7} ${y}Z" fill="${i % 2 ? far : near}"/>` +
        `<path d="M${x} ${y - s} V${y + s * 1.4} M${x - s * 0.7} ${y} H${x + s * 0.7}" stroke="${ground}" stroke-width="2"/>`
      );
    }),
  /** Slanted rain on a window. */
  rain: (w, h, [, far, near]) =>
    many(Math.round(w / 6), (i) => {
      const [x, y] = [chance(i + 1) * w * 1.2, chance(i + 200) * h * 0.72];
      const long = 26 + chance(i + 90) * 60;
      return `<path d="M${x} ${y} l${-long * 0.28} ${long}" stroke="${i % 4 ? far : near}" stroke-width="${1.5 + chance(i) * 3}" stroke-linecap="round"/>`;
    }),
  /** Cogs that hold each other. */
  cogs: (w, h, [ground, far, near]) =>
    [
      [0.34, 0.27, 0.17, far],
      [0.72, 0.47, 0.13, near],
      [0.3, 0.6, 0.09, near],
    ]
      .map(([x, y, r, fill]) => {
        const [cx, cy, R] = [Number(x) * w, Number(y) * h, Number(r) * h];
        return (
          `<circle cx="${cx}" cy="${cy}" r="${R}" fill="none" stroke="${fill}" stroke-width="${R * 0.24}" stroke-dasharray="${(R * 6.283) / 24}"/>` +
          `<circle cx="${cx}" cy="${cy}" r="${R * 0.92}" fill="${fill}"/>` +
          `<circle cx="${cx}" cy="${cy}" r="${R * 0.36}" fill="${ground}"/>`
        );
      })
      .join(''),
} satisfies Record<string, Scene>;
export type SceneName = keyof typeof scenes;

const LETTERS = {
  narrow: {
    family: 'Avenir Next Condensed',
    weight: 800,
    size: 42,
    line: 40,
    fits: 13,
    caps: true,
  },
  book: { family: 'Didot', weight: 700, size: 38, line: 40, fits: 14, caps: false },
  round: { family: 'Futura', weight: 500, size: 31, line: 36, fits: 14, caps: true },
  typed: { family: 'American Typewriter', weight: 700, size: 32, line: 37, fits: 14, caps: false },
  carved: { family: 'Copperplate', weight: 700, size: 33, line: 36, fits: 14, caps: true },
  plain: { family: 'Helvetica Neue', weight: 700, size: 36, line: 37, fits: 14, caps: false },
} as const;
export type LettersName = keyof typeof LETTERS;

export type Art = { scene: SceneName; letters: LettersName; palette: Palette };

const safe = (text: string) => text.replaceAll('&', '&amp;');

function draw(w: number, h: number, { scene, palette }: Art, over = ''): string {
  const [ground, far] = palette;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">` +
    `<defs><linearGradient id="sky" x2="0" y2="1"><stop stop-color="${ground}"/><stop offset="1" stop-color="${far}" stop-opacity=".45"/></linearGradient>` +
    `<linearGradient id="foot" x2="0" y2="1"><stop stop-color="${ground}" stop-opacity="0"/><stop offset=".55" stop-color="${ground}"/></linearGradient></defs>` +
    `<rect width="${w}" height="${h}" fill="${ground}"/><rect width="${w}" height="${h}" fill="url(#sky)"/>` +
    `${scenes[scene](w, h, palette)}${over}</svg>`
  );
}

/** A poster of 342 by 513, with the name on it. */
export function poster(name: string, art: Art): string {
  const { family, weight, size, line, fits, caps } = LETTERS[art.letters];
  const lines: string[] = [];
  for (const word of (caps ? name.toUpperCase() : name).split(' ')) {
    const last = lines.at(-1);
    if (last !== undefined && `${last} ${word}`.length <= fits)
      lines[lines.length - 1] += ` ${word}`;
    else lines.push(word);
  }
  const top = 513 - 26 - (lines.length - 1) * line;
  const words = lines
    .map((text, i) => `<text x="22" y="${top + i * line}">${safe(text)}</text>`)
    .join('');
  return draw(
    342,
    513,
    art,
    `<rect y="${top - 130}" width="342" height="${513 - top + 130}" fill="url(#foot)"/>` +
      `<g font-family="${family}" font-weight="${weight}" font-size="${size}" fill="${art.palette[3]}">${words}</g>`,
  );
}

/** The same scene without words, wide. */
export const wide = (art: Art): string => draw(1280, 720, art);
