import { site } from './siteContent';

// Page <title>, description and link-preview tags for the website. Each
// marketing route exports `generateMetadata = () => pageMetadata(...)`; Expo
// Router writes the result into the static HTML at export time, so link
// previews and search engines see it without running JavaScript.
export function pageMetadata({ title, description, path = '' }: { title?: string; description?: string; path?: string }) {
  const fullTitle = title ? `${title} · ${site.site.name}` : site.site.title;
  const desc = description ?? site.site.description;
  const url = `${site.site.url}${path}`;
  return {
    title: fullTitle,
    description: desc,
    alternates: { canonical: url },
    openGraph: {
      type: 'website' as const,
      siteName: site.site.name,
      title: fullTitle,
      description: desc,
      url,
      images: [{ url: `${site.site.url}${site.site.shareImage}` }],
    },
    twitter: { card: 'summary' as const, title: fullTitle, description: desc },
  };
}

export function pageTitle(title?: string) {
  return title ? `${title} · ${site.site.name}` : site.site.title;
}
