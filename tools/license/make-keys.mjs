// Run ONCE on your own computer. Keeps the private key out of the code.
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';

if (existsSync('license-private.pem')) throw new Error('license-private.pem already exists. Not replacing it.');
const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});
writeFileSync('license-private.pem', privateKey);
writeFileSync('app/main/licenseKey.ts', `// PUBLIC key only; safe to ship.\nexport const LICENSE_PUBLIC_KEY = ${JSON.stringify(publicKey)};\n`);
console.log('Done. Put the contents of license-private.pem in the Google script property PRIVATE_KEY (see SETUP.md), and keep a backup.');
