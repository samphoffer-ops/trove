// A Board's public web link (#230): shoptrove.app/b/<slug>. The page is a
// Vercel Function (api/board.mjs); with the app installed, the same link
// opens app/b/[slug].tsx through universal links (associatedDomains in
// app.json, public/.well-known/apple-app-site-association).
export const BOARD_LINK_BASE = 'https://shoptrove.app/b/';

export function boardLinkUrl(slug: string): string {
  return `${BOARD_LINK_BASE}${slug}`;
}
