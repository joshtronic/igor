import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { IgorError } from '../errors/index.ts';
import { isRecord, parseJson } from '../json/index.ts';
import type { Gates } from './agents.ts';
import {
  checkedGate,
  hasGatesSection,
  isGateRole,
  readGates,
} from './agents.ts';
import type { Home } from './home.ts';

export const noTestsGate =
  'no tests gate: Igor needs one to show a change works; '
  + 'give the project a tests gate';

export function configGates(value: unknown, path: string): Gates {
  function fail(why: string): never {
    throw new IgorError('project', `${path}: ${why}`);
  }
  if (!isRecord(value)) {
    return fail('gates must map each role to its command');
  }
  const gates: Gates = {};
  for (const [role, command] of Object.entries(value)) {
    if (!isGateRole(role)) {
      return fail(`unknown gate role ${role}`);
    }
    if (typeof command !== 'string' || command.trim() === '') {
      return fail(`bad gate ${role}`);
    }
    gates[role] = checkedGate(role, command.trim(), fail);
  }
  return gates;
}

function configData(file: string): Record<string, unknown> {
  const data = existsSync(file)
    ? parseJson(readFileSync(file, 'utf8'), file)
    : {};
  return isRecord(data) ? data : {};
}

export function storedGates(file: string): Gates | undefined {
  const data = configData(file);
  return data.gates === undefined ? undefined : configGates(data.gates, file);
}

export function chosenGates(home: Home, repo: string, gates: Gates): Gates {
  if (Object.keys(gates).length > 0) {
    return gates;
  }
  const seed = [
    home.agentsDir,
    repo,
  ].find((dir) => hasGatesSection(dir));
  return seed === undefined ? {} : readGates(seed);
}

export function placeGates(home: Home, repo: string, gates: Gates): () => void {
  const stored = storedGates(home.configFile);
  if (stored !== undefined) {
    if (Object.keys(gates).length > 0) {
      throw new IgorError(
        'project',
        `${home.configFile} already has gates; change them there`,
      );
    }
    return () => undefined;
  }
  const chosen = chosenGates(home, repo, gates);
  if (chosen.tests === undefined) {
    throw new IgorError('project', noTestsGate);
  }
  return () => {
    writeFileSync(
      home.configFile,
      `${JSON.stringify(
        {
          ...configData(home.configFile),
          gates: chosen,
        },
        null,
        2,
      )}\n`,
    );
  };
}
