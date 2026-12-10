'use client';

import { useState } from 'react';
import type { Article, Folder, Section } from '@/lib/types';
import { SECTIONS_WITH_FOLDERS } from '@/lib/types';
import { saveArticle } from '@/app/admin/actions';
import { Drawer } from './Drawer';

const SECTION_NAMES: Record<Section, string> = {
  education: 'Education',
  general: 'General thoughts',
  kids: 'Children’s books',
};

export function ArticleForm({
  article,
  section,
  folders,
  onClose,
  onSaved,
}: {
  article: Article | null;
  section: Section;
  folders: Folder[];
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const [status, setStatus] = useState<{ text: string; tone: '' | 'err' }>({ text: '', tone: '' });
  const [saving, setSaving] = useState(false);

  // The folder list follows the section chosen in this form, not the tab
  // the article was opened from.
  const [chosenSection, setChosenSection] = useState<Section>(article?.section ?? section);
  const foldersHere = SECTIONS_WITH_FOLDERS.includes(chosenSection)
    ? folders.filter((f) => f.section === chosenSection)
    : [];

  async function onSubmit(form: HTMLFormElement) {
    setSaving(true);
    setStatus({ text: 'Saving…', tone: '' });
    try {
      const data = new FormData(form);

      if (article) data.set('id', article.id);

      const result = await saveArticle(data);
      if (result.ok) onSaved(article ? 'Article saved.' : 'Article added.');
      else setStatus({ text: result.error, tone: 'err' });
    } catch (error) {
      setStatus({
        text: error instanceof Error ? error.message : 'Something went wrong. Please try again.',
        tone: 'err',
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Drawer
      title={article ? 'Edit article' : 'Add article'}
      status={status}
      saving={saving}
      onClose={onClose}
      onSubmit={onSubmit}
    >
      <label className="field">
        <span>Section</span>
        <select
          name="section"
          value={chosenSection}
          onChange={(e) => setChosenSection(e.target.value as Section)}
        >
          {(Object.keys(SECTION_NAMES) as Section[]).map((key) => (
            <option key={key} value={key}>
              {SECTION_NAMES[key]}
            </option>
          ))}
        </select>
      </label>

      {foldersHere.length > 0 && (
        <label className="field">
          <span>Folder</span>
          <select
            name="folder_id"
            defaultValue={article?.folder_id ?? ''}
            key={chosenSection}
          >
            <option value="">No folder, show it in the section itself</option>
            {foldersHere.map((folder) => (
              <option key={folder.id} value={folder.id}>
                {folder.title_en}
              </option>
            ))}
          </select>
        </label>
      )}

      <fieldset className="adm-lang">
        <legend>English</legend>
        <label className="field">
          <span>Title</span>
          <input name="title_en" maxLength={160} required defaultValue={article?.title_en ?? ''} />
        </label>
        <label className="field">
          <span>Short description</span>
          <textarea name="desc_en" rows={3} maxLength={500} defaultValue={article?.desc_en ?? ''} />
        </label>
      </fieldset>

      <fieldset className="adm-lang">
        <legend>Sinhala</legend>
        <label className="field">
          <span>Title</span>
          <input name="title_si" maxLength={160} lang="si" defaultValue={article?.title_si ?? ''} />
        </label>
        <label className="field">
          <span>Short description</span>
          <textarea name="desc_si" rows={3} maxLength={500} lang="si" defaultValue={article?.desc_si ?? ''} />
        </label>
        <span className="adm-hint">
          If you leave these empty, the English text is shown in Sinhala mode.
        </span>
      </fieldset>

      <label className="field">
        <span>Preview image URL</span>
        <input
          type="url"
          name="image_url"
          placeholder="https://"
          maxLength={600}
          defaultValue={article?.image_url ?? ''}
        />
        <span className="adm-hint">Use a direct image link, or leave this field empty.</span>
      </label>

      <label className="field">
        <span>PDF or document URL</span>
        <input
          type="url"
          name="doc_link"
          placeholder="https://"
          maxLength={600}
          defaultValue={article?.doc_url ?? ''}
        />
        <span className="adm-hint">For Google Drive PDFs, share the file with anyone who has the link.</span>
      </label>

      <label className="adm-check">
        <input type="checkbox" name="published" defaultChecked={article ? article.published : true} />
        Show this article on the website
      </label>
    </Drawer>
  );
}
