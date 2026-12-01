import { join } from 'node:path';
import { coverageReport } from './coverage.ts';
import { report, runAll } from './index.ts';

const root = join(import.meta.dir, '..');

const files = {
  baseline: join(import.meta.dir, 'coverage-baseline.json'),
  lcov: join(root, 'coverage', 'lcov.info'),
};

const { code, stderr, stdout } =
  process.argv[2] === 'coverage'
    ? await coverageReport(files, process.argv.includes('--update'))
    : report(await runAll(root));

for (const line of stdout) {
  console.log(line);
}

for (const line of stderr) {
  console.error(line);
}

process.exit(code);
