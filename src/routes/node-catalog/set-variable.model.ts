import { z } from 'zod';
import {
  NODE_FIELD_NAME_MAX_LENGTH,
  NODE_FIELD_NAME_PATTERN,
  SET_VARIABLE_NAME_PATTERN,
  SET_VARIABLE_OPERATIONS,
  SET_VARIABLE_OPERATORS,
  SET_VARIABLE_SCALAR_TYPES,
} from './node-catalog.constant.ts';
import { WORKFLOW_INPUT_MAX_FIELDS } from '../workflow-compiler/workflow-compiler.constant.ts';

const Destination = {
  name: z.string().regex(SET_VARIABLE_NAME_PATTERN),
  scope: z.enum(['FLOW', 'RUN_GROUP']),
};
const InputKey = z.string().max(NODE_FIELD_NAME_MAX_LENGTH).regex(NODE_FIELD_NAME_PATTERN);

export const SetVariableConfigContract = z
  .discriminatedUnion('operation', [
    z.strictObject({ ...Destination, operation: z.literal('ASSIGN').optional() }),
    z.strictObject({
      ...Destination,
      operation: z.literal('CONVERT'),
      targetType: z.enum(SET_VARIABLE_SCALAR_TYPES),
    }),
    z.strictObject({
      ...Destination,
      operation: z.literal('CALCULATE'),
      initialInputKey: InputKey,
      steps: z
        .array(z.strictObject({ operator: z.enum(SET_VARIABLE_OPERATORS), inputKey: InputKey }))
        .min(1)
        .max(WORKFLOW_INPUT_MAX_FIELDS - 1),
    }),
    z.strictObject({
      ...Destination,
      operation: z.literal('BUILD_TEXT'),
      parts: z
        .array(z.strictObject({ inputKey: InputKey }))
        .min(1)
        .max(WORKFLOW_INPUT_MAX_FIELDS),
    }),
  ])
  .superRefine((config, ctx) => {
    const keys = new Set<string>();
    if (config.operation === 'CALCULATE') keys.add(config.initialInputKey);
    const rows =
      config.operation === 'CALCULATE'
        ? config.steps
        : config.operation === 'BUILD_TEXT'
          ? config.parts
          : [];
    rows.forEach(({ inputKey }, index) => {
      if (keys.has(inputKey))
        ctx.addIssue({
          code: 'custom',
          path: [config.operation === 'CALCULATE' ? 'steps' : 'parts', index, 'inputKey'],
          message: 'Each value needs a distinct input key',
        });
      keys.add(inputKey);
    });
  });

export type SetVariableConfig = z.infer<typeof SetVariableConfigContract>;

const KeyField = {
  type: 'string',
  maxLength: NODE_FIELD_NAME_MAX_LENGTH,
  pattern: NODE_FIELD_NAME_PATTERN.source,
};
export const SET_VARIABLE_CONFIG_SCHEMA = {
  type: 'object' as const,
  properties: {
    name: { type: 'string', pattern: SET_VARIABLE_NAME_PATTERN.source },
    scope: { type: 'string', enum: ['FLOW', 'RUN_GROUP'], default: 'FLOW' },
    operation: { type: 'string', enum: [...SET_VARIABLE_OPERATIONS] },
    targetType: { type: 'string', enum: [...SET_VARIABLE_SCALAR_TYPES] },
    initialInputKey: KeyField,
    steps: {
      type: 'array',
      minimumItems: 1,
      maximumItems: WORKFLOW_INPUT_MAX_FIELDS - 1,
      items: {
        type: 'object',
        properties: {
          operator: { type: 'string', enum: [...SET_VARIABLE_OPERATORS] },
          inputKey: KeyField,
        },
        required: ['operator', 'inputKey'],
        additionalProperties: false,
      },
    },
    parts: {
      type: 'array',
      minimumItems: 1,
      maximumItems: WORKFLOW_INPUT_MAX_FIELDS,
      items: {
        type: 'object',
        properties: { inputKey: KeyField },
        required: ['inputKey'],
        additionalProperties: false,
      },
    },
  },
  required: ['name', 'scope'],
  additionalProperties: false as const,
};

export function setVariableInputs(config: SetVariableConfig) {
  const keys =
    config.operation === 'CALCULATE'
      ? [config.initialInputKey, ...config.steps.map(({ inputKey }) => inputKey)]
      : config.operation === 'BUILD_TEXT'
        ? config.parts.map(({ inputKey }) => inputKey)
        : ['value'];
  const type = config.operation === 'CALCULATE' ? ('number' as const) : undefined;
  return {
    type: 'object' as const,
    properties: Object.fromEntries(keys.map((key) => [key, type ? { type } : {}])) as Record<
      string,
      { type?: 'number' }
    >,
    required: keys,
    additionalProperties: false as const,
  };
}

export function setVariableAcceptsType(expected: unknown, actual: unknown): boolean {
  return expected === 'number'
    ? actual === 'number' || actual === 'integer'
    : actual === 'string' || actual === 'number' || actual === 'integer' || actual === 'boolean';
}

export function isSetVariableValueValid(value: unknown, expected: unknown): boolean {
  return (
    setVariableAcceptsType(expected, typeof value) &&
    (typeof value !== 'number' || Number.isFinite(value)) &&
    (typeof value !== 'string' || !/\p{Cs}/u.test(value))
  );
}
