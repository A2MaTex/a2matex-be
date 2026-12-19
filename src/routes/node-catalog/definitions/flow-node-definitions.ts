import {
  DEFAULT_FLOW_NODE_TIMEOUT_MS,
  MAX_DELAY_DURATION_MS,
  MAX_SWITCH_RULES,
  NodeCategory,
  NodeOutputPort,
  SwitchOperator,
  CALL_API_TYPE,
  CALL_API_MIN_RUNTIME_VERSION,
  CALL_API_BINDING_KEYS_FROM,
  DEFAULT_CALL_API_TIMEOUT_MS,
  CALL_API_MAX_ARTIFACT_BYTES,
  CALL_API_MAX_RESPONSE_TEXT_BYTES,
  SAVE_REPORT_TYPE,
  SAVE_REPORT_MIN_RUNTIME_VERSION,
  SET_VARIABLE_TYPE,
  SET_VARIABLE_MIN_RUNTIME_VERSION,
  SET_VARIABLE_BINDING_KEYS_FROM,
} from '../node-catalog.constant.ts';
import type { NodeDefinitionType } from '../node-definition.model.ts';
import { WorkflowBindingKind } from '../../../shared/constants/workflow-validation.constant.ts';
import { CALL_API_CONFIG_SCHEMA } from '../call-api.model.ts';
import { SAVE_REPORT_CONFIG_SCHEMA } from '../save-report.model.ts';
import { SET_VARIABLE_CONFIG_SCHEMA } from '../set-variable.model.ts';

const EMPTY_OBJECT_SCHEMA: NodeDefinitionType['configSchema'] = {
  type: 'object',
  properties: {},
  required: [],
  additionalProperties: false,
};

const SUCCESS_PORT: NodeDefinitionType['outputPorts']['ports'][number] = NodeOutputPort.SUCCESS;
const ERROR_PORT: NodeDefinitionType['outputPorts']['ports'][number] = NodeOutputPort.ERROR;
const DEFAULT_PORT: NodeDefinitionType['outputPorts']['ports'][number] = NodeOutputPort.DEFAULT;
const ALL_BINDING_KINDS: NodeDefinitionType['editorHints']['bindingKinds'] =
  Object.values(WorkflowBindingKind);
const ALL_BINDING_DEFINITIONS = {
  [WorkflowBindingKind.LITERAL]: {
    fields: {
      value: { types: ['string', 'number', 'boolean'] },
    },
  },
  [WorkflowBindingKind.WORKFLOW_INPUT]: { fields: ['inputName'] },
  [WorkflowBindingKind.NODE_OUTPUT]: { fields: ['nodeId', 'field'] },
  [WorkflowBindingKind.FLOW_VARIABLE]: { fields: ['name'] },
  [WorkflowBindingKind.GLOBAL_VARIABLE]: { fields: ['name'] },
};

const SWITCH_OPERATOR_OPTIONS = [
  { value: SwitchOperator.EQ, supportedTypes: ['string', 'number', 'boolean'], operandCount: 1 },
  { value: SwitchOperator.NE, supportedTypes: ['string', 'number', 'boolean'], operandCount: 1 },
  { value: SwitchOperator.LT, supportedTypes: ['number'], operandCount: 1 },
  { value: SwitchOperator.LTE, supportedTypes: ['number'], operandCount: 1 },
  { value: SwitchOperator.GT, supportedTypes: ['number'], operandCount: 1 },
  { value: SwitchOperator.GTE, supportedTypes: ['number'], operandCount: 1 },
  { value: SwitchOperator.CONTAINS, supportedTypes: ['string'], operandCount: 1 },
  { value: SwitchOperator.NOT_CONTAINS, supportedTypes: ['string'], operandCount: 1 },
  { value: SwitchOperator.STARTS_WITH, supportedTypes: ['string'], operandCount: 1 },
  { value: SwitchOperator.ENDS_WITH, supportedTypes: ['string'], operandCount: 1 },
  { value: SwitchOperator.IS_EMPTY, supportedTypes: ['string'], operandCount: 0 },
  { value: SwitchOperator.IS_NOT_EMPTY, supportedTypes: ['string'], operandCount: 0 },
  { value: SwitchOperator.IS_TRUE, supportedTypes: ['boolean'], operandCount: 0 },
  { value: SwitchOperator.IS_FALSE, supportedTypes: ['boolean'], operandCount: 0 },
];

export const FLOW_NODE_DEFINITIONS: NodeDefinitionType[] = [
  {
    type: 'flow.start',
    name: 'Start',
    description: 'Start workflow execution.',
    category: NodeCategory.FLOW,
    runtimeHandler: 'flow.start',
    minimumRuntimeVersion: '0.1.0',
    defaultTimeoutMs: DEFAULT_FLOW_NODE_TIMEOUT_MS,
    configSchema: EMPTY_OBJECT_SCHEMA,
    inputSchema: EMPTY_OBJECT_SCHEMA,
    outputSchema: EMPTY_OBJECT_SCHEMA,
    outputPorts: {
      ports: [SUCCESS_PORT],
    },
    editorHints: {},
    capabilities: [],
  },
  {
    type: 'flow.end',
    name: 'End',
    description: 'End workflow execution successfully.',
    category: NodeCategory.FLOW,
    runtimeHandler: 'flow.end',
    minimumRuntimeVersion: '0.1.0',
    defaultTimeoutMs: DEFAULT_FLOW_NODE_TIMEOUT_MS,
    configSchema: EMPTY_OBJECT_SCHEMA,
    inputSchema: EMPTY_OBJECT_SCHEMA,
    outputSchema: EMPTY_OBJECT_SCHEMA,
    outputPorts: {
      ports: [],
    },
    editorHints: {},
    capabilities: [],
  },
  {
    type: 'flow.delay',
    name: 'Delay',
    description: 'Wait for a bounded duration before continuing.',
    category: NodeCategory.FLOW,
    runtimeHandler: 'flow.delay',
    minimumRuntimeVersion: '0.1.0',
    defaultTimeoutMs: MAX_DELAY_DURATION_MS,
    configSchema: EMPTY_OBJECT_SCHEMA,
    inputSchema: {
      type: 'object',
      properties: {
        durationMs: {
          type: 'integer',
          minimum: 0,
          maximum: MAX_DELAY_DURATION_MS,
        },
      },
      required: ['durationMs'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        durationMs: {
          type: 'integer',
          minimum: 0,
        },
      },
      required: ['durationMs'],
      additionalProperties: false,
    },
    outputPorts: {
      ports: [SUCCESS_PORT, ERROR_PORT],
    },
    editorHints: { bindingKinds: ALL_BINDING_KINDS },
    capabilities: [],
  },
  {
    type: 'flow.switch',
    name: 'Switch',
    description: 'Route to the first matching rule or the default branch.',
    category: NodeCategory.FLOW,
    runtimeHandler: 'flow.switch',
    minimumRuntimeVersion: '0.1.0',
    defaultTimeoutMs: DEFAULT_FLOW_NODE_TIMEOUT_MS,
    configSchema: {
      ...EMPTY_OBJECT_SCHEMA,
      properties: {
        rules: {
          type: 'array',
          minimumItems: 1,
          maximumItems: MAX_SWITCH_RULES,
          items: {
            type: 'object',
            properties: {
              id: { type: 'string', format: 'uuid', readOnly: true },
              operator: { type: 'string', options: SWITCH_OPERATOR_OPTIONS },
            },
            required: ['id', 'operator'],
            additionalProperties: false,
          },
        },
      },
      required: ['rules'],
    },
    inputSchema: {
      ...EMPTY_OBJECT_SCHEMA,
      properties: {
        value: { bindingKinds: ALL_BINDING_DEFINITIONS },
      },
      dynamicInputs: {
        ruleOperand: {
          bindingKeyFrom: 'config.rules[].id',
          operandCountFrom: 'config.rules[].operator',
          bindingKinds: ALL_BINDING_DEFINITIONS,
        },
      },
      required: ['value'],
    },
    outputSchema: EMPTY_OBJECT_SCHEMA,
    outputPorts: {
      ports: [DEFAULT_PORT, ERROR_PORT],
      dynamicPorts: { keysFrom: 'config.rules[].id' },
    },
    editorHints: {},
    capabilities: [],
  },
  {
    type: SET_VARIABLE_TYPE,
    name: 'Set Variable',
    description:
      'Assign, convert, calculate or build text in a device execution or run-group variable.',
    category: NodeCategory.UTILITY,
    runtimeHandler: SET_VARIABLE_TYPE,
    minimumRuntimeVersion: SET_VARIABLE_MIN_RUNTIME_VERSION,
    defaultTimeoutMs: DEFAULT_FLOW_NODE_TIMEOUT_MS,
    configSchema: SET_VARIABLE_CONFIG_SCHEMA,
    inputSchema: {
      ...EMPTY_OBJECT_SCHEMA,
      properties: {
        value: {
          bindingKinds: ALL_BINDING_DEFINITIONS,
        },
      },
      dynamicInputs: {
        variableOperand: {
          bindingKeysFrom: [...SET_VARIABLE_BINDING_KEYS_FROM],
          bindingKinds: ALL_BINDING_DEFINITIONS,
        },
      },
      required: [],
    },
    outputSchema: EMPTY_OBJECT_SCHEMA,
    outputPorts: { ports: [SUCCESS_PORT, ERROR_PORT] },
    editorHints: {},
    capabilities: [],
  },
  {
    type: SAVE_REPORT_TYPE,
    name: 'Save Report',
    description: 'Save selected results for this device execution.',
    category: NodeCategory.UTILITY,
    runtimeHandler: SAVE_REPORT_TYPE,
    minimumRuntimeVersion: SAVE_REPORT_MIN_RUNTIME_VERSION,
    defaultTimeoutMs: DEFAULT_FLOW_NODE_TIMEOUT_MS,
    configSchema: SAVE_REPORT_CONFIG_SCHEMA,
    inputSchema: {
      ...EMPTY_OBJECT_SCHEMA,
      dynamicInputs: {
        reportValue: {
          bindingKeyFrom: 'config.fields[].inputKey',
          valueTypeFrom: 'config.fields[].type',
          bindingKinds: ALL_BINDING_DEFINITIONS,
        },
      },
    },
    outputSchema: EMPTY_OBJECT_SCHEMA,
    outputPorts: { ports: [SUCCESS_PORT, ERROR_PORT] },
    editorHints: { bindingKinds: ALL_BINDING_KINDS },
    capabilities: [],
  },
  {
    type: CALL_API_TYPE,
    name: 'Call API',
    category: NodeCategory.UTILITY,
    description:
      'Send an external HTTPS request using workflow values or managed screenshot artifacts.',
    runtimeHandler: CALL_API_TYPE,
    minimumRuntimeVersion: CALL_API_MIN_RUNTIME_VERSION,
    defaultTimeoutMs: DEFAULT_CALL_API_TIMEOUT_MS,
    configSchema: CALL_API_CONFIG_SCHEMA,
    inputSchema: {
      ...EMPTY_OBJECT_SCHEMA,
      properties: { requestPath: { type: 'string', minLength: 1 } },
      required: ['requestPath'],
      dynamicInputs: {
        requestValue: {
          bindingKeysFrom: [...CALL_API_BINDING_KEYS_FROM],
          bindingKinds: ALL_BINDING_DEFINITIONS,
        },
      },
    },
    outputSchema: {
      ...EMPTY_OBJECT_SCHEMA,
      properties: {
        statusCode: { type: 'integer', minimum: 200, maximum: 599 },
        httpOk: { type: 'boolean' },
        responseText: { type: 'string', maxLength: CALL_API_MAX_RESPONSE_TEXT_BYTES },
        responseTruncated: { type: 'boolean' },
        uploadedBytes: { type: 'integer', minimum: 0, maximum: CALL_API_MAX_ARTIFACT_BYTES },
      },
      required: ['statusCode', 'httpOk', 'responseText', 'responseTruncated', 'uploadedBytes'],
    },
    outputPorts: { ports: [SUCCESS_PORT, ERROR_PORT] },
    editorHints: { bindingKinds: ALL_BINDING_KINDS },
    capabilities: [CALL_API_TYPE],
  },
];
