import { z } from 'zod';
import { DOCX_TYPE, PDF_TYPE, getGoogleDocumentSource, parseDocumentUrl } from '@/lib/document-source';
import { getPublishedDocument } from '@/lib/queries';

const DocumentId = z.uuid();
const PDF_SIGNATURE = new TextEncoder().encode('%PDF-');

function isGoogleDownload(url: URL) {
  return url.protocol === 'https:' && !url.port && !url.username && !url.password
    && (url.hostname === 'drive.usercontent.google.com' || url.hostname.endsWith('.googleusercontent.com'));
}

async function readPdfBody(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let offset = 0;
  try {
    while (offset < PDF_SIGNATURE.length) {
      const { done, value } = await reader.read();
      if (done) return null;
      const count = Math.min(value.length, PDF_SIGNATURE.length - offset);
      for (let index = 0; index < count; index++) {
        if (value[index] !== PDF_SIGNATURE[offset + index]) {
          await reader.cancel();
          return null;
        }
      }
      chunks.push(value);
      offset += count;
    }
  } finally {
    if (offset < PDF_SIGNATURE.length) reader.releaseLock();
  }

  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
    },
    async pull(controller) {
      const { done, value } = await reader.read();
      if (done) {
        reader.releaseLock();
        controller.close();
      } else {
        controller.enqueue(value);
      }
    },
    async cancel(reason) {
      try {
        await reader.cancel(reason);
      } finally {
        reader.releaseLock();
      }
    },
  });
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
      if (response.ok && response.body) {
        const body = type === PDF_TYPE || type === DOCX_TYPE ? response.body
          : type === 'application/octet-stream' ? await readPdfBody(response.body) : null;
        if (body) {
          return new Response(body, {
            headers: {
              'Content-Type': type === DOCX_TYPE ? DOCX_TYPE : PDF_TYPE,
              'Cache-Control': 'no-store',
              'X-Content-Type-Options': 'nosniff',
            },
          });
        }
        if (type === 'application/octet-stream') return new Response(null, { status: 415 });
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
