/** @OnlyCurrentDoc */

const BLOG_POST_HEADERS = [
  'Section', 'Folder', 'English title', 'PDF URL', 'Editorial status',
  'Sinhala title', 'English description', 'Sinhala description', 'Post ID', 'Publish result',
];
const BLOG_POST_SECTIONS = new Map([
  ['education', 'education'],
  ['general thoughts', 'general'],
  ["children's books", 'kids'],
]);

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Blog')
    .addItem('Publish selected rows', 'publishSelectedRows')
    .addToUi();
}

function publishSelectedRows() {
  const ui = SpreadsheetApp.getUi();
  const sheet = SpreadsheetApp.getActiveSheet();
  if (sheet.getName() !== 'Posts') {
    ui.alert('Open the Posts tab and select the rows to publish.');
    return;
  }
  const headers = sheet.getRange(7, 2, 1, BLOG_POST_HEADERS.length).getDisplayValues()[0];
  if (!BLOG_POST_HEADERS.every((header, index) => header === headers[index].trim())) {
    ui.alert('The Posts headings in B7:K7 do not match the publishing template.');
    return;
  }

  const properties = PropertiesService.getScriptProperties();
  const blogUrl = (properties.getProperty('BLOG_URL') || '').trim().replace(/\/+$/, '');
  const token = properties.getProperty('SHEETS_PUBLISH_TOKEN') || '';
  if (!/^https:\/\/[^/?#@\s]+$/i.test(blogUrl) || token.length < 32) {
    ui.alert('Set BLOG_URL to the deployed HTTPS blog address and add SHEETS_PUBLISH_TOKEN in Script properties.');
    return;
  }

  const selection = SpreadsheetApp.getActiveSpreadsheet().getActiveRangeList();
  const lastRow = sheet.getLastRow();
  const selectedRows = new Set();
  for (const range of selection ? selection.getRanges() : []) {
    const end = Math.min(range.getLastRow(), lastRow);
    for (let row = Math.max(range.getRow(), 8); row <= end; row++) {
      selectedRows.add(row);
    }
  }
  if (!selectedRows.size) {
    ui.alert('Select at least one post row below the headings.');
    return;
  }

  const lock = LockService.getDocumentLock();
  if (!lock.tryLock(1000)) {
    ui.alert('Another publish is running. Try again when it finishes.');
    return;
  }
  let published = 0;
  let failed = 0;
  let skipped = 0;
  try {
    const posts = sheet.getRange(8, 2, lastRow - 7, BLOG_POST_HEADERS.length).getDisplayValues();
    const statusFormulas = sheet.getRange(8, 6, lastRow - 7, 1).getFormulas();
    const idCounts = new Map();
    for (const post of posts) {
      const id = post[8].trim().toLowerCase();
      if (id) idCounts.set(id, (idCounts.get(id) || 0) + 1);
    }

    for (const row of Array.from(selectedRows).sort((a, b) => a - b)) {
      const [sectionName, folder, title, pdf, status, sinhalaTitle, description, sinhalaDescription, postId] =
        posts[row - 8].map(value => value.trim());
      const resultCell = sheet.getRange(row, 11);
      const section = BLOG_POST_SECTIONS.get(sectionName.toLowerCase().replace(/’/g, "'"));
      const issues = [];
      if (!section) issues.push('Choose a section in B' + row + '.');
      if (!title) issues.push('Enter an English title in D' + row + '.');
      if (pdf === 'https://example.com/worksheet.pdf') {
        issues.push('Replace the sample PDF link in E' + row + '.');
      } else if (!/^https:\/\/\S+$/i.test(pdf)) {
        issues.push('Paste the full HTTPS PDF link in E' + row + '.');
      }

      if (status !== 'Ready to publish') {
        if (!statusFormulas[row - 8][0]) {
          issues.push('Restore the Editorial status formula in F' + row + ' from a nearby working row.');
        } else if (!issues.length) {
          issues.push('F' + row + ' shows ' + (status ? '“' + status + '”' : 'a blank status') +
            '. Check its formula and make sure it refers to row ' + row + '.');
        }
        resultCell.setValue('Skipped: ' + issues.join(' '));
        skipped++;
        continue;
      }

      if (issues.length) {
        resultCell.setValue('Error: ' + issues.join(' '));
        failed++;
        continue;
      }
      if (postId && idCounts.get(postId.toLowerCase()) > 1) {
        resultCell.setValue('Error: Duplicate Post ID. Clear the ID on the copied row if it is a new post.');
        failed++;
        continue;
      }

      const id = postId.toLowerCase() || Utilities.getUuid();
      if (!postId) sheet.getRange(row, 10).setValue(id);
      resultCell.setValue('Publishing…');
      // Save the ID before sending so a timeout or lost response can be retried safely.
      SpreadsheetApp.flush();

      try {
        const response = UrlFetchApp.fetch(blogUrl + '/api/sheets/publish', {
          method: 'post',
          contentType: 'application/json',
          headers: { Authorization: 'Bearer ' + token },
          payload: JSON.stringify({
            id, section, folder, title_en: title, doc_url: pdf, title_si: sinhalaTitle,
            desc_en: description, desc_si: sinhalaDescription,
          }),
          followRedirects: false,
          muteHttpExceptions: true,
        });
        const code = response.getResponseCode();
        const content = response.getContentText().trim();
        const body = content.startsWith('{') ? JSON.parse(content) : null;
        if (code === 422 && body?.error === 'Folder not found in this section. Check its name or ID.') {
          throw new Error(`Folder “${folder}” was not found. Check C${row}, or sign in at ${blogUrl}/admin, ` +
            `choose ${sectionName} → Add folder, and create it with the name from C${row}. Then publish this row again.`);
        }
        if (code !== 200 || body?.id !== id) {
          throw new Error(body?.error || `The blog returned HTTP ${code}. Check BLOG_URL and deployment.`);
        }
        resultCell.setValue('Published');
        published++;
      } catch (error) {
        resultCell.setValue('Error: ' + (error instanceof Error ? error.message : 'Please retry this row.'));
        failed++;
      }
    }
  } finally {
    try {
      SpreadsheetApp.flush();
    } finally {
      lock.releaseLock();
    }
  }
  ui.alert(`Published ${published}. Skipped ${skipped}. Failed ${failed}. See Publish result for row details.`);
}
