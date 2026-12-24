# Activation setup (once)
1. In the project folder run `node tools/license/make-keys.mjs`.
2. Create a Google Sheet. Do not share it. Open Extensions > Apps Script, replace the code with `sheet-script.gs`, Save.
3. Project Settings > Script properties: add PRIVATE_KEY = the whole text of license-private.pem.
4. Deploy > New deployment > Web app. Execute as: Me. Who has access: Anyone. Authorise it.
5. Copy the web app address (ends in /exec) into app/main/licenseServer.ts.
6. Commit licenseKey.ts and licenseServer.ts, then push a version tag. Never commit license-private.pem.

To approve a computer: open the sheet and tick Approve on its row.
