import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { isRecord, parseJson } from '../json/index.ts';
import { startFence } from './pi-fence.ts';
import { submitTool } from './pi-stream.ts';

type Event = Record<string, unknown>;

export type PiTool = {
  description: string;
  execute: (id: string, params: unknown) => Promise<unknown>;
  label: string;
  name: string;
  parameters: object;
};

export type PiApi = {
  on: (event: string, handler: (event: Event) => Promise<unknown>) => void;
  registerTool: (tool: PiTool) => void;
};

export type PiSettings = {
  maxTurns: number;
  schema: object;
  cut?: string;
  fence?: {
    allowHosts: string[];
    also?: string[];
    writable?: string;
  };
  isSession?: boolean;
};

export const settingsEnv = 'IGOR_PI_SETTINGS';

const edits = [
  'edit',
  'write',
];

function settingsOf(): PiSettings {
  const path = process.env[settingsEnv] ?? '';
  const parsed = parseJson(readFileSync(path, 'utf8'), path);
  const fields = isRecord(parsed) ? parsed : {};
  return {
    isSession: fields.isSession === true,
    maxTurns: Number(fields.maxTurns) || 0,
    schema: isRecord(fields.schema) ? fields.schema : {},
    ...(typeof fields.cut === 'string'
      ? {
          cut: fields.cut,
        }
      : {}),
    ...(isRecord(fields.fence)
      ? {
          fence: {
            allowHosts: [
              fields.fence.allowHosts ?? [],
            ]
              .flat()
              .map(String),
            ...(Array.isArray(fields.fence.also)
              ? {
                  also: fields.fence.also.map(String),
                }
              : {}),
            ...(typeof fields.fence.writable === 'string'
              ? {
                  writable: fields.fence.writable,
                }
              : {}),
          },
        }
      : {}),
  };
}

function runHook(
  cut: string,
  kind: string,
  input: unknown,
): {
  code: number;
  err: string;
  out: string;
} {
  const ran = spawnSync(
    'sh',
    [
      '-c',
      `${cut} ${kind}`,
    ],
    {
      encoding: 'utf8',
      input: JSON.stringify({
        cwd: process.cwd(),
        tool_input: input,
      }),
    },
  );
  return {
    code: ran.status ?? 1,
    err: ran.stderr.trim(),
    out: ran.stdout.trim(),
  };
}

function checked(cut: string, event: Event): unknown {
  const input = isRecord(event.input) ? event.input : {};
  const name = String(event.toolName);
  if (!edits.includes(name) && name !== 'bash') {
    return undefined;
  }
  const kind = name === 'bash' ? 'bash' : 'edit';
  const ran = runHook(cut, kind, input);
  return ran.code === 2
    ? {
        block: true,
        reason: ran.err,
      }
    : undefined;
}

function warned(cut: string, event: Event): unknown {
  if (!edits.includes(String(event.toolName))) {
    return undefined;
  }
  const out = runHook(cut, 'warn', event.input).out;
  const said = out === '' ? {} : parseJson(out, 'the hook warning');
  if (!isRecord(said) || said.decision !== 'block') {
    return undefined;
  }
  const content = Array.isArray(event.content) ? event.content : [];
  return {
    content: [
      ...content,
      {
        text: String(said.reason),
        type: 'text',
      },
    ],
  };
}

function submit(settings: PiSettings): PiTool {
  return {
    description:
      'Submit the result of this step. Call it once, when the work is done.',
    execute: async (_id, params) => ({
      content: [
        {
          text: 'Result submitted.',
          type: 'text',
        },
      ],
      details: params,
      terminate: true,
    }),
    label: 'Submit result',
    name: submitTool,
    parameters: settings.schema,
  };
}

const nudge = [
  `You stopped without calling ${submitTool}.`,
  `Call ${submitTool} now with your result: it is the only thing Igor`,
  'reads from this run.',
].join(' ');

function nudged(
  run: {
    isNudged: boolean;
    isSubmitted: boolean;
    turns: number;
  },
  settings: PiSettings,
  event: Event,
): unknown {
  if (run.isSubmitted || run.isNudged || run.turns > settings.maxTurns) {
    return undefined;
  }
  run.isNudged = true;
  const entries = Array.isArray(event.entries) ? event.entries : [];
  return {
    continue: true,
    entries: [
      ...entries,
      {
        content: nudge,
        customType: 'igor-submit',
        display: false,
        type: 'custom_message',
      },
    ],
  };
}

export default async function igorExtension(pi: PiApi): Promise<void> {
  const settings = settingsOf();
  const cut = settings.cut;
  const fenced =
    settings.fence === undefined
      ? undefined
      : await startFence(
          settings.fence.allowHosts,
          settings.fence.writable,
          settings.fence.also,
        );
  const run = {
    isNudged: false,
    isSubmitted: false,
    turns: 0,
  };
  pi.on('turn_start', async () => {
    run.turns += 1;
  });
  pi.on('tool_call', async (event) => {
    run.isSubmitted ||= event.toolName === submitTool;
    if (!settings.isSession && run.turns > settings.maxTurns) {
      return {
        block: true,
        reason: `Igor's limit of ${settings.maxTurns} turns is reached.`,
        terminate: true,
      };
    }
    const refused = cut === undefined ? undefined : checked(cut, event);
    return refused ?? fenced?.(event);
  });
  pi.on('tool_result', async (event) =>
    cut === undefined ? undefined : warned(cut, event),
  );
  if (!settings.isSession) {
    pi.registerTool(submit(settings));
    pi.on('agent_before_settle', async (event) => nudged(run, settings, event));
  }
}
