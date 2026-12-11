import { notFound } from 'next/navigation';
import { z } from 'zod';
import { DocumentReader } from '@/components/DocumentReader';
import { getGoogleDocumentSource, parseDocumentUrl } from '@/lib/document-source';
import { getPublishedDocument } from '@/lib/queries';
import { SECTION_PATH } from '@/lib/types';

const DocumentId = z.uuid();

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!DocumentId.safeParse(id).success) notFound();
  const document = await getPublishedDocument(id);
  if (!document) notFound();
  const original = parseDocumentUrl(document.doc_url);
  if (!original) notFound();

  const google = getGoogleDocumentSource(original);
  const filePath = `/api/documents/${id}`;
  const directFormat = /\.pdf$/i.test(original.pathname) ? 'pdf'
    : /\.docx$/i.test(original.pathname) ? 'docx' : null;
  const preview = google ? { url: filePath, format: google.format }
    : directFormat ? { url: original.href, format: directFormat } as const : null;
  const sectionPath = `/${SECTION_PATH[document.section]}`;

  return (
    <DocumentReader
      key={id}
      titleEn={document.title_en}
      titleSi={document.title_si}
      section={document.section}
      backHref={document.folder_id ? `${sectionPath}/${encodeURIComponent(document.folder_id)}` : sectionPath}
      original={original.href}
      preview={preview}
      download={google ? filePath : null}
    />
  );
}
