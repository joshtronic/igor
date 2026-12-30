import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { IgorError } from '../errors/index.ts';
import { isRecord, parseJson } from '../json/index.ts';
import type { Gates } from './agents.ts';
import {
  checkedGate,
  hasGatesSection,
  isGateRole,
  readGates,
  writeGates,
} from './agents.ts';
import type { Home } from './home.ts';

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

function chosenGates(home: Home, gates: Gates): Gates {
  if (Object.keys(gates).length > 0) {
    return gates;
  }
  return hasGatesSection(home.agentsDir) ? readGates(home.agentsDir) : {};
}

export function placeGates(home: Home, gates: Gates): () => void {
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
  const chosen = chosenGates(home, gates);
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
    if (!hasGatesSection(home.agentsDir) && Object.keys(chosen).length > 0) {
      writeGates(home.agentsDir, chosen);
    }
  };
}
