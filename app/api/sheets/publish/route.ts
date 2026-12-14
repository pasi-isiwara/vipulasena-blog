import { createHash, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { sql } from '@/lib/db';
import { refreshDocument, refreshPublicPages } from '@/lib/revalidate-public';
import { slug } from '@/lib/slug';
import { SECTIONS } from '@/lib/types';

const SheetSource = z.string().regex(/^[\w-]{1,150}:\d{1,12}$/);
const SheetPost = z.object({
  id: z.uuid({ error: 'Post ID must be a UUID.' }),
  source: SheetSource.optional(),
  section: z.enum(SECTIONS, { error: 'Choose a valid section.' }),
  folder: z.string().trim().max(160).default(''),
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
const SheetPostId = SheetPost.pick({ id: true, source: true });
const SheetSnapshot = z.object({ source: SheetSource, ids: z.array(SheetPost.shape.id) });

function digest(value: string) {
  return createHash('sha256').update(value).digest();
}

function authorize(request: Request) {
  const key = process.env.SHEETS_PUBLISH_TOKEN;
  if (!key || key.length < 32) {
    return Response.json({ error: 'Sheet publishing is not configured on the blog.' }, { status: 503 });
  }

  const auth = request.headers.get('authorization') ?? '';
  if (!timingSafeEqual(digest(auth), digest(`Bearer ${key}`))) {
    return Response.json({ error: 'Check the Sheet publishing token.' }, { status: 401 });
  }
}

export async function POST(request: Request) {
  const denied = authorize(request);
  if (denied) return denied;

  const body: unknown = await request.json().catch(() => null);
  const parsed = SheetPost.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = issue.path[0];
    const error = field ? `${String(field)}: ${issue.message}` : issue.message;
    return Response.json({ error }, { status: 400 });
  }

  const { id, source, section, folder, title_en, doc_url, title_si, desc_en, desc_si } = parsed.data;
  try {
    const folderSlug = slug(folder) || 'folder';
    // The Sheet writes the UUID before sending the request, so a retry updates the same post.
    const publish = sql`
      with matching_folders as (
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
        returning id
      ), selected_folder as (
        select id from matching_folders
        where exact_id or (select count(*) from matching_folders) = 1
        union all
        select id from new_folder
      )
      insert into articles
        (id, sheet_source, section, folder_id, title_en, doc_url, title_si, desc_en, desc_si, published, sort_order)
      select ${id}::uuid, ${source ?? null}, ${section}, (select id from selected_folder),
             ${title_en}, ${doc_url}, ${title_si}, ${desc_en}, ${desc_si}, true,
             (select coalesce(max(sort_order), 0) + 1 from articles where section = ${section})
      where ${folder} = '' or exists (select 1 from selected_folder)
      on conflict (id) do update set
        sheet_source = coalesce(articles.sheet_source, excluded.sheet_source),
        section = excluded.section,
        folder_id = excluded.folder_id,
        title_en = excluded.title_en,
        doc_url = excluded.doc_url,
        title_si = excluded.title_si,
        desc_en = excluded.desc_en,
        desc_si = excluded.desc_si,
        published = true,
        sort_order = case when articles.section = excluded.section
          then articles.sort_order else excluded.sort_order end
      where articles.sheet_source is null or excluded.sheet_source is null
         or articles.sheet_source = excluded.sheet_source
      returning id
    `;

    // Take the lock before looking up the name so concurrent writes cannot create the same folder.
    const rows = folder
      ? (await sql.transaction([sql`lock table folders in share row exclusive mode`, publish]))[1]
      : await publish;
    if (!rows.length) {
      return Response.json({ error: 'Check for an ambiguous folder name or a Post ID from another sheet.' }, { status: 422 });
    }

    refreshPublicPages();
    refreshDocument(id);
    return Response.json({ id });
  } catch (error) {
    console.error('Sheet publish failed', error instanceof Error ? error.name : 'Unknown error');
    return Response.json({ error: 'The blog could not save the post. Retry the same row.' }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const denied = authorize(request);
  if (denied) return denied;

  const parsed = SheetSnapshot.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return Response.json({ error: 'Expected the source sheet and its full list of Post IDs.' }, { status: 400 });
  }

  const { source, ids } = parsed.data;
  try {
    const [result] = await sql`
      with present as (
        select value::uuid as id from jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb)
      ), registered as (
        update articles set sheet_source = ${source}
        where sheet_source is null and id in (select id from present)
      ), removed as (
        delete from articles where sheet_source = ${source}
          and id not in (select id from present)
        returning id
      )
      select array(select id from removed) as ids
    `;
    const removed = result.ids as string[];
    if (removed.length) {
      refreshPublicPages();
      for (const id of removed) refreshDocument(id);
    }
    return Response.json({ removed: removed.length });
  } catch (error) {
    console.error('Sheet reconciliation failed', error instanceof Error ? error.name : 'Unknown error');
    return Response.json({ error: 'The blog could not sync missing rows. Check the deployment and database migration.' }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  const denied = authorize(request);
  if (denied) return denied;

  const parsed = SheetPostId.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return Response.json({ error: 'Post ID must be a UUID.' }, { status: 400 });
  }

  const id = parsed.data.id.toLowerCase();
  const source = parsed.data.source ?? null;
  try {
    const [result] = await sql`
      with removed as (
        delete from articles where id = ${id}::uuid
          and (${source}::text is null or sheet_source is null or sheet_source = ${source})
        returning id
      )
      select exists (select 1 from removed) as deleted,
             exists (select 1 from articles where id = ${id}::uuid and sheet_source <> ${source}) as other_sheet
    `;
    if (result.other_sheet) {
      return Response.json({ error: 'This Post ID belongs to another sheet.' }, { status: 409 });
    }
    refreshPublicPages();
    refreshDocument(id);
    return Response.json({ id, deleted: result.deleted });
  } catch (error) {
    console.error('Sheet delete failed', error instanceof Error ? error.name : 'Unknown error');
    return Response.json({ error: 'The blog could not remove the post. Run sync again.' }, { status: 500 });
  }
}
