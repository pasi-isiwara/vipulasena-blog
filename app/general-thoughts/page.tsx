import type { Metadata } from 'next';
import { TopicPage } from '@/components/TopicPage';
import { listArticles, listFolders } from '@/lib/queries';
import { readPrefs } from '@/lib/server-prefs';
import { t } from '@/lib/i18n';

export async function generateMetadata(): Promise<Metadata> {
  const { lang } = await readPrefs();
  return { title: `${t(lang, 'navGeneral')} | ${t(lang, 'site')}` };
}

export default async function Page() {
  const [articles, folders] = await Promise.all([
    listArticles('general'),
    listFolders('general'),
  ]);
  return <TopicPage section="general" articles={articles} folders={folders} />;
}
