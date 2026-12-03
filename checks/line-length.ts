import { join } from 'node:path';
import type { Check, Finding } from './files.ts';
import { listFiles } from './files.ts';

const name = 'line-length';

const max = 80;

export const lineLength: Check = {
  name,
  run: async (root) => {
    const findings: Finding[] = [];
    for (const file of await listFiles(root)) {
      if (!/\.(tsx?|json)$/.test(file) || file === 'bun.lock') {
        continue;
      }
      const lines = (await Bun.file(join(root, file)).text()).split('\n');
      lines.forEach((text, i) => {
        if (text.length <= max) {
          return;
        }
        findings.push({
          file,
          check: name,
          line: i + 1,
          message: `${text.length} characters; the limit is ${max}`,
        });
      });
    }
    return findings;
  },
};
