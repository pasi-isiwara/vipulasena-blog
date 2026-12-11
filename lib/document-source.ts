export const PDF_TYPE = 'application/pdf';
export const DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

export function parseDocumentUrl(value: string) {
  if (!URL.canParse(value)) return null;
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
  return url;
}

export function getGoogleDocumentSource(url: URL) {
  let source: URL;
  let format: 'pdf' | 'auto';
  if (url.origin === 'https://docs.google.com') {
    const id = /^\/document\/(?:u\/\d+\/)?d\/([\w-]+)(?:\/|$)/.exec(url.pathname)?.[1];
    if (!id) return null;
    source = new URL(`https://docs.google.com/document/d/${id}/export?format=pdf`);
    format = 'pdf';
  } else if (url.origin === 'https://drive.google.com') {
    const id = /^\/file\/(?:u\/\d+\/)?d\/([\w-]+)(?:\/|$)/.exec(url.pathname)?.[1]
      ?? (['/open', '/uc'].includes(url.pathname) ? url.searchParams.get('id') : null);
    if (!id || !/^[\w-]+$/.test(id)) return null;
    source = new URL('https://drive.google.com/uc?export=download');
    source.searchParams.set('id', id);
    format = 'auto';
  } else {
    return null;
  }

  const resourceKey = url.searchParams.get('resourcekey');
  if (resourceKey) source.searchParams.set('resourcekey', resourceKey);
  return { url: source, format };
}

