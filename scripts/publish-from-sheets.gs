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
const FIRST_POST_ROW = 8;
const POST_ID_COLUMN = 10;
const RESULT_COLUMN = 11;
const POST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Blog')
    .addItem('Publish selected rows', 'publishSelectedRows')
    .addItem('Sync posts now', 'syncPostsNow')
    .addItem('Enable automatic sync', 'enableAutomaticSync')
    .addToUi();
}

function publishSelectedRows() {
  runBlogMenu(() => {
    const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = spreadsheet.getActiveSheet();
    if (sheet.getName() !== 'Posts') throw new Error('Open the Posts tab and select the rows to publish.');
    const selection = spreadsheet.getActiveRangeList();
    const ranges = selection ? selection.getRanges().map(range => [range.getRow(), range.getLastRow()]) : [];
    if (!ranges.some(([start, end]) => start <= sheet.getLastRow() && end >= FIRST_POST_ROW)) {
      throw new Error('Select at least one post row below the headings.');
    }
    return syncBlogPosts(spreadsheet, ranges);
  });
}

function syncPostsNow() {
  runBlogMenu(() => syncBlogPosts(SpreadsheetApp.getActiveSpreadsheet()));
}

function enableAutomaticSync() {
  runBlogMenu(() => {
    const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    const summary = syncBlogPosts(spreadsheet);
    if (summary.reconcileError) throw new Error(summary.reconcileError);
    withBlogLock(() => {
      if (!ScriptApp.getProjectTriggers().some(trigger => trigger.getHandlerFunction() === 'syncPostsAutomatically')) {
        ScriptApp.newTrigger('syncPostsAutomatically').timeBased().everyMinutes(5).create();
      }
    });
    return 'Automatic sync is enabled. Changes are checked every 5 minutes.\n' + formatSyncSummary(summary);
  });
}

function syncPostsAutomatically() {
  const summary = syncBlogPosts(SpreadsheetApp.getActiveSpreadsheet());
  if (summary.failed) console.warn(formatSyncSummary(summary));
}

function runBlogMenu(action) {
  const ui = SpreadsheetApp.getUi();
  try {
    const result = action();
    ui.alert(typeof result === 'string' ? result : formatSyncSummary(result));
  } catch (error) {
    ui.alert(error.message);
  }
}

function formatSyncSummary(summary) {
  const { saved, unpublished, removed, skipped, failed, reconcileError } = summary;
  return `Saved ${saved}. Unpublished ${unpublished}. Deleted ${removed} missing posts. Skipped ${skipped}. Failed ${failed}.` +
    (reconcileError ? '\nMissing-row sync failed. ' + reconcileError : '') +
    (failed ? ' See Publish result for row errors. Run Sync posts now to retry pending deletions.' : '');
}

function withBlogLock(action) {
  const lock = LockService.getDocumentLock();
  if (!lock.tryLock(1000)) throw new Error('Another blog sync is running. Try again when it finishes.');
  try {
    return action();
  } finally {
    try {
      SpreadsheetApp.flush();
    } finally {
      lock.releaseLock();
    }
  }
}

function getPostsSheet(spreadsheet) {
  const sheet = spreadsheet.getSheetByName('Posts');
  if (!sheet) throw new Error('The Posts tab is missing.');
  const headers = sheet.getRange(7, 2, 1, BLOG_POST_HEADERS.length).getDisplayValues()[0];
  if (!BLOG_POST_HEADERS.every((header, index) => header === headers[index].trim())) {
    throw new Error('The Posts headings in B7:K7 do not match the publishing template.');
  }
  return sheet;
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

function postKeyPrefix(sheet) {
  return 'blog-post:' + sheet.getSheetId() + ':';
}

function readPostRows(sheet) {
  const count = sheet.getLastRow() - FIRST_POST_ROW + 1;
  return count > 0
    ? sheet.getRange(FIRST_POST_ROW, 2, count, BLOG_POST_HEADERS.length).getDisplayValues()
      .map(row => row.map(value => value.trim()))
    : [];
}

function syncBlogPosts(spreadsheet, selectedRanges) {
  return withBlogLock(() => {
    const sheet = getPostsSheet(spreadsheet);
    const config = getBlogConfig();
    config.source = spreadsheet.getId() + ':' + sheet.getSheetId();
    const properties = PropertiesService.getDocumentProperties();
    const prefix = postKeyPrefix(sheet);
    const saved = properties.getProperties();
    const posts = readPostRows(sheet);
    const idCounts = new Map();
    const summary = { saved: 0, unpublished: 0, removed: 0, skipped: 0, failed: 0 };
    for (const post of posts) {
      const id = post[8].toLowerCase();
      if (id) idCounts.set(id, (idCounts.get(id) || 0) + 1);
    }

    if (!selectedRanges) {
      try {
        const ids = Array.from(idCounts.keys());
        if (ids.some(id => !POST_ID.test(id))) {
          throw new Error('Correct invalid Post IDs in column J before syncing missing rows.');
        }
        const result = sendBlogRequest(config, 'patch', { ids });
        summary.removed = result.removed;
      } catch (error) {
        summary.reconcileError = error.message;
        summary.failed++;
      }
    }

    if (!selectedRanges && !summary.reconcileError) {
      // Retain support for IDs tracked only by an older version of this script.
      for (const [key, state] of Object.entries(saved)) {
        if (!key.startsWith(prefix)) continue;
        const id = key.slice(prefix.length);
        if (idCounts.has(id)) continue;
        try {
          if (state !== 'unpublished') {
            // A lost response may mean the delete succeeded. Retry if the row comes back.
            properties.setProperty(key, 'pending');
            const result = sendBlogRequest(config, 'delete', { id });
            if (result.deleted) summary.removed++;
          }
          properties.deleteProperty(key);
        } catch (error) {
          console.error('Could not delete post ' + id + ': ' + error.message);
          summary.failed++;
        }
      }
    }

    for (let index = 0; index < posts.length; index++) {
      const row = index + FIRST_POST_ROW;
      const post = posts[index];
      const id = post[8].toLowerCase();
      const force = Boolean(selectedRanges);
      const state = saved[prefix + id];
      if (force ? !selectedRanges.some(([start, end]) => start <= row && row <= end) : !id) continue;
      syncBlogRow(sheet, row, post, idCounts, force, state, properties, prefix, config, summary);
    }
    return summary;
  });
}

function syncBlogRow(sheet, row, post, idCounts, force, state, properties, prefix, config, summary) {
  const [sectionName, folder, title, pdf, status, sinhalaTitle, description, sinhalaDescription, postId] = post;
  const resultCell = sheet.getRange(row, RESULT_COLUMN);
  const setResult = message => {
    if (resultCell.getDisplayValue() !== message) resultCell.setValue(message);
  };
  let id = postId.toLowerCase();
  const unpublish = /^unpublish(?:ed)?$/i.test(status);

  if (id && (!POST_ID.test(id) || idCounts.get(id) > 1)) {
    setResult(POST_ID.test(id) ? 'Error: Duplicate Post ID. Clear the ID on a copied row.'
      : 'Error: Post ID must be a UUID.');
    summary.failed++;
    return;
  }
  if (unpublish && !id) {
    setResult('Skipped: This row has no Post ID.');
    summary.skipped++;
    return;
  }

  const section = BLOG_POST_SECTIONS.get(sectionName.toLowerCase().replace(/\u2019/g, "'"));
  const issues = [];
  if (!unpublish) {
    if (!section) issues.push('Choose a section in B' + row + '.');
    if (!title) issues.push('Enter an English title in D' + row + '.');
    if (pdf === 'https://example.com/worksheet.pdf') {
      issues.push('Replace the sample PDF link in E' + row + '.');
    } else if (!/^https:\/\/\S+$/i.test(pdf)) {
      issues.push('Paste the full HTTPS PDF link in E' + row + '.');
    }
    if (!/^ready to publish$/i.test(status)) {
      if (!issues.length) issues.push('Set Editorial status in F' + row + ' to Ready to publish.');
      setResult('Skipped: ' + issues.join(' '));
      summary.skipped++;
      return;
    }
    if (issues.length) {
      setResult('Error: ' + issues.join(' '));
      summary.failed++;
      return;
    }
  }

  id = id || Utilities.getUuid();
  const method = unpublish ? 'delete' : 'post';
  const payload = unpublish ? { id } : {
    id, section, folder, title_en: title, doc_url: pdf, title_si: sinhalaTitle,
    desc_en: description, desc_si: sinhalaDescription,
  };
  const nextState = unpublish ? 'unpublished' : Utilities.base64EncodeWebSafe(
    Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, JSON.stringify(payload), Utilities.Charset.UTF_8),
  );
  const result = unpublish ? 'Unpublished' : 'Published';
  if (!force && state === nextState) {
    if (post[9] !== result) setResult(result);
    return;
  }

  try {
    // Skip stale snapshots if someone edited or moved this row during the sync.
    const current = sheet.getRange(row, 2, 1, BLOG_POST_HEADERS.length - 1).getDisplayValues()[0];
    if (!current.every((value, index) => value.trim() === post[index])) return;

    // Record the ID before sending so a timeout can be retried with the same ID.
    if (!postId) sheet.getRange(row, POST_ID_COLUMN).setValue(id);
    SpreadsheetApp.flush();
    properties.setProperty(prefix + id, 'pending');
    sendBlogRequest(config, method, payload);
    properties.setProperty(prefix + id, nextState);
    if (sheet.getRange(row, POST_ID_COLUMN).getDisplayValue().trim().toLowerCase() === id) setResult(result);
    summary[unpublish ? 'unpublished' : 'saved']++;
  } catch (error) {
    if (sheet.getRange(row, POST_ID_COLUMN).getDisplayValue().trim().toLowerCase() === id) {
      setResult('Error: ' + error.message);
    }
    summary.failed++;
  }
}

function sendBlogRequest({ blogUrl, token, source }, method, payload) {
  const response = UrlFetchApp.fetch(blogUrl + '/api/sheets/publish', {
    method,
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + token },
    payload: JSON.stringify({ ...payload, source }),
    followRedirects: false,
    muteHttpExceptions: true,
  });
  const code = response.getResponseCode();
  const content = response.getContentText().trim();
  const body = content.startsWith('{') ? JSON.parse(content) : null;
  const valid = method === 'patch' ? Number.isInteger(body?.removed) : body?.id === payload.id;
  if (code !== 200 || !valid) {
    if (code === 405) throw new Error('The deployed blog does not support this sync action. Deploy the updated blog and try again.');
    throw new Error(body?.error || `The blog returned HTTP ${code}. Check BLOG_URL and deployment.`);
  }
  return body;
}
