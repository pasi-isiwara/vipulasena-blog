'use client';

import { useState } from 'react';
import { addPhotos } from '@/app/admin/actions';
import { Drawer } from './Drawer';

export function PhotoLinkForm({
  albumId,
  onClose,
  onSaved,
}: {
  albumId: string;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const [status, setStatus] = useState<{ text: string; tone: '' | 'err' }>({ text: '', tone: '' });
  const [saving, setSaving] = useState(false);

  async function onSubmit(form: HTMLFormElement) {
    const links = String(new FormData(form).get('links') ?? '')
      .split(/\r?\n/)
      .map((link) => link.trim())
      .filter(Boolean);
    setSaving(true);
    setStatus({ text: 'Saving…', tone: '' });
    try {
      const result = await addPhotos({
        album_id: albumId,
        photos: links.map((url) => ({ url })),
      });
      if (result.ok) onSaved(links.length === 1 ? '1 photo added.' : `${links.length} photos added.`);
      else setStatus({ text: result.error, tone: 'err' });
    } catch {
      setStatus({ text: 'The photos could not be saved. Please try again.', tone: 'err' });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Drawer
      title="Add photo links"
      status={status}
      saving={saving}
      onClose={onClose}
      onSubmit={onSubmit}
    >
      <label className="field">
        <span>Image URLs</span>
        <textarea name="links" rows={6} placeholder="https://" required />
        <span className="adm-hint">Paste one public, direct image link per line.</span>
      </label>
    </Drawer>
  );
}
