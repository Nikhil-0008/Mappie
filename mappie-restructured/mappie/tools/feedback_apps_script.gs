/**
 * Mappie feedback receiver. Paste into Extensions > Apps Script of a Google Sheet
 * named "Mappie — User Feedback", owned by the account that should hold the data.
 * Setup steps are in TEAMMATE-NOTES.md.
 */
var TAB = 'Feedback Responses';
var HEADERS = ['Submission ID', 'Timestamp', 'Full Name', 'Email', 'Category', 'Rating',
  'Message', 'App Version', 'Status'];

function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    var data = JSON.parse(e.postData.contents);
    var secret = PropertiesService.getScriptProperties().getProperty('SECRET') || '';
    if (secret && data.secret !== secret) return reply({ ok: false });
    var rating = Number(data.rating);
    if (!data.id || !data.name || !data.email || !data.category || !data.message) return reply({ ok: false });
    if (String(data.message).length > 2100 || !(rating >= 1 && rating <= 5)) return reply({ ok: false });

    lock.waitLock(10000);
    var book = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = book.getSheetByName(TAB) || book.insertSheet(TAB);
    if (sheet.getLastRow() === 0) {
      sheet.appendRow(HEADERS);
      sheet.setFrozenRows(1);
    }
    var seen = sheet.createTextFinder(String(data.id)).matchEntireCell(true).findNext();
    if (!seen) {
      sheet.appendRow([data.id, data.timestamp, safe(data.name), safe(data.email),
        safe(data.category), Number(data.rating), safe(data.message), data.version, 'New']);
    }
    return reply({ ok: true });
  } catch (error) {
    return reply({ ok: false });
  } finally {
    lock.releaseLock();
  }
}

// Stop text from being evaluated as a formula.
function safe(value) {
  var text = String(value || '');
  return /^[=+\-@\t]/.test(text) ? "'" + text : text;
}

function reply(body) {
  return ContentService.createTextOutput(JSON.stringify(body))
    .setMimeType(ContentService.MimeType.JSON);
}
