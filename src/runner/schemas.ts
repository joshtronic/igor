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

const schemas: Record<string, Schema> = {
  build: shape(
    {
      commit: text,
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
  spec: shape(
    {
      ...specFields,
      slices: list(
        shape({
          files: list(text),
          spec: specSchema,
          title: text,
        }),
      ),
    },
    [
      'notes',
      'slices',
    ],
  ),
};

export function schemaFor(artifact: string): object | undefined {
  return schemas[artifact];
}

function problem(schema: Schema, v: unknown, at: string): string | undefined {
  if (schema.type === 'object') {
    if (!isRecord(v)) {
      return `${at} should be an object`;
    }
    const missing = schema.required.find((k) => v[k] === undefined);
    if (missing) {
      return `${at}.${missing} is missing`;
    }
    return Object.entries(schema.properties)
      .filter(([k]) => v[k] !== undefined)
      .map(([k, s]) => problem(s, v[k], `${at}.${k}`))
      .find(Boolean);
  }
  if (schema.type === 'array') {
    return Array.isArray(v)
      ? v.map((x, i) => problem(schema.items, x, `${at}[${i}]`)).find(Boolean)
      : `${at} should be a list`;
  }
  if (typeof v !== schema.type) {
    return `${at} should be a ${schema.type}`;
  }
  const allowed = schema.type === 'string' ? schema.enum : undefined;
  return allowed && !allowed.includes(String(v))
    ? `${at} should be one of ${allowed.join(', ')}`
    : undefined;
}

export function formatProblem(
  artifact: string,
  v: unknown,
): string | undefined {
  const schema = schemas[artifact];
  return schema ? problem(schema, v, artifact) : undefined;
}
