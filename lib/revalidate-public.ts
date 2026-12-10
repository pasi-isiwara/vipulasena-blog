import { revalidatePath } from 'next/cache';
import { SECTIONS, SECTION_PATH, type Section } from '@/lib/types';

export function refreshPublicPages(section?: Section) {
  revalidatePath('/');
  revalidatePath('/media');
  for (const target of section ? [section] : SECTIONS) {
    revalidatePath('/' + SECTION_PATH[target]);
  }
  if (!section || section === 'education') revalidatePath('/education/[folder]', 'page');
  revalidatePath('/admin');
}
