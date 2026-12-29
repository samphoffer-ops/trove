// Renders Trove's app icon PNGs from the exact TroveMark paths.
//
//   cd mobile/scripts/app-icon && npm install && npm run render
//
// The mark is read from src/components/markPaths.ts and the colors from
// src/lib/theme.ts, so the icon follows the artwork and tokens if they change.
// Nothing here draws the mark: it places the existing path on a canvas.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync, crc32 } from 'node:zlib';
import { Resvg } from '@resvg/resvg-js';

const MOBILE = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const ASSETS = resolve(MOBILE, 'assets');
const SIZE = 1024;

// --- Sources --------------------------------------------------------------

const marks = readFileSync(resolve(MOBILE, 'src/components/markPaths.ts'), 'utf8');
const theme = readFileSync(resolve(MOBILE, 'src/lib/theme.ts'), 'utf8');

function constant(src, name) {
  const m = src.match(new RegExp(`${name}\\s*=\\s*'([^']+)'`));
  if (!m) throw new Error(`${name} not found in markPaths.ts`);
  return m[1];
}
function color(name) {
  const m = theme.match(new RegExp(`\\b${name}:\\s*'(#[0-9A-Fa-f]{6})'`));
  if (!m) throw new Error(`Colors.${name} not found in theme.ts`);
  return m[1];
}

// The smoothed drawing: TroveMark uses it below 64pt, and the mark is about
// 35pt tall in a 60pt home-screen icon. The full drawing's rough edges turn
// to noise at that size.
const MARK = constant(marks, 'MARK_SMALL_PATH');
// Artwork bounds on the 200×200 canvas, the same crop TroveMark uses.
const VIEW = { x: 22, y: 18, w: 156, h: 163 };

const INK = color('text'); //  #0D1035, the launch screen's background
const CREAM = color('bg'); //  #FFF8F0, the launch screen's mark

// --- Layout ---------------------------------------------------------------

// Mark height as a share of the canvas. Apple's 1024 grid puts the main
// content inside its ~824px circle; at 58% the tall mark sits well inside it,
// with room around the leaves once iOS applies the corner mask.
const IOS_MARK_HEIGHT = 0.58;
// Android adaptive icons show only the middle 66/108 of the foreground
// (the safe zone) and some launchers crop to a circle inside that.
const ANDROID_MARK_HEIGHT = 0.4;

function svg({ markHeight, fill, background }) {
  const scale = (SIZE * markHeight) / VIEW.h;
  const w = VIEW.w * scale;
  const h = VIEW.h * scale;
  const tx = (SIZE - w) / 2 - VIEW.x * scale;
  const ty = (SIZE - h) / 2 - VIEW.y * scale;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">
  ${background ? `<rect width="${SIZE}" height="${SIZE}" fill="${background}"/>` : ''}
  <path transform="translate(${tx.toFixed(3)} ${ty.toFixed(3)}) scale(${scale.toFixed(5)})" fill="${fill}" fill-rule="evenodd" d="${MARK}"/>
</svg>`;
}

// --- PNG output -----------------------------------------------------------

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body) >>> 0);
  return Buffer.concat([len, body, crc]);
}

// Encodes RGBA pixels as an 8-bit PNG. With opaque=true it drops the alpha
// channel entirely (color type 2), which the App Store requires of the icon.
function encodePng(rgba, opaque) {
  const channels = opaque ? 3 : 4;
  const stride = SIZE * channels + 1;
  const raw = Buffer.alloc(stride * SIZE);
  for (let y = 0; y < SIZE; y++) {
    raw[y * stride] = 0; // filter: none
    for (let x = 0; x < SIZE; x++) {
      const s = (y * SIZE + x) * 4;
      const d = y * stride + 1 + x * channels;
      if (opaque && rgba[s + 3] !== 255) throw new Error('Opaque icon has a transparent pixel');
      raw[d] = rgba[s];
      raw[d + 1] = rgba[s + 1];
      raw[d + 2] = rgba[s + 2];
      if (!opaque) raw[d + 3] = rgba[s + 3];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(SIZE, 0);
  ihdr.writeUInt32BE(SIZE, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = opaque ? 2 : 6; // RGB or RGBA
  // compression, filter, interlace: all 0
  // sRGB chunk (perceptual) so iOS reads the colors as sRGB.
  const srgb = Buffer.from([0]);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('sRGB', srgb),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function render(file, opts, opaque) {
  const img = new Resvg(svg(opts), { fitTo: { mode: 'original' } }).render();
  writeFileSync(resolve(ASSETS, file), encodePng(img.pixels, opaque));
  console.log(`assets/${file}`);
}

// --- Icons ----------------------------------------------------------------

// The top-level icon (Android fallback, web): cream mark on ink, matching the
// launch screen so opening the app reads as one continuous moment.
render('icon.png', { markHeight: IOS_MARK_HEIGHT, fill: CREAM, background: INK }, true);
// Android adaptive foreground (background is android.adaptiveIcon.backgroundColor).
render('android-icon-foreground.png', { markHeight: ANDROID_MARK_HEIGHT, fill: CREAM }, false);
// Android 13+ themed icon.
render('android-icon-monochrome.png', { markHeight: ANDROID_MARK_HEIGHT, fill: '#FFFFFF' }, false);

// --- iOS 26+ Icon Composer document -----------------------------------------

// assets/app.icon is what ios.icon points at. iOS renders every appearance
// (default, dark, tinted, clear) from its layers, so the mark stays visible in
// tinted-light mode, where a white-on-transparent PNG vanished (#241).
// Background: a solid ink fill. Foreground: one layer, the cream mark as an
// SVG on the same 1024 canvas and at the same size as icon.png.
function srgb(hex) {
  const c = [1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(5));
  return `srgb:${c.join(',')},1.00000`;
}
const ICON = resolve(ASSETS, 'app.icon');
rmSync(ICON, { recursive: true, force: true });
mkdirSync(resolve(ICON, 'Assets'), { recursive: true });
writeFileSync(resolve(ICON, 'Assets/mark.svg'), svg({ markHeight: IOS_MARK_HEIGHT, fill: CREAM }) + '\n');
const iconJson = {
  fill: { solid: srgb(INK) },
  groups: [
    {
      layers: [{ 'image-name': 'mark.svg', name: 'mark', glass: false }],
      shadow: { kind: 'neutral', opacity: 0.5 },
      // Off, so the mark stays the full cream rather than see-through glass.
      translucency: { enabled: false, value: 0.5 },
    },
  ],
  'supported-platforms': { squares: ['iOS'] },
};
writeFileSync(resolve(ICON, 'icon.json'), JSON.stringify(iconJson, null, 2) + '\n');
console.log('assets/app.icon');
