import { Product } from '@/types';

// Onboarding steps, in order. The reveal isn't a data step, it always follows
// the last one. Image-led per Sam's decision on #56, which replaces spec §7's
// brand-picks first step: image yes/no, then never-show, then the reveal.
//
// Option ids are the exact values the catalog stores in products.styles and
// products.category, so selections can be matched without a lookup table.

export type NeverShowStep = {
  key: 'neverShow';
  title: string;
  subtitle: string;
  groups: { field: 'styles' | 'categories'; label: string; options: { id: string; label: string }[] }[];
};

export type OnboardingPick = {
  id: string;
  brand: string;
  name: string;
  image: string;
  // products.ratio (height / width): sizes the frame. The image is never cropped.
  ratio: number;
  // Placeholder while the image loads, computed from the image (#108).
  blurhash: string;
  category: string;
  styles: string[];
};

export type ImagePicksStep = {
  key: 'imagePicks';
  title: string;
  subtitle: string;
  products: OnboardingPick[];
};

export type OnboardingStep = NeverShowStep | ImagePicksStep;

export const ONBOARDING_STEPS: OnboardingStep[] = [
  {
    key: 'imagePicks',
    // The first screen after sign-in, so the title says what's happening.
    title: 'Let\'s find your taste',
    subtitle: 'Yes or no, one piece at a time. Go with your gut.',
    // Live catalog products (#224), so the yes/no answers point at real
    // products with embeddings, which seed the taste vector. Images exactly
    // as scraped (3sixteen's protocol-relative URL is given https:). Spread
    // across looks, categories and audiences. Styles are the never-show
    // vocabulary, set by hand: products carry no style tags.
    products: [
      {
        id: 'wies-made-mens-nico-chore-coat-vidalia-mills-selvedge-navy', brand: 'Wies Made', name: 'Nico Chore Coat, Selvedge Navy',
        category: 'clothing', styles: ['industrial', 'vintage'], ratio: 1.25,
        image: 'https://wiesmade.com/cdn/shop/files/Wiesmade.CoatLaunch-7.jpg?v=1764797689&width=1600',
        blurhash: 'T37B4cp04T00In5@~V-pR4Q,E2tn',
      },
      {
        id: 'sister-jane-aura-lace-midi-dress', brand: 'Sister Jane', name: 'Aura Lace Midi Dress',
        category: 'clothing', styles: ['cottagecore'], ratio: 1.25,
        image: 'https://sisterjane.com/cdn/shop/files/DR2613YLW_1_1024x1024.jpg?v=1781004203',
        blurhash: 'TDFz4#$$0U9ZWCWBBEWX}.IUoJWV',
      },
      {
        id: 'alohas-tb-490-club-onix-grey-blue-leather-sneakers', brand: 'Alohas', name: 'Tb.490 Club Grey Blue Patent Leather Sneakers',
        category: 'shoes', styles: ['streetwear'], ratio: 1.399,
        image: 'https://cdn.shopify.com/s/files/1/0762/7039/files/tb-490-club-onix-grey-blue-leather-sneakers-2.jpg?v=1748430101',
        blurhash: 'TKQ9_-?b-p~poyRj~pxuIUM{WBxu',
      },
      {
        id: 'aether-apparel-solace-cashmere-sweater-onyx-black', brand: 'Aether Apparel', name: 'Solace Cashmere Sweater, Onyx Black',
        category: 'clothing', styles: ['minimalist'], ratio: 1.25,
        image: 'https://cdn.shopify.com/s/files/1/0218/9988/files/w_solace_cashmere_sweater_ob_01.jpg?v=1785453401&width=900&height=1200&crop=center',
        blurhash: 'TsNKFyxu?bt7fQxu~qofIU-;ofIU',
      },
      {
        id: 'todd-snyder-yuketen-moc-ischia-horsebit-loafer-blackblack', brand: 'Todd Snyder', name: 'Yuketen Moc Ischia Horsebit Loafer',
        category: 'shoes', styles: ['vintage', 'coastal'], ratio: 1.2,
        image: 'https://cdn.shopify.com/s/files/1/0186/1574/files/yuketen-moc-ischia-horsebit-loafer-in-blackyuketen-249526.jpg?v=1789048933',
        blurhash: 'ThP6{pxut7-;j[ay~qxuRjoLofof',
      },
      {
        id: 'cleobella-mother-nature-tote-natural', brand: 'Cleobella', name: 'Mother Nature Tote, Natural',
        category: 'bags', styles: ['boho'], ratio: 1.087,
        image: 'https://cdn.shopify.com/s/files/1/0229/7897/files/mother-nature-tote-natural-bag-cleobella-102587.webp?v=1779409948',
        blurhash: 'TWP~[,?b.8~qofRPxZWBM{-;ofoe',
      },
      {
        id: 'arth-7368904048734', brand: 'Arth', name: 'Lotus Hand Block-Printed Shirt, Sage Green',
        category: 'clothing', styles: ['boho', 'maximalist'], ratio: 1.25,
        image: 'https://arth.shop/cdn/shop/files/Arth_Atelier_Laydown_Handprinted_Shirt_Sage_Green.png?v=1775240944&width=1920',
        blurhash: 'TnNKL;%L_4-;ofRj~qofM{-;j[t7',
      },
      {
        id: '3sixteen-rs-33x-relaxed-straight-natural-selvedge-denim', brand: '3sixteen', name: 'RS-33x Relaxed Straight, Natural Selvedge Denim',
        category: 'clothing', styles: ['vintage', 'industrial'], ratio: 1.25,
        image: 'https://www.3sixteen.com/cdn/shop/files/3S-01JAN25-RS-100XV-ECRU-DENIM-ON-MODEL-FRONT.jpg?v=1737570535&width=1200',
        blurhash: 'TLR3D;_2.A?GoeWXIVafoI?HofWV',
      },
      {
        id: 'earthen-shop-petal-earrings', brand: 'Earthen Shop', name: 'Petal Earrings',
        category: 'accessories', styles: ['cottagecore', 'boho'], ratio: 1.25,
        image: 'https://earthen-shop.com/cdn/shop/products/PetalHoopsMountainsideJewelry_1200x_5b2597e0-2e3e-4722-a751-5d98e791596a_1024x.jpg?v=1670449072',
        blurhash: 'T8KTxg~Vg3~BofkCtSWBRi~VaeWA',
      },
      {
        id: 'nisolo-go-to-chelsea-boot-2-0-tobacco', brand: 'Nisolo', name: 'Go-To Chelsea Boot 2.0, Tobacco',
        category: 'shoes', styles: ['minimalist'], ratio: 1.25,
        image: 'https://nisolo.com/cdn/shop/files/MF-1224-TOB_Pair_Front_31242.jpg?v=1739934788&width=1920',
        blurhash: 'TgPj44xu?v-;WBj[_NtRIA%MtRj]',
      },
    ],
  },
  {
    key: 'neverShow',
    title: 'Never show me',
    subtitle: 'Anything you\'d skip every time. Leave it blank if nothing.',
    groups: [
      {
        field: 'styles',
        label: 'Styles',
        options: [
          { id: 'minimalist',  label: 'Minimalist' },
          { id: 'maximalist',  label: 'Maximalist' },
          { id: 'streetwear',  label: 'Streetwear' },
          { id: 'vintage',     label: 'Vintage' },
          { id: 'coastal',     label: 'Coastal' },
          { id: 'cottagecore', label: 'Cottagecore' },
          { id: 'industrial',  label: 'Industrial' },
          { id: 'boho',        label: 'Boho' },
        ],
      },
      {
        field: 'categories',
        label: 'Categories',
        options: [
          { id: 'clothing',    label: 'Clothing' },
          { id: 'shoes',       label: 'Shoes' },
          { id: 'bags',        label: 'Bags' },
          { id: 'accessories', label: 'Accessories' },
          { id: 'home',        label: 'Home' },
          { id: 'beauty',      label: 'Beauty' },
        ],
      },
    ],
  },
];

// Catalog data (products) moved to Supabase — see src/store/useProductsStore.ts
// for getProducts()/getProductById(). The 29 products that used to be
// hardcoded here are now seeded via supabase/migrations/007_seed_products.sql.

// Mini-edits for the feed's editorial bento blocks (docs/design-spec.md §7
// Feed). Each names a small set of products under an oversized serif header.
// 'just-in' and 'new-from-brand' are resolved in the feed (they need the
// viewer's followed brands and the brand list); the rest match on a filter.
export type EditKind = 'just-in' | 'new-from-brand' | 'filter';

export const EDITS: {
  id: string;
  title: string;
  kind: EditKind;
  filter?: (p: Product) => boolean;
}[] = [
  { id: 'just-in',       title: 'Just in',       kind: 'just-in' },
  { id: 'stripped-back', title: 'Stripped back', kind: 'filter', filter: (p) => p.styles?.includes('minimalist') ?? false },
  { id: 'quiet-linen',   title: 'Quiet linen',   kind: 'filter', filter: (p) => p.styles?.includes('coastal') ?? false },
  // Repeats once per brand: "New from [Brand]"
  { id: 'new-from',      title: 'New from',      kind: 'new-from-brand' },
];
