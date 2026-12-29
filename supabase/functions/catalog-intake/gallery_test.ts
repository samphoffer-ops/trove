// deno test supabase/functions/catalog-intake/gallery_test.ts
import { assertEquals } from 'jsr:@std/assert@1';
import {
  absoluteImageUrl, buildGallery, imageKey, ldImages, ogImages, shopifyJsImages, shopifyProductJsUrl,
} from './gallery.ts';

const ML = 'https://www.marinelayer.com/cdn/shop/files';

Deno.test('ldImages reads a string, an array and ImageObjects, in order', () => {
  assertEquals(ldImages({ image: 'https://a.com/1.jpg' }), ['https://a.com/1.jpg']);
  assertEquals(ldImages({ image: ['https://a.com/1.jpg', 'https://a.com/2.jpg'] }), ['https://a.com/1.jpg', 'https://a.com/2.jpg']);
  assertEquals(ldImages({
    image: [
      { '@type': 'ImageObject', contentUrl: 'https://a.com/1.jpg' },
      { '@type': 'ImageObject', url: 'https://a.com/2.jpg' },
      // Sister Jane's shape: url and image both set
      { '@type': 'ImageObject', url: 'https://a.com/3.jpg', image: 'https://a.com/3.jpg' },
      { '@id': 'https://a.com/#/schema/ImageObject/1' }, // a reference, no URL
    ],
  }), ['https://a.com/1.jpg', 'https://a.com/2.jpg', 'https://a.com/3.jpg']);
});

Deno.test('ldImages adds offers and hasVariant images after the product\'s own', () => {
  assertEquals(ldImages({
    image: 'https://a.com/main.jpg',
    offers: [{ image: 'https://a.com/offer.jpg' }],
    hasVariant: [
      { image: 'https://a.com/blue.jpg', offers: { image: 'https://a.com/blue-offer.jpg' } },
      { image: ['https://a.com/red.jpg'] },
    ],
  }), ['https://a.com/main.jpg', 'https://a.com/offer.jpg', 'https://a.com/blue.jpg', 'https://a.com/blue-offer.jpg', 'https://a.com/red.jpg']);
});

Deno.test('ldImages resolves protocol-relative and page-relative URLs', () => {
  assertEquals(ldImages({ image: ['//cdn.x.com/a.jpg', '/img/b.jpg'] }, 'https://shop.x.com/p/thing'),
    ['https://cdn.x.com/a.jpg', 'https://shop.x.com/img/b.jpg']);
  assertEquals(absoluteImageUrl('data:image/png;base64,AAAA'), null);
  assertEquals(absoluteImageUrl('https://a.com/x.jpg?v=1&amp;width=1200'), 'https://a.com/x.jpg?v=1&width=1200');
});

Deno.test('ogImages reads og:image tags in page order, either attribute order', () => {
  const html = `<meta property="og:title" content="Shirt">
    <meta property="og:image" content="https://a.com/1.jpg">
    <meta content="https://a.com/2.jpg" property="og:image">
    <meta property="og:image:secure_url" content="https://a.com/3.jpg">
    <meta property="og:image:width" content="1200">`;
  assertEquals(ogImages(html), ['https://a.com/1.jpg', 'https://a.com/2.jpg', 'https://a.com/3.jpg']);
});

Deno.test('imageKey matches size variants of one file across hosts', () => {
  const k = imageKey(`${ML}/Tee-Final-Web.jpg?v=1`);
  assertEquals(imageKey(`${ML}/Tee-Final-Web_small.jpg?v=1`), k);
  assertEquals(imageKey('https://cdn.shopify.com/s/files/1/0001/files/Tee-Final-Web.jpg?v=1'), k);
  assertEquals(imageKey(`${ML}/Tee-Final-Web_1024x1024.jpg`), k);
  assertEquals(imageKey(`${ML}/Tee-Final-Web_x800@2x.jpg`), k);
  assertEquals(imageKey(`${ML}/Tee-Final-Web_800x_crop_center.jpg`), k);
  assertEquals(imageKey(`${ML}/Tee-Final-Web.jpg?width=1200`), k);
  // A different photo is a different file, even with a number in its name.
  assertEquals(imageKey(`${ML}/Tee-Final-Web_2.jpg`) === k, false);
});

Deno.test('buildGallery puts the stored hero first, exactly, and drops its other sizes', () => {
  const hero = `${ML}/Tee.jpg?v=1`;
  assertEquals(buildGallery(hero, [
    `//www.marinelayer.com/cdn/shop/files/Tee.jpg?v=1`.replace(/^\/\//, 'https://'),
    `${ML}/Tee_small.jpg?v=1`,
    `${ML}/Back.jpg?v=1`,
    `${ML}/Detail.jpg?v=1`,
  ]), [hero, `${ML}/Back.jpg?v=1`, `${ML}/Detail.jpg?v=1`]);
});

Deno.test('buildGallery keeps the full-size URL: strips tiny Shopify sizes, prefers the plain original', () => {
  const hero = `${ML}/Front.jpg`;
  assertEquals(buildGallery(hero, [`${ML}/Back_small.jpg?v=2`]), [hero, `${ML}/Back.jpg?v=2`]);
  assertEquals(buildGallery(hero, [`${ML}/Back_1024x1024.jpg`, `${ML}/Back.jpg`]), [hero, `${ML}/Back.jpg`]);
  assertEquals(buildGallery(hero, [`${ML}/Back.jpg?width=600`, `${ML}/Back.jpg`]), [hero, `${ML}/Back.jpg`]);
  // A brand's explicit size with no plain original stays as the brand chose it.
  assertEquals(buildGallery(hero, [`${ML}/Back_1024x1024.jpg`]), [hero, `${ML}/Back_1024x1024.jpg`]);
});

Deno.test('buildGallery returns [] when there is nothing beyond the hero', () => {
  const hero = 'https://a.com/only.jpg';
  assertEquals(buildGallery(hero, []), []);
  assertEquals(buildGallery(hero, [hero, 'https://a.com/only.jpg?width=400', null, undefined]), []);
});

Deno.test('buildGallery never changes a URL other than the tiny-size suffix', () => {
  const url = 'https://images.example.com/products/AB%20C/look-3.webp?sw=2000&q=90';
  assertEquals(buildGallery('https://images.example.com/products/AB%20C/look-1.webp', [url])[1], url);
});

Deno.test('shopifyProductJsUrl: only Shopify pages with a /products/ URL', () => {
  const shop = '<link href="//www.marinelayer.com/cdn/shop/t/1/assets/theme.css">';
  assertEquals(shopifyProductJsUrl('https://www.marinelayer.com/products/tee?variant=1', shop), 'https://www.marinelayer.com/products/tee.js');
  assertEquals(shopifyProductJsUrl('https://x.com/collections/new/products/tee', shop), 'https://x.com/collections/new/products/tee.js');
  assertEquals(shopifyProductJsUrl('https://x.com/p/tee/123', shop), null);
  assertEquals(shopifyProductJsUrl('https://x.com/products/tee', '<html>no platform here</html>'), null);
});

Deno.test('shopifyJsImages reads .js (strings) and .json (objects) bodies', () => {
  assertEquals(shopifyJsImages({ images: ['//x.com/cdn/shop/files/a.jpg?v=1', '//x.com/cdn/shop/files/b.jpg?v=1'] }),
    ['https://x.com/cdn/shop/files/a.jpg?v=1', 'https://x.com/cdn/shop/files/b.jpg?v=1']);
  assertEquals(shopifyJsImages({ product: { images: [{ src: 'https://cdn.shopify.com/a.jpg' }] } }), ['https://cdn.shopify.com/a.jpg']);
  assertEquals(shopifyJsImages(null), []);
});
