import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { writeRules } from '../machine/index.ts';
import { ownTmp } from './run-tmp.ts';

const root = mkdtempSync(join(ownTmp(), 'igor-test-home-'));

process.env.IGOR_CONFIG_DIR = join(root, 'config');

process.env.IGOR_STATE_DIR = join(root, 'state');

writeRules(process.env.IGOR_CONFIG_DIR, 'repo');
