import type { RunResult } from './index.ts';

const signIn = new RegExp(
  [
    'no api key found',
    'sign in again',
    '(?:^|: )401\\b',
    'unauthori[sz]ed',
    'invalid (?:api )?key',
  ].join('|'),
  'i',
);

const pickModel = 'igor model <role> <provider/model>';

const noModel = /model "[^"]*" not found|model not found|no endpoints found/i;

function providerOf(reason: string, model?: string): string {
  const named = /no api key found for ([\w-]+)/i.exec(reason)?.[1];
  return named ?? model?.split('/')[0] ?? '<provider>';
}

export function classified(ran: RunResult, model?: string): RunResult {
  const reason = ran.reason ?? '';
  if (ran.result !== 'crash') {
    return ran;
  }
  if (signIn.test(reason)) {
    const login = `pi auth login ${providerOf(reason, model)} --no-browser`;
    return {
      ...ran,
      reason: `${reason}; sign in with ${login}`,
      result: 'auth_failed',
    };
  }
  return noModel.test(reason)
    ? {
        ...ran,
        reason: `${reason}; pick another with ${pickModel}`,
        result: 'model_unavailable',
      }
    : ran;
}
