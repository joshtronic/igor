import assert from 'node:assert/strict';
import { guardedEngine, piModelsConfig } from '../src/advise/index.ts';
import { briefs } from '../src/briefs/index.ts';
import { piEngine } from '../src/engine/index.ts';
import { schemaFor } from '../src/runner/index.ts';
import { compare, verify } from './verify.ts';

assert(
  !process.env.CI && !process.env.GITHUB_ACTIONS,
  'Live comparisons are disabled in CI',
);

const models = process.argv.slice(2);

assert(
  models.length && models.every((model) => /^[\w.-]+\/[\w.:/-]+$/.test(model)),
  'Usage: bun benchmarks/compare.ts provider/model ...',
);

const brief = briefs().build;

const schema = schemaFor('build');

assert(brief && schema, 'Missing build brief or schema');

verify();

for (const model of models) {
  const lines = compare({
    brief,
    model,
    schema,
    engine: guardedEngine(
      piEngine({
        model,
      }),
      {
        bins: {},
        piModels: piModelsConfig,
      },
    ),
  });
  for await (const line of lines) {
    console.log(line);
  }
}
