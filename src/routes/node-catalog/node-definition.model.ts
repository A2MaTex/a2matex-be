import { z } from 'zod';
import {
  ANDROID_FIND_ITEM_TYPE,
  ANDROID_FIND_ITEM_MIN_RUNTIME_VERSION,
  MAX_NODE_TIMEOUT_MS,
  NODE_CAPABILITY_CODE_MAX_LENGTH,
  NODE_CAPABILITY_CODE_PATTERN,
  NODE_FIELD_NAME_MAX_LENGTH,
  NODE_FIELD_NAME_PATTERN,
  NODE_NAME_MAX_LENGTH,
  NODE_RUNTIME_HANDLER_MAX_LENGTH,
  NODE_RUNTIME_HANDLER_PATTERN,
  NODE_RUNTIME_VERSION_MAX_LENGTH,
  NODE_TYPE_MAX_LENGTH,
  NODE_TYPE_PATTERN,
  NodeCategory,
  NodeOutputPort,
  STRICT_SEMANTIC_VERSION_PATTERN,
  CALL_API_TYPE,
  CALL_API_MIN_RUNTIME_VERSION,
  CALL_API_BINDING_KEYS_FROM,
  CALL_API_MAX_ARTIFACT_BYTES,
  CALL_API_MAX_RESPONSE_TEXT_BYTES,
  SAVE_REPORT_TYPE,
  SAVE_REPORT_MIN_RUNTIME_VERSION,
  SET_VARIABLE_TYPE,
  SET_VARIABLE_MIN_RUNTIME_VERSION,
  SET_VARIABLE_BINDING_KEYS_FROM,
} from './node-catalog.constant.ts';
import { WorkflowBindingKind } from '../../shared/constants/workflow-validation.constant.ts';
import { canonicalJson, isRuntimeVersionCompatible } from './node-catalog.util.ts';
import { CALL_API_CONFIG_SCHEMA } from './call-api.model.ts';
import { SAVE_REPORT_CONFIG_SCHEMA } from './save-report.model.ts';
import { SET_VARIABLE_CONFIG_SCHEMA } from './set-variable.model.ts';

const NodeFieldSchema = z.record(z.string(), z.json());
const TARGET_BINDING_FIELD_NAME_PATTERN = /^[a-z][a-zA-Z0-9_]*$/;

function objectSchema(fieldNamePattern: RegExp) {
  return z
    .object({
      type: z.literal('object'),
      properties: z.record(z.string(), NodeFieldSchema),
      dynamicInputs: z.record(z.string(), z.json()).optional(),
      required: z.array(z.string().min(1).max(NODE_FIELD_NAME_MAX_LENGTH)),
      additionalProperties: z.literal(false),
    })
    .strict()
    .superRefine(({ properties, required }, ctx) => {
      Object.keys(properties).forEach((field) => {
        if (field.length > NODE_FIELD_NAME_MAX_LENGTH || !fieldNamePattern.test(field)) {
          ctx.addIssue({
            code: 'custom',
            message: `Property '${field}' must use a supported field name`,
            path: ['properties', field],
          });
        }
      });

      const requiredFields = new Set<string>();

      required.forEach((field, index) => {
        if (requiredFields.has(field)) {
          ctx.addIssue({
            code: 'custom',
            message: `Required field '${field}' must be unique`,
            path: ['required', index],
          });
        }
        requiredFields.add(field);

        if (!(field in properties)) {
          ctx.addIssue({
            code: 'custom',
            message: `Required field '${field}' must exist in properties`,
            path: ['required', index],
          });
        }
      });
    });
}

export const NodeObjectSchema = objectSchema(NODE_FIELD_NAME_PATTERN);
export const NodeInputObjectSchema = objectSchema(TARGET_BINDING_FIELD_NAME_PATTERN);

const NodeOutputPortContract = z.enum([
  NodeOutputPort.SUCCESS,
  NodeOutputPort.ERROR,
  NodeOutputPort.DEFAULT,
  NodeOutputPort.TRUE,
  NodeOutputPort.FALSE,
  NodeOutputPort.BODY,
  NodeOutputPort.COMPLETED,
]);

const NodeOutputPortsContract = z
  .object({
    ports: z.array(NodeOutputPortContract),
    dynamicPorts: z
      .object({
        keysFrom: z.literal('config.rules[].id'),
      })
      .strict()
      .optional(),
  })
  .strict()
  .superRefine(({ ports }, ctx) => {
    const portKeys = new Set<string>();
    ports.forEach((port, index) => {
      if (portKeys.has(port)) {
        ctx.addIssue({
          code: 'custom',
          message: `Output port '${port}' must be unique`,
          path: ['ports', index],
        });
      }
      portKeys.add(port);
    });
  });

const TargetMode = z.enum(['ABSOLUTE_PIXELS', 'SCREEN_PERCENT', 'SELECTOR_ID', 'FULL_SCREEN']);

const TargetModeDefinition = z
  .object({
    mode: TargetMode,
    bindingSchema: NodeInputObjectSchema,
  })
  .strict();

const WorkflowBindingKindContract = z.enum([
  WorkflowBindingKind.LITERAL,
  WorkflowBindingKind.WORKFLOW_INPUT,
  WorkflowBindingKind.NODE_OUTPUT,
  WorkflowBindingKind.FLOW_VARIABLE,
  WorkflowBindingKind.GLOBAL_VARIABLE,
]);

export function validateFindItemDefinition(
  definition: {
    type: string;
    inputSchema?: z.infer<typeof NodeInputObjectSchema>;
    editorHints: { bindingKinds?: string[]; targeting?: unknown };
  },
  ctx: z.RefinementCtx,
) {
  if (definition.type !== ANDROID_FIND_ITEM_TYPE) return;
  const inputs = definition.inputSchema;
  const fields = ['containerResourceId', 'keyword'];
  if (
    !inputs ||
    inputs.dynamicInputs !== undefined ||
    Object.keys(inputs.properties).length !== fields.length ||
    inputs.required.length !== fields.length ||
    !fields.every(
      (field) =>
        inputs.required.includes(field) &&
        inputs.properties[field]?.type === 'string' &&
        inputs.properties[field]?.minLength === 1,
    )
  ) {
    ctx.addIssue({
      code: 'custom',
      message: 'Find Item requires static containerResourceId and keyword string inputs',
      path: ['inputSchema'],
    });
  }
  const kinds = definition.editorHints.bindingKinds ?? [];
  if (
    kinds.length !== Object.values(WorkflowBindingKind).length ||
    !Object.values(WorkflowBindingKind).every((kind) => kinds.includes(kind))
  ) {
    ctx.addIssue({
      code: 'custom',
      message: 'Find Item must support its scalar binding kinds',
      path: ['editorHints', 'bindingKinds'],
    });
  }
  if (definition.editorHints.targeting !== undefined) {
    ctx.addIssue({
      code: 'custom',
      message: 'Find Item does not use action targeting modes',
      path: ['editorHints', 'targeting'],
    });
  }
}

export const SetVariableBindingKindsContract = z
  .object({
    [WorkflowBindingKind.LITERAL]: z
      .object({
        fields: z
          .object({
            value: z
              .object({
                types: z.tuple([z.literal('string'), z.literal('number'), z.literal('boolean')]),
              })
              .strict(),
          })
          .strict(),
      })
      .strict(),
    [WorkflowBindingKind.WORKFLOW_INPUT]: z
      .object({ fields: z.tuple([z.literal('inputName')]) })
      .strict(),
    [WorkflowBindingKind.NODE_OUTPUT]: z
      .object({ fields: z.tuple([z.literal('nodeId'), z.literal('field')]) })
      .strict(),
    [WorkflowBindingKind.FLOW_VARIABLE]: z
      .object({ fields: z.tuple([z.literal('name')]) })
      .strict(),
    [WorkflowBindingKind.GLOBAL_VARIABLE]: z
      .object({ fields: z.tuple([z.literal('name')]) })
      .strict(),
  })
  .strict();

export const SwitchDynamicInputsContract = z
  .object({
    ruleOperand: z
      .object({
        bindingKeyFrom: z.literal('config.rules[].id'),
        operandCountFrom: z.literal('config.rules[].operator'),
        bindingKinds: SetVariableBindingKindsContract,
      })
      .strict(),
  })
  .strict();

const SetVariableDynamicInputs = z.strictObject({
  variableOperand: z.strictObject({
    bindingKeysFrom: z
      .array(z.string())
      .refine((keys) => canonicalJson(keys) === canonicalJson(SET_VARIABLE_BINDING_KEYS_FROM)),
    bindingKinds: SetVariableBindingKindsContract,
  }),
});

export function validateSetVariableDefinition(
  definition: {
    type: string;
    configSchema: z.infer<typeof NodeObjectSchema>;
    inputSchema?: z.infer<typeof NodeInputObjectSchema>;
    outputSchema?: z.infer<typeof NodeObjectSchema>;
    outputPorts: z.infer<typeof NodeOutputPortsContract>;
  },
  ctx: z.RefinementCtx,
) {
  if (definition.type !== SET_VARIABLE_TYPE) return;
  const input = definition.inputSchema;
  const kinds = SetVariableBindingKindsContract.safeParse(input?.properties.value?.bindingKinds);
  if (!input || !kinds.success) {
    ctx.addIssue({
      code: 'custom',
      path: ['inputSchema', 'properties', 'value', 'bindingKinds'],
      message: 'Set Variable must publish its scalar value binding kinds',
    });
    return;
  }
  // Frozen assignment-only definitions retain their original contract.
  if (
    !Object.hasOwn(definition.configSchema.properties, 'operation') &&
    input.dynamicInputs === undefined
  )
    return;
  if (canonicalJson(definition.configSchema) !== canonicalJson(SET_VARIABLE_CONFIG_SCHEMA))
    ctx.addIssue({
      code: 'custom',
      path: ['configSchema'],
      message: 'Set Variable requires its operation config metadata',
    });
  const expectedInput = {
    type: 'object',
    properties: { value: { bindingKinds: kinds.data } },
    required: [],
    additionalProperties: false,
  };
  const { dynamicInputs, ...staticInput } = input;
  if (
    canonicalJson(staticInput) !== canonicalJson(expectedInput) ||
    !SetVariableDynamicInputs.safeParse(dynamicInputs).success
  )
    ctx.addIssue({
      code: 'custom',
      path: ['inputSchema'],
      message: 'Set Variable requires its dynamic operand metadata',
    });
  if (
    canonicalJson(definition.outputSchema) !==
    canonicalJson({
      type: 'object',
      properties: {},
      required: [],
      additionalProperties: false,
    })
  )
    ctx.addIssue({
      code: 'custom',
      path: ['outputSchema'],
      message: 'Set Variable has no data outputs',
    });
  if (canonicalJson(definition.outputPorts) !== canonicalJson({ ports: ['success', 'error'] }))
    ctx.addIssue({
      code: 'custom',
      path: ['outputPorts'],
      message: 'Set Variable requires success and error ports',
    });
}

const CallApiDynamicInputs = z.strictObject({
  requestValue: z.strictObject({
    bindingKeysFrom: z
      .array(z.string())
      .refine((keys) => canonicalJson(keys) === canonicalJson(CALL_API_BINDING_KEYS_FROM)),
    bindingKinds: SetVariableBindingKindsContract,
  }),
});

const SaveReportDynamicInputs = z.strictObject({
  reportValue: z.strictObject({
    bindingKeyFrom: z.literal('config.fields[].inputKey'),
    valueTypeFrom: z.literal('config.fields[].type'),
    bindingKinds: SetVariableBindingKindsContract,
  }),
});

export function validateCallApiDefinition(
  definition: {
    type: string;
    configSchema: z.infer<typeof NodeObjectSchema>;
    inputSchema?: z.infer<typeof NodeInputObjectSchema>;
    outputSchema?: z.infer<typeof NodeObjectSchema>;
    outputPorts: z.infer<typeof NodeOutputPortsContract>;
    editorHints: { bindingKinds?: string[]; targeting?: unknown };
  },
  ctx: z.RefinementCtx,
) {
  if (definition.type !== CALL_API_TYPE) return;
  const input = definition.inputSchema;
  const outputs = {
    statusCode: { type: 'integer', minimum: 200, maximum: 599 },
    httpOk: { type: 'boolean' },
    responseText: { type: 'string', maxLength: CALL_API_MAX_RESPONSE_TEXT_BYTES },
    responseTruncated: { type: 'boolean' },
    uploadedBytes: { type: 'integer', minimum: 0, maximum: CALL_API_MAX_ARTIFACT_BYTES },
  };
  const expectedInput = { requestPath: { type: 'string', minLength: 1 } };
  if (
    !input ||
    canonicalJson(input.properties) !== canonicalJson(expectedInput) ||
    canonicalJson(input.required) !== '["requestPath"]' ||
    !CallApiDynamicInputs.safeParse(input.dynamicInputs).success
  )
    ctx.addIssue({
      code: 'custom',
      path: ['inputSchema'],
      message: 'Call API requires its static path and dynamic request-value contract',
    });
  if (
    !definition.outputSchema ||
    canonicalJson(definition.outputSchema.properties) !== canonicalJson(outputs) ||
    canonicalJson(definition.outputSchema.required) !== canonicalJson(Object.keys(outputs))
  )
    ctx.addIssue({
      code: 'custom',
      path: ['outputSchema'],
      message: 'Call API requires its five supported outputs',
    });
  if (canonicalJson(definition.configSchema) !== canonicalJson(CALL_API_CONFIG_SCHEMA))
    ctx.addIssue({
      code: 'custom',
      path: ['configSchema'],
      message: 'Call API requires its supported config metadata',
    });
  if (
    definition.editorHints.targeting ||
    canonicalJson([...(definition.editorHints.bindingKinds ?? [])].sort()) !==
      canonicalJson(Object.values(WorkflowBindingKind).sort())
  )
    ctx.addIssue({
      code: 'custom',
      path: ['editorHints'],
      message: 'Call API requires its scalar binding kinds',
    });
  if (canonicalJson(definition.outputPorts) !== canonicalJson({ ports: ['success', 'error'] }))
    ctx.addIssue({
      code: 'custom',
      path: ['outputPorts'],
      message: 'Call API requires success and error ports',
    });
}

export const NodeTargetingContract = z
  .object({
    modes: z.array(TargetModeDefinition).min(1),
  })
  .strict()
  .superRefine(({ modes }, ctx) => {
    const values = new Set<string>();
    modes.forEach(({ mode }, index) => {
      if (values.has(mode)) {
        ctx.addIssue({
          code: 'custom',
          message: `Targeting mode '${mode}' must be unique`,
          path: ['modes', index, 'mode'],
        });
      }
      values.add(mode);
    });
  });

const NodeEditorHintsContract = z
  .object({
    bindingKinds: z
      .array(WorkflowBindingKindContract)
      .superRefine((bindingKinds, ctx) => {
        if (new Set(bindingKinds).size !== bindingKinds.length) {
          ctx.addIssue({
            code: 'custom',
            message: 'Binding kinds must be unique',
          });
        }
      })
      .optional(),
    targeting: NodeTargetingContract.optional(),
  })
  .strict();

export const NodeDefinitionContract = z
  .object({
    type: z.string().min(1).max(NODE_TYPE_MAX_LENGTH).regex(NODE_TYPE_PATTERN),
    name: z.string().trim().min(1).max(NODE_NAME_MAX_LENGTH),
    description: z.string().trim().min(1),
    category: z.enum([NodeCategory.FLOW, NodeCategory.UTILITY, NodeCategory.ANDROID]),
    runtimeHandler: z
      .string()
      .min(1)
      .max(NODE_RUNTIME_HANDLER_MAX_LENGTH)
      .regex(NODE_RUNTIME_HANDLER_PATTERN),
    minimumRuntimeVersion: z
      .string()
      .min(1)
      .max(NODE_RUNTIME_VERSION_MAX_LENGTH)
      .regex(STRICT_SEMANTIC_VERSION_PATTERN),
    defaultTimeoutMs: z.number().int().positive().max(MAX_NODE_TIMEOUT_MS),
    configSchema: NodeObjectSchema,
    inputSchema: NodeInputObjectSchema,
    outputSchema: NodeObjectSchema,
    outputPorts: NodeOutputPortsContract,
    editorHints: NodeEditorHintsContract,
    capabilities: z.array(
      z.string().min(1).max(NODE_CAPABILITY_CODE_MAX_LENGTH).regex(NODE_CAPABILITY_CODE_PATTERN),
    ),
  })
  .strict()
  .superRefine((definition, ctx) => {
    if (definition.type === SAVE_REPORT_TYPE) {
      const empty = { type: 'object', properties: {}, required: [], additionalProperties: false };
      const { dynamicInputs, ...staticInputs } = definition.inputSchema;
      if (
        canonicalJson(staticInputs) !== canonicalJson(empty) ||
        !SaveReportDynamicInputs.safeParse(dynamicInputs).success
      )
        ctx.addIssue({
          code: 'custom',
          path: ['inputSchema'],
          message: 'Save Report requires typed dynamic inputs',
        });
      if (canonicalJson(definition.configSchema) !== canonicalJson(SAVE_REPORT_CONFIG_SCHEMA))
        ctx.addIssue({
          code: 'custom',
          path: ['configSchema'],
          message: 'Save Report requires its supported config metadata',
        });
      if (canonicalJson(definition.outputSchema) !== canonicalJson(empty))
        ctx.addIssue({
          code: 'custom',
          path: ['outputSchema'],
          message: 'Save Report has no data outputs',
        });
      if (canonicalJson(definition.outputPorts) !== canonicalJson({ ports: ['success', 'error'] }))
        ctx.addIssue({
          code: 'custom',
          path: ['outputPorts'],
          message: 'Save Report requires success and error ports',
        });
      if (
        definition.category !== NodeCategory.UTILITY ||
        definition.runtimeHandler !== SAVE_REPORT_TYPE ||
        !isRuntimeVersionCompatible(
          definition.minimumRuntimeVersion,
          SAVE_REPORT_MIN_RUNTIME_VERSION,
        ) ||
        definition.capabilities.length !== 0
      )
        ctx.addIssue({
          code: 'custom',
          path: ['runtimeHandler'],
          message:
            'Save Report requires Utility category, its handler, version and empty capabilities',
        });
      if (
        definition.editorHints.targeting !== undefined ||
        canonicalJson([...(definition.editorHints.bindingKinds ?? [])].sort()) !==
          canonicalJson(Object.values(WorkflowBindingKind).sort())
      )
        ctx.addIssue({
          code: 'custom',
          path: ['editorHints'],
          message: 'Save Report requires all scalar binding kinds',
        });
    }
    validateCallApiDefinition(definition, ctx);
    if (
      definition.type === CALL_API_TYPE &&
      (definition.runtimeHandler !== CALL_API_TYPE ||
        !isRuntimeVersionCompatible(
          definition.minimumRuntimeVersion,
          CALL_API_MIN_RUNTIME_VERSION,
        ) ||
        canonicalJson(definition.capabilities) !== canonicalJson([CALL_API_TYPE]))
    )
      ctx.addIssue({
        code: 'custom',
        path: ['runtimeHandler'],
        message: 'Call API requires its supported handler, version and external capability',
      });
    if (definition.type === ANDROID_FIND_ITEM_TYPE) {
      validateFindItemDefinition(definition, ctx);
      if (definition.runtimeHandler !== ANDROID_FIND_ITEM_TYPE) {
        ctx.addIssue({
          code: 'custom',
          message: 'Find Item requires its supported handler',
          path: ['runtimeHandler'],
        });
      }
      if (
        !isRuntimeVersionCompatible(
          definition.minimumRuntimeVersion,
          ANDROID_FIND_ITEM_MIN_RUNTIME_VERSION,
        )
      ) {
        ctx.addIssue({
          code: 'custom',
          message: 'Find Item requires its supported Runtime version',
          path: ['minimumRuntimeVersion'],
        });
      }
    }
    validateSetVariableDefinition(definition, ctx);
    if (
      definition.type === SET_VARIABLE_TYPE &&
      Object.hasOwn(definition.configSchema.properties, 'operation') &&
      (definition.category !== NodeCategory.UTILITY ||
        definition.runtimeHandler !== SET_VARIABLE_TYPE ||
        !isRuntimeVersionCompatible(
          definition.minimumRuntimeVersion,
          SET_VARIABLE_MIN_RUNTIME_VERSION,
        ) ||
        definition.capabilities.length !== 0 ||
        canonicalJson(definition.editorHints) !== '{}')
    )
      ctx.addIssue({
        code: 'custom',
        path: ['runtimeHandler'],
        message:
          'Set Variable requires Utility category, its handler, supported version and empty capabilities/hints',
      });

    if (definition.type === 'flow.switch') {
      const valueBindingKinds = SetVariableBindingKindsContract.safeParse(
        definition.inputSchema.properties.value?.bindingKinds,
      );
      const dynamicInputs = SwitchDynamicInputsContract.safeParse(
        definition.inputSchema.dynamicInputs,
      );
      if (!valueBindingKinds.success) {
        ctx.addIssue({
          code: 'custom',
          message: 'Switch must publish its value binding kinds in inputSchema',
          path: ['inputSchema', 'properties', 'value', 'bindingKinds'],
        });
      }
      if (!dynamicInputs.success) {
        ctx.addIssue({
          code: 'custom',
          message: 'Switch must publish its dynamic rule operand inputs',
          path: ['inputSchema', 'dynamicInputs'],
        });
      }
      if (definition.outputPorts.dynamicPorts?.keysFrom !== 'config.rules[].id') {
        ctx.addIssue({
          code: 'custom',
          message: 'Switch must derive dynamic ports from rule IDs',
          path: ['outputPorts', 'dynamicPorts'],
        });
      }
    }

    const capabilities = new Set<string>();
    definition.capabilities.forEach((capability, index) => {
      if (capabilities.has(capability)) {
        ctx.addIssue({
          code: 'custom',
          message: `Capability '${capability}' must be unique`,
          path: ['capabilities', index],
        });
      }
      capabilities.add(capability);
    });
  });

export const NodeDefinitionCatalogContract = z
  .array(NodeDefinitionContract)
  .nonempty()
  .superRefine((definitions, ctx) => {
    const nodeTypes = new Set<string>();
    definitions.forEach((definition, index) => {
      if (nodeTypes.has(definition.type)) {
        ctx.addIssue({
          code: 'custom',
          message: `Node type '${definition.type}' must be unique`,
          path: [index, 'type'],
        });
      }
      nodeTypes.add(definition.type);
    });
  });

export type NodeDefinitionType = z.infer<typeof NodeDefinitionContract>;
