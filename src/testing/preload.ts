import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeRules } from '../machine/index.ts';

const root = mkdtempSync(join(tmpdir(), 'igor-test-home-'));

process.env.IGOR_CONFIG_DIR = join(root, 'config');

process.env.IGOR_STATE_DIR = join(root, 'state');

writeRules(process.env.IGOR_CONFIG_DIR, 'repo');
