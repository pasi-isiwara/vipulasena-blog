'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePrefs, pick } from '@/lib/prefs';
import type { Article, Folder, Section } from '@/lib/types';
import { FolderCard } from './FolderCard';
import { ArticleThumb } from './ArticleThumb';
import { useToast } from './Toast';
import { SECTION_PRESENTATION } from './section-presentation';

const BACK = (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M19 12H5M11 18l-6-6 6-6" /></svg>
);

const SEARCH = (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M16.5 16.5L21 21" /></svg>
);

export function TopicPage({
  section,
  articles,
  folders = [],
}: {
  section: Section;
  /** Every published article in the section, those inside folders included,
   *  so the search can reach them. */
  articles: Article[];
  folders?: Folder[];
}) {
  const { t, lang, countLabel } = usePrefs();
  const [query, setQuery] = useState('');
  const firstCard = useRef<HTMLLIElement>(null);
  const toast = useToast();
  const copy = SECTION_PRESENTATION[section];
  const needle = query.trim().toLowerCase();

  const matches = useMemo(() => {
    if (!needle) return articles;
    return articles.filter((a) => {
      const haystack = [
        pick(lang, a.title_en, a.title_si),
        pick(lang, a.desc_en, a.desc_si),
        a.title_en,
        a.desc_en,
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(needle);
    });
  }, [articles, needle, lang]);

  /* Folders are a way of browsing, not of filtering. While something is typed
     in the search box they get out of the way and every match is listed flat,
     wherever it happens to be filed. */
  const searching = needle.length > 0;
  const showFolders = folders.length > 0 && !searching;
  const listed = searching ? matches : articles.filter((a) => !a.folder_id);

  const searchLabel = t(copy.search);

  useEffect(() => {
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (!firstCard.current || reducedMotion.matches || window.location.hash) return;

    let frame = 0;
    const listeners = new AbortController();
    const timer = window.setTimeout(() => {
      const card = firstCard.current;
      const startY = window.scrollY;
      if (!card || startY > 1) {
        stop();
        return;
      }

      const started = performance.now();
      const step = (now: number) => {
        // Re-measure as fonts and other page content settle.
        const viewportHeight = window.innerHeight;
        const { top, height } = card.getBoundingClientRect();
        const previewHeight = Math.min(height, viewportHeight / 3, 180);
        const currentY = window.scrollY;
        const endY = Math.min(
          Math.ceil(currentY + top + previewHeight + 24 - viewportHeight),
          document.documentElement.scrollHeight - viewportHeight,
        );
        if (endY <= currentY) {
          stop();
          return;
        }
        const progress = Math.min(1, (now - started) / 1400);
        const eased = progress * progress * (3 - 2 * progress);
        window.scrollTo({ top: Math.max(currentY, startY + (endY - startY) * eased), behavior: 'instant' });
        if (progress < 1) frame = window.requestAnimationFrame(step);
        else stop();
      };
      frame = window.requestAnimationFrame(step);
    }, 550);

    function stop() {
      window.clearTimeout(timer);
      window.cancelAnimationFrame(frame);
      listeners.abort();
    }

    const options = { passive: true, signal: listeners.signal };
    for (const event of ['wheel', 'touchstart', 'pointerdown', 'keydown', 'popstate']) {
      window.addEventListener(event, stop, options);
    }
    reducedMotion.addEventListener('change', stop, options);

    return stop;
  }, [section]);

  return (
    <div className={`topic-view ${copy.className}`}>
      <section className="topic-hero">
        {copy.art}
        <div className="wrap topic-hero-inner">
          <nav className="crumbs" aria-label="Breadcrumb">
            <Link href="/">{t('navHome')}</Link>
            <span aria-hidden="true">/</span>
            <span>{t(copy.title)}</span>
          </nav>
          <h1>{t(copy.title)}</h1>
          <p className="topic-lead">{t(copy.lead)}</p>
          <p className="topic-count">
            {countLabel(articles.length, copy.noun, copy.nounPlural)}
            {folders.length > 0 && (
              <>
                {' · '}
                {countLabel(folders.length, 'folderNoun', 'folderNounPlural')}
              </>
            )}
          </p>
        </div>
      </section>

      <section className="wrap topic-body">
        <div className="topic-tools">
          <label className="search">
            {SEARCH}
            <input
              type="search"
              value={query}
              placeholder={searchLabel}
              aria-label={searchLabel}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
        </div>

        {showFolders && (
          <>
            <h2 className="group-head">{t('inFolders')}</h2>
            <ol className="folder-grid">
              {folders.map((folder, i) => (
                <li key={folder.id} ref={i === 0 ? firstCard : undefined}>
                  <FolderCard folder={folder} index={i} />
                </li>
              ))}
            </ol>
          </>
        )}

        {showFolders && listed.length > 0 && (
          <h2 className="group-head">{t('looseArticles')}</h2>
        )}

        <ol className="article-list">
          {listed.map((article, i) => (
            <li key={article.id} ref={!showFolders && i === 0 ? firstCard : undefined}>
              <ArticleLink
                article={article}
                section={section}
                index={articles.indexOf(article)}
                typeLabel={t(copy.type)}
                onNoDocument={() => toast.show(t('soon'))}
              />
            </li>
          ))}
        </ol>

        {listed.length === 0 && !showFolders && (
          <p className="list-empty">{t(articles.length === 0 ? 'none' : 'noMatch')}</p>
        )}
        {listed.length === 0 && showFolders && searching && (
          <p className="list-empty">{t('noMatch')}</p>
        )}

        <Link className="back-home" href="/">
          {BACK}
          <span>{t('backHome')}</span>
        </Link>
      </section>

      {toast.node}
    </div>
  );
}

export function ArticleLink({
  article,
  section,
  index,
  typeLabel,
  onNoDocument,
}: {
  article: Article;
  section: Section;
  index: number;
  typeLabel: string;
  onNoDocument: () => void;
}) {
  const { lang, t } = usePrefs();
  const title = pick(lang, article.title_en, article.title_si);
  const desc = pick(lang, article.desc_en, article.desc_si);
  const doc = article.doc_url;

  const inner = (
    <>
      <span className="article-thumb">
        {article.image_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={article.image_url} alt="" loading="lazy" />
        ) : (
          <ArticleThumb section={section} index={index} />
        )}
      </span>
      <span className="article-body">
        <span className="article-type">{typeLabel}</span>
        <span className="article-title">{title}</span>
        <span className="article-desc">{desc}</span>
      </span>
      <span className="article-open">{t('open')}</span>
    </>
  );

  if (doc) {
    return (
      <Link className="article" href={`/read/${article.id}`}>
        {inner}
      </Link>
    );
  }
  return (
    <a
      className="article"
      href="#"
      onClick={(e) => {
        e.preventDefault();
        onNoDocument();
      }}
    >
      {inner}
    </a>
  );
}
