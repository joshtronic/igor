import { isRecord } from '../json/index.ts';

type Schema =
  | {
      type: 'string';
      enum?: string[];
    }
  | {
      type: 'number';
    }
  | {
      items: Schema;
      type: 'array';
    }
  | {
      properties: Record<string, Schema>;
      required: string[];
      type: 'object';
    };

const text: Schema = {
  type: 'string',
};

function choice(...values: string[]): Schema {
  return {
    enum: values,
    type: 'string',
  };
}

function list(items: Schema): Schema {
  return {
    items,
    type: 'array',
  };
}

function shape(
  properties: Record<string, Schema>,
  optional: string[] = [],
): Schema {
  return {
    properties,
    required: Object.keys(properties).filter((k) => !optional.includes(k)),
    type: 'object',
  };
}

const specFields: Record<string, Schema> = {
  doneWhen: list(text),
  goal: text,
  notes: text,
  tests: list(
    shape({
      catches: text,
      name: text,
    }),
  ),
  tier: choice('low', 'medium', 'high'),
};

const specSchema = shape(specFields, [
  'notes',
]);

const level = choice('critical', 'high', 'medium', 'low');

const schemas: Record<string, Schema> = {
  advice: shape({
    findings: list(
      shape(
        {
          advisory: text,
          confidence: choice('high', 'medium', 'low'),
          evidence: text,
          file: text,
          impact: text,
          line: {
            type: 'number',
          },
          remediation: text,
          severity: level,
          status: choice('confirmed', 'suspected'),
          title: text,
        },
        [
          'advisory',
        ],
      ),
    ),
    summary: text,
  }),
  build: shape(
    {
      pushbacks: list(
        shape({
          id: {
            type: 'number',
          },
          name: text,
          reason: text,
          resolution: choice('impossible', 'check', 'watch'),
        }),
      ),
      spec: specSchema,
      summary: text,
      surprises: list(
        shape({
          file: text,
          note: text,
        }),
      ),
    },
    [
      'spec',
      'surprises',
    ],
  ),
  grade: shape({
    grade: choice('A', 'B', 'C', 'D', 'F'),
    notes: list(
      shape({
        file: text,
        line: {
          type: 'number',
        },
        note: text,
      }),
    ),
  }),
  spec: specSchema,
};

function schemaOf(artifact: string): Schema | undefined {
  return schemas[artifact];
}

export function schemaFor(artifact: string): object | undefined {
  return schemaOf(artifact);
}

function problem(
  schema: Schema,
  value: unknown,
  at: string,
): string | undefined {
  if (schema.type === 'object') {
    if (!isRecord(value)) {
      return `${at} should be an object`;
    }
    const missing = schema.required.find((k) => value[k] === undefined);
    if (missing) {
      return `${at}.${missing} is missing`;
    }
    return Object.entries(schema.properties)
      .filter(([k]) => value[k] !== undefined)
      .map(([k, s]) => problem(s, value[k], `${at}.${k}`))
      .find(Boolean);
  }
  if (schema.type === 'array') {
    return Array.isArray(value)
      ? value
          .map((x, i) => problem(schema.items, x, `${at}[${i}]`))
          .find(Boolean)
      : `${at} should be a list`;
  }
  if (typeof value !== schema.type) {
    return `${at} should be a ${schema.type}`;
  }
  const allowed = schema.type === 'string' ? schema.enum : undefined;
  return allowed && !allowed.includes(String(value))
    ? `${at} should be one of ${allowed.join(', ')}`
    : undefined;
}

export function formatProblem(
  artifact: string,
  value: unknown,
): string | undefined {
  if (artifact === 'build' && isRecord(value) && value.commit !== undefined) {
    return 'build.commit is not allowed; Igor chooses commit messages';
  }
  const schema = schemaOf(artifact);
  return schema ? problem(schema, value, artifact) : undefined;
}
