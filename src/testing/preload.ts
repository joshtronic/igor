import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { ownTmp } from './run-tmp.ts';

const root = mkdtempSync(join(ownTmp(), 'igor-test-home-'));

process.env.IGOR_CONFIG_DIR = join(root, 'config');

process.env.IGOR_STATE_DIR = join(root, 'state');
