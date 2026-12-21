# Vipulasena Pathirajage: personal blog

Bilingual (English / Sinhala) blog for **Vipulasena Pathirajage** (BSc, PGDE, MA),
former Director of Science Education, Ministry of Education, Sri Lanka.

Next.js (App Router) · Neon Postgres · Auth.js with username and password · Vercel.

---

## Setting it up

### 1. Install

```bash
npm install
cp .env.example .env.local
```

### 2. Neon

Create a project at [console.neon.tech](https://console.neon.tech) and copy the
**pooled** connection string into `DATABASE_URL` in `.env.local`. Then:

```bash
npm run db:schema    # creates the tables
npm run db:migrate   # the later changes: rate limit, admin login, folders
```

`npm run db:seed` adds sample articles and albums if you want something to look
at; `node scripts/run-sql.mjs database/006-clear-samples.sql` takes them away
again.

### 3. The admin account

Sign-in is a username and password kept in the `site_admins` table. There is no
sign-up form: an account can only be made from the command line.

```bash
npx auth secret          # writes AUTH_SECRET into .env.local
npm run admin:add        # asks for a username and password
```

The password is typed hidden, so it never reaches the shell history or any file.
Only a scrypt hash of it is stored, with its own random salt.

```bash
npm run admin:list                 # who can sign in
npm run admin:add -- vipulasena    # change that account's password
npm run admin:remove -- olduser    # take an account away
```

A password must be at least 10 characters and contain a number. After 10 wrong
passwords in 15 minutes an account stops accepting sign-ins, right password
included, until the 15 minutes are up.

### 4. PDFs and images

In `/admin`, paste a Google Drive share link into **PDF or document URL**. In
Drive, set the PDF's access to **Anyone with the link → Viewer** so readers can
open it. For article preview images and album photos, use public URLs that serve
the image directly. The database stores the URLs.

Articles open in the blog's document viewer. Public Google Docs links are read as
PDFs. Public Google Drive PDF and DOCX links also work when viewers are allowed to
download the file. Readers can open the original link if the preview is unavailable.

#### Publish posts from Google Sheets

1. Generate a random token with
   `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`.
   Set it as `SHEETS_PUBLISH_TOKEN` in the deployed blog's environment and deploy
   this version of the app.
2. In the Google Sheets copy of the template, open **Extensions → Apps Script**.
   Paste the contents of [publish-from-sheets.gs](scripts/publish-from-sheets.gs)
   into `Code.gs` and save.
3. In Apps Script **Project Settings → Script properties**, add `BLOG_URL` with
   the final HTTPS address of the deployed blog, such as
   `https://blog.example.com`, and `SHEETS_PUBLISH_TOKEN` with the same token.
   Use the canonical domain and give sheet edit access only to trusted publishers.
4. Reload the sheet. Select one or more **Ready to publish** rows in **Posts** and
   choose **Blog → Publish selected rows**. Approve Google's permissions prompt
   on first use. Check **Publish result** for each row.

**Blog → Sync all ready rows** replaces the public document list across all
sections. Review the ready count before confirming. Every **Ready to publish**
row becomes public, including previously hidden posts. All other posts,
including admin-created posts, are unpublished. Confirming zero ready rows
hides everything in those sections. Empty folders automatically disappear
from public lists and folder pages. Records remain in admin and stored files
are untouched. Restore a row with its original Post ID and sync to bring it back.

If a row fails, is skipped, or the sheet changes during sync, cleanup is
skipped. Successful individual saves still apply. Fix the rows and rerun.
Selected-row commands and automatic edits never run cleanup.

To reorder files, move entire rows (including Post ID) in **Posts**, then run
**Blog → Sync all ready rows** so every shifted file gets its new position.
Within each section or folder, higher rows appear first. Folder order stays
unchanged. No extra column is needed.

In column C, enter an existing folder's English name or ID, or enter a new name
to create a folder in the row's section when publishing. Keep the generated
**Post ID** when changing or retrying a post. To create a new post
from a copied row, clear **Post ID** and **Publish result** in the copy.

To update a post, keep its **Post ID** and edit the row's title, document URL,
description, section, or folder. Keep **Editorial status** at **Ready to publish**
and choose **Blog → Update selected posts**. For automatic updates, have the
sheet owner choose **Blog → Enable automatic post updates** once and approve the
permissions prompt. Edits on **Posts** then update the existing blog post, and
**Publish result** shows the outcome. If an automatic update fails, select those
rows and run **Update selected posts** to retry. New rows require a manual
publish or sync.

### 5. Run

```bash
npm run dev        # http://localhost:3000
npm run build      # production build
npm run lint
npm run typecheck
```

---

## How it is put together

| Path | What it is |
|---|---|
| `app/layout.tsx` | The page shell: fonts, language and theme, header, footer |
| `app/page.tsx`, `app/home-content.tsx` | Home: introduction, collection cards, citation notice, question form |
| `app/education`, `app/general-thoughts`, `app/childrens-books` | The three article pages, one `TopicPage` each |
| `[folder]` route under each section | The articles inside one folder |
| `app/media`, `app/media/[album]` | Albums, and the photos in one album with the lightbox |
| `app/admin` | The admin area, its sign-in and its server actions |
| `app/api/questions`, `app/api/visits` | The question form and the visitor counter |
| `lib/queries.ts` | Every database query, in one place |
| `lib/auth.ts`, `lib/password.ts` | Sign-in, and scrypt password hashing |
| `lib/i18n.ts`, `lib/i18n-si.json` | All user-facing text. The Sinhala file is generated — see below |
| `lib/prefs.tsx` | Language and theme, shared by the client components |
| `components/art/` | The hand-drawn SVG artwork, one component per drawing |
| `reference/` | The original single-file prototype, kept for comparison |
| `database/` | The SQL to create the tables and seed sample content |
| `scripts/` | Small build and setup helpers |

### Language and theme

Both are kept in cookies (`vp-lang`, `vp-theme`) and read on the server, so the
first paint is already in the right language and the right theme — no flash, and
no swapping text after the page loads. Switching is instant in the browser
because every page is given both languages' text up front.

Pages are rendered per request: the language comes from a cookie and the content
from the database, so there is nothing to prerender. Admin changes call
`revalidatePath`, so the public pages update as soon as something is saved.

### Carried over from the prototype

`lib/i18n-si.json` holds the Sinhala and is generated, so the drafted wording is
never retyped. Edit the script, not the file:

```bash
node scripts/extract-i18n.mjs
```

`app/home-content.tsx` and `components/art/*.tsx` were generated once from the
prototype's markup so the hand-drawn SVG came across unchanged. They are normal
source files now — edit them directly. `scripts/build-home.mjs` is kept for
diffing against the prototype and refuses to overwrite without `--force`.

---

## Still to do

- **Sinhala review.** The translations were drafted by Claude and need a native
  speaker to check them, especially the official job titles.
- **Real content.** The database is empty: articles, folders, albums and photos
  are all added through the admin area.
- **Spam protection** on the question form. It is rate-limited to five questions
  an hour per sender; adding Cloudflare Turnstile would be the next step if
  spam becomes a problem.
- **Domain**, and `AUTH_URL` set to it in the production environment.

## Content rules from the client

- The introduction comes first, the collections below it. The name stays small;
  the photo is small and square with a gold offset frame.
- The phone number and email appear **only** in the "Ask a question" section.
- Questions are **private to the author** and are never shown to other visitors.
- All content is free to use with citation.
- Media is about **life today**, not past career photos.
