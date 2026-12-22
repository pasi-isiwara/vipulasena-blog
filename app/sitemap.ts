import type { MetadataRoute } from 'next';
import { siteUrl } from '@/lib/site';

export default function sitemap(): MetadataRoute.Sitemap {
  return ['/', '/education', '/general-thoughts', '/childrens-books', '/media'].map(
    path => ({ url: siteUrl + path }),
  );
}
