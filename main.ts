// The Cat Clearly Did Not Knock Over That Mug
// An orange cat, sitting very upright and very innocently, beside a blue
// mug that has somehow ended up on its side in a puddle of coffee.
// Drawn from scratch with a tiny supersampling rasterizer and a hand-rolled
// PNG encoder. No dependencies, no external assets: just Node built-ins.

import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const OUT = 1024;          // final image is OUT x OUT
const SS = 2;              // supersample factor for smooth edges
const W = OUT * SS, H = OUT * SS;
const buf = new Uint8Array(W * H * 4);

type Ink = [number, number, number, number];
const ink = (hex: string, alpha = 255): Ink => [
  parseInt(hex.slice(1, 3), 16),
  parseInt(hex.slice(3, 5), 16),
  parseInt(hex.slice(5, 7), 16),
  alpha,
];

// Paint one supersampled pixel, alpha-blending over what is already there.
function dot(px: number, py: number, c: Ink) {
  const x = Math.round(px), y = Math.round(py);
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  const i = (y * W + x) * 4;
  const a = c[3] / 255;
  buf[i] = c[0] * a + buf[i] * (1 - a);
  buf[i + 1] = c[1] * a + buf[i + 1] * (1 - a);
  buf[i + 2] = c[2] * a + buf[i + 2] * (1 - a);
  buf[i + 3] = 255;
}

// All drawing helpers below take coordinates in final-image (1024) space
// and scale them up internally.

function wash(c: Ink) {
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) dot(x, y, c);
}

// Vertical two-stop gradient over a rectangular band.
function gradientBand(y0: number, y1: number, top: Ink, bottom: Ink,
                      x0 = 0, x1 = OUT) {
  for (let y = Math.round(y0 * SS); y < Math.round(y1 * SS); y++) {
    const t = (y / SS - y0) / (y1 - y0);
    const c: Ink = [
      top[0] + (bottom[0] - top[0]) * t,
      top[1] + (bottom[1] - top[1]) * t,
      top[2] + (bottom[2] - top[2]) * t,
      255,
    ];
    for (let x = Math.round(x0 * SS); x < Math.round(x1 * SS); x++) dot(x, y, c);
  }
}

function box(x: number, y: number, w: number, h: number, c: Ink) {
  for (let j = Math.round(y * SS); j < Math.round((y + h) * SS); j++)
    for (let i = Math.round(x * SS); i < Math.round((x + w) * SS); i++) dot(i, j, c);
}

function ellipse(cx: number, cy: number, rx: number, ry: number, c: Ink, tilt = 0) {
  const reach = (Math.max(rx, ry) + 2) * SS;
  const cos = Math.cos(-tilt), sin = Math.sin(-tilt);
  for (let y = cy * SS - reach; y <= cy * SS + reach; y++) {
    for (let x = cx * SS - reach; x <= cx * SS + reach; x++) {
      const dx = x / SS - cx, dy = y / SS - cy;
      const u = dx * cos - dy * sin, v = dx * sin + dy * cos;
      if ((u / rx) ** 2 + (v / ry) ** 2 <= 1) dot(x, y, c);
    }
  }
}
const disc = (x: number, y: number, r: number, c: Ink) => ellipse(x, y, r, r, c);

// Outline of an ellipse, drawn by walking its rim with a round brush.
function ellipseRim(cx: number, cy: number, rx: number, ry: number,
                    width: number, c: Ink, tilt = 0, from = 0, to = Math.PI * 2) {
  const steps = Math.max(64, Math.round(Math.max(rx, ry) * 4));
  for (let s = 0; s <= steps; s++) {
    const a = from + (to - from) * (s / steps);
    const u = Math.cos(a) * rx, v = Math.sin(a) * ry;
    const x = cx + u * Math.cos(tilt) - v * Math.sin(tilt);
    const y = cy + u * Math.sin(tilt) + v * Math.cos(tilt);
    disc(x, y, width / 2, c);
  }
}

function roundedBox(x: number, y: number, w: number, h: number, r: number, c: Ink) {
  for (let j = Math.round(y * SS); j < Math.round((y + h) * SS); j++) {
    for (let i = Math.round(x * SS); i < Math.round((x + w) * SS); i++) {
      const px = i / SS, py = j / SS;
      const qx = Math.max(x + r, Math.min(px, x + w - r));
      const qy = Math.max(y + r, Math.min(py, y + h - r));
      if ((px - qx) ** 2 + (py - qy) ** 2 <= r * r) dot(i, j, c);
    }
  }
}

// Rounded box rotated about its centre (the tipped-over mug needs this).
function tiltedBox(cx: number, cy: number, w: number, h: number,
                   r: number, tilt: number, c: Ink) {
  const reach = (Math.hypot(w, h) / 2 + 2) * SS;
  const cos = Math.cos(-tilt), sin = Math.sin(-tilt);
  for (let y = cy * SS - reach; y <= cy * SS + reach; y++) {
    for (let x = cx * SS - reach; x <= cx * SS + reach; x++) {
      const dx = x / SS - cx, dy = y / SS - cy;
      const u = dx * cos - dy * sin, v = dx * sin + dy * cos;
      const qx = Math.max(-w / 2 + r, Math.min(u, w / 2 - r));
      const qy = Math.max(-h / 2 + r, Math.min(v, h / 2 - r));
      if ((u - qx) ** 2 + (v - qy) ** 2 <= r * r) dot(x, y, c);
    }
  }
}

function polygon(points: Array<[number, number]>, c: Ink) {
  const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
  for (let j = Math.round(Math.min(...ys) * SS); j <= Math.round(Math.max(...ys) * SS); j++) {
    for (let i = Math.round(Math.min(...xs) * SS); i <= Math.round(Math.max(...xs) * SS); i++) {
      const px = i / SS, py = j / SS;
      let inside = false;
      for (let a = 0, b = points.length - 1; a < points.length; b = a++) {
        const [xi, yi] = points[a], [xj, yj] = points[b];
        if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi)
          inside = !inside;
      }
      if (inside) dot(i, j, c);
    }
  }
}

// Thick round-capped line.
function line(x1: number, y1: number, x2: number, y2: number, width: number, c: Ink) {
  const steps = Math.max(2, Math.ceil(Math.hypot(x2 - x1, y2 - y1) * SS));
  for (let s = 0; s <= steps; s++)
    disc(x1 + ((x2 - x1) * s) / steps, y1 + ((y2 - y1) * s) / steps, width / 2, c);
}

// Thick quadratic-bezier stroke (tail, mug handle, whisker curves).
function curve(x1: number, y1: number, cx: number, cy: number,
               x2: number, y2: number, width: number, c: Ink) {
  const steps = 220;
  for (let s = 0; s <= steps; s++) {
    const t = s / steps, m = 1 - t;
    disc(
      m * m * x1 + 2 * m * t * cx + t * t * x2,
      m * m * y1 + 2 * m * t * cy + t * t * y2,
      width / 2, c,
    );
  }
}

// One little paw print: a main pad with three toe beans, rotated.
function pawPrint(cx: number, cy: number, size: number, tilt: number, c: Ink) {
  ellipse(cx, cy, size * 0.52, size * 0.42, c, tilt);
  for (const off of [-0.62, 0, 0.62]) {
    const a = tilt - Math.PI / 2 + off;
    ellipse(cx + Math.cos(a) * size * 0.78, cy + Math.sin(a) * size * 0.78,
            size * 0.24, size * 0.3, c, a + Math.PI / 2);
  }
}

// ---- palette ----
const wallTop = ink("#f9ecd4"), wallLow = ink("#f2d7ae");
const floorWood = ink("#c08252"), floorDark = ink("#a96f43");
const frameWood = ink("#8a5a36"), sky = ink("#bfe3f2"), skyDeep = ink("#93cbe8");
const sunYellow = ink("#ffd94d"), cloudWhite = ink("#ffffff");
const curtain = ink("#5f9ea0"), curtainDark = ink("#4c8587");
const rugTeal = ink("#7fb5ad"), rugRing = ink("#5f9a92"), rugCream = ink("#f3e5c8");
const catOrange = ink("#f59a3c"), catDeep = ink("#e07f24"), catStripe = ink("#c96a1b");
const catCream = ink("#fff1dc"), catPink = ink("#f6a8a0"), blush = ink("#f49b8a", 150);
const eyeGreen = ink("#4e9a51"), pupilInk = ink("#2b2118"), nosePink = ink("#e96a7a");
const mugBlue = ink("#2f7fc1"), mugDeep = ink("#22639c"), mugLight = ink("#6db3e4");
const coffee = ink("#6b3a22"), coffeeDark = ink("#4e2817"), coffeeShine = ink("#9a6338");
const gold = ink("#f2c14e");

// ---- room: wall, floor, skirting ----
wash(wallTop);
gradientBand(0, 748, wallTop, wallLow);
box(0, 748, OUT, OUT - 748, floorWood);
for (let i = 0; i < 6; i++) box(0, 786 + i * 44, OUT, 4, floorDark); // plank seams
for (const [x, y] of [[180, 786], [620, 830], [340, 874], [820, 918], [120, 962]] as const)
  box(x, y, 4, 40, floorDark);                                        // plank joints
box(0, 732, OUT, 18, ink("#e8cfa5"));                                 // skirting board

// ---- window with morning sun (top left) ----
roundedBox(64, 54, 348, 392, 18, frameWood);
box(84, 74, 308, 352, sky);
gradientBand(74, 426, sky, skyDeep, 84, 392);
disc(308, 150, 44, sunYellow);                       // the sun itself
disc(308, 150, 58, ink("#ffe98a", 90));              // its glow
for (const [x, y, r] of [[150, 150, 30], [186, 138, 38], [224, 152, 28],
                         [140, 300, 24], [172, 290, 30], [202, 302, 22]] as const)
  disc(x, y, r, cloudWhite);
box(228, 74, 16, 352, frameWood);                    // mullions
box(84, 242, 308, 16, frameWood);
roundedBox(48, 438, 380, 26, 10, frameWood);         // sill
// curtains, tied back
polygon([[64, 54], [150, 54], [118, 300], [138, 446], [64, 446]], curtain);
polygon([[412, 54], [326, 54], [358, 300], [338, 446], [412, 446]], curtain);
for (const x of [92, 116]) line(x, 70, x - 8, 430, 7, curtainDark);
for (const x of [384, 360]) line(x, 70, x + 8, 430, 7, curtainDark);
box(52, 40, 372, 14, frameWood);                     // curtain rod
disc(52, 47, 13, gold); disc(424, 47, 13, gold);
// a small plant on the sill
polygon([[300, 438], [352, 438], [342, 398], [310, 398]], ink("#c96f4a"));
for (const [x, y, r] of [[306, 386, 17], [326, 368, 20], [348, 388, 16], [326, 392, 18]] as const)
  disc(x, y, r, ink("#5d9c59"));

// sunlight spilling diagonally across the floor
polygon([[110, 446], [370, 446], [800, 900], [430, 900]], ink("#ffe9a8", 74));
polygon([[150, 446], [300, 446], [640, 900], [470, 900]], ink("#fff3c4", 62));
ellipse(560, 888, 330, 62, ink("#ffe9a8", 72));

// ---- picture frame on the right wall: a fish, for motivation ----
roundedBox(724, 84, 226, 176, 10, frameWood);
box(742, 102, 190, 140, ink("#fdf6e3"));
ellipse(822, 172, 56, 30, ink("#7fb5ad"));
polygon([[872, 172], [912, 140], [912, 204]], ink("#5f9a92"));
disc(798, 164, 6, pupilInk);
ellipseRim(838, 172, 16, 22, 5, ink("#5f9a92"), 0, -1.1, 1.1);
for (const [x, y] of [[770, 128], [790, 116], [884, 122]] as const)
  ellipseRim(x, y, 8, 8, 3, skyDeep);

// ---- rug ----
ellipse(500, 872, 392, 108, rugTeal);
ellipse(500, 872, 340, 88, rugRing);
ellipse(500, 872, 292, 70, rugCream);
ellipse(500, 872, 240, 54, rugTeal);

// ---- the cat: tail first, curling round the left side, well away
// from the mug, as it has been all morning, your honour ----
curve(306, 786, 158, 812, 178, 908, 54, catOrange);
curve(178, 908, 196, 962, 322, 950, 50, catOrange);
disc(336, 948, 27, catCream);                        // cream tail tip
for (const [x, y] of [[196, 856], [204, 912], [262, 944]] as const)
  line(x - 18, y - 12, x + 14, y + 14, 13, catStripe);

// ---- body, sitting bolt upright ----
ellipse(432, 656, 192, 216, catOrange);
ellipseRim(432, 656, 192, 216, 7, catDeep, 0, Math.PI * 0.08, Math.PI * 0.92);
ellipse(432, 706, 108, 150, catCream);               // belly
// side stripes peeking out
for (const [x, y, tilt] of [[262, 620, 0.5], [256, 676, 0.35],
                            [602, 620, -0.5], [608, 676, -0.35]] as const)
  ellipse(x, y, 34, 11, catStripe, tilt);
// haunches and hind paws splayed at the base
ellipse(282, 816, 98, 56, catOrange, 0.25);
ellipse(582, 816, 98, 56, catOrange, -0.25);
ellipse(258, 852, 62, 34, catCream, 0.15);
ellipse(606, 852, 62, 34, catCream, -0.15);
for (const x of [238, 262]) line(x, 836, x - 4, 862, 5, catStripe);
for (const x of [602, 626]) line(x, 836, x + 4, 862, 5, catStripe);
// front legs straight down, paws pressed neatly together — who, me?
roundedBox(382, 648, 46, 188, 22, catOrange);
roundedBox(436, 648, 46, 188, 22, catOrange);
line(432, 680, 432, 820, 6, catDeep);
ellipse(404, 846, 40, 28, catCream);
ellipse(460, 846, 40, 28, catCream);
for (const x of [392, 412, 452, 472]) line(x, 832, x, 856, 5, catStripe);

// ---- head ----
polygon([[272, 300], [292, 128], [414, 222]], catOrange);   // left ear
polygon([[592, 300], [572, 128], [450, 222]], catOrange);   // right ear
polygon([[300, 272], [312, 172], [382, 226]], catPink);
polygon([[564, 272], [552, 172], [482, 226]], catPink);
ellipse(432, 382, 198, 172, catOrange);
ellipseRim(432, 382, 198, 172, 7, catDeep, 0, Math.PI * 0.15, Math.PI * 0.85);
// forehead stripes
for (const [x, len] of [[386, 44], [432, 54], [478, 44]] as const)
  line(x, 222, x, 222 + len, 13, catStripe);
// cheek stripes
for (const [x, y] of [[252, 410], [258, 448]] as const)
  line(x, y, x + 44, y + 8, 10, catStripe);
for (const [x, y] of [[612, 410], [606, 448]] as const)
  line(x, y, x - 44, y + 8, 10, catStripe);
// cream muzzle
ellipse(388, 472, 62, 44, catCream);
ellipse(476, 472, 62, 44, catCream);
ellipse(432, 500, 44, 30, catCream);

// raised, innocent eyebrows
ellipseRim(356, 318, 44, 26, 8, catStripe, -0.12, Math.PI * 1.12, Math.PI * 1.88);
ellipseRim(508, 318, 44, 26, 8, catStripe, 0.12, Math.PI * 1.12, Math.PI * 1.88);

// big eyes, looking firmly away from the scene of the crime (up and left)
for (const cx of [356, 508]) {
  ellipse(cx, 386, 44, 54, cloudWhite);
  ellipseRim(cx, 386, 44, 54, 6, catDeep, 0, Math.PI * 1.02, Math.PI * 1.98);
  disc(cx - 17, 368, 27, eyeGreen);                  // iris, slid up-left
  ellipse(cx - 19, 366, 13, 19, pupilInk);           // pupil
  disc(cx - 27, 354, 8, cloudWhite);                 // highlights
  disc(cx - 8, 380, 4, cloudWhite);
}
// nose and a small, blameless mouth
polygon([[416, 452], [448, 452], [432, 470]], nosePink);
ellipseRim(414, 474, 18, 13, 6, pupilInk, 0, Math.PI * 0.08, Math.PI * 0.92);
ellipseRim(450, 474, 18, 13, 6, pupilInk, 0, Math.PI * 0.08, Math.PI * 0.92);
// whiskers
for (const [y, dy] of [[452, -16], [472, 0], [492, 16]] as const) {
  line(338, y, 214, y + dy, 5, ink("#ffffff", 210));
  line(526, y, 650, y + dy, 5, ink("#ffffff", 210));
}
ellipse(306, 470, 36, 20, blush);
ellipse(558, 470, 36, 20, blush);

// a slightly tilted halo — the defence rests
ellipseRim(432, 118, 92, 24, 13, gold, -0.14);
ellipseRim(432, 118, 92, 24, 5, ink("#ffe9a8"), -0.14);

// ---- the crime scene: coffee first, then the mug on top of it ----
ellipse(716, 872, 168, 46, coffee);
ellipse(612, 900, 118, 36, coffee);
ellipse(806, 838, 104, 34, coffee);
ellipse(540, 872, 58, 22, coffee);
ellipse(884, 892, 66, 24, coffee);
ellipse(668, 884, 92, 26, coffeeDark);
line(596, 884, 716, 872, 9, coffeeShine);            // glossy streaks
line(742, 848, 826, 840, 7, coffeeShine);
for (const [x, y, r] of [[500, 912, 12], [470, 884, 8], [922, 852, 10],
                         [946, 896, 7], [646, 940, 9], [830, 936, 11]] as const)
  disc(x, y, r, coffee);                             // stray droplets
// paw prints wandering away from the puddle, across the rug and floor
// toward a certain pair of neatly-together front paws. Whose could they be?
pawPrint(636, 934, 32, 2.6, coffeeDark);
pawPrint(548, 922, 30, 2.9, coffee);
pawPrint(468, 952, 28, 2.7, coffee);

// mug handle, sticking up behind the body
ellipseRim(872, 736, 46, 52, 22, mugBlue, 0.5, -2.4, 1.2);
ellipseRim(872, 736, 46, 52, 8, mugLight, 0.5, -2.2, 0.4);
// mug body, lying on its side, mouth pointing at the cat
tiltedBox(792, 792, 196, 138, 34, -0.16, mugBlue);
tiltedBox(792, 756, 196, 44, 20, -0.16, mugLight);   // sunlit top edge
tiltedBox(800, 838, 180, 40, 18, -0.16, mugDeep);    // shaded underside
// a cream band with a tiny fish, because this was someone's favourite mug
tiltedBox(812, 796, 58, 128, 16, -0.16, catCream);
ellipse(812, 796, 20, 12, mugBlue, -0.16);
polygon([[828, 796], [844, 784], [844, 808]], mugBlue);
disc(804, 792, 3, cloudWhite);
// the open mouth of the mug, coffee still clinging inside
ellipse(700, 806, 34, 66, mugLight, -0.16);
ellipse(700, 806, 25, 55, coffeeDark, -0.16);
ellipse(694, 826, 15, 30, coffee, -0.16);
ellipseRim(700, 806, 34, 66, 7, mugDeep, -0.16);
// last drips escaping onto the floorboards
curve(690, 862, 664, 884, 636, 890, 13, coffee);
disc(628, 892, 9, coffee);

// scattered coffee beans, for the record
for (const [x, y, tilt] of [[516, 946, 0.6], [902, 946, -0.4], [958, 820, 0.9]] as const) {
  ellipse(x, y, 15, 11, coffeeDark, tilt);
  line(x - 10, y - 6, x + 10, y + 6, 4, coffeeShine);
}

// a few innocent sparkles in the sunbeam (and one twinkling off the halo)
for (const [x, y, s] of [[676, 300, 16], [716, 420, 12], [196, 560, 13],
                         [516, 104, 11]] as const) {
  polygon([[x, y - s], [x + s * 0.28, y - s * 0.28], [x + s, y],
           [x + s * 0.28, y + s * 0.28], [x, y + s],
           [x - s * 0.28, y + s * 0.28], [x - s, y],
           [x - s * 0.28, y - s * 0.28]], ink("#ffd94d", 220));
}

// ---- downsample the supersampled buffer to the final size ----
const px = new Uint8Array(OUT * OUT * 4);
for (let y = 0; y < OUT; y++) {
  for (let x = 0; x < OUT; x++) {
    const o = (y * OUT + x) * 4;
    for (let ch = 0; ch < 4; ch++) {
      let sum = 0;
      for (let dy = 0; dy < SS; dy++)
        for (let dx = 0; dx < SS; dx++)
          sum += buf[((y * SS + dy) * W + x * SS + dx) * 4 + ch];
      px[o + ch] = Math.round(sum / (SS * SS));
    }
  }
}

// ---- PNG encoding, by hand ----
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(data: Buffer): number {
  let c = 0xffffffff;
  for (const b of data) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(OUT, 0);
ihdr.writeUInt32BE(OUT, 4);
ihdr[8] = 8;   // bit depth
ihdr[9] = 6;   // colour type: RGBA
const raw = Buffer.alloc(OUT * (OUT * 4 + 1));
for (let y = 0; y < OUT; y++)
  Buffer.from(px.buffer, y * OUT * 4, OUT * 4).copy(raw, y * (OUT * 4 + 1) + 1);
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk("IHDR", ihdr),
  chunk("IDAT", deflateSync(raw, { level: 9 })),
  chunk("IEND", Buffer.alloc(0)),
]);

const outDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "entry.png"), png);
console.log(`entry.png ${OUT}x${OUT} ${png.length} bytes -> ${outDir}`);
