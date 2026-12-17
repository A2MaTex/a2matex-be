import { z } from 'zod';
import {
  NODE_FIELD_NAME_MAX_LENGTH,
  NODE_FIELD_NAME_PATTERN,
  SAVE_REPORT_MAX_BYTES,
  SAVE_REPORT_SCALAR_TYPES,
} from './node-catalog.constant.ts';
import { WORKFLOW_INPUT_MAX_FIELDS } from '../workflow-compiler/workflow-compiler.constant.ts';
import { goJsonBytes } from './node-catalog.util.ts';
import { WorkflowBindingKind } from '../../shared/constants/workflow-validation.constant.ts';

const ReportName = z
  .string()
  .refine(
    (name) =>
      name.length > 0 &&
      Array.from(name).length <= NODE_FIELD_NAME_MAX_LENGTH &&
      name === name.trim() &&
      !/[\p{Cc}\p{Cs}]/u.test(name),
    'Enter a report name without edge whitespace or control characters',
  );

export const SaveReportConfigContract = z
  .strictObject({
    fields: z
      .array(
        z.strictObject({
          name: ReportName,
          type: z.enum(SAVE_REPORT_SCALAR_TYPES),
          inputKey: z.string().max(NODE_FIELD_NAME_MAX_LENGTH).regex(NODE_FIELD_NAME_PATTERN),
        }),
      )
      .min(1)
      .max(WORKFLOW_INPUT_MAX_FIELDS),
  })
  .superRefine(({ fields }, ctx) => {
    const names = new Set<string>();
    const keys = new Set<string>();
    fields.forEach((field, index) => {
      if (names.has(field.name))
        ctx.addIssue({
          code: 'custom',
          path: ['fields', index, 'name'],
          message: 'Each report field needs a unique name',
        });
      if (keys.has(field.inputKey))
        ctx.addIssue({
          code: 'custom',
          path: ['fields', index, 'inputKey'],
          message: 'Each report field needs a distinct input key',
        });
      names.add(field.name);
      keys.add(field.inputKey);
    });
  });

export type SaveReportConfig = z.infer<typeof SaveReportConfigContract>;

export const SAVE_REPORT_CONFIG_SCHEMA = {
  type: 'object' as const,
  properties: {
    fields: {
      type: 'array',
      minimumItems: 1,
      maximumItems: WORKFLOW_INPUT_MAX_FIELDS,
      items: {
        type: 'object',
        properties: {
          name: { type: 'string', minLength: 1, maxLength: NODE_FIELD_NAME_MAX_LENGTH },
          type: { type: 'string', enum: [...SAVE_REPORT_SCALAR_TYPES] },
          inputKey: {
            type: 'string',
            maxLength: NODE_FIELD_NAME_MAX_LENGTH,
            pattern: NODE_FIELD_NAME_PATTERN.source,
          },
        },
        required: ['name', 'type', 'inputKey'],
        additionalProperties: false,
      },
    },
  },
  required: ['fields'],
  additionalProperties: false as const,
};

export function saveReportInputs(config: SaveReportConfig) {
  return {
    type: 'object' as const,
    properties: Object.fromEntries(config.fields.map(({ inputKey, type }) => [inputKey, { type }])),
    required: config.fields.map(({ inputKey }) => inputKey),
    additionalProperties: false as const,
  };
}

export function saveReportColumns(config: SaveReportConfig) {
  return config.fields.map(({ name, type }) => ({ name, type }));
}

export function saveReportAcceptsType(expected: unknown, actual: unknown): boolean {
  return expected === actual || (expected === 'number' && actual === 'integer');
}

export function isSaveReportValueValid(value: unknown, type: unknown): boolean {
  if (typeof value !== type) return false;
  if (typeof value === 'string') return !/\p{Cs}/u.test(value);
  if (typeof value === 'number')
    return Number.isFinite(value) && (!Number.isInteger(value) || Number.isSafeInteger(value));
  return typeof value === 'boolean';
}

/** Unknown inputs contribute only their smallest possible encoded scalar. */
export function saveReportLiteralBudgetsValid(
  config: SaveReportConfig,
  bindings: Record<string, unknown>,
): boolean {
  const values = Object.fromEntries(
    config.fields.map(({ name, inputKey, type }) => {
      const binding = bindings[inputKey];
      if (binding !== null && typeof binding === 'object' && !Array.isArray(binding)) {
        const ref = binding as Record<string, unknown>;
        if (
          (ref.kind === WorkflowBindingKind.LITERAL ||
            ref.source === WorkflowBindingKind.LITERAL) &&
          isSaveReportValueValid(ref.value, type)
        )
          return [name, ref.value];
      }
      return [name, type === 'string' ? '' : type === 'number' ? 0 : true];
    }),
  );
  return goJsonBytes(values) <= SAVE_REPORT_MAX_BYTES;
}
