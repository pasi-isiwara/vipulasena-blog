import { createHash, timingSafeEqual } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { sql } from '@/lib/db';
import { refreshPublicPages } from '@/lib/revalidate-public';
import { slug } from '@/lib/slug';
import { SECTIONS } from '@/lib/types';

const SheetPost = z.object({
  id: z.uuid({ error: 'Post ID must be a UUID.' }),
  section: z.enum(SECTIONS, { error: 'Choose a valid section.' }),
  folder: z.string().trim().max(160).default(''),
  sheet_row: z.int32().min(8).optional(),
  title_en: z.string().trim().min(1, 'Enter an English title.').max(160),
  doc_url: z.string().trim().max(600).refine(
    (value) => /^https:\/\//i.test(value) && URL.canParse(value)
      && value !== 'https://example.com/worksheet.pdf',
    'Enter the HTTPS link to your PDF.',
  ),
  title_si: z.string().trim().max(160).default(''),
  desc_en: z.string().trim().max(500).default(''),
  desc_si: z.string().trim().max(500).default(''),
});

const SyncManifest = z.strictObject({
  action: z.literal('finishSync'),
  activeIds: z.array(z.uuid()),
  confirmEmpty: z.boolean(),
});

async function finishSync(body: unknown) {
  const parsed = SyncManifest.safeParse(body);
  if (!parsed.success || parsed.data.confirmEmpty !== (parsed.data.activeIds.length === 0)) {
    return Response.json({ error: 'Invalid sync list.' }, { status: 400 });
  }
  const ids = parsed.data.activeIds;
  try {
    // Check every submitted ID in the same statement before hiding anything.
    const [result] = await sql`
      with ready as (
        select value::uuid as id from jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb)
      ), checked as (
        select count(distinct a.id) = ${ids.length} as complete
        from ready join articles a using (id) where a.published
      ), hidden as (
        update articles set published = false
        where published and (select complete from checked)
          and not exists (select 1 from ready where ready.id = articles.id)
        returning id
      )
      select complete, (select count(*)::int from hidden) as removed from checked
    `;
    if (!result.complete) {
      return Response.json({ error: 'Active posts changed. Run Sync All again.' }, { status: 409 });
    }
    refreshPublicPages();
    revalidatePath('/read/[id]', 'page');
    revalidatePath('/api/documents/[id]', 'page');
    return Response.json({ removed: result.removed });
  } catch {
    return Response.json({ error: 'Could not confirm cleanup. Run Sync All again.' }, { status: 500 });
  }
}

function digest(value: string) {
  return createHash('sha256').update(value).digest();
}

export async function POST(request: Request) {
  return saveSheetPost(request, false);
}

export async function PATCH(request: Request) {
  return saveSheetPost(request, true);
}

async function saveSheetPost(request: Request, updateOnly: boolean) {
  const key = process.env.SHEETS_PUBLISH_TOKEN;
  if (!key || key.length < 32) {
    return Response.json({ error: 'Sheet publishing is not configured on the blog.' }, { status: 503 });
  }

  const auth = request.headers.get('authorization') ?? '';
  if (!timingSafeEqual(digest(auth), digest(`Bearer ${key}`))) {
    return Response.json({ error: 'Check the Sheet publishing token.' }, { status: 401 });
  }

  const body: unknown = await request.json().catch(() => null);
  if (!updateOnly && body && typeof body === 'object' && 'action' in body) {
    return finishSync(body);
  }
  const parsed = SheetPost.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = issue.path[0];
    const error = field ? `${String(field)}: ${issue.message}` : issue.message;
    return Response.json({ error }, { status: 400 });
  }

  const { section, folder, title_en, doc_url, title_si, desc_en, desc_si } = parsed.data;
  const id = parsed.data.id.toLowerCase();
  const sheetRow = parsed.data.sheet_row ?? null;
  try {
    const folderSlug = slug(folder) || 'folder';
    // The Sheet writes the UUID before sending the request, so a retry updates the same post.
    const save = sql`
      with existing_post as (
        select id from articles where ${updateOnly} and id = ${id}::uuid for update
      ), matching_folders as (
        select id, id = ${folder} as exact_id from folders
        where ${folder} <> '' and section = ${section}
          and (id = ${folder} or lower(title_en) = lower(${folder}))
        order by exact_id desc
        limit 2
      ), new_folder as (
        insert into folders (id, section, title_en, sort_order)
        select case when exists (select 1 from folders where id = ${folderSlug})
                 then ${folderSlug} || '-' || left(gen_random_uuid()::text, 8)
                 else ${folderSlug} end,
               ${section}, ${folder},
               (select coalesce(max(sort_order), 0) + 1 from folders where section = ${section})
        where ${folder} <> '' and not exists (select 1 from matching_folders)
          and (not ${updateOnly} or exists (select 1 from existing_post))
        returning id
      ), selected_folder as (
        select id from matching_folders
        where exact_id or (select count(*) from matching_folders) = 1
        union all
        select id from new_folder
      ), saved_post as (
        insert into articles
          (id, section, folder_id, title_en, doc_url, title_si, desc_en, desc_si, published, sort_order)
        select ${id}::uuid, ${section}, (select id from selected_folder),
               ${title_en}, ${doc_url}, ${title_si}, ${desc_en}, ${desc_si}, true,
               coalesce(${sheetRow}::int,
                 (select coalesce(max(sort_order), 0) + 1 from articles where section = ${section}))
        where (${folder} = '' or exists (select 1 from selected_folder))
          and (not ${updateOnly} or exists (select 1 from existing_post))
        on conflict (id) do update set
          section = excluded.section,
          folder_id = excluded.folder_id,
          title_en = excluded.title_en,
          doc_url = excluded.doc_url,
          title_si = excluded.title_si,
          desc_en = excluded.desc_en,
          desc_si = excluded.desc_si,
          published = case when ${updateOnly} then articles.published else true end,
          sort_order = case when ${sheetRow}::int is null and articles.section = excluded.section
            then articles.sort_order else excluded.sort_order end
        returning id
      )
      select (select id from saved_post) as id, exists (select 1 from existing_post) as post_exists
    `;

    // Take the lock before looking up the name so concurrent writes cannot create the same folder.
    const [saved] = folder
      ? (await sql.transaction([sql`lock table folders in share row exclusive mode`, save]))[1]
      : await save;
    if (updateOnly && !saved.post_exists) {
      return Response.json({ error: 'No blog post matches this Post ID.' }, { status: 404 });
    }
    if (!saved.id) {
      return Response.json({ error: 'Several folders have this name. Enter the folder ID.' }, { status: 422 });
    }

    refreshPublicPages();
    revalidatePath(`/read/${id}`);
    revalidatePath(`/api/documents/${id}`);
    return Response.json({ id: parsed.data.id });
  } catch (error) {
    console.error('Sheet publish failed', error instanceof Error ? error.name : 'Unknown error');
    return Response.json({ error: 'The blog could not save the post. Retry the same row.' }, { status: 500 });
  }
}
