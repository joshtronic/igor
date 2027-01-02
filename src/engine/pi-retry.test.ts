import { expect, test } from 'bun:test';
import type { Handler } from './pi-retry.ts';
import retry from './pi-retry.ts';

function setup(): {
  attempts: string[];
  fail: (reason: string) => void;
  fire: (type: string, event?: object) => void;
  notices: string[];
} {
  const handlers = new Map<string, Handler>();
  const attempts: string[] = [];
  const notices: string[] = [];
  retry({
    on: (event, handler) => handlers.set(event, handler),
    sendMessage: (message) => attempts.push(message.content),
  });
  function fire(type: string, event = {}): void {
    handlers.get(type)?.(event, {
      hasPendingMessages: () => false,
      isIdle: () => true,
      ui: {
        notify: (message) => notices.push(message),
      },
    });
  }
  function fail(errorMessage: string): void {
    fire('message_end', {
      message: {
        errorMessage,
        role: 'assistant',
        stopReason: 'error',
      },
    });
  }
  return {
    attempts,
    fail,
    fire,
    notices,
  };
}

test('a settled usage limit continues once after the reset', async () => {
  const { attempts, fail, fire, notices } = setup();
  fail('429 try again in 0.05s');
  fire('agent_settled');
  expect(attempts).toHaveLength(0);
  expect(notices[0]).toContain('retry');
  await Bun.sleep(120);
  expect(attempts).toHaveLength(1);
  fire('agent_settled');
  expect(notices).toHaveLength(1);
});

test('operator activity cancels the scheduled continuation', async () => {
  const { attempts, fail, fire } = setup();
  for (const event of [
    'agent_start',
    'input',
    'session_shutdown',
    'model_select',
  ]) {
    fail('429 retry in 0.05s');
    fire('agent_settled');
    fire(event);
  }
  await Bun.sleep(120);
  expect(attempts).toHaveLength(0);
});

test('no continuation after an abort, authentication error or success', () => {
  const { fail, fire, notices } = setup();
  fail('429 usage limit');
  fire('agent_settled', {
    aborted: true,
  });
  fail('401 invalid key');
  fire('agent_settled');
  fail('429 usage limit');
  fire('message_end', {
    message: {
      role: 'assistant',
      stopReason: 'stop',
    },
  });
  fire('agent_settled');
  expect(notices).toHaveLength(0);
  fail('429 usage limit');
  fire('agent_settled');
  expect(notices).toHaveLength(1);
  fire('session_shutdown');
});
