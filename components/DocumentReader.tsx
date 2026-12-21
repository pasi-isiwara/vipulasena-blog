'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import { DOCX_TYPE, PDF_TYPE } from '@/lib/document-source';
import { pick, usePrefs } from '@/lib/prefs';
import type { Section } from '@/lib/types';
import { SECTION_PRESENTATION } from './section-presentation';
import styles from './DocumentReader.module.css';

const COPY = {
  en: {
    go: 'Go',
    previous: 'Previous page', next: 'Next page', page: 'Page', of: 'of',
    zoomIn: 'Zoom in', zoomOut: 'Zoom out', fit: 'Fit width',
    original: 'Open original', download: 'Download', loading: 'Loading document…',
    unavailable: 'This document could not be previewed. You can still open the original.',
  },
  si: {
    go: 'යන්න',
    previous: 'පෙර පිටුව', next: 'ඊළඟ පිටුව', page: 'පිටුව', of: '/',
    zoomIn: 'විශාල කරන්න', zoomOut: 'කුඩා කරන්න', fit: 'පළලට ගළපන්න',
    original: 'මුල් ලේඛනය විවෘත කරන්න', download: 'බාගන්න', loading: 'ලේඛනය පූරණය වෙමින්…',
    unavailable: 'මෙම ලේඛනය මෙහි පෙන්විය නොහැක. මුල් ලේඛනය විවෘත කළ හැකිය.',
  },
};

async function renderWord(file: Blob) {
  const { renderAsync } = await import('docx-preview');
  // Keep generated document markup out of the blog DOM and display it in a sandboxed frame.
  const detached = window.document.implementation.createHTMLDocument();
  await renderAsync(file, detached.body, detached.head, { useBase64URL: true, renderAltChunks: false });
  for (const link of detached.body.querySelectorAll('a[href]')) link.removeAttribute('href');
  return `<!doctype html><html><head>
    <meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:">
    ${detached.head.innerHTML}
    <style>body{margin:0}.docx-wrapper{padding:0!important}.docx-wrapper section.docx{max-width:100%;box-sizing:border-box}</style>
    </head><body>${detached.body.innerHTML}</body></html>`;
}

export function DocumentReader({
  titleEn, titleSi, section, backHref, original, preview, download,
}: {
  titleEn: string;
  titleSi: string;
  section: Section;
  backHref: string;
  original: string;
  preview: { url: string; format: 'pdf' | 'docx' | 'auto' } | null;
  download: string | null;
}) {
  const { lang, t } = usePrefs();
  const copy = COPY[lang];
  const title = pick(lang, titleEn, titleSi);
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(0);
  const [document, setDocument] = useState<PDFDocumentProxy | null>(null);
  const [word, setWord] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const [page, setPage] = useState(1);
  const [pageInput, setPageInput] = useState('1');
  const [zoom, setZoom] = useState(1);

  useEffect(() => {
    if (!preview) return;
    let active = true;
    let task: PDFDocumentLoadingTask | undefined;
    const abort = new AbortController();

    async function load({ url, format }: NonNullable<typeof preview>) {
      let options: { url: string } | { data: ArrayBuffer } = { url };
      if (format !== 'pdf') {
        const response = await fetch(url, { signal: abort.signal });
        if (!response.ok) throw new Error('Document unavailable.');
        const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
        if (type === DOCX_TYPE || (format === 'docx' && type === 'application/octet-stream')) {
          const markup = await renderWord(await response.blob());
          if (active) setWord(markup);
          return;
        }
        if (type !== PDF_TYPE || format === 'docx') throw new Error('Unsupported document type.');
        options = { data: await response.arrayBuffer() };
      }

      const { getDocument, GlobalWorkerOptions } = await import('pdfjs-dist');
      if (!active) return;
      GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).href;
      task = getDocument(options);
      const loaded = await task.promise;
      if (active) setDocument(loaded);
    }

    void load(preview).catch(() => { if (active) setError(true); });
    return () => {
      active = false;
      abort.abort();
      void task?.destroy().catch(() => {});
    };
  }, [preview]);

  useEffect(() => {
    if (!stage.current) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    observer.observe(stage.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!document || !width || !canvas.current) return;
    const target = canvas.current;
    let active = true;
    let renderTask: RenderTask | undefined;

    async function render(pdf: PDFDocumentProxy) {
      const current = await pdf.getPage(page);
      if (!active) return;
      const { width: naturalWidth } = current.getViewport({ scale: 1 });
      const viewport = current.getViewport({ scale: (width / naturalWidth) * zoom });
      const ratio = Math.min(window.devicePixelRatio || 1, 2,
        Math.sqrt(16_777_216 / (viewport.width * viewport.height)),
        8192 / Math.max(viewport.width, viewport.height));
      target.width = Math.ceil(viewport.width * ratio);
      target.height = Math.ceil(viewport.height * ratio);
      target.style.width = `${viewport.width}px`;
      target.style.height = `${viewport.height}px`;
      renderTask = current.render({ canvas: target, viewport, transform: [ratio, 0, 0, ratio, 0, 0] });
      await renderTask.promise;
    }

    void render(document).catch(() => { if (active) setError(true); });
    return () => {
      active = false;
      renderTask?.cancel();
    };
  }, [document, page, width, zoom]);

  const pageLabel = `${copy.page} ${page} ${copy.of} ${document?.numPages ?? 0}`;
  const pageControls = (bottom = false) => document && !error && (
    <form className={styles.controls} onSubmit={event => {
      event.preventDefault();
      changePage(Number(pageInput), bottom);
    }}>
      <button type="button" title={copy.previous} aria-label={copy.previous} disabled={page === 1} onClick={() => changePage(page - 1, bottom)}>←</button>
      <label className={styles.pageField}>
        {copy.page}
        <input
          type="number" inputMode="numeric" required min={1} max={document.numPages} step={1}
          value={pageInput} onChange={event => setPageInput(event.target.value)}
          onFocus={event => event.target.select()}
        />
        {copy.of} {document.numPages}
      </label>
      <button type="submit">{copy.go}</button>
      <button type="button" title={copy.next} aria-label={copy.next} disabled={page >= document.numPages} onClick={() => changePage(page + 1, bottom)}>→</button>
      {!bottom && <span className={styles.announcement} aria-live="polite">{pageLabel}</span>}
    </form>
  );

  function changePage(nextPage: number, bottom: boolean) {
    setPageInput(String(nextPage));
    setPage(nextPage);
    if (bottom) stage.current?.scrollIntoView({ block: 'start' });
  }

  return (
    <section className={`wrap ${styles.reader}`}>
      <header className={styles.header}>
        <Link className="btn-ghost" href={backHref}>← {t(SECTION_PRESENTATION[section].title)}</Link>
        <h1>{title}</h1>
        <div className={styles.actions}>
          {(document || word) && !error && download && (
            <a className="btn-ghost" href={download} download={`${title}.${word ? 'docx' : 'pdf'}`}>{copy.download}</a>
          )}
          <a className="btn-ghost" href={original} target="_blank" rel="noopener noreferrer">{copy.original} ↗</a>
        </div>
      </header>

      {document && !error && (
        <div className={styles.toolbar}>
          {pageControls()}
          <div className={styles.controls}>
            <button type="button" title={copy.zoomOut} aria-label={copy.zoomOut} disabled={zoom <= 0.5} onClick={() => setZoom(zoom - 0.25)}>−</button>
            <button type="button" title={copy.fit} aria-label={copy.fit} onClick={() => setZoom(1)}>{Math.round(zoom * 100)}%</button>
            <button type="button" title={copy.zoomIn} aria-label={copy.zoomIn} disabled={zoom >= 2.5} onClick={() => setZoom(zoom + 0.25)}>+</button>
          </div>
        </div>
      )}

      <div className={styles.stage} ref={stage}>
        {(!preview || error) && <p role="status">{copy.unavailable}</p>}
        {preview && !error && !document && !word && <p role="status">{copy.loading}</p>}
        {word && <iframe className={styles.word} sandbox="" srcDoc={word} title={title} />}
        <canvas ref={canvas} className={styles.page} hidden={!document || error} role="img" aria-label={pageLabel} />
      </div>
      {document && !error && (
        <div className={`${styles.toolbar} ${styles.bottomToolbar}`}>{pageControls(true)}</div>
      )}
    </section>
  );
}
