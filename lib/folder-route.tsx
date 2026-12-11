import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { FolderPage } from '@/components/FolderPage';
import { SECTION_PRESENTATION } from '@/components/section-presentation';
import { t } from '@/lib/i18n';
import { getFolder, listArticlesInFolder } from '@/lib/queries';
import { readPrefs } from '@/lib/server-prefs';
import type { Section } from '@/lib/types';

type Props = { params: Promise<{ folder: string }> };

export function createFolderRoute(section: Section) {
  async function generateMetadata({ params }: Props): Promise<Metadata> {
    const { folder: id } = await params;
    const [{ lang }, folder] = await Promise.all([readPrefs(), getFolder(section, id)]);
    if (!folder) return {};
    const title = lang === 'si' && folder.title_si ? folder.title_si : folder.title_en;
    return { title: `${title} | ${t(lang, SECTION_PRESENTATION[section].title)} | ${t(lang, 'site')}` };
  }

  async function Page({ params }: Props) {
    const { folder: id } = await params;
    const folder = await getFolder(section, id);
    if (!folder) notFound();
    const articles = await listArticlesInFolder(folder.id);
    return <FolderPage folder={folder} articles={articles} />;
  }

  return { Page, generateMetadata };
}
