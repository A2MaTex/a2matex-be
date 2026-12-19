import { z } from 'zod';
import {
  NODE_TYPE_MAX_LENGTH,
  NODE_TYPE_PATTERN,
  MAX_NODE_TIMEOUT_MS,
  NodeErrorPolicy,
  CALL_API_TYPE,
  NODE_FIELD_NAME_PATTERN,
} from '../node-catalog/node-catalog.constant.ts';
import {
  NodeDefinitionContract,
  NodeInputObjectSchema,
  NodeObjectSchema,
  validateFindItemDefinition,
  validateCallApiDefinition,
  validateSetVariableDefinition,
} from '../node-catalog/node-definition.model.ts';
import {
  EDITOR_GRAPH_IDENTIFIER_MAX_LENGTH,
  WorkflowValidationDiagnosticCode,
  WorkflowValidationStatus,
  WorkflowBindingKind,
  WORKFLOW_NODE_MAX_ATTEMPTS,
  WORKFLOW_NODE_MAX_RETRY_DELAY_MS,
  WORKFLOW_NODE_MAX_POST_DELAY_MS,
  WORKFLOW_NODE_MESSAGE_MAX_UTF8_BYTES,
} from '../../shared/constants/workflow-validation.constant.ts';
import { callApiConfigWithinEnvelope, parseCallApiJson } from '../node-catalog/call-api.model.ts';

export function callApiNodePreflight(
  value: unknown,
  ctx: z.RefinementCtx,
  prefix: Array<string | number> = [],
) {
  if (
    value === null ||
    typeof value !== 'object' ||
    !('type' in value) ||
    typeof value.type !== 'string' ||
    value.type.trim() !== CALL_API_TYPE
  )
    return value;
  const id = 'id' in value && typeof value.id === 'string' ? value.id.trim() : '';
  const nodeId = id.length > 0 && id.length <= EDITOR_GRAPH_IDENTIFIER_MAX_LENGTH ? id : undefined;
  if (!('config' in value) || !callApiConfigWithinEnvelope(value.config))
    ctx.addIssue({
      code: 'custom',
      path: [...prefix, 'config'],
      params: { callApiConfig: true, nodeId },
      message: 'Request config exceeds its safe JSON envelope',
    });
  if ('bindings' in value && value.bindings !== null && typeof value.bindings === 'object') {
    for (const key of Object.keys(value.bindings))
      if (!NODE_FIELD_NAME_PATTERN.test(key) || key.length > EDITOR_GRAPH_IDENTIFIER_MAX_LENGTH)
        ctx.addIssue({
          code: 'custom',
          path: [...prefix, 'bindings', key],
          params: { callApiBinding: true, nodeId },
          message: 'Choose a declared request-value binding',
        });
  }
  return value;
}

export function callApiGraphPreflight(value: unknown, ctx: z.RefinementCtx) {
  if (value !== null && typeof value === 'object' && 'nodes' in value && Array.isArray(value.nodes))
    value.nodes.forEach((node: unknown, i: number) =>
      callApiNodePreflight(node, ctx, ['nodes', i]),
    );
  return value;
}

// Node IDs are Studio-local identifiers, not database UUIDs, so they only need stable bounded text.
const EditorGraphIdentifier = z.string().trim().min(1).max(EDITOR_GRAPH_IDENTIFIER_MAX_LENGTH);

// z.json() excludes functions, undefined, NaN, and other values that cannot cross JSON transport.
const EditorGraphJsonObject = z.record(z.string(), z.json());
const WorkflowFieldName = z.string().regex(/^[a-z][a-zA-Z0-9]{0,99}$/);
const WorkflowVariableName = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,99}$/);

export const EditorGraphBinding = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal(WorkflowBindingKind.LITERAL),
    value: z.union([z.string(), z.number().finite(), z.boolean()]),
  }),
  z.strictObject({
    kind: z.literal(WorkflowBindingKind.WORKFLOW_INPUT),
    inputName: WorkflowFieldName,
  }),
  z.strictObject({
    kind: z.literal(WorkflowBindingKind.NODE_OUTPUT),
    nodeId: EditorGraphIdentifier,
    field: WorkflowFieldName,
  }),
  z.strictObject({
    kind: z.literal(WorkflowBindingKind.FLOW_VARIABLE),
    name: WorkflowVariableName,
  }),
  z.strictObject({
    kind: z.literal(WorkflowBindingKind.GLOBAL_VARIABLE),
    name: WorkflowVariableName,
  }),
]);

export const EditorGraphRetryPolicy = z
  .object({
    maxAttempts: z.number().int().min(1).max(WORKFLOW_NODE_MAX_ATTEMPTS).optional(),
    delayMs: z.number().int().min(0).max(WORKFLOW_NODE_MAX_RETRY_DELAY_MS).optional(),
  })
  .strict();

// Unicode mode matches lone surrogates without rejecting valid emoji pairs.
// Check before UTF-8 encoding can replace malformed text with U+FFFD.
const WorkflowNodeMessage = z
  .string()
  .refine(
    (value) =>
      !value.includes('\u0000') &&
      !/[\uD800-\uDFFF]/u.test(value) &&
      Buffer.byteLength(value, 'utf8') <= WORKFLOW_NODE_MESSAGE_MAX_UTF8_BYTES,
    { message: 'Message must be valid Unicode without NUL and within the UTF-8 byte limit' },
  );

export const WorkflowNodeMessages = z.strictObject({
  success: WorkflowNodeMessage.optional(),
  failure: WorkflowNodeMessage.optional(),
});

// A node keeps static config separate from bindings. Only explicit Android targeting modes
// validate literal bindings here; other bindings remain opaque.
export const EditorGraphNode = parseCallApiJson(
  z
    .object({
      id: EditorGraphIdentifier,
      type: z.string().trim().min(1).max(NODE_TYPE_MAX_LENGTH).regex(NODE_TYPE_PATTERN),
      config: EditorGraphJsonObject,
      bindings: EditorGraphJsonObject,
      timeoutMs: z.number().int().min(1).max(MAX_NODE_TIMEOUT_MS).optional(),
      postDelayMs: z.number().int().min(0).max(WORKFLOW_NODE_MAX_POST_DELAY_MS).optional(),
      messages: WorkflowNodeMessages.optional(),
      retryPolicy: EditorGraphRetryPolicy.optional(),
      errorPolicy: z.enum([NodeErrorPolicy.STOP, NodeErrorPolicy.ERROR_BRANCH]),
      // Presentation metadata belongs to Studio. Preserve JSON properties without
      // coupling validation/compilation to its canvas fields; IR omits this object.
      editor: EditorGraphJsonObject,
    })
    .strict(),
  callApiNodePreflight,
);

export const EditorGraphEdge = z
  .object({
    id: EditorGraphIdentifier,
    sourceNodeId: EditorGraphIdentifier,
    sourcePort: EditorGraphIdentifier,
    targetNodeId: EditorGraphIdentifier,
  })
  .strict();

export const EditorGraph = z
  .object({
    // Accept any positive integer at transport time. The engine reports an unsupported version as
    // a normal diagnostic, allowing Studio to display it instead of receiving a generic 422.
    schemaVersion: z.number().int().positive().safe(),
    entryNodeId: EditorGraphIdentifier,
    nodes: z.array(EditorGraphNode),
    edges: z.array(EditorGraphEdge),
  })
  .strict();

export const ValidateEditorGraphInput = z
  .object({
    // The HTTP envelope only proves that a JSON object was supplied. The validation engine parses
    // the strict Editor Graph contract so graph-shape problems can be returned as 200 INVALID.
    editorGraph: parseCallApiJson(EditorGraphJsonObject, callApiGraphPreflight),
  })
  .strict();

/**
 * The small part of a Node Definition needed by the validation engine.
 * Include field schemas for typed authoring bindings.
 */
export const WorkflowNodeDefinition = z
  .object({
    type: NodeDefinitionContract.shape.type,
    configSchema: NodeObjectSchema,
    inputSchema: NodeInputObjectSchema.optional(),
    outputSchema: NodeObjectSchema.optional(),
    outputPorts: NodeDefinitionContract.shape.outputPorts,
    editorHints: NodeDefinitionContract.shape.editorHints,
  })
  .strict()
  .superRefine(validateFindItemDefinition)
  .superRefine(validateSetVariableDefinition)
  .superRefine(validateCallApiDefinition);

const WorkflowValidationDiagnosticPathSegment = z.union([
  z.string(),
  z.number().int().nonnegative(),
]);

export const WorkflowValidationDiagnostic = z
  .object({
    code: z.enum(WorkflowValidationDiagnosticCode),
    message: z.string().min(1),
    nodeId: EditorGraphIdentifier.optional(),
    edgeId: EditorGraphIdentifier.optional(),
    path: z.array(WorkflowValidationDiagnosticPathSegment),
  })
  .strict();

export const WorkflowValidationOutput = z
  .object({
    // Invalid user-authored content is represented here, not by throwing an HTTP exception.
    status: z.enum(WorkflowValidationStatus),
    errors: z.array(WorkflowValidationDiagnostic),
    warnings: z.array(WorkflowValidationDiagnostic),
    truncated: z.boolean(),
  })
  .strict();

export type EditorGraphType = z.infer<typeof EditorGraph>;
export type EditorGraphBindingType = z.infer<typeof EditorGraphBinding>;
export type ValidateEditorGraphInputType = z.infer<typeof ValidateEditorGraphInput>;
export type WorkflowNodeDefinitionType = z.infer<typeof WorkflowNodeDefinition>;
export type WorkflowValidationDiagnosticType = z.infer<typeof WorkflowValidationDiagnostic>;
export type WorkflowValidationOutputType = z.infer<typeof WorkflowValidationOutput>;
