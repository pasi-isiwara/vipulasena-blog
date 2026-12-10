import { createHash, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { sql } from '@/lib/db';
import { refreshPublicPages } from '@/lib/revalidate-public';
import { SECTIONS, SECTIONS_WITH_FOLDERS } from '@/lib/types';

const SheetPost = z.object({
  id: z.uuid({ error: 'Post ID must be a UUID.' }),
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

function digest(value: string) {
  return createHash('sha256').update(value).digest();
}

export async function POST(request: Request) {
  const key = process.env.SHEETS_PUBLISH_TOKEN;
  if (!key || key.length < 32) {
    return Response.json({ error: 'Sheet publishing is not configured on the blog.' }, { status: 503 });
  }

  const auth = request.headers.get('authorization') ?? '';
  if (!timingSafeEqual(digest(auth), digest(`Bearer ${key}`))) {
    return Response.json({ error: 'Check the Sheet publishing token.' }, { status: 401 });
  }

  const body: unknown = await request.json().catch(() => null);
  const parsed = SheetPost.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = issue.path[0];
    const error = field ? `${String(field)}: ${issue.message}` : issue.message;
    return Response.json({ error }, { status: 400 });
  }

  const { id, section, folder, title_en, doc_url, title_si, desc_en, desc_si } = parsed.data;
  if (folder && !SECTIONS_WITH_FOLDERS.includes(section)) {
    return Response.json({ error: 'Clear the folder for this section.' }, { status: 422 });
  }
  try {
    let folderId: string | null = null;
    if (folder) {
      const matches = (await sql`
        select id from folders
        where section = ${section} and (id = ${folder} or lower(title_en) = lower(${folder}))
        order by (id = ${folder}) desc
        limit 2
      `) as { id: string }[];
      if (!matches.length) {
        return Response.json({ error: 'Folder not found in this section. Check its name or ID.' }, { status: 422 });
      }
      if (matches.length > 1 && matches[0].id !== folder) {
        return Response.json({ error: 'Several folders have this name. Enter the folder ID.' }, { status: 422 });
      }
      folderId = matches[0].id;
    }

    // The Sheet writes the UUID before sending the request, so a retry updates the same post.
    await sql`
      insert into articles
        (id, section, folder_id, title_en, doc_url, title_si, desc_en, desc_si, published, sort_order)
      values
        (${id}, ${section}, ${folderId}, ${title_en}, ${doc_url}, ${title_si}, ${desc_en}, ${desc_si}, true,
          (select coalesce(max(sort_order), 0) + 1 from articles where section = ${section}))
      on conflict (id) do update set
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
    `;

    refreshPublicPages();
    return Response.json({ id });
  } catch (error) {
    console.error('Sheet publish failed', error instanceof Error ? error.name : 'Unknown error');
    return Response.json({ error: 'The blog could not save the post. Retry the same row.' }, { status: 500 });
  }
}
