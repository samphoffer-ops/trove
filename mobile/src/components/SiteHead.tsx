import Head from 'expo-router/head';
import { pageTitle } from '@/lib/siteMeta';

// Keeps the browser tab title right during in-site navigation. The full set
// of tags for a first load comes from each route's generateMetadata.
export function SiteHead({ title }: { title?: string; description?: string; path?: string }) {
  return (
    <Head>
      <title>{pageTitle(title)}</title>
    </Head>
  );
}
