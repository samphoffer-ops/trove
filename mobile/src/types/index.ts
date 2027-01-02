export interface Profile {
  id: string;
  username: string;
  display_name: string | null;
  avatar_url: string | null;
  bio: string | null;
  created_at: string;
  taste_brands: string[];
  taste_styles: string[];
  taste_categories: string[];
  shop_for: string[];
  country: string | null; // ISO 3166 alpha-2; null = not chosen (see useCurrencyStore)
  onboarding_completed_at: string | null;
}

export interface Product {
  id: string;
  brand: string;
  name: string;
  price: number;                    // always USD
  prices?: Record<string, number>;  // real per-currency prices, e.g. { USD: 409, GBP: 370 }
  image: string;
  images?: string[];   // additional product photos (scraper populates when available)
  ratio: number;
  url: string;
  blurhash?: string | null; // placeholder while image loads (#108); '' = none
  category?: string;
  styles?: string[];
  search_keywords?: string[];
  description?: string;
  // Catalog/ingestion metadata — present on rows from the `products` table,
  // absent on nothing now that the static array has moved into Supabase.
  brand_id?: string;
  source?: 'manual' | 'auto_scrape';
  status?: 'active' | 'stale' | 'removed';
  created_at?: string;
  last_seen_at?: string;
}

export interface Brand {
  id: string;
  name: string;
  domain: string;
  status: 'pending_review' | 'approved' | 'rejected';
  platform?: 'shopify' | 'ld_json';
  judge_confidence?: number;
  judge_reasoning?: string;
  matched_categories?: string[];
  matched_styles?: string[];
  audience?: 'mens' | 'womens' | 'unisex';
  approved_by?: string;
  approved_at?: string;
  rejected_until?: string;
  created_at: string;
}

export interface Board {
  id: string;
  user_id: string;
  name: string;
  cover_product_id: string | null;
  cover_image_url: string | null;
  is_public: boolean;
  created_at: string;
  profiles?: Profile;
  board_items?: { product_id: string; product_data?: Product; purchased_at?: string | null }[];
  board_collaborators?: BoardCollaborator[];
  isOwner?: boolean;
}

export interface BoardItem {
  id: string;
  board_id: string;
  product_id: string;
  product_data: Product;
  purchased_at: string | null;
  created_at: string;
}

export interface BoardCollaborator {
  id: string;
  board_id: string;
  user_id: string;
  invited_by: string;
  role: 'editor' | 'viewer';
  created_at: string;
  profiles?: Profile;
}

export interface Share {
  id: string;
  sender_id: string;
  recipient_id: string;
  product_id: string | null;
  product_data: Product | null;
  message?: string | null;
  read_at: string | null;
  created_at: string;
  /** The sender's public profile. */
  profiles?: Profile;
  /** The recipient's public profile (the inbox selects it, #92). */
  recipient?: Profile;
}
