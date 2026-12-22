import type { Metadata } from 'next';
import { siteUrl } from '@/lib/site';
import { HomeContent } from './home-content';

export const metadata: Metadata = {
  alternates: { canonical: siteUrl + '/' },
};

export default function HomePage() {
  return <HomeContent />;
}
