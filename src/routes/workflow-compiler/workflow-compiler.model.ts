import { z } from 'zod';
import {
  MAX_NODE_TIMEOUT_MS,
  NODE_CAPABILITY_CODE_MAX_LENGTH,
  NODE_CAPABILITY_CODE_PATTERN,
  NODE_RUNTIME_HANDLER_MAX_LENGTH,
  NODE_RUNTIME_HANDLER_PATTERN,
  NODE_TYPE_MAX_LENGTH,
  NODE_TYPE_PATTERN,
  NodeErrorPolicy,
  CALL_API_TYPE,
  CALL_API_MIN_RUNTIME_VERSION,
  STRICT_SEMANTIC_VERSION_PATTERN,
  SAVE_REPORT_TYPE,
  SAVE_REPORT_MIN_RUNTIME_VERSION,
  SET_VARIABLE_TYPE,
  SET_VARIABLE_MIN_RUNTIME_VERSION,
} from '../node-catalog/node-catalog.constant.ts';
import {
  EDITOR_GRAPH_IDENTIFIER_MAX_LENGTH,
  EDITOR_GRAPH_MAX_EDGES,
  EDITOR_GRAPH_MAX_NODES,
  WORKFLOW_NODE_MAX_ATTEMPTS,
  WORKFLOW_NODE_MAX_RETRY_DELAY_MS,
  WORKFLOW_NODE_MAX_POST_DELAY_MS,
  WorkflowBindingKind,
} from '../../shared/constants/workflow-validation.constant.ts';
import {
  RUNTIME_IR_FORMAT_VERSION,
  WORKFLOW_INPUT_MAX_FIELDS,
  WORKFLOW_INPUT_MAX_STRING_LENGTH,
} from './workflow-compiler.constant.ts';
import {
  WorkflowValidationOutput,
  WorkflowNodeMessages,
  callApiNodePreflight,
  type EditorGraphType,
  type WorkflowValidationOutputType,
} from '../workflow-validation/workflow-validation.model.ts';
import type { NodeDefinitionType } from '../node-catalog/node-definition.model.ts';
import {
  CallApiConfigContract,
  NetworkRequirements,
  deriveNetworkRequirements,
  parseCallApiJson,
} from '../node-catalog/call-api.model.ts';
import { canonicalJson, isRuntimeVersionCompatible } from '../node-catalog/node-catalog.util.ts';
import {
  SaveReportConfigContract,
  saveReportColumns,
  saveReportLiteralBudgetsValid,
  isSaveReportValueValid,
} from '../node-catalog/save-report.model.ts';
import {
  SetVariableConfigContract,
  setVariableInputs,
  isSetVariableValueValid,
} from '../node-catalog/set-variable.model.ts';

const RuntimeIdentifier = z.string().trim().min(1).max(EDITOR_GRAPH_IDENTIFIER_MAX_LENGTH);
const RuntimeFieldName = z.string().regex(/^[a-z][a-zA-Z0-9]{0,99}$/);
const RuntimeVariableName = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,99}$/);

const WorkflowStringField = z
  .object({
    type: z.literal('string'),
    minLength: z.number().int().min(0).max(WORKFLOW_INPUT_MAX_STRING_LENGTH).optional(),
    maxLength: z.number().int().min(0).max(WORKFLOW_INPUT_MAX_STRING_LENGTH).optional(),
  })
  .strict()
  .superRefine(({ minLength, maxLength }, ctx) => {
    if (minLength !== undefined && maxLength !== undefined && minLength > maxLength) {
      ctx.addIssue({ code: 'custom', message: 'minLength must not exceed maxLength' });
    }
  });

const WorkflowIntegerField = z
  .object({
    type: z.literal('integer'),
    minimum: z.number().int().safe().optional(),
    maximum: z.number().int().safe().optional(),
  })
  .strict()
  .superRefine(({ minimum, maximum }, ctx) => {
    if (minimum !== undefined && maximum !== undefined && minimum > maximum) {
      ctx.addIssue({ code: 'custom', message: 'minimum must not exceed maximum' });
    }
  });

const WorkflowNumberField = z
  .object({
    type: z.literal('number'),
    minimum: z.number().finite().optional(),
    maximum: z.number().finite().optional(),
  })
  .strict()
  .superRefine(({ minimum, maximum }, ctx) => {
    if (minimum !== undefined && maximum !== undefined && minimum > maximum) {
      ctx.addIssue({ code: 'custom', message: 'minimum must not exceed maximum' });
    }
  });

const WorkflowInputField = z.discriminatedUnion('type', [
  WorkflowStringField,
  WorkflowIntegerField,
  WorkflowNumberField,
  z.object({ type: z.literal('boolean') }).strict(),
]);

export const WorkflowInputSchema = z
  .object({
    type: z.literal('object'),
    properties: z.record(RuntimeFieldName, WorkflowInputField),
    required: z.array(RuntimeFieldName).max(WORKFLOW_INPUT_MAX_FIELDS),
    additionalProperties: z.literal(false),
  })
  .strict()
  .superRefine(({ properties, required }, ctx) => {
    if (Object.keys(properties).length > WORKFLOW_INPUT_MAX_FIELDS) {
      ctx.addIssue({
        code: 'custom',
        message: 'Too many workflow input fields',
        path: ['properties'],
      });
    }
    const seen = new Set<string>();
    required.forEach((field, index) => {
      if (seen.has(field) || !Object.hasOwn(properties, field)) {
        ctx.addIssue({
          code: 'custom',
          message: 'Invalid required field',
          path: ['required', index],
        });
      }
      seen.add(field);
    });
  });

export const RuntimeInputSource = z.discriminatedUnion('source', [
  z.strictObject({
    source: z.literal(WorkflowBindingKind.LITERAL),
    value: z.union([z.string(), z.number().finite(), z.boolean()]),
  }),
  z.strictObject({
    source: z.literal(WorkflowBindingKind.WORKFLOW_INPUT),
    inputName: RuntimeFieldName,
  }),
  z.strictObject({
    source: z.literal(WorkflowBindingKind.NODE_OUTPUT),
    nodeId: RuntimeIdentifier,
    field: RuntimeFieldName,
  }),
  z.strictObject({
    source: z.literal(WorkflowBindingKind.FLOW_VARIABLE),
    name: RuntimeVariableName,
  }),
  z.strictObject({
    source: z.literal(WorkflowBindingKind.GLOBAL_VARIABLE),
    name: RuntimeVariableName,
  }),
]);

const RuntimeJsonObject = z
  .record(z.string(), z.json())
  .refine((value) => Object.keys(value).length <= WORKFLOW_INPUT_MAX_FIELDS);

export const RuntimeIrNode = parseCallApiJson(
  z
    .object({
      id: RuntimeIdentifier,
      type: z.string().min(1).max(NODE_TYPE_MAX_LENGTH).regex(NODE_TYPE_PATTERN),
      runtimeHandler: z
        .string()
        .min(1)
        .max(NODE_RUNTIME_HANDLER_MAX_LENGTH)
        .regex(NODE_RUNTIME_HANDLER_PATTERN),
      config: RuntimeJsonObject,
      inputs: z
        .record(z.string(), RuntimeInputSource)
        .refine((value) => Object.keys(value).length <= WORKFLOW_INPUT_MAX_FIELDS),
      timeoutMs: z.number().int().min(1).max(MAX_NODE_TIMEOUT_MS),
      postDelayMs: z.number().int().min(0).max(WORKFLOW_NODE_MAX_POST_DELAY_MS).optional(),
      messages: WorkflowNodeMessages.optional(),
      retryPolicy: z
        .object({
          maxAttempts: z.number().int().min(1).max(WORKFLOW_NODE_MAX_ATTEMPTS),
          delayMs: z.number().int().min(0).max(WORKFLOW_NODE_MAX_RETRY_DELAY_MS),
        })
        .strict(),
      errorPolicy: z.enum([NodeErrorPolicy.STOP, NodeErrorPolicy.ERROR_BRANCH]),
    })
    .strict()
    .superRefine((node, ctx) => {
      if (node.type === SET_VARIABLE_TYPE) {
        const config = SetVariableConfigContract.safeParse(node.config);
        if (node.runtimeHandler !== SET_VARIABLE_TYPE || !config.success) {
          ctx.addIssue({
            code: 'custom',
            path: ['config'],
            message: 'Invalid Set Variable Runtime contract',
          });
          return;
        }
        const inputs = setVariableInputs(config.data);
        if (
          Object.keys(node.inputs).length !== inputs.required.length ||
          !inputs.required.every((key) => {
            const input = Object.hasOwn(node.inputs, key) ? node.inputs[key] : undefined;
            return (
              input &&
              (input.source !== WorkflowBindingKind.LITERAL ||
                isSetVariableValueValid(input.value, inputs.properties[key].type))
            );
          })
        )
          ctx.addIssue({
            code: 'custom',
            path: ['inputs'],
            message: 'Set Variable inputs must match its operation and value types',
          });
      }
      if (node.type === SAVE_REPORT_TYPE) {
        const config = SaveReportConfigContract.safeParse(node.config);
        if (node.runtimeHandler !== SAVE_REPORT_TYPE || !config.success) {
          ctx.addIssue({
            code: 'custom',
            path: ['config'],
            message: 'Invalid Save Report Runtime contract',
          });
          return;
        }
        if (
          Object.keys(node.inputs).length !== config.data.fields.length ||
          !config.data.fields.every(({ inputKey, type }) => {
            const input = Object.hasOwn(node.inputs, inputKey) ? node.inputs[inputKey] : undefined;
            return (
              input &&
              (input.source !== WorkflowBindingKind.LITERAL ||
                isSaveReportValueValid(input.value, type))
            );
          })
        )
          ctx.addIssue({
            code: 'custom',
            path: ['inputs'],
            message: 'Save Report inputs must match its typed fields',
          });
        if (!saveReportLiteralBudgetsValid(config.data, node.inputs))
          ctx.addIssue({
            code: 'custom',
            path: ['config', 'fields'],
            message: 'Report exceeds the size limit',
          });
      }
      if (node.type !== CALL_API_TYPE) return;
      if (
        node.runtimeHandler !== CALL_API_TYPE ||
        !CallApiConfigContract.safeParse(node.config).success ||
        node.retryPolicy.maxAttempts !== 1 ||
        node.retryPolicy.delayMs !== 0
      )
        ctx.addIssue({
          code: 'custom',
          path: ['config'],
          message: 'Invalid Call API Runtime contract',
        });
    }),
  callApiNodePreflight,
);

export const RuntimeIrEdge = z
  .object({
    id: RuntimeIdentifier,
    sourceNodeId: RuntimeIdentifier,
    sourcePort: RuntimeIdentifier,
    targetNodeId: RuntimeIdentifier,
  })
  .strict();

export const RuntimeIr = z
  .object({
    formatVersion: z.literal(RUNTIME_IR_FORMAT_VERSION),
    minimumRuntimeVersion: z.string().regex(STRICT_SEMANTIC_VERSION_PATTERN),
    metadata: z.object({ sourceGraphSchemaVersion: z.number().int().positive().safe() }).strict(),
    entryNodeId: RuntimeIdentifier,
    inputSchema: WorkflowInputSchema,
    nodes: z.array(RuntimeIrNode).min(2).max(EDITOR_GRAPH_MAX_NODES),
    edges: z.array(RuntimeIrEdge).min(1).max(EDITOR_GRAPH_MAX_EDGES),
    requiredCapabilities: z.array(
      z.string().min(1).max(NODE_CAPABILITY_CODE_MAX_LENGTH).regex(NODE_CAPABILITY_CODE_PATTERN),
    ),
    networkRequirements: NetworkRequirements.optional(),
  })
  .strict()
  .superRefine((document, ctx) => {
    if (
      document.nodes.some(
        (node) => node.type === SET_VARIABLE_TYPE && Object.hasOwn(node.config, 'operation'),
      ) &&
      !isRuntimeVersionCompatible(document.minimumRuntimeVersion, SET_VARIABLE_MIN_RUNTIME_VERSION)
    )
      ctx.addIssue({
        code: 'custom',
        path: ['minimumRuntimeVersion'],
        message: 'Set Variable operations require Runtime 0.5.0 or later',
      });
    let reportColumns: string | undefined;
    document.nodes.forEach((node, index) => {
      if (node.type !== SAVE_REPORT_TYPE) return;
      const parsed = SaveReportConfigContract.safeParse(node.config);
      if (!parsed.success) return;
      const columns = JSON.stringify(saveReportColumns(parsed.data));
      if (reportColumns !== undefined && reportColumns !== columns)
        ctx.addIssue({
          code: 'custom',
          path: ['nodes', index, 'config', 'fields'],
          message: 'Use the same report columns in every Save Report node',
        });
      reportColumns ??= columns;
    });
    if (
      reportColumns !== undefined &&
      !isRuntimeVersionCompatible(document.minimumRuntimeVersion, SAVE_REPORT_MIN_RUNTIME_VERSION)
    )
      ctx.addIssue({
        code: 'custom',
        path: ['minimumRuntimeVersion'],
        message: 'Save Report requires its supported Runtime version',
      });
    const { requiredCapabilities } = document;
    if (new Set(requiredCapabilities).size !== requiredCapabilities.length) {
      ctx.addIssue({ code: 'custom', message: 'Required capabilities must be unique' });
    }
    const expected = deriveNetworkRequirements(document.nodes, [
      { type: CALL_API_TYPE, runtimeHandler: CALL_API_TYPE, capabilities: [CALL_API_TYPE] },
    ]);
    const hasCall = document.nodes.some((node) => node.type === CALL_API_TYPE);
    if (
      hasCall !== requiredCapabilities.includes(CALL_API_TYPE) ||
      canonicalJson(expected) !== canonicalJson(document.networkRequirements) ||
      (hasCall &&
        !isRuntimeVersionCompatible(document.minimumRuntimeVersion, CALL_API_MIN_RUNTIME_VERSION))
    )
      ctx.addIssue({
        code: 'custom',
        path: ['networkRequirements'],
        message: 'Network requirements must match executable nodes',
      });
  });

export const CompileProjectDraftOutput = z
  .object({
    sourceDraftVersion: z.number().int().positive().safe(),
    success: z.boolean(),
    runtimeIr: RuntimeIr.nullable(),
    validation: WorkflowValidationOutput,
  })
  .strict()
  .superRefine(({ success, runtimeIr, validation }, ctx) => {
    if (success !== (runtimeIr !== null && validation.errors.length === 0)) {
      ctx.addIssue({ code: 'custom', message: 'Compilation result is inconsistent' });
    }
  });

export type WorkflowInputSchemaType = z.infer<typeof WorkflowInputSchema>;
export type RuntimeInputSourceType = z.infer<typeof RuntimeInputSource>;
export type RuntimeIrType = z.infer<typeof RuntimeIr>;
export type CompileProjectDraftOutputType = z.infer<typeof CompileProjectDraftOutput>;

export type ValidatedWorkflow = {
  graph: EditorGraphType;
  inputSchema: WorkflowInputSchemaType;
  definitions: NodeDefinitionType[];
  validation: WorkflowValidationOutputType;
};

export type WorkflowSourceValidationResult =
  | ({ success: true } & ValidatedWorkflow)
  | { success: false; validation: WorkflowValidationOutputType };

export type WorkflowCompileResult =
  | {
      success: true;
      runtimeIr: RuntimeIrType;
      validation: WorkflowValidationOutputType;
    }
  | {
      success: false;
      validation: WorkflowValidationOutputType;
    };
