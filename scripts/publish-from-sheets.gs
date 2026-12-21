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
    .addItem('Update selected posts', 'updateSelectedPosts')
    .addItem('Sync all ready rows', 'syncAllReadyRows')
    .addItem('Enable automatic post updates', 'enableAutomaticPostUpdates')
    .addToUi();
}

function publishSelectedRows() {
  saveSelectedPosts(false);
}

function updateSelectedPosts() {
  saveSelectedPosts(true);
}

function syncAllReadyRows() {
  const ui = SpreadsheetApp.getUi();
  try {
    const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Posts');
    validatePostsSheet(sheet);
    const snapshot = readPostRows(sheet);
    const count = snapshot.filter(post => post[4].trim() === 'Ready to publish').length;
    const warning = count ? `Publish all ${count} ready rows, including previously hidden posts?`
      : 'No ready rows. Unpublish EVERY document and hide ALL folders?';
    if (ui.alert('Sync all sections', warning +
      '\nAll other documents, including admin posts, will be unpublished. Empty folders will disappear.',
      ui.ButtonSet.YES_NO) !== ui.Button.YES) return;
    const { saved, skipped, failed, removed } = savePostRows(sheet, [], false, snapshot);
    const outcome = removed === undefined ? 'Cleanup skipped. Check Publish result and retry.'
      : `Unpublished ${removed}. Empty folders are hidden.`;
    ui.alert(`Synced ${saved}. Skipped ${skipped}. Failed ${failed}. ${outcome}`);
  } catch (error) {
    ui.alert(error.message);
  }
}

function saveSelectedPosts(updateOnly) {
  const ui = SpreadsheetApp.getUi();
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  const selection = spreadsheet.getActiveRangeList();
  try {
    const { saved, skipped, failed } = savePostRows(
      spreadsheet.getActiveSheet(), selection ? selection.getRanges() : [], updateOnly,
    );
    ui.alert(`${updateOnly ? 'Updated' : 'Published'} ${saved}. Skipped ${skipped}. Failed ${failed}. See Publish result for row details.`);
  } catch (error) {
    ui.alert(error.message);
  }
}

function enableAutomaticPostUpdates() {
  const ui = SpreadsheetApp.getUi();
  try {
    const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    validatePostsSheet(spreadsheet.getSheetByName('Posts'));
    getBlogConfig();
    const exists = ScriptApp.getProjectTriggers().some(trigger =>
      trigger.getHandlerFunction() === 'updateEditedPosts' && trigger.getTriggerSourceId() === spreadsheet.getId());
    if (!exists) ScriptApp.newTrigger('updateEditedPosts').forSpreadsheet(spreadsheet).onEdit().create();
    ui.alert('Automatic post updates are enabled for the Posts tab.');
  } catch (error) {
    ui.alert(error.message);
  }
}

function updateEditedPosts(event) {
  const range = event.range;
  const sheet = range.getSheet();
  if (sheet.getName() !== 'Posts' || range.getLastRow() < 8 || range.getLastColumn() < 2 || range.getColumn() > 9) return;
  savePostRows(sheet, [range], true);
}

function validatePostsSheet(sheet) {
  if (!sheet || sheet.getName() !== 'Posts') {
    throw new Error('Open the Posts tab and select the post rows.');
  }
  const headers = sheet.getRange(7, 2, 1, BLOG_POST_HEADERS.length).getDisplayValues()[0];
  if (!BLOG_POST_HEADERS.every((header, index) => header === headers[index].trim())) {
    throw new Error('The Posts headings in B7:K7 do not match the publishing template.');
  }
}

function getBlogConfig() {
  const properties = PropertiesService.getScriptProperties();
  const blogUrl = (properties.getProperty('BLOG_URL') || '').trim().replace(/\/+$/, '');
  const token = properties.getProperty('SHEETS_PUBLISH_TOKEN') || '';
  if (!/^https:\/\/[^/?#@\s]+$/i.test(blogUrl) || token.length < 32) {
    throw new Error('Set BLOG_URL to the deployed HTTPS blog address and add SHEETS_PUBLISH_TOKEN in Script properties.');
  }
  return { blogUrl, token };
}

function readPostRows(sheet) {
  const count = sheet.getLastRow() - 7;
  return count > 0 ? sheet.getRange(8, 2, count, BLOG_POST_HEADERS.length).getDisplayValues() : [];
}

function checkSnapshot(sheet, expected) {
  validatePostsSheet(sheet);
  const current = readPostRows(sheet);
  if (current.length !== expected.length || current.some((post, i) =>
    post.slice(0, 9).some((value, j) => value !== expected[i][j]))) {
    throw new Error('Posts changed. Cleanup skipped. Review the sheet and sync again.');
  }
}

function savePostRows(sheet, ranges, updateOnly, snapshot = null) {
  const syncAll = snapshot !== null;
  validatePostsSheet(sheet);
  const { blogUrl, token } = getBlogConfig();
  const lock = LockService.getDocumentLock();
  if (!lock.tryLock(10000)) {
    throw new Error('Another blog update is running. Use Update selected posts to retry.');
  }
  let saved = 0;
  let failed = 0;
  let skipped = 0;
  let removed;
  const activeIds = [];
  try {
    if (syncAll) checkSnapshot(sheet, snapshot);
    const lastRow = sheet.getLastRow();
    const selectedRows = new Set();
    for (const range of ranges) {
      const end = Math.min(range.getLastRow(), lastRow);
      for (let row = Math.max(range.getRow(), 8); row <= end; row++) selectedRows.add(row);
    }
    if (!syncAll && !selectedRows.size) throw new Error('Select at least one post row below the headings.');

    const posts = snapshot || readPostRows(sheet);
    const statusFormulas = syncAll ? [] : sheet.getRange(8, 6, lastRow - 7, 1).getFormulas();
    const idCounts = new Map();
    for (const [index, post] of posts.entries()) {
      if (syncAll && post[4].trim() === 'Ready to publish') selectedRows.add(index + 8);
      const id = post[8].trim().toLowerCase();
      if (id) idCounts.set(id, (idCounts.get(id) || 0) + 1);
    }

    for (const row of Array.from(selectedRows).sort((a, b) => a - b)) {
      const [sectionName, folder, title, pdf, status, sinhalaTitle, description, sinhalaDescription, postId] =
        posts[row - 8].map(value => value.trim());
      if (updateOnly && !postId) {
        skipped++;
        continue;
      }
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

      const current = sheet.getRange(row, 2, 1, BLOG_POST_HEADERS.length - 1).getDisplayValues()[0];
      if (!current.every((value, index) => value === posts[row - 8][index])) {
        skipped++;
        continue;
      }
      const id = postId.toLowerCase() || Utilities.getUuid();
      if (!postId) {
        sheet.getRange(row, 10).setValue(id);
        posts[row - 8][8] = id;
      }
      const updating = updateOnly;
      resultCell.setValue(updating ? 'Updating…' : 'Publishing…');
      // Save the ID before sending so a timeout or lost response can be retried safely.
      SpreadsheetApp.flush();

      try {
        const response = UrlFetchApp.fetch(blogUrl + '/api/sheets/publish', {
          method: updating ? 'patch' : 'post',
          contentType: 'application/json',
          headers: { Authorization: 'Bearer ' + token },
          payload: JSON.stringify({
            id, section, folder, sheet_row: row, title_en: title, doc_url: pdf, title_si: sinhalaTitle,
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
        if (sheet.getRange(row, 10).getDisplayValue().trim().toLowerCase() === id) {
          resultCell.setValue(updating ? 'Updated' : 'Published');
        }
        activeIds.push(id);
        saved++;
      } catch (error) {
        if (sheet.getRange(row, 10).getDisplayValue().trim().toLowerCase() === id) {
          resultCell.setValue('Error: ' + (error instanceof Error ? error.message : 'Please retry this row.'));
        }
        failed++;
      }
    }
    if (syncAll && !failed && !skipped && saved === selectedRows.size) {
      SpreadsheetApp.flush();
      checkSnapshot(sheet, posts);
      const response = UrlFetchApp.fetch(blogUrl + '/api/sheets/publish', {
        method: 'post',
        contentType: 'application/json',
        headers: { Authorization: 'Bearer ' + token },
        payload: JSON.stringify({ action: 'finishSync', activeIds, confirmEmpty: activeIds.length === 0 }),
        followRedirects: false,
        muteHttpExceptions: true,
      });
      const result = JSON.parse(response.getContentText());
      if (response.getResponseCode() !== 200 || !Number.isInteger(result?.removed)) {
        throw new Error(result?.error || 'Could not confirm cleanup. Check the blog deployment and retry.');
      }
      removed = result.removed;
    }
  } finally {
    try {
      SpreadsheetApp.flush();
    } finally {
      lock.releaseLock();
    }
  }
  return { saved, skipped, failed, removed };
}
