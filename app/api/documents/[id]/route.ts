import { z } from 'zod';
import { DOCX_TYPE, PDF_TYPE, getGoogleDocumentSource, parseDocumentUrl } from '@/lib/document-source';
import { getPublishedDocument } from '@/lib/queries';

const DocumentId = z.uuid();

function isGoogleDownload(url: URL) {
  return url.protocol === 'https:' && !url.port && !url.username && !url.password
    && (url.hostname === 'drive.usercontent.google.com' || url.hostname.endsWith('.googleusercontent.com'));
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!DocumentId.safeParse(id).success) return new Response(null, { status: 404 });
  const document = await getPublishedDocument(id);
  const original = document && parseDocumentUrl(document.doc_url);
  const initialSource = original && getGoogleDocumentSource(original);
  if (!initialSource) return new Response(null, { status: 404 });

  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(30_000)]);
  let source = initialSource.url;
  try {
    for (let redirects = 0; redirects <= 4; redirects++) {
      const response = await fetch(source, { redirect: 'manual', cache: 'no-store', signal });
      const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
      if (response.ok && response.body && (type === PDF_TYPE || type === DOCX_TYPE)) {
        return new Response(response.body, {
          headers: {
            'Content-Type': type,
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
          },
        });
      }

      await response.body?.cancel();
      const location = response.headers.get('location');
      if (response.status < 300 || response.status >= 400 || !location) break;
      const target = new URL(location, source);
      if (!isGoogleDownload(target) && target.origin !== source.origin) break;
      source = target;
    }
  } catch {
    return new Response(null, { status: 502 });
  }
  return new Response(null, { status: 415 });
}
