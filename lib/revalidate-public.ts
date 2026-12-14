import { revalidatePath } from 'next/cache';
import { SECTIONS, SECTION_PATH, type Section } from '@/lib/types';

export function refreshDocument(id: string) {
  revalidatePath(`/read/${id}`);
  revalidatePath(`/api/documents/${id}`);
}

export function refreshPublicPages(section?: Section) {
  revalidatePath('/');
  revalidatePath('/media');
  for (const target of section ? [section] : SECTIONS) {
    revalidatePath('/' + SECTION_PATH[target]);
    revalidatePath(`/${SECTION_PATH[target]}/[folder]`, 'page');
  }
  revalidatePath('/admin');
}
