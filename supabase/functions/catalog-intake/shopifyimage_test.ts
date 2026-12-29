// deno test supabase/functions/catalog-intake/shopifyimage_test.ts
import { assertEquals } from 'jsr:@std/assert@1';
import { fullSizeShopifyImage } from './shopifyimage.ts';

const ML = 'https://www.marinelayer.com/cdn/shop/files/S2_M_Air_Polo_High_Rise_13489-Final-Web';

Deno.test('drops _small from a store-domain /cdn/shop/ image, keeping the query', () => {
  assertEquals(fullSizeShopifyImage(`${ML}_small.jpg?v=1771369005`), `${ML}.jpg?v=1771369005`);
});

Deno.test('drops each tiny legacy size on cdn.shopify.com', () => {
  for (const size of ['pico', 'icon', 'thumb', 'small', 'compact', 'medium']) {
    assertEquals(
      fullSizeShopifyImage(`https://cdn.shopify.com/s/files/1/0001/tee_${size}.png?v=2`),
      'https://cdn.shopify.com/s/files/1/0001/tee.png?v=2',
    );
  }
});

Deno.test('handles no query, a fragment and protocol-relative URLs', () => {
  assertEquals(fullSizeShopifyImage(`${ML}_small.jpg`), `${ML}.jpg`);
  assertEquals(fullSizeShopifyImage(`${ML}_thumb.webp#x`), `${ML}.webp#x`);
  assertEquals(fullSizeShopifyImage('//cdn.shopify.com/s/files/tee_compact.jpg'), '//cdn.shopify.com/s/files/tee.jpg');
});

Deno.test('leaves larger and explicit sizes alone', () => {
  for (const url of [
    'https://imogeneandwillie.com/cdn/shop/files/tee_grande.jpg?v=1',
    'https://cdn.shopify.com/s/files/1/tee_1024x.jpg',
    'https://cdn.shopify.com/s/files/1/tee_800x1000.jpg',
    'https://cdn.shopify.com/s/files/1/tee_large.jpg',
    'https://cdn.shopify.com/s/files/1/tee.jpg?v=3',
  ]) assertEquals(fullSizeShopifyImage(url), url);
});

Deno.test('only touches the suffix right before the extension', () => {
  const url = 'https://cdn.shopify.com/s/files/1/small_tee_small_print.jpg';
  assertEquals(fullSizeShopifyImage(url), url);
  assertEquals(fullSizeShopifyImage('https://cdn.shopify.com/s/files/1/tee_small_small.jpg'), 'https://cdn.shopify.com/s/files/1/tee_small.jpg');
});

Deno.test('leaves non-Shopify images and non-URLs alone', () => {
  for (const url of ['https://example.com/images/tee_small.jpg', 'https://example.com/shop/tee_small.jpg', 'tee_small.jpg', '']) {
    assertEquals(fullSizeShopifyImage(url), url);
  }
});
