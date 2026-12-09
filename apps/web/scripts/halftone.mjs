// Renders the halftone artwork for the landing page into public/halftone/.
//
//   node scripts/halftone.mjs
//
// Every scene is drawn procedurally as a grayscale luminance field, then
// screened into round halftone dots in two colors. No source photos are
// used, so the output is original and reproducible from this file.

import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const OUT_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "halftone");

const BLUE = [0x04, 0x20, 0xe8];
const WHITE = [0xe7, 0xee, 0xff];
const NAVY = [0x08, 0x15, 0x7c];
const LAVENDER = [0xa9, 0xae, 0xd6];

// ---------------------------------------------------------------------------
// Randomness and noise
// ---------------------------------------------------------------------------

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function valueNoise(seed) {
  const rand = rng(seed);
  const values = Float32Array.from({ length: 256 }, () => rand());
  const perm = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [perm[i], perm[j]] = [perm[j], perm[i]];
  }
  const at = (ix, iy) => values[perm[(perm[ix & 255] + iy) & 255]];
  const smooth = (t) => t * t * (3 - 2 * t);
  return (x, y) => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const u = smooth(x - ix);
    const v = smooth(y - iy);
    const a = at(ix, iy);
    const b = at(ix + 1, iy);
    const c = at(ix, iy + 1);
    const d = at(ix + 1, iy + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
}

function fbm(noise, x, y, octaves = 5) {
  let amp = 0.5;
  let freq = 1;
  let sum = 0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise(x * freq, y * freq);
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}

const clamp = (v, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;

// ---------------------------------------------------------------------------
// Luminance canvas with polygon and circle fills
// ---------------------------------------------------------------------------

class Field {
  constructor(w, h, fill = 0) {
    this.w = w;
    this.h = h;
    this.d = new Float32Array(w * h).fill(fill);
  }

  /** Fill each pixel with shade(x, y) or a constant. */
  paint(shade) {
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < this.w; x++) this.d[y * this.w + x] = shade(x, y);
    }
  }

  /** Even-odd scanline fill, so a second contour cuts a hole. */
  polys(contours, shade) {
    let minY = Number.POSITIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const c of contours) {
      for (const [, py] of c) {
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;
      }
    }
    const y0 = Math.max(0, Math.ceil(minY - 0.5));
    const y1 = Math.min(this.h - 1, Math.floor(maxY - 0.5));
    const fn = typeof shade === "function";
    const xs = [];
    for (let y = y0; y <= y1; y++) {
      const sy = y + 0.5;
      xs.length = 0;
      for (const c of contours) {
        for (let i = 0; i < c.length; i++) {
          const [ax, ay] = c[i];
          const [bx, by] = c[(i + 1) % c.length];
          if ((ay <= sy && by > sy) || (by <= sy && ay > sy)) {
            xs.push(ax + ((sy - ay) / (by - ay)) * (bx - ax));
          }
        }
      }
      xs.sort((a, b) => a - b);
      for (let i = 0; i + 1 < xs.length; i += 2) {
        const xa = Math.max(0, Math.ceil(xs[i] - 0.5));
        const xb = Math.min(this.w - 1, Math.floor(xs[i + 1] - 0.5));
        for (let x = xa; x <= xb; x++) this.d[y * this.w + x] = fn ? shade(x, y) : shade;
      }
    }
  }

  poly(points, shade) {
    this.polys([points], shade);
  }

  circle(cx, cy, r, shade) {
    const fn = typeof shade === "function";
    const x0 = Math.max(0, Math.floor(cx - r));
    const x1 = Math.min(this.w - 1, Math.ceil(cx + r));
    const y0 = Math.max(0, Math.floor(cy - r));
    const y1 = Math.min(this.h - 1, Math.ceil(cy + r));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = x + 0.5 - cx;
        const dy = y + 0.5 - cy;
        if (dx * dx + dy * dy <= r * r) this.d[y * this.w + x] = fn ? shade(x, y) : shade;
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Halftone screen
// ---------------------------------------------------------------------------

/**
 * Screens a luminance field into round dots at a 45 degree angle.
 * Dark areas become small `ink` dots on `paper`; light areas merge into
 * solid `ink` with small `paper` holes, like a printed halftone.
 */
async function writeHalftone(field, file, { cell, paper, ink, contrast = 1.25 }) {
  const { w, h, d } = field;
  const out = Buffer.alloc(w * h * 3);
  const k = (2 * Math.PI) / cell;
  const c45 = Math.SQRT1_2;
  const edge = 0.32 * k;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const lum = (clamp(d[y * w + x]) - 0.5) * contrast + 0.5;
      const u = (x + y) * c45 * k;
      const v = (x - y) * c45 * k;
      const spot = 0.5 - 0.25 * (Math.cos(u) + Math.cos(v));
      const a = clamp((lum - spot) / edge + 0.5);
      const i = (y * w + x) * 3;
      out[i] = paper[0] + (ink[0] - paper[0]) * a;
      out[i + 1] = paper[1] + (ink[1] - paper[1]) * a;
      out[i + 2] = paper[2] + (ink[2] - paper[2]) * a;
    }
  }
  const path = join(OUT_DIR, file);
  await sharp(out, { raw: { width: w, height: h, channels: 3 } })
    // Two inks plus their anti-aliased edges fit in a 4-color palette, which
    // compresses far better than lossy WebP on halftone dots.
    .png({ palette: true, colors: 4, dither: 0, compressionLevel: 9, effort: 10 })
    .toFile(path);
  console.log(`wrote ${path}`);
}

// ---------------------------------------------------------------------------
// Hero: rows of server units marching down a road to a stone gateway,
// with a large sun behind it.
// ---------------------------------------------------------------------------

function hero() {
  const W = 2400;
  const H = 1100;
  const f = 1450;
  const camH = 1.6;
  const horizon = Math.round(H * 0.66);
  const vpX = W * 0.72;
  const field = new Field(W, H);
  const n1 = valueNoise(11);
  const n2 = valueNoise(23);
  const rand = rng(7);

  const P = (X, Y, Z) => [vpX + (X * f) / Z, horizon - ((Y - camH) * f) / Z];
  const fog = (Z) => 1 - Math.exp(-Z / 75);

  // Sky, darker at the top so white type stays legible.
  const sunX = vpX;
  const sunY = horizon - H * 0.2;
  const sunR = H * 0.32;
  field.paint((x, y) => {
    const t = y / horizon;
    let lum = 0.03 + 0.42 * t ** 2.4;
    lum += (fbm(n1, x / 340, y / 70) - 0.5) * 0.18 * t;
    const dist = Math.hypot(x - sunX, y - sunY);
    lum += 0.38 * Math.exp(-(((dist - sunR) / (H * 0.16)) ** 2)) * (dist > sunR ? 1 : 0);
    return lum;
  });

  // Sun disc, brightest at the center, with a few thin horizontal bands.
  field.circle(sunX, sunY, sunR, (x, y) => {
    const r = Math.hypot(x - sunX, y - sunY) / sunR;
    const band = y > sunY + sunR * 0.25 && Math.floor((y - sunY) / 9) % 3 === 0 ? -0.18 : 0;
    return 0.98 - 0.22 * r * r + band;
  });

  // Distant ridge line along the horizon.
  const ridge = [];
  for (let x = 0; x <= W; x += 6) {
    ridge.push([x, horizon - H * 0.012 - fbm(n2, x / 230, 4.2) * H * 0.075]);
  }
  ridge.push([W, horizon + 2], [0, horizon + 2]);
  field.poly(ridge, (x, y) => 0.36 + (fbm(n1, x / 50, y / 18) - 0.5) * 0.28);

  // Ground plane, lighter toward the horizon.
  for (let y = horizon; y < H; y++) {
    const Z = (camH * f) / (y - horizon + 0.5);
    for (let x = 0; x < W; x++) {
      const tex = (fbm(n2, x / 26, y / 9, 3) - 0.5) * 0.25;
      field.d[y * W + x] = lerp(0.14, 0.5, fog(Z)) + tex * (1 - fog(Z));
    }
  }

  // The road, with a dashed center line, running to the gateway.
  const archZ = 52;
  const roadHalf = 1.3;
  field.poly(
    [P(-roadHalf, 0, 1.2), P(roadHalf, 0, 1.2), P(roadHalf, 0, archZ), P(-roadHalf, 0, archZ)],
    (x, y) => {
      const Z = (camH * f) / (y - horizon + 0.5);
      const X = ((x - vpX) * Z) / f;
      const dash = Math.abs(X) < 0.09 && Z % 3.2 < 1.6;
      if (dash) return lerp(0.95, 0.7, fog(Z));
      const edge = Math.abs(Math.abs(X) - roadHalf) < 0.06 ? 0.2 : 0;
      return lerp(0.52, 0.6, fog(Z)) + edge + (fbm(n1, x / 9, y / 9, 2) - 0.5) * 0.12;
    },
  );

  // Server units on a grid either side of the road.
  const units = [];
  for (let Z = 150; Z >= 7; Z -= 1.05) {
    for (let X = -80; X <= 80; X += 0.95) {
      const jx = X + (rand() - 0.5) * 0.18;
      if (Math.abs(jx) < roadHalf + 0.7) continue;
      if (Math.abs(Z - archZ) < 3 && Math.abs(jx) < 8.5) continue;
      units.push({
        X: jx,
        Z: Z + (rand() - 0.5) * 0.2,
        h: 0.7 + rand() * 0.4,
        v: (rand() - 0.5) * 0.14,
      });
    }
  }
  units.sort((a, b) => b.Z - a.Z || Math.abs(b.X) - Math.abs(a.X));

  const drawUnit = (u) => {
    const w = 0.42;
    const dz = 0.42;
    const x0 = u.X - w / 2;
    const x1 = u.X + w / 2;
    const z0 = u.Z - dz / 2;
    const z1 = u.Z + dz / 2;
    const fg = fog(u.Z);
    const tone = (v) => lerp(clamp(v + u.v), 0.52, fg);
    // Top face.
    field.poly([P(x0, u.h, z0), P(x1, u.h, z0), P(x1, u.h, z1), P(x0, u.h, z1)], tone(0.92));
    // The side facing the road.
    if (x0 > 0) field.poly([P(x0, 0, z0), P(x0, u.h, z0), P(x0, u.h, z1), P(x0, 0, z1)], tone(0.7));
    if (x1 < 0)
      field.poly([P(x1, 0, z0), P(x1, u.h, z0), P(x1, u.h, z1), P(x1, 0, z1)], tone(0.24));
    // Front face, with rack slots on nearer units.
    field.poly([P(x0, 0, z0), P(x1, 0, z0), P(x1, u.h, z0), P(x0, u.h, z0)], tone(0.42));
    const px = (w * f) / z0;
    if (px > 9) {
      for (const sy of [0.78, 0.6, 0.42]) {
        const y = u.h * sy;
        field.poly(
          [
            P(x0 + 0.06, y, z0),
            P(x1 - 0.06, y, z0),
            P(x1 - 0.06, y + 0.045, z0),
            P(x0 + 0.06, y + 0.045, z0),
          ],
          tone(0.9),
        );
      }
      field.poly(
        [
          P(x1 - 0.13, 0.86 * u.h, z0),
          P(x1 - 0.07, 0.86 * u.h, z0),
          P(x1 - 0.07, 0.9 * u.h, z0),
          P(x1 - 0.13, 0.9 * u.h, z0),
        ],
        tone(1),
      );
    }
  };

  for (const u of units) if (u.Z > archZ) drawUnit(u);

  // The gateway: a stone arch spanning the road.
  const A = { half: 7, top: 15.5, open: 3.1, spring: 7.4, depth: 3 };
  const zf = archZ;
  const zb = archZ + A.depth;
  const curve = (z) => {
    const pts = [P(-A.open, 0, z), P(-A.open, A.spring, z)];
    for (let i = 1; i < 24; i++) {
      const th = Math.PI - (i / 24) * Math.PI;
      pts.push(P(Math.cos(th) * A.open, A.spring + Math.sin(th) * A.open, z));
    }
    pts.push(P(A.open, A.spring, z), P(A.open, 0, z));
    return pts;
  };
  // Inner walls and the underside of the arch.
  field.poly(
    [P(-A.open, 0, zf), P(-A.open, A.spring, zf), P(-A.open, A.spring, zb), P(-A.open, 0, zb)],
    0.3,
  );
  field.poly(
    [P(A.open, 0, zf), P(A.open, A.spring, zf), P(A.open, A.spring, zb), P(A.open, 0, zb)],
    0.16,
  );
  for (let i = 0; i < 24; i++) {
    const t0 = Math.PI - (i / 24) * Math.PI;
    const t1 = Math.PI - ((i + 1) / 24) * Math.PI;
    const a = [Math.cos(t0) * A.open, A.spring + Math.sin(t0) * A.open];
    const b = [Math.cos(t1) * A.open, A.spring + Math.sin(t1) * A.open];
    field.poly(
      [P(a[0], a[1], zf), P(b[0], b[1], zf), P(b[0], b[1], zb), P(a[0], a[1], zb)],
      0.2 + 0.12 * (i / 24),
    );
  }
  // Front face with the opening cut out, stone courses and a lit cornice.
  const outer = [P(-A.half, 0, zf), P(A.half, 0, zf), P(A.half, A.top, zf), P(-A.half, A.top, zf)];
  const [, yTop] = P(0, A.top, zf);
  const [, yBase] = P(0, 0, zf);
  const course = (yBase - yTop) / 15;
  field.polys([outer, curve(zf)], (x, y) => {
    const rowY = (y - yTop) / course;
    const row = Math.floor(rowY);
    const joint = rowY - row < 0.09;
    const offset = row % 2 ? course * 0.9 : 0;
    const vjoint = ((x - vpX + offset) / (course * 1.8)) % 1;
    const vertical = Math.abs(vjoint) < 0.045;
    const shade =
      0.5 - 0.1 * ((y - yTop) / (yBase - yTop)) + (fbm(n2, x / 14, y / 14, 3) - 0.5) * 0.22;
    return joint || vertical ? shade - 0.28 : shade;
  });
  // Cornice band and keystone.
  field.poly(
    [
      P(-A.half - 0.5, A.top - 2.6, zf - 0.4),
      P(A.half + 0.5, A.top - 2.6, zf - 0.4),
      P(A.half + 0.5, A.top - 2, zf - 0.4),
      P(-A.half - 0.5, A.top - 2, zf - 0.4),
    ],
    0.88,
  );
  field.poly(
    [
      P(-A.half - 0.5, A.top - 2.6, zf - 0.4),
      P(A.half + 0.5, A.top - 2.6, zf - 0.4),
      P(A.half + 0.5, A.top - 2.75, zf - 0.4),
      P(-A.half - 0.5, A.top - 2.75, zf - 0.4),
    ],
    0.2,
  );
  field.poly(
    [
      P(-0.7, A.spring + A.open + 0.9, zf - 0.1),
      P(0.7, A.spring + A.open + 0.9, zf - 0.1),
      P(0.5, A.spring + A.open - 0.2, zf - 0.1),
      P(-0.5, A.spring + A.open - 0.2, zf - 0.1),
    ],
    0.85,
  );

  for (const u of units) if (u.Z <= archZ) drawUnit(u);

  return field;
}

// ---------------------------------------------------------------------------
// Card backgrounds
// ---------------------------------------------------------------------------

const CW = 900;
const CH = 860;

function cardRidges() {
  const field = new Field(CW, CH);
  const n = valueNoise(31);
  field.paint((x, y) => 0.08 + 0.3 * (y / CH) ** 2 + (fbm(n, x / 220, y / 60) - 0.5) * 0.1);
  field.circle(CW * 0.72, CH * 0.42, 95, (_x, y) => 0.9 - 0.3 * ((y - CH * 0.42) / 95) ** 2);
  for (let layer = 0; layer < 6; layer++) {
    const base = CH * (0.5 + layer * 0.09);
    const pts = [];
    for (let x = 0; x <= CW; x += 4)
      pts.push([x, base - fbm(n, x / (160 - layer * 15), layer * 3.7) * 170]);
    pts.push([CW, CH], [0, CH]);
    const tone = 0.75 - layer * 0.1;
    field.poly(pts, (x, y) => tone + (fbm(n, x / 18, y / 18, 3) - 0.5) * 0.35);
  }
  return field;
}

function cardGlobe() {
  const field = new Field(CW, CH);
  const n = valueNoise(41);
  field.paint((x, y) => 0.06 + (fbm(n, x / 120, y / 120) - 0.5) * 0.08);
  const cx = CW * 0.62;
  const cy = CH * 0.88;
  const R = CW * 0.62;
  field.circle(cx, cy, R, (x, y) => {
    const nx = (x - cx) / R;
    const ny = (y - cy) / R;
    const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
    const lam = clamp(-0.55 * nx - 0.6 * ny + 0.58 * nz);
    const lat = Math.asin(clamp(-ny, -1, 1));
    const lon = Math.atan2(nx, nz);
    const grid = Math.abs(Math.sin(lat * 9)) < 0.06 || Math.abs(Math.sin(lon * 9)) < 0.06;
    const land = fbm(n, lon * 3 + 9, lat * 3 + 9) > 0.55 ? 0.12 : 0;
    return 0.12 + 0.75 * lam + land - (grid ? 0.3 : 0);
  });
  return field;
}

function cardColonnade() {
  const field = new Field(CW, CH);
  const n = valueNoise(53);
  const horizon = CH * 0.62;
  field.paint((x, y) =>
    y < horizon ? 0.1 + 0.3 * (y / horizon) ** 2 : 0.35 + (fbm(n, x / 40, y / 12) - 0.5) * 0.2,
  );
  const f = 700;
  const P = (X, Y, Z) => [CW * 0.42 + (X * f) / Z, horizon - ((Y - 1.7) * f) / Z];
  for (let i = 14; i >= 0; i--) {
    const Z = 4 + i * 2.2;
    for (const side of [-1, 1]) {
      const X = side * 3.2;
      const r = 0.42;
      const steps = 10;
      for (let s = 0; s < steps; s++) {
        const a0 = Math.PI * (s / steps);
        const a1 = Math.PI * ((s + 1) / steps);
        const xa = X - Math.cos(a0) * r;
        const xb = X - Math.cos(a1) * r;
        const light = clamp(0.25 + 0.65 * Math.sin((a0 + a1) / 2) * (side < 0 ? 1 : 0.7));
        const fade = lerp(light, 0.4, 1 - Math.exp(-Z / 30));
        field.poly([P(xa, 0, Z), P(xb, 0, Z), P(xb, 7, Z), P(xa, 7, Z)], fade);
      }
      field.poly(
        [P(X - 0.62, 7, Z), P(X + 0.62, 7, Z), P(X + 0.62, 7.45, Z), P(X - 0.62, 7.45, Z)],
        lerp(0.85, 0.45, 1 - Math.exp(-Z / 30)),
      );
    }
    field.poly(
      [P(-3.9, 7.45, Z), P(3.9, 7.45, Z), P(3.9, 8.1, Z), P(-3.9, 8.1, Z)],
      lerp(0.6, 0.4, 1 - Math.exp(-Z / 30)),
    );
  }
  return field;
}

function cardSea() {
  const field = new Field(CW, CH);
  const n = valueNoise(67);
  const horizon = CH * 0.5;
  field.paint((x, y) => {
    if (y < horizon)
      return 0.08 + 0.35 * (y / horizon) ** 2 + (fbm(n, x / 260, y / 40) - 0.5) * 0.14;
    const depth = (y - horizon) / (CH - horizon);
    const wave = Math.sin(x / (8 + depth * 40) + fbm(n, x / 90, y / 14) * 9) * 0.5 + 0.5;
    const glint = Math.exp(-(((x - CW * 0.3) / (60 + depth * 260)) ** 2)) * 0.55;
    return 0.12 + wave * 0.25 * (1 - depth * 0.4) + glint * wave;
  });
  field.circle(CW * 0.3, horizon - 120, 80, 0.95);
  return field;
}

function cardStack() {
  const field = new Field(CW, CH);
  const n = valueNoise(79);
  field.paint((x, y) => 0.07 + (fbm(n, x / 90, y / 90) - 0.5) * 0.1 + 0.18 * (y / CH));
  const s = 46;
  const iso = (gx, gy, gz) => [
    CW * 0.55 + (gx - gy) * s * 0.87,
    CH * 0.5 + (gx + gy) * s * 0.5 - gz * s,
  ];
  const cubes = [];
  for (let gx = -6; gx <= 6; gx++) {
    for (let gy = -6; gy <= 6; gy++) {
      const ring = Math.max(Math.abs(gx), Math.abs(gy));
      const hgt = 1 + Math.round(fbm(n, gx / 2.5 + 4, gy / 2.5 + 4) * 6 + (6 - ring) * 0.5);
      for (let gz = 0; gz < hgt; gz++) cubes.push([gx, gy, gz]);
    }
  }
  cubes.sort((a, b) => a[0] + a[1] - (b[0] + b[1]) || a[2] - b[2]);
  for (const [gx, gy, gz] of cubes) {
    const t = iso(gx, gy, gz + 1);
    const r = iso(gx + 1, gy, gz + 1);
    const b = iso(gx + 1, gy + 1, gz + 1);
    const l = iso(gx, gy + 1, gz + 1);
    const rb = iso(gx + 1, gy + 1, gz);
    const rr = iso(gx + 1, gy, gz);
    const ll = iso(gx, gy + 1, gz);
    field.poly([t, r, b, l], 0.92);
    field.poly([l, b, rb, ll], 0.5);
    field.poly([b, r, rr, rb], 0.24);
  }
  return field;
}

function cardRings() {
  const field = new Field(CW, CH);
  const n = valueNoise(97);
  const cx = CW * 0.7;
  const cy = CH * 0.7;
  field.paint((x, y) => {
    const r = Math.hypot(x - cx, (y - cy) * 1.6);
    const ring = 0.5 + 0.5 * Math.cos(r / 11 - fbm(n, x / 200, y / 200) * 6);
    const fall = Math.exp(-r / 520);
    return 0.06 + ring * 0.75 * fall + (fbm(n, x / 30, y / 30, 3) - 0.5) * 0.08;
  });
  field.circle(cx, cy, 22, 1);
  return field;
}

// Call to action: a signal rising over a perspective grid, sized for the
// right-hand panel of the closing section.
function ctaSignal() {
  const W = 1300;
  const H = 1100;
  const f = 900;
  const field = new Field(W, H);
  const n = valueNoise(131);
  const cx = W * 0.5;
  const cy = H * 0.58;
  const horizon = H * 0.66;
  field.paint((x, y) => {
    const r = Math.hypot(x - cx, y - cy);
    const ring = Math.max(0, Math.cos((r / 44) * Math.PI * 2)) ** 8;
    const glow = Math.exp(-r / 240);
    return (
      0.03 +
      0.5 * glow +
      ring * 0.75 * Math.exp(-r / 650) +
      (fbm(n, x / 70, y / 70, 3) - 0.5) * 0.06
    );
  });
  field.circle(cx, cy, 118, (x, y) => 0.98 - 0.25 * (Math.hypot(x - cx, y - cy) / 118) ** 2);
  for (let y = Math.ceil(horizon); y < H; y++) {
    const Z = (1.5 * f) / (y - horizon + 0.5);
    const fog = 1 - Math.exp(-Z / 40);
    for (let x = 0; x < W; x++) {
      const X = ((x - cx) * Z) / f;
      const width = 0.035 * (1 + Z * 0.04);
      const onX = Math.abs(X - Math.round(X / 1.6) * 1.6) < width;
      const onZ = Math.abs(Z - Math.round(Z / 1.6) * 1.6) < width * 0.8;
      const base = lerp(0.1, 0.42, fog);
      field.d[y * W + x] = onX || onZ ? lerp(0.9, 0.45, fog) : base;
    }
  }
  return field;
}

// ---------------------------------------------------------------------------

mkdirSync(OUT_DIR, { recursive: true });
await writeHalftone(hero(), "hero.png", { cell: 7, paper: BLUE, ink: WHITE });
const cards = [cardRidges, cardStack, cardGlobe, cardColonnade, cardSea, cardRings];
for (const [i, make] of cards.entries()) {
  await writeHalftone(make(), `card-${i + 1}.png`, {
    cell: 8,
    paper: NAVY,
    ink: LAVENDER,
    contrast: 1.1,
  });
}
await writeHalftone(ctaSignal(), "cta.png", { cell: 7, paper: BLUE, ink: WHITE });
