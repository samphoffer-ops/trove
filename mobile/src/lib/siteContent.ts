import type { Href } from 'expo-router';
import raw from '../../content/site.json';

// Marketing words and images for the website live in mobile/content/site.json
// so they can be edited on github.com without touching code. Images go in
// mobile/public/site/ and are referenced as "/site/<file>". See
// mobile/content/README.md.
export const site = raw;

export type SiteLink = { label: string; href: string };

// Content hrefs are plain strings, so cast them for expo-router's typed Link.
export const href = (path: string) => path as Href;
