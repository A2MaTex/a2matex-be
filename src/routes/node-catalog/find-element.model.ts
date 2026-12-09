import { z } from 'zod';
import type { NodeInputObjectSchema } from './node-definition.model.ts';
import {
  FindElementBooleanAttribute,
  FindElementDirection,
  FindElementMatchPolicy,
  FindElementOperator,
  FindElementRelation,
  FindElementStringAttribute,
  FindElementTargetKind,
  MAX_SWIPE_DURATION_MS,
  NODE_FIELD_NAME_MAX_LENGTH,
} from './node-catalog.constant.ts';

const booleanAttributes = new Set<string>(Object.values(FindElementBooleanAttribute));
const textAttributes = new Set<string>([
  FindElementStringAttribute.TEXT,
  FindElementStringAttribute.CONTENT_DESCRIPTION,
]);
const Predicate = z.strictObject({
  attribute: z.enum({ ...FindElementStringAttribute, ...FindElementBooleanAttribute }),
  operator: z.enum(FindElementOperator),
  inputKey: z
    .string()
    .max(NODE_FIELD_NAME_MAX_LENGTH)
    .regex(/^[a-z][a-zA-Z0-9_]*$/),
});
const Query = z.strictObject({
  steps: z
    .array(
      z.strictObject({
        relation: z.enum(FindElementRelation),
        predicates: z.array(Predicate).min(1),
      }),
    )
    .min(1),
});
const percent = z.number().int().min(0).max(100);
const ConfigShape = z.strictObject({
  container: Query,
  item: Query,
  conditions: z.array(Query).min(1),
  target: z.strictObject({ kind: z.enum(FindElementTargetKind), query: Query.optional() }),
  matchPolicy: z.enum(FindElementMatchPolicy),
  search: z.strictObject({
    direction: z.enum(FindElementDirection),
    maxScrolls: z.number().int().min(0),
    searchTimeoutMs: z.number().int().positive(),
    distancePercent: z.number().int().min(1).max(100),
    durationMs: z.number().int().min(1).max(MAX_SWIPE_DURATION_MS),
    settleMs: z.number().int().min(0),
    gestureArea: z
      .strictObject({
        startXPercent: percent,
        startYPercent: percent,
        endXPercent: percent,
        endYPercent: percent,
      })
      .optional(),
  }),
});
export type FindElementConfigType = z.infer<typeof ConfigShape>;
type PredicateType = z.infer<typeof Predicate>;
type Path = Array<string | number>;

function queries(
  config: FindElementConfigType,
): Array<{ query: z.infer<typeof Query>; path: Path; allowSelf: boolean }> {
  return [
    { query: config.container, path: ['container'], allowSelf: false },
    { query: config.item, path: ['item'], allowSelf: false },
    ...config.conditions.map((query, index) => ({
      query,
      path: ['conditions', index],
      allowSelf: true,
    })),
    ...(config.target.query
      ? [{ query: config.target.query, path: ['target', 'query'], allowSelf: false }]
      : []),
  ];
}

export const FindElementConfigContract = ConfigShape.superRefine((config, ctx) => {
  const issue = (path: Path) =>
    ctx.addIssue({ code: 'custom', message: 'Invalid selector configuration', path });
  if (config.target.kind === FindElementTargetKind.SELF && config.target.query !== undefined)
    issue(['target', 'query']);
  if (config.target.kind === FindElementTargetKind.QUERY && config.target.query === undefined)
    issue(['target', 'query']);
  const keys = new Set<string>();
  for (const { query, path, allowSelf } of queries(config)) {
    query.steps.forEach((step, stepIndex) => {
      const stepPath = [...path, 'steps', stepIndex];
      if (step.relation === FindElementRelation.SELF && (!allowSelf || stepIndex !== 0))
        issue([...stepPath, 'relation']);
      step.predicates.forEach((predicate, index) => {
        const predicatePath = [...stepPath, 'predicates', index];
        if (
          !textAttributes.has(predicate.attribute) &&
          predicate.operator !== FindElementOperator.EQ
        )
          issue([...predicatePath, 'operator']);
        if (keys.has(predicate.inputKey)) issue([...predicatePath, 'inputKey']);
        keys.add(predicate.inputKey);
      });
    });
  }
  const area = config.search.gestureArea;
  if (area) {
    if (area.startXPercent >= area.endXPercent) issue(['search', 'gestureArea', 'endXPercent']);
    if (area.startYPercent >= area.endYPercent) issue(['search', 'gestureArea', 'endYPercent']);
  }
});

function operandSchema(
  predicate: PredicateType,
): z.infer<typeof NodeInputObjectSchema>['properties'][string] {
  if (booleanAttributes.has(predicate.attribute)) return { type: 'boolean' };
  return {
    type: 'string',
    minLength: predicate.operator === FindElementOperator.EQ ? 0 : 1,
    ...(predicate.attribute === FindElementStringAttribute.RESOURCE_ID
      ? { pattern: '^(?:$|[^\\s:]+:id/[^\\s/]+)$' }
      : {}),
  };
}

export function findElementInputs(
  config: FindElementConfigType,
): z.infer<typeof NodeInputObjectSchema> {
  const fields = queries(config).flatMap(({ query }) =>
    query.steps.flatMap(({ predicates }) => predicates),
  );
  return {
    type: 'object',
    properties: Object.fromEntries(
      fields.map((predicate) => [predicate.inputKey, operandSchema(predicate)]),
    ),
    required: fields.map(({ inputKey }) => inputKey),
    additionalProperties: false,
  };
}

export function isFindElementOperandValid(value: string | number | boolean): boolean {
  return typeof value !== 'string' || !/[\uD800-\uDFFF]/u.test(value);
}
