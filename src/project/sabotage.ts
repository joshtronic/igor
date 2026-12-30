import { rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { gitOutput } from '../git/index.ts';

export type Planted = {
  path: string;
  text: string;
};

const jsTest = /(^|\/)[^/]+\.(test|spec)\.([cm]?[jt]sx?)$/;

const phpTest = /(^|\/)tests?\/(.+\/)?[^/]+Test\.php$/;

const failing = 'Igor added this failing test to see the tests gate run it';

const phpText = [
  '<?php',
  '',
  'final class IgorMustFailTest extends \\PHPUnit\\Framework\\TestCase',
  '{',
  '    public function testFails(): void',
  '    {',
  `        $this->fail('${failing}');`,
  '    }',
  '}',
  '',
].join('\n');

function isVendored(file: string): boolean {
  return /(^|\/)(node_modules|vendor)\//.test(file);
}

function plantFor(file: string): Planted | undefined {
  const js = file.match(jsTest);
  if (js) {
    return {
      path: join(dirname(file), `igor-must-fail.${js[2]}.${js[3]}`),
      text: `throw new Error('${failing}');\n`,
    };
  }
  return phpTest.test(file)
    ? {
        path: join(dirname(file), 'IgorMustFailTest.php'),
        text: phpText,
      }
    : undefined;
}

export function plantFailing(worktree: string): Planted | undefined {
  const files = (
    gitOutput(worktree, [
      'ls-files',
    ]) ?? ''
  )
    .split('\n')
    .filter((file) => file !== '' && !isVendored(file));
  for (const file of files) {
    const planted = plantFor(file);
    if (planted) {
      writeFileSync(join(worktree, planted.path), planted.text);
      return planted;
    }
  }
  return undefined;
}

export function unplant(worktree: string, planted: Planted): void {
  rmSync(join(worktree, planted.path), {
    force: true,
  });
}
