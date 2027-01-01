// Stops the installer build when activation is not set up.
import { readFileSync } from 'node:fs';
const read = (f) => readFileSync(new URL(`../main/${f}`, import.meta.url), 'utf8');
if (!/LICENSE_SERVER_URL = 'https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec'/.test(read('licenseServer.ts'))) {
  console.error('Activation web address is missing in app/main/licenseServer.ts (see tools/license/SETUP.md).');
  process.exit(1);
}
if (!read('licenseKey.ts').includes('BEGIN PUBLIC KEY')) {
  console.error('Activation public key is missing in app/main/licenseKey.ts.');
  process.exit(1);
}
