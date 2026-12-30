import { generateKeyPairSync } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fakeCurl } from './fake-bin.ts';

export const appKeys = generateKeyPairSync('rsa', {
  modulusLength: 2_048,
  privateKeyEncoding: {
    format: 'pem',
    type: 'pkcs1',
  },
  publicKeyEncoding: {
    format: 'pem',
    type: 'spki',
  },
});

export function fakeAppCurl(): [
  string,
  string,
  string,
] {
  const [curl, dir] = fakeCurl();
  const key = join(dir, 'app.pem');
  writeFileSync(key, appKeys.privateKey);
  writeFileSync(join(dir, 'public.pem'), appKeys.publicKey);
  return [
    curl,
    dir,
    key,
  ];
}
