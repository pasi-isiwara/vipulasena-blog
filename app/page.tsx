import type { Metadata } from 'next';
import { siteUrl } from '@/lib/site';
import { t } from '@/lib/i18n';
import { HomeContent } from './home-content';

const home = siteUrl + '/';
const name = t('en', 'site');
const author = {
  '@type': 'Person',
  '@id': home + '#author',
  name,
  alternateName: t('si', 'name'),
  url: home,
  image: home + 'portrait.jpg',
  description: 'Former Director of Science Education, Ministry of Education, Sri Lanka.',
};
const website = {
  '@context': 'https://schema.org',
  '@type': 'WebSite',
  name,
  alternateName: [name + ' Blog', author.alternateName],
  url: home,
  author,
  publisher: { '@id': author['@id'] },
};

export const metadata: Metadata = {
  alternates: { canonical: home },
  authors: [{ name, url: home }],
  openGraph: { type: 'website', siteName: name, url: home, images: [author.image] },
};

export default function HomePage() {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(website).replace(/</g, '\\u003c') }}
      />
      <HomeContent />
    </>
  );
}
