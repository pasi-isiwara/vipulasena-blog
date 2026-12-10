'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { sql } from '@/lib/db';
import { requireAdmin } from '@/lib/auth';
import { refreshPublicPages } from '@/lib/revalidate-public';
import { SECTIONS, type Section } from '@/lib/types';

/* Every action here starts with requireAdmin(), so a request that is not from a
   signed-in admin fails before it touches the database. */

export type Result = { ok: true; id?: string } | { ok: false; error: string };

function fail(error: unknown): Result {
  const message = error instanceof Error ? error.message : 'Something went wrong. Please try again.';
  return { ok: false, error: message };
}

/* ---------- Articles ---------- */

const mediaLink = z.string().trim().max(600).refine(
  (value) => /^https?:\/\//i.test(value) && URL.canParse(value),
  'Please enter a valid web link starting with https:// or http://.',
);
const optionalMediaLink = z.string().trim().pipe(z.union([z.literal(''), mediaLink])).optional();

const ArticleInput = z.object({
  id: z.string().uuid().optional(),
  section: z.enum(SECTIONS),
  folder_id: z.string().trim().max(60).default(''),
  image_url: optionalMediaLink,
  doc_link: optionalMediaLink,
  title_en: z.string().trim().min(1, 'Please enter an English title.').max(160),
  desc_en: z.string().trim().max(500).default(''),
  title_si: z.string().trim().max(160).default(''),
  desc_si: z.string().trim().max(500).default(''),
  published: z.boolean().default(true),
});

async function nextOrder(table: 'articles' | 'albums', section?: Section): Promise<number> {
  const rows =
    table === 'articles'
      ? ((await sql`select coalesce(max(sort_order), 0) + 1 as n from articles where section = ${section!}`) as { n: number }[])
      : ((await sql`select coalesce(max(sort_order), 0) + 1 as n from albums`) as { n: number }[]);
  return rows[0]?.n ?? 1;
}

export async function saveArticle(form: FormData): Promise<Result> {
  try {
    await requireAdmin();
    const parsed = ArticleInput.parse({
      id: (form.get('id') as string) || undefined,
      section: form.get('section'),
      title_en: form.get('title_en') ?? '',
      desc_en: form.get('desc_en') ?? '',
      title_si: form.get('title_si') ?? '',
      desc_si: form.get('desc_si') ?? '',
      folder_id: form.get('folder_id') ?? '',
      image_url: form.get('image_url') ?? undefined,
      doc_link: form.get('doc_link') ?? undefined,
      published: form.get('published') === 'on',
    });

    /* A folder belongs to one section, so moving an article out of that
       section takes it out of the folder rather than leaving a stray link. */
    let folderId: string | null = parsed.folder_id || null;
    if (folderId) {
      const owner = (await sql`select section from folders where id = ${folderId}`) as {
        section: Section;
      }[];
      if (!owner[0] || owner[0].section !== parsed.section) folderId = null;
    }

    const imageUrl = parsed.image_url;
    const docUrl = parsed.doc_link;

    if (parsed.id) {
      const existing = (await sql`
        select section from articles where id = ${parsed.id}
      `) as { section: Section }[];
      const before = existing[0];
      if (!before) throw new Error('That article no longer exists.');

      // Moving an article to another section puts it at the end of that list
      const order =
        before.section === parsed.section
          ? null
          : await nextOrder('articles', parsed.section);

      await sql`
        update articles set
          section = ${parsed.section},
          title_en = ${parsed.title_en}, desc_en = ${parsed.desc_en},
          title_si = ${parsed.title_si}, desc_si = ${parsed.desc_si},
          folder_id = ${folderId},
          image_url = coalesce(${imageUrl ?? null}, image_url),
          doc_url = coalesce(${docUrl ?? null}, doc_url),
          published = ${parsed.published},
          sort_order = coalesce(${order}, sort_order)
        where id = ${parsed.id}
      `;

      refreshPublicPages(before.section);
      if (before.section !== parsed.section) refreshPublicPages(parsed.section);
    } else {
      const order = await nextOrder('articles', parsed.section);
      await sql`
        insert into articles
          (section, folder_id, title_en, desc_en, title_si, desc_si,
           image_url, doc_url, published, sort_order)
        values
          (${parsed.section}, ${folderId}, ${parsed.title_en}, ${parsed.desc_en},
           ${parsed.title_si}, ${parsed.desc_si}, ${imageUrl ?? ''}, ${docUrl ?? ''},
           ${parsed.published}, ${order})
      `;
      refreshPublicPages(parsed.section);
    }
    return { ok: true };
  } catch (error) {
    return fail(error);
  }
}

export async function deleteArticle(id: string): Promise<Result> {
  try {
    await requireAdmin();
    const rows = (await sql`
      delete from articles where id = ${id}
      returning section
    `) as { section: Section }[];
    const gone = rows[0];
    if (gone) {
      refreshPublicPages(gone.section);
    }
    return { ok: true };
  } catch (error) {
    return fail(error);
  }
}

/** Turns a name into the short, readable id that goes in the address. */
function slug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

/* ---------- Folders ---------- */

const FolderInput = z.object({
  id: z.string().trim().max(60).optional(),
  section: z.enum(SECTIONS),
  title_en: z.string().trim().min(1, 'Please enter an English folder name.').max(160),
  desc_en: z.string().trim().max(500).default(''),
  title_si: z.string().trim().max(160).default(''),
  desc_si: z.string().trim().max(500).default(''),
});

export async function saveFolder(form: FormData): Promise<Result> {
  try {
    await requireAdmin();
    const parsed = FolderInput.parse({
      id: (form.get('id') as string) || undefined,
      section: form.get('section') || 'education',
      title_en: form.get('title_en') ?? '',
      desc_en: form.get('desc_en') ?? '',
      title_si: form.get('title_si') ?? '',
      desc_si: form.get('desc_si') ?? '',
    });

    if (parsed.id) {
      await sql`
        update folders set
          title_en = ${parsed.title_en}, desc_en = ${parsed.desc_en},
          title_si = ${parsed.title_si}, desc_si = ${parsed.desc_si}
        where id = ${parsed.id}
      `;
      revalidatePath(`/education/${parsed.id}`);
      refreshPublicPages(parsed.section);
      return { ok: true, id: parsed.id };
    }

    let id = slug(parsed.title_en) || 'folder';
    const clash = (await sql`select 1 from folders where id = ${id}`) as unknown[];
    if (clash.length) id = `${id}-${Date.now().toString(36)}`;

    const rows = (await sql`
      select coalesce(max(sort_order), 0) + 1 as n from folders where section = ${parsed.section}
    `) as { n: number }[];

    await sql`
      insert into folders (id, section, title_en, desc_en, title_si, desc_si, sort_order)
      values (${id}, ${parsed.section}, ${parsed.title_en}, ${parsed.desc_en},
              ${parsed.title_si}, ${parsed.desc_si}, ${rows[0]?.n ?? 1})
    `;
    refreshPublicPages(parsed.section);
    return { ok: true, id };
  } catch (error) {
    return fail(error);
  }
}

/** Removing a folder leaves its articles in the section: the database clears
 *  their folder_id rather than deleting them. */
export async function deleteFolder(id: string): Promise<Result> {
  try {
    await requireAdmin();
    const rows = (await sql`
      delete from folders where id = ${id} returning section
    `) as { section: Section }[];
    if (rows[0]) {
      revalidatePath(`/education/${id}`);
      refreshPublicPages(rows[0].section);
    }
    return { ok: true };
  } catch (error) {
    return fail(error);
  }
}

/* ---------- Albums ---------- */

const AlbumInput = z.object({
  id: z.string().trim().max(60).optional(),
  title_en: z.string().trim().min(1, 'Please enter an English album name.').max(160),
  desc_en: z.string().trim().max(500).default(''),
  title_si: z.string().trim().max(160).default(''),
  desc_si: z.string().trim().max(500).default(''),
});

export async function saveAlbum(form: FormData): Promise<Result> {
  try {
    await requireAdmin();
    const parsed = AlbumInput.parse({
      id: (form.get('id') as string) || undefined,
      title_en: form.get('title_en') ?? '',
      desc_en: form.get('desc_en') ?? '',
      title_si: form.get('title_si') ?? '',
      desc_si: form.get('desc_si') ?? '',
    });

    if (parsed.id) {
      await sql`
        update albums set
          title_en = ${parsed.title_en}, desc_en = ${parsed.desc_en},
          title_si = ${parsed.title_si}, desc_si = ${parsed.desc_si}
        where id = ${parsed.id}
      `;
    } else {
      let id = slug(parsed.title_en) || 'album';
      const clash = (await sql`select 1 from albums where id = ${id}`) as unknown[];
      if (clash.length) id = `${id}-${Date.now().toString(36)}`;
      const order = await nextOrder('albums');
      await sql`
        insert into albums (id, title_en, desc_en, title_si, desc_si, sort_order)
        values (${id}, ${parsed.title_en}, ${parsed.desc_en}, ${parsed.title_si},
                ${parsed.desc_si}, ${order})
      `;
      refreshPublicPages();
      // The id is returned so the admin can open the new album and add photos.
      return { ok: true, id };
    }
    refreshPublicPages();
    return { ok: true };
  } catch (error) {
    return fail(error);
  }
}

export async function deleteAlbum(id: string): Promise<Result> {
  try {
    await requireAdmin();
    await sql`delete from albums where id = ${id}`;
    revalidatePath(`/media/${id}`);
    refreshPublicPages();
    return { ok: true };
  } catch (error) {
    return fail(error);
  }
}

/* ---------- Photos ---------- */

const PhotoInput = z.object({
  album_id: z.string().trim().min(1, 'No album was chosen.').max(60),
  photos: z
    .array(
      z.object({
        url: mediaLink,
        ratio: z.number().positive().max(10).default(4 / 3),
      }),
    )
    .min(1, 'Please enter at least one image link.')
    .max(60),
});

export async function addPhotos(input: unknown): Promise<Result> {
  try {
    await requireAdmin();
    const { album_id: albumId, photos } = PhotoInput.parse(input);

    const exists = (await sql`select 1 from albums where id = ${albumId}`) as unknown[];
    if (!exists.length) throw new Error('That album no longer exists.');

    const rows = (await sql`
      select coalesce(max(sort_order), 0) as n from photos where album_id = ${albumId}
    `) as { n: number }[];
    const firstOrder = (rows[0]?.n ?? 0) + 1;

    await sql.transaction(
      photos.map((photo, index) => sql`
        insert into photos (album_id, image_url, ratio, sort_order)
        values (${albumId}, ${photo.url}, ${photo.ratio}, ${firstOrder + index})
      `),
    );

    revalidatePath(`/media/${albumId}`);
    refreshPublicPages();
    return { ok: true };
  } catch (error) {
    return fail(error);
  }
}

export async function savePhotoCaption(form: FormData): Promise<Result> {
  try {
    await requireAdmin();
    const id = String(form.get('id') ?? '');
    const captionEn = String(form.get('caption_en') ?? '').trim().slice(0, 200);
    const captionSi = String(form.get('caption_si') ?? '').trim().slice(0, 200);
    const rows = (await sql`
      update photos set caption_en = ${captionEn}, caption_si = ${captionSi}
      where id = ${id} returning album_id
    `) as { album_id: string }[];
    if (rows[0]) revalidatePath(`/media/${rows[0].album_id}`);
    revalidatePath('/admin');
    return { ok: true };
  } catch (error) {
    return fail(error);
  }
}

export async function deletePhoto(id: string): Promise<Result> {
  try {
    await requireAdmin();
    const rows = (await sql`
      delete from photos where id = ${id} returning album_id
    `) as { album_id: string }[];
    if (rows[0]) {
      revalidatePath(`/media/${rows[0].album_id}`);
    }
    refreshPublicPages();
    return { ok: true };
  } catch (error) {
    return fail(error);
  }
}

/* ---------- Ordering ---------- */

type Reorderable = 'articles' | 'albums' | 'photos' | 'folders';

/** Swaps one row with its neighbour, the way the up and down arrows did in the
 *  prototype. Ties on sort_order are broken by created_at, so the swap uses the
 *  list as it is actually displayed. */
export async function reorder(
  table: Reorderable,
  id: string,
  direction: -1 | 1,
): Promise<Result> {
  try {
    await requireAdmin();

    let siblings: { id: string; sort_order: number }[];
    if (table === 'articles') {
      const owner = (await sql`select section from articles where id = ${id}`) as {
        section: string;
      }[];
      if (!owner[0]) throw new Error('That article no longer exists.');
      siblings = (await sql`
        select id, sort_order from articles where section = ${owner[0].section}
        order by sort_order, created_at
      `) as { id: string; sort_order: number }[];
    } else if (table === 'albums') {
      siblings = (await sql`
        select id, sort_order from albums order by sort_order, created_at
      `) as { id: string; sort_order: number }[];
    } else if (table === 'folders') {
      const owner = (await sql`select section from folders where id = ${id}`) as {
        section: string;
      }[];
      if (!owner[0]) throw new Error('That folder no longer exists.');
      siblings = (await sql`
        select id, sort_order from folders where section = ${owner[0].section}
        order by sort_order, created_at
      `) as { id: string; sort_order: number }[];
    } else {
      const owner = (await sql`select album_id from photos where id = ${id}`) as {
        album_id: string;
      }[];
      if (!owner[0]) throw new Error('That photo no longer exists.');
      siblings = (await sql`
        select id, sort_order from photos where album_id = ${owner[0].album_id}
        order by sort_order, created_at
      `) as { id: string; sort_order: number }[];
    }

    const at = siblings.findIndex((row) => String(row.id) === String(id));
    const to = at + direction;
    if (at < 0 || to < 0 || to >= siblings.length) return { ok: true };

    const a = siblings[at];
    const b = siblings[to];
    // Equal sort_order values would leave the list unchanged, so nudge one.
    const orderA = a.sort_order === b.sort_order ? b.sort_order + direction : b.sort_order;

    if (table === 'articles') {
      await sql`update articles set sort_order = ${orderA} where id = ${a.id}`;
      await sql`update articles set sort_order = ${a.sort_order} where id = ${b.id}`;
    } else if (table === 'albums') {
      await sql`update albums set sort_order = ${orderA} where id = ${a.id}`;
      await sql`update albums set sort_order = ${a.sort_order} where id = ${b.id}`;
    } else if (table === 'folders') {
      await sql`update folders set sort_order = ${orderA} where id = ${a.id}`;
      await sql`update folders set sort_order = ${a.sort_order} where id = ${b.id}`;
    } else {
      await sql`update photos set sort_order = ${orderA} where id = ${a.id}`;
      await sql`update photos set sort_order = ${a.sort_order} where id = ${b.id}`;
    }

    refreshPublicPages();
    return { ok: true };
  } catch (error) {
    return fail(error);
  }
}

/* ---------- Questions ---------- */

export async function setQuestionAnswered(id: string, answered: boolean): Promise<Result> {
  try {
    await requireAdmin();
    await sql`update questions set answered = ${answered} where id = ${id}`;
    revalidatePath('/admin');
    return { ok: true };
  } catch (error) {
    return fail(error);
  }
}

export async function deleteQuestion(id: string): Promise<Result> {
  try {
    await requireAdmin();
    await sql`delete from questions where id = ${id}`;
    revalidatePath('/admin');
    return { ok: true };
  } catch (error) {
    return fail(error);
  }
}
