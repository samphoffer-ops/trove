// shoptrove.app/b/<slug>/og.png (#230): the 1200×630 link-preview image for
// a shared Board, a Vercel Function (vercel.json rewrites it here).
//
// The Board's name in Young Serif and the owner's name on warm white, with
// Sam's lockup, beside up to three of the Board's pieces. Each piece sits in
// its tile with object-fit: contain, so the brand's photo is shown whole:
// never cropped or altered (tiles may show warm stone around it).
import { readFile } from 'node:fs/promises';
import { ImageResponse } from '@vercel/og';
import { SLUG, aspectOf, fetchSharedBoard, safeImageUrl, splitLead } from './_lib/boardPage.mjs';

const W = 1200;
const H = 630;
const PAD = 64;
const C = { bg: '#FFF8F0', text: '#0D1035', textMuted: '#6B6D84', stoneSoft: '#F2EBE1' };

const assets = Promise.all([
  readFile(new URL('./_assets/YoungSerif-Regular.ttf', import.meta.url)),
  readFile(new URL('./_assets/trove-lockup.svg', import.meta.url), 'utf8'),
]);

function h(type, style, children, extra = {}) {
  return { type, props: { style: { display: 'flex', ...style }, children, ...extra } };
}

// Fetches a product photo as-is and hands it to the renderer as a data URI.
// Formats the renderer can't decode (WebP, AVIF) are skipped, not converted.
async function loadImage(url) {
  const src = safeImageUrl(url);
  if (!src) return null;
  try {
    const res = await fetch(src, {
      headers: { Accept: 'image/jpeg,image/png,image/gif;q=0.9' },
      signal: AbortSignal.timeout(3500),
    });
    const type = (res.headers.get('content-type') || '').split(';')[0].trim();
    if (!res.ok || !['image/jpeg', 'image/png', 'image/gif'].includes(type)) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 6_000_000) return null;
    return `data:${type};base64,${buf.toString('base64')}`;
  } catch {
    return null;
  }
}

function tile(src, width, height) {
  return h('div', {
    width, height, backgroundColor: C.stoneSoft, borderRadius: 5, overflow: 'hidden',
    alignItems: 'center', justifyContent: 'center',
  }, [{ type: 'img', props: { src, width, height, style: { width, height, objectFit: 'contain' } } }]);
}

function nameSize(name, hasImages) {
  const n = name.length;
  if (!hasImages) return n > 40 ? 84 : 104;
  return n > 48 ? 56 : n > 28 ? 66 : 80;
}

export async function GET(request) {
  const slug = (new URL(request.url).searchParams.get('slug') ?? '').trim();
  if (!SLUG.test(slug)) return new Response('Not found', { status: 404 });

  let board;
  try {
    board = await fetchSharedBoard(slug);
  } catch (e) {
    console.error('[board-og] read failed:', e);
    return new Response('Unavailable', { status: 502, headers: { 'Cache-Control': 'no-store' } });
  }
  if (!board) return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'public, s-maxage=30' } });

  const [font, lockupSvg] = await assets;
  const name = String(board.name || 'A Board');
  const owner = board.owner_name ? String(board.owner_name) : '';

  // Lead first (the Board's cover piece), then the newest pieces still for
  // sale; sold-out pieces only if nothing else has a usable photo.
  const { lead, rest } = splitLead(board.pieces || [], board.lead_product_id);
  const ordered = [lead, ...rest].filter(Boolean);
  const candidates = [...ordered.filter(p => !p.sold_out), ...ordered.filter(p => p.sold_out)].slice(0, 6);
  const loaded = await Promise.all(candidates.map(async p => ({ p, src: await loadImage(p.image) })));
  const images = loaded.filter(x => x.src).slice(0, 3);

  const lockup = {
    type: 'img',
    props: {
      src: `data:image/svg+xml;base64,${Buffer.from(lockupSvg).toString('base64')}`,
      width: 141, height: 49, style: { width: 141, height: 49 },
    },
  };

  const text = h('div', {
    flexDirection: 'column', justifyContent: 'space-between',
    width: images.length ? 500 : W - PAD * 2, height: H - PAD * 2,
  }, [
    lockup,
    h('div', { flexDirection: 'column' }, [
      h('div', {
        fontFamily: 'Young Serif', fontSize: nameSize(name, images.length > 0),
        lineHeight: 1.08, letterSpacing: -0.035 * nameSize(name, images.length > 0), color: C.text,
      }, name.length > 90 ? `${name.slice(0, 88)}…` : name),
      owner ? h('div', { fontFamily: 'Young Serif', fontSize: 34, color: C.textMuted, marginTop: 22 }, owner) : null,
    ].filter(Boolean)),
  ]);

  const areaW = W - PAD * 2 - 500 - 36;
  const areaH = H - PAD * 2;
  let gallery = null;
  if (images.length === 1) {
    gallery = tile(images[0].src, areaW, areaH);
  } else if (images.length === 2) {
    const w = (areaW - 12) / 2;
    gallery = h('div', { gap: 12 }, images.map(i => tile(i.src, w, areaH)));
  } else if (images.length === 3) {
    // The lead takes the taller share when it's a portrait photo.
    const leadW = aspectOf(images[0].p) < 1 ? Math.round(areaW * 0.58) : Math.round(areaW * 0.5);
    const sideW = areaW - 12 - leadW;
    const sideH = (areaH - 12) / 2;
    gallery = h('div', { gap: 12 }, [
      tile(images[0].src, leadW, areaH),
      h('div', { flexDirection: 'column', gap: 12 }, [tile(images[1].src, sideW, sideH), tile(images[2].src, sideW, sideH)]),
    ]);
  }

  const root = h('div', {
    width: W, height: H, backgroundColor: C.bg, padding: PAD, gap: 36, alignItems: 'stretch',
  }, [text, gallery].filter(Boolean));

  return new ImageResponse(root, {
    width: W,
    height: H,
    fonts: [{ name: 'Young Serif', data: font, weight: 400, style: 'normal' }],
    headers: { 'Cache-Control': 'public, max-age=0, s-maxage=600', 'X-Robots-Tag': 'noindex' },
  });
}
