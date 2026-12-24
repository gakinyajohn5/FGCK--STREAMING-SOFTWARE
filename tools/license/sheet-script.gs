// Paste into the Apps Script editor of your activation Google Sheet (see SETUP.md).
function doPost(e) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var body = JSON.parse(e.postData.contents);
    var id = String(body.id || '');
    if (!/^([0-9A-F]{5}-){3}[0-9A-F]{5}$/.test(id)) return reply({ status: 'bad' });
    var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheets()[0];
    if (sheet.getLastRow() === 0) sheet.appendRow(['Requested', 'Device ID', 'Computer', 'Approve', 'Code']);
    var rows = sheet.getDataRange().getValues();
    for (var i = 1; i < rows.length; i++) {
      if (rows[i][1] !== id) continue;
      if (rows[i][3] !== true) return reply({ status: 'waiting' });
      var code = sign(id);
      sheet.getRange(i + 1, 5).setValue(code);
      return reply({ status: 'approved', code: code });
    }
    if (rows.length > 200) return reply({ status: 'full' }); // stops strangers filling the sheet
    var name = 'PC ' + String(body.name || '').replace(/[^A-Za-z0-9 _-]/g, '').slice(0, 40);
    sheet.appendRow([new Date(), id, name]);
    sheet.getRange(sheet.getLastRow(), 4).insertCheckboxes();
    return reply({ status: 'waiting' });
  } finally {
    lock.releaseLock();
  }
}

function sign(id) {
  var saved = PropertiesService.getScriptProperties().getProperty('PRIVATE_KEY');
  // The settings box loses line breaks, so rebuild the key's lines.
  var body = saved.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  var pem = '-----BEGIN PRIVATE KEY-----\n' + body.match(/.{1,64}/g).join('\n') + '\n-----END PRIVATE KEY-----\n';
  return Utilities.base64EncodeWebSafe(Utilities.computeRsaSha256Signature(id, pem));
}

function reply(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
