import { expect, test } from 'bun:test';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { routingFix } from '../advise/index.ts';
import type { Cli } from './world.ts';
import { started } from './world.ts';

const model = 'openrouter/deepseek/deepseek-v4.1-flash';

test('advise needs one known project and a private advise model', async () => {
  const cli = await started();
  const name = basename(cli.repo);
  expect((await cli.run('advise')).code).toBe(2);
  expect((await cli.run('advise', name, 'extra')).code).toBe(2);
  expect((await cli.run('advise', 'nope')).err).toBe(
    'igor: no project named nope',
  );
  expect((await cli.run('advise', name)).err).toBe(
    'igor: no advise model: igor model advise <openrouter/model>',
  );
  await cli.run('model', 'advise', model);
  expect((await cli.run('advise', name)).err).toStartWith(
    "igor: pi's models.json must send openrouter to ",
  );
});

async function routed(): Promise<Cli> {
  const cli = await started();
  await cli.run('model', 'advise', model);
  mkdirSync(cli.piAgentDir);
  writeFileSync(join(cli.piAgentDir, 'models.json'), routingFix);
  return cli;
}

test('advise writes a report without IDs the audits did not find', async () => {
  const cli = await routed();
  const name = basename(cli.repo);
  const ran = await cli.run('advise', name);
  const [path = '', counts] = ran.out.split('\n');
  expect(ran.code).toBe(0);
  expect(counts).toBe('1 confirmed, 1 suspected, 1 unverified IDs removed');
  expect(path).toStartWith(join(cli.stateDir, 'advice', `${name}-`));
  const report = readFileSync(path, 'utf8');
  expect(report).toContain(`# Advice for ${name}, `);
  expect(report).toContain('No lockfile to audit.');
  expect(report).toContain('## Unverified IDs removed\n\n- CVE-2099-0001');
});

test('an advisor that stops says why and writes nothing', async () => {
  const cli = await routed();
  writeFileSync(join(cli.repo, '.no-advice'), '');
  const ran = await cli.run('advise', basename(cli.repo));
  expect(ran.code).toBe(1);
  expect(ran.err).toBe('igor: the advisor stopped: advice.summary is missing');
  expect(
    readdirSync(join(cli.stateDir, 'advice')).filter((f) => f.endsWith('.md')),
  ).toEqual([]);
});

test('an advisor run that fails says how', async () => {
  const cli = await routed();
  writeFileSync(join(cli.repo, '.advise-crash'), '');
  const ran = await cli.run('advise', basename(cli.repo));
  expect(ran.code).toBe(1);
  expect(ran.err).toStartWith('igor: the advisor stopped: crash: ');
});
