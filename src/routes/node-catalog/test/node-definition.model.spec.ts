import { z } from 'zod';
import {
  SetVariableConfigContract,
  setVariableInputs,
  isSetVariableValueValid,
  setVariableAcceptsType,
} from '../set-variable.model.ts';
import {
  SaveReportConfigContract,
  isSaveReportValueValid,
  saveReportInputs,
  saveReportLiteralBudgetsValid,
} from '../save-report.model.ts';
import { SAVE_REPORT_TYPE, SAVE_REPORT_MAX_BYTES } from '../node-catalog.constant.ts';
import { goJsonBytes } from '../node-catalog.util.ts';
import { FindItemConfigContract } from '../find-item.model.ts';
import { WorkflowNodeDefinition } from '../../workflow-validation/workflow-validation.model.ts';
import { readFileSync } from 'node:fs';
import { BASIC_NODE_DEFINITIONS } from '../definitions/basic-node-definitions.ts';
import {
  AndroidKeyCode,
  ANDROID_KEY_EVENT_MIN_RUNTIME_VERSION,
  DEFAULT_ANDROID_NODE_TIMEOUT_MS,
  DEFAULT_ANDROID_CHECK_ELEMENT_TIMEOUT_MS,
  MAX_ANDROID_ELEMENT_WAIT_MS,
  ANDROID_ELEMENT_QUERY_MIN_RUNTIME_VERSION,
  DEFAULT_FIND_ITEM_MATCH,
  DEFAULT_FIND_ITEM_SEARCH,
} from '../node-catalog.constant.ts';
import {
  NodeDefinitionCatalogContract,
  NodeDefinitionContract,
  NodeInputObjectSchema,
  NodeObjectSchema,
} from '../node-definition.model.ts';
import {
  CallApiConfigContract,
  callApiConfigWithinEnvelope,
  callApiInputs,
  callApiLiteralBudgetsValid,
  callApiResponseOutputs,
  isCallApiOrigin,
  isCallApiValueValid,
  resolveCallApiPointer,
} from '../call-api.model.ts';
import {
  CALL_API_TYPE,
  CALL_API_MAX_CONFIG_BYTES,
  CALL_API_MAX_JSON_DEPTH,
  CALL_API_MAX_URL_BYTES,
  CALL_API_MAX_TEXT_BODY_BYTES,
} from '../node-catalog.constant.ts';
import { CAPABILITY_DEFINITIONS } from '../definitions/capability-definitions.ts';
import { EditorGraph } from '../../workflow-validation/workflow-validation.model.ts';
import {
  SaveProjectDraftInput,
  ProjectDraftOutput,
  GetProjectDraftOutput,
} from '../../project-draft/project-draft.model.ts';
import {
  RuntimeIrNode,
  CompileProjectDraftOutput,
} from '../../workflow-compiler/workflow-compiler.model.ts';
const readFixture = (name: string) =>
  JSON.parse(
    readFileSync(
      new URL(`../../../../test/fixtures/node-catalog/${name}`, import.meta.url),
      'utf8',
    ),
  );

describe('NodeDefinitionContract', () => {
  it('validates operation shapes, stable keys and the existing operand budget', () => {
    const base = { name: 'count', scope: 'RUN_GROUP' };
    expect(SetVariableConfigContract.parse(base)).toEqual(base);
    const calc = {
      ...base,
      operation: 'CALCULATE',
      initialInputKey: 'initial',
      steps: [{ operator: 'ADD', inputKey: 'operand1' }],
    };
    expect(setVariableInputs(SetVariableConfigContract.parse(calc))).toMatchObject({
      required: ['initial', 'operand1'],
      properties: { initial: { type: 'number' }, operand1: { type: 'number' } },
    });
    for (const config of [
      { ...base, operation: 'CONVERT', targetType: 'object' },
      { ...base, operation: 'ASSIGN', parts: [] },
      { ...calc, steps: [] },
      { ...calc, steps: [{ operator: 'ADD', inputKey: 'initial' }] },
      { ...calc, steps: [{ operator: 'SCRIPT', inputKey: 'operand1' }] },
      { ...calc, steps: [{ operator: 'ADD', inputKey: 'operand1', extra: true }] },
      { ...base, operation: 'BUILD_TEXT', parts: [{ inputKey: 'a' }, { inputKey: 'a' }] },
    ])
      expect(SetVariableConfigContract.safeParse(config).success).toBe(false);
    for (const [operation, count] of [
      ['CALCULATE', 99],
      ['BUILD_TEXT', 100],
    ] as const) {
      const config =
        operation === 'CALCULATE'
          ? {
              ...calc,
              steps: Array.from({ length: count }, (_, i) => ({
                operator: 'ADD',
                inputKey: `operand${i}`,
              })),
            }
          : {
              ...base,
              operation,
              parts: Array.from({ length: count }, (_, i) => ({ inputKey: `part${i}` })),
            };
      expect(SetVariableConfigContract.safeParse(config).success).toBe(true);
      const overflow = structuredClone(config);
      if ('steps' in overflow) overflow.steps.push({ operator: 'ADD', inputKey: 'overflow' });
      else overflow.parts.push({ inputKey: 'overflow' });
      expect(SetVariableConfigContract.safeParse(overflow).success).toBe(false);
    }
    expect(setVariableAcceptsType('number', 'integer')).toBe(true);
    for (const value of ['12', false, null, {}, [], Infinity, NaN])
      expect(isSetVariableValueValid(value, 'number')).toBe(false);
    for (const value of ['Tiếng Việt 😀', '', false, 0, 1e20])
      expect(isSetVariableValueValid(value, undefined)).toBe(true);
    expect(isSetVariableValueValid('\ud800', undefined)).toBe(false);
  });

  it('checks Set Variable metadata in full definitions and validation projections', () => {
    const definition = BASIC_NODE_DEFINITIONS.find(({ type }) => type === 'flow.set_variable')!;
    expect(NodeDefinitionContract.safeParse(definition).success).toBe(true);
    const project = ({
      type,
      configSchema,
      inputSchema,
      outputSchema,
      outputPorts,
      editorHints,
    }: typeof definition) => ({
      type,
      configSchema,
      inputSchema,
      outputSchema,
      outputPorts,
      editorHints,
    });
    const mutations = [
      { inputSchema: { ...definition.inputSchema, required: ['value'] } },
      { inputSchema: { ...definition.inputSchema, dynamicInputs: {} } },
      { configSchema: { ...definition.configSchema, required: ['name'] } },
      { outputPorts: { ports: ['success'] } },
    ];
    for (const mutation of mutations) {
      const invalid = { ...structuredClone(definition), ...mutation } as typeof definition;
      expect(NodeDefinitionContract.safeParse(invalid).success).toBe(false);
      expect(WorkflowNodeDefinition.safeParse(project(invalid)).success).toBe(false);
    }
    expect(
      NodeDefinitionContract.safeParse({ ...definition, minimumRuntimeVersion: '0.4.0' }).success,
    ).toBe(false);
  });

  it('accepts the representative valid JSON fixture', () => {
    expect(NodeDefinitionContract.safeParse(readFixture('valid-flow-start.json')).success).toBe(
      true,
    );
  });

  it('rejects the representative invalid JSON fixture', () => {
    const result = NodeDefinitionContract.safeParse(
      readFixture('invalid-missing-runtime-version.json'),
    );

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(
        result.error.issues.some(({ path }) => path.join('.') === 'minimumRuntimeVersion'),
      ).toBe(true);
    }
  });

  it('validates all 19 predefined authoring nodes', () => {
    const result = NodeDefinitionCatalogContract.parse(BASIC_NODE_DEFINITIONS);

    expect(result).toHaveLength(19);
    expect(new Set(result.map(({ type }) => type)).size).toBe(19);
    expect(
      result
        .filter(({ type }) => ['flow.set_variable', 'flow.save_report'].includes(type))
        .map(({ category }) => category),
    ).toEqual(['UTILITY', 'UTILITY']);
    expect(result.some(({ type }) => ['flow.wait_variable', 'utility.log'].includes(type))).toBe(
      false,
    );
  });

  it('publishes the exact Read Text and combined Check Element contracts', () => {
    const read = BASIC_NODE_DEFINITIONS.find(({ type }) => type === 'android.read_text')!;
    const check = BASIC_NODE_DEFINITIONS.find(({ type }) => type === 'android.check_element')!;
    for (const definition of [read, check]) {
      expect(definition).toMatchObject({
        runtimeHandler: definition.type,
        minimumRuntimeVersion: ANDROID_ELEMENT_QUERY_MIN_RUNTIME_VERSION,
        configSchema: { type: 'object', properties: {}, required: [], additionalProperties: false },
        outputPorts: { ports: ['success', 'error'] },
        editorHints: {
          bindingKinds: [
            'LITERAL',
            'WORKFLOW_INPUT',
            'NODE_OUTPUT',
            'FLOW_VARIABLE',
            'GLOBAL_VARIABLE',
          ],
        },
        capabilities: ['android.device.control'],
      });
      expect(definition.inputSchema.required).toEqual(['selector_id']);
      expect(definition.inputSchema.properties.selector_id).toEqual({
        type: 'string',
        minLength: 1,
      });
      expect(definition.editorHints).not.toHaveProperty('targeting');
    }
    expect(read.defaultTimeoutMs).toBe(DEFAULT_ANDROID_NODE_TIMEOUT_MS);
    expect(check.defaultTimeoutMs).toBe(DEFAULT_ANDROID_CHECK_ELEMENT_TIMEOUT_MS);
    expect(check.defaultTimeoutMs).toBe(330000);
    expect(check.inputSchema.properties.waitMs).toEqual({
      type: 'integer',
      minimum: 0,
      maximum: MAX_ANDROID_ELEMENT_WAIT_MS,
      default: 0,
    });
    expect(read.outputSchema).toEqual({
      type: 'object',
      properties: { text: { type: 'string' } },
      required: ['text'],
      additionalProperties: false,
    });
    expect(check.outputSchema).toEqual({
      type: 'object',
      properties: { exists: { type: 'boolean' } },
      required: ['exists'],
      additionalProperties: false,
    });
    expect(
      BASIC_NODE_DEFINITIONS.some(({ type }) =>
        ['android.element_exists', 'android.wait_element'].includes(type),
      ),
    ).toBe(false);
  });

  it('allows selector_id only in input schemas without widening config/output naming', () => {
    const shape = {
      type: 'object',
      properties: { selector_id: { type: 'string' } },
      required: ['selector_id'],
      additionalProperties: false,
    };
    expect(NodeInputObjectSchema.safeParse(shape).success).toBe(true);
    expect(NodeObjectSchema.safeParse(shape).success).toBe(false);
    for (const field of ['bad field', '_bad', 'Uppercase', 'bad.field', 'a'.repeat(101)]) {
      expect(
        NodeInputObjectSchema.safeParse({
          ...shape,
          properties: { [field]: { type: 'string' } },
          required: [field],
        }).success,
      ).toBe(false);
    }
    const definition = BASIC_NODE_DEFINITIONS.find(({ type }) => type === 'android.read_text')!;
    for (const field of ['configSchema', 'outputSchema']) {
      expect(NodeDefinitionContract.safeParse({ ...definition, [field]: shape }).success).toBe(
        false,
      );
    }
  });

  it('publishes the Key Event dropdown without changing navigation nodes', () => {
    expect(Object.values(AndroidKeyCode)).toEqual([
      'KEYCODE_ENTER',
      'KEYCODE_SEARCH',
      'KEYCODE_TAB',
      'KEYCODE_BACK',
      'KEYCODE_HOME',
    ]);
    const keyEvent = BASIC_NODE_DEFINITIONS.find(({ type }) => type === 'android.key_event');
    expect(keyEvent).toMatchObject({
      runtimeHandler: 'android.key_event',
      minimumRuntimeVersion: ANDROID_KEY_EVENT_MIN_RUNTIME_VERSION,
      defaultTimeoutMs: DEFAULT_ANDROID_NODE_TIMEOUT_MS,
      configSchema: {
        type: 'object',
        properties: { keyCode: { type: 'string', enum: Object.values(AndroidKeyCode) } },
        required: ['keyCode'],
        additionalProperties: false,
      },
      inputSchema: { type: 'object', properties: {}, required: [], additionalProperties: false },
      outputPorts: { ports: ['success', 'error'] },
      editorHints: {},
      capabilities: ['android.device.control'],
    });
    expect(keyEvent?.configSchema.properties.keyCode).not.toHaveProperty('default');
    for (const type of ['android.press_back', 'android.press_home']) {
      expect(BASIC_NODE_DEFINITIONS.find((definition) => definition.type === type)).toMatchObject({
        runtimeHandler: type,
        minimumRuntimeVersion: '0.1.0',
        configSchema: { type: 'object', properties: {}, required: [], additionalProperties: false },
      });
    }
  });

  it('publishes binding kinds for Studio authoring', () => {
    const definitions = new Map(
      BASIC_NODE_DEFINITIONS.map((definition) => [definition.type, definition]),
    );

    expect(definitions.get('flow.start')?.editorHints.bindingKinds).toBeUndefined();
    expect(definitions.get('android.tap')?.editorHints.bindingKinds).toEqual(
      definitions.get('android.input_text')?.editorHints.bindingKinds,
    );
    expect(definitions.get('android.input_text')?.editorHints.bindingKinds).toEqual([
      'LITERAL',
      'WORKFLOW_INPUT',
      'NODE_OUTPUT',
      'FLOW_VARIABLE',
      'GLOBAL_VARIABLE',
    ]);
    expect(definitions.get('flow.switch')?.editorHints.bindingKinds).toBeUndefined();
  });

  it('publishes the self-contained Set Variable authoring contract', () => {
    const definition = BASIC_NODE_DEFINITIONS.find(({ type }) => type === 'flow.set_variable');

    expect(definition?.configSchema.properties.scope).toEqual({
      type: 'string',
      enum: ['FLOW', 'RUN_GROUP'],
      default: 'FLOW',
    });
    expect(definition?.configSchema.required).toEqual(['name', 'scope']);
    expect(definition?.inputSchema.properties.value?.bindingKinds).toEqual({
      LITERAL: { fields: { value: { types: ['string', 'number', 'boolean'] } } },
      WORKFLOW_INPUT: { fields: ['inputName'] },
      NODE_OUTPUT: { fields: ['nodeId', 'field'] },
      FLOW_VARIABLE: { fields: ['name'] },
      GLOBAL_VARIABLE: { fields: ['name'] },
    });
    expect(definition?.inputSchema.required).toEqual([]);
    expect(definition?.minimumRuntimeVersion).toBe('0.5.0');
    expect(definition?.inputSchema.dynamicInputs).toEqual({
      variableOperand: {
        bindingKeysFrom: [
          'config.initialInputKey',
          'config.steps[].inputKey',
          'config.parts[].inputKey',
        ],
        bindingKinds: definition?.inputSchema.properties.value?.bindingKinds,
      },
    });
    expect(definition?.editorHints).toEqual({});
  });

  it('publishes the self-contained Switch authoring contract', () => {
    const definition = BASIC_NODE_DEFINITIONS.find(({ type }) => type === 'flow.switch');

    expect(definition?.configSchema.required).toEqual(['rules']);
    expect(definition?.inputSchema.required).toEqual(['value']);
    expect(definition?.inputSchema.properties.value?.bindingKinds).toBeDefined();
    expect(definition?.inputSchema.dynamicInputs).toEqual({
      ruleOperand: {
        bindingKeyFrom: 'config.rules[].id',
        operandCountFrom: 'config.rules[].operator',
        bindingKinds: definition?.inputSchema.properties.value?.bindingKinds,
      },
    });
    expect(definition?.outputPorts).toEqual({
      ports: ['default', 'error'],
      dynamicPorts: { keysFrom: 'config.rules[].id' },
    });
    expect(definition?.editorHints).toEqual({});
  });

  it('publishes only workflow-consumable Android outputs', () => {
    const definitions = new Map(
      BASIC_NODE_DEFINITIONS.map((definition) => [definition.type, definition]),
    );
    const emptyOutputTypes = [
      'android.launch_app',
      'android.tap',
      'android.swipe',
      'android.input_text',
      'android.key_event',
      'android.press_back',
      'android.press_home',
    ];

    emptyOutputTypes.forEach((type) => {
      expect(definitions.get(type)?.outputSchema).toEqual({
        type: 'object',
        properties: {},
        required: [],
        additionalProperties: false,
      });
    });
    expect(definitions.get('android.screenshot')?.outputSchema).toEqual({
      type: 'object',
      properties: {
        artifactId: {
          type: 'string',
          minLength: 1,
        },
      },
      required: ['artifactId'],
      additionalProperties: false,
    });
  });

  it('rejects duplicate node types', () => {
    const duplicate = structuredClone(BASIC_NODE_DEFINITIONS[0]);

    expect(
      NodeDefinitionCatalogContract.safeParse([...BASIC_NODE_DEFINITIONS, duplicate]).success,
    ).toBe(false);
  });

  it('rejects removed node-level version metadata', () => {
    expect(
      NodeDefinitionContract.safeParse({
        ...structuredClone(BASIC_NODE_DEFINITIONS[0]),
        version: 1,
      }).success,
    ).toBe(false);
  });

  it('allows omitted binding kinds and rejects duplicates', () => {
    const definition = structuredClone(BASIC_NODE_DEFINITIONS[0]);

    expect(
      NodeDefinitionContract.safeParse({
        ...definition,
        editorHints: {},
      }).success,
    ).toBe(true);
    expect(
      NodeDefinitionContract.safeParse({
        ...definition,
        editorHints: { bindingKinds: ['LITERAL', 'LITERAL'] },
      }).success,
    ).toBe(false);
  });

  it('rejects a Set Variable definition without its value binding contract', () => {
    const setVariable = structuredClone(
      BASIC_NODE_DEFINITIONS.find(({ type }) => type === 'flow.set_variable')!,
    );

    setVariable.inputSchema.properties = {};
    setVariable.inputSchema.required = [];

    expect(NodeDefinitionContract.safeParse(setVariable).success).toBe(false);
  });
});

describe('Find Item simple contract', () => {
  const definition = BASIC_NODE_DEFINITIONS.find(({ type }) => type === 'android.find_item')!;
  const fixture = JSON.parse(
    readFileSync(
      new URL('../../workflow-validation/test/fixtures/find-item-parity.json', import.meta.url),
      'utf8',
    ),
  );
  const config = () =>
    FindItemConfigContract.parse(structuredClone(fixture.graphs.base.nodes[1].config));

  it('publishes static inputs and exact defaults while retaining metadata and version conventions', () => {
    expect(definition).toMatchObject({
      minimumRuntimeVersion: '0.4.0',
      defaultTimeoutMs: 330000,
      outputPorts: { ports: ['success', 'error'] },
      capabilities: ['android.device.control'],
    });
    expect(definition.inputSchema).toEqual({
      type: 'object',
      properties: {
        containerResourceId: { type: 'string', minLength: 1 },
        keyword: { type: 'string', minLength: 1 },
      },
      required: ['containerResourceId', 'keyword'],
      additionalProperties: false,
    });
    expect(definition.editorHints).not.toHaveProperty('targeting');
    expect(definition.configSchema.required).toEqual(['match', 'search']);
    expect(definition.configSchema.properties.match).toMatchObject({
      enum: ['EQ', 'CONTAINS'],
      default: 'CONTAINS',
    });
    const search = definition.configSchema.properties.search;
    expect(search.default).toEqual(DEFAULT_FIND_ITEM_SEARCH);
    expect({ match: DEFAULT_FIND_ITEM_MATCH, search: DEFAULT_FIND_ITEM_SEARCH }).toEqual(config());
    const properties = search.properties as Record<string, { default: unknown }>;
    expect(
      Object.fromEntries(Object.entries(properties).map(([key, value]) => [key, value.default])),
    ).toEqual(DEFAULT_FIND_ITEM_SEARCH);
    expect(properties).not.toHaveProperty('gestureArea');
    for (const field of ['configSchema', 'inputSchema', 'outputSchema', 'editorHints'] as const) {
      const broken = { ...structuredClone(definition), [field]: {} };
      expect(NodeDefinitionContract.safeParse(broken).success).toBe(false);
      expect(WorkflowNodeDefinition.safeParse(brokenValidationDefinition(broken)).success).toBe(
        false,
      );
    }
    const revised = structuredClone(definition);
    revised.defaultTimeoutMs = 60000;
    revised.inputSchema.properties.containerResourceId.description = 'Choose the list container';
    revised.editorHints.bindingKinds!.reverse();
    expect(NodeDefinitionContract.safeParse(revised).success).toBe(true);
    expect(WorkflowNodeDefinition.safeParse(brokenValidationDefinition(revised)).success).toBe(
      true,
    );
    const old = structuredClone(definition);
    old.inputSchema.dynamicInputs = { selectorOperand: { valueTypeFrom: 'predicate.attribute' } };
    expect(NodeDefinitionContract.safeParse(old).success).toBe(false);
    expect(WorkflowNodeDefinition.safeParse(brokenValidationDefinition(old)).success).toBe(false);
    const broken = structuredClone(definition);
    broken.minimumRuntimeVersion = '0.3.0';
    expect(NodeDefinitionContract.safeParse(broken).success).toBe(false);
  });

  it('rejects old selectors, missing fields, custom area and malformed search without injecting defaults', () => {
    for (const value of [
      {},
      { search: config().search },
      { ...config(), match: 'FIRST' },
      { ...config(), item: { steps: [] } },
      { ...config(), search: { ...config().search, gestureArea: {} } },
      { ...config(), search: { ...config().search, maxScrolls: -1 } },
      { ...config(), search: { ...config().search, maxScrolls: 0.5 } },
      { ...config(), search: { ...config().search, searchTimeoutMs: 0 } },
      { ...config(), search: { ...config().search, distancePercent: 101 } },
      { ...config(), search: { ...config().search, durationMs: 60001 } },
      { ...config(), search: { ...config().search, settleMs: null } },
    ])
      expect(FindItemConfigContract.safeParse(value).success).toBe(false);
    expect(FindItemConfigContract.parse(config())).toEqual(fixture.graphs.base.nodes[1].config);
  });

  it('preserves zero values and publisher search tuning without extra quotas', () => {
    const value = config();
    Object.assign(value.search, { maxScrolls: 0, settleMs: 0, distancePercent: 1 });
    expect(FindItemConfigContract.parse(value)).toEqual(value);
    Object.assign(value.search, {
      maxScrolls: 1000,
      searchTimeoutMs: 600000,
      settleMs: 60000,
      distancePercent: 100,
    });
    expect(FindItemConfigContract.parse(value)).toEqual(value);
  });
});

function brokenValidationDefinition(value: (typeof BASIC_NODE_DEFINITIONS)[number]) {
  const { type, configSchema, inputSchema, outputSchema, outputPorts, editorHints } = value;
  return { type, configSchema, inputSchema, outputSchema, outputPorts, editorHints };
}

// T33: keep contract acceptance near the other catalog node contracts.

const httpFixture = JSON.parse(
  readFileSync(
    new URL('../../workflow-validation/test/fixtures/call-api-parity.json', import.meta.url),
    'utf8',
  ),
);
const httpConfig = () => structuredClone(httpFixture.editorGraph.nodes[2].config);

describe('T33 Call API catalog and config', () => {
  it('checks named JSON response fields, typed defaults and old config preservation', () => {
    const base = httpConfig();
    expect(CallApiConfigContract.parse(base)).not.toHaveProperty('responseFields');
    const fields = [
      { name: 'accessToken', pointer: '/data/accessToken', type: 'string', required: true },
      {
        name: 'errorMessage',
        pointer: '/data/message/error/message',
        type: 'string',
        required: false,
        defaultValue: '',
      },
      {
        name: 'count',
        pointer: '/items/0/count',
        type: 'integer',
        required: false,
        defaultValue: 0,
      },
      {
        name: 'approved',
        pointer: '/a~1b/~0key',
        type: 'boolean',
        required: false,
        defaultValue: false,
      },
    ];
    const config = { ...base, responseFields: fields };
    expect(CallApiConfigContract.safeParse(config).success).toBe(true);
    expect([...callApiResponseOutputs(config)]).toEqual(
      fields.map(({ name, type }) => [name, type]),
    );
    for (const field of [
      { ...fields[0], name: 'statusCode' },
      { ...fields[0], pointer: 'data.token' },
      { ...fields[0], pointer: '/bad~2key' },
      { ...fields[0], defaultValue: 'forbidden' },
      { ...fields[1], defaultValue: null },
      { ...fields[1], defaultValue: false },
      { ...fields[2], defaultValue: 0.5 },
      { ...fields[3], defaultValue: 1 },
      { ...fields[0], name: 'invalid field' },
      { ...fields[0], extra: true },
    ])
      expect(CallApiConfigContract.safeParse({ ...base, responseFields: [field] }).success).toBe(
        false,
      );
    expect(
      CallApiConfigContract.safeParse({ ...base, responseFields: [fields[0], fields[0]] }).success,
    ).toBe(false);
    expect(
      CallApiConfigContract.safeParse({
        ...base,
        responseFields: [{ ...fields[0], required: false }],
      }).success,
    ).toBe(false);
  });
  it('publishes the exact sensitive Utility contract and rejects inconsistent frozen metadata', () => {
    const entry = BASIC_NODE_DEFINITIONS.find((n) => n.type === CALL_API_TYPE)!;
    expect(entry).toEqual(httpFixture.definition);
    expect(entry).toMatchObject({
      category: 'UTILITY',
      minimumRuntimeVersion: '0.4.0',
      defaultTimeoutMs: 30000,
    });
    expect(CAPABILITY_DEFINITIONS.find((c) => c.code === CALL_API_TYPE)).toMatchObject({
      isSensitive: true,
    });
    expect(
      WorkflowNodeDefinition.safeParse({
        type: entry.type,
        configSchema: entry.configSchema,
        inputSchema: entry.inputSchema,
        outputSchema: entry.outputSchema,
        outputPorts: entry.outputPorts,
        editorHints: entry.editorHints,
      }).success,
    ).toBe(true);
    for (const key of [
      'inputSchema',
      'outputSchema',
      'configSchema',
      'editorHints',
      'outputPorts',
    ]) {
      expect(NodeDefinitionContract.safeParse({ ...entry, [key]: {} }).success).toBe(false);
    }
    expect(NodeDefinitionContract.safeParse({ ...entry, capabilities: [] }).success).toBe(false);
  });
  it('checks discriminated bodies, JSON leaves, unique slots, field budgets and auth conflicts', () => {
    const invalid: unknown[] = [];
    const change = (edit: (c: ReturnType<typeof httpConfig>) => void) => {
      const c = httpConfig();
      edit(c);
      invalid.push(c);
    };
    change((c) => {
      c.method = 'GET';
    });
    change((c) => {
      c.authorization = { type: 'NONE', inputKey: 'extra' };
    });
    change((c) => {
      c.headers[0].name = 'Connection';
    });
    change((c) => {
      c.headers.push({ name: 'x-batch-id', inputKey: 'other' });
    });
    change((c) => {
      c.authorization = {
        type: 'API_KEY',
        placement: 'HEADER',
        name: 'X-Batch-ID',
        inputKey: 'token',
      };
    });
    change((c) => {
      c.query[1].inputKey = 'requestPath';
    });
    change((c) => {
      c.body.slots[0].pointer = '/meta';
    });
    change((c) => {
      c.body.slots[1].pointer = '/device';
    });
    change((c) => {
      c.body.slots[0].pointer = '/meta/toString';
    });
    change((c) => {
      c.query = Array.from({ length: 101 }, (_, i) => ({ name: 'tag', inputKey: 'v' + i }));
    });
    change((c) => {
      c.extra = 'not supported';
    });
    for (const c of invalid) expect(CallApiConfigContract.safeParse(c).success).toBe(false);
    const valid = httpConfig();
    valid.body = {
      type: 'JSON',
      template: JSON.parse('{"a/b":{"~key":null},"__proto__":"data"}'),
      slots: [{ pointer: '/a~1b/~0key', inputKey: 'value' }],
    };
    expect(CallApiConfigContract.parse(valid).body).toEqual(valid.body);
    const saved = SaveProjectDraftInput.parse({
      expectedVersion: 0,
      editorGraph: httpFixture.editorGraph,
      inputSchema: {},
      runtimeIr: null,
      validationSummary: {},
    });
    const loaded = ProjectDraftOutput.parse({
      ...saved,
      id: '22222222-2222-4222-8222-222222222222',
      projectId: '11111111-1111-4111-8111-111111111111',
      version: 1,
      contentHash: 'a'.repeat(64),
      savedAt: new Date(),
    });
    expect(loaded.editorGraph).toEqual(httpFixture.editorGraph);
    expect(z.toJSONSchema(SaveProjectDraftInput, { io: 'input' }).type).toBe('object');
    expect(z.toJSONSchema(GetProjectDraftOutput, { io: 'output' }).type).toBe('object');
    expect(z.toJSONSchema(CompileProjectDraftOutput, { io: 'output' }).type).toBe('object');

    expect(resolveCallApiPointer(valid.body.template, '/__proto__')).toEqual({ value: 'data' });
    expect(resolveCallApiPointer(['a'], '/01')).toBeUndefined();
    expect(callApiInputs(CallApiConfigContract.parse(valid)).get('value')?.location).toBe('json');

    // Same exact-limit probes as Runtime's existing Call API acceptance test.
    const base = {
      method: 'POST',
      origin: 'https://api.example.com',
      query: [],
      headers: [],
      authorization: { type: 'NONE' },
      body: { type: 'NONE' },
      responseMode: 'REQUIRE_2XX',
    };
    const literal = (value: unknown) => ({ kind: 'LITERAL', value });
    const url = CallApiConfigContract.parse({
      ...base,
      query: [
        { name: 'a', inputKey: 'first' },
        { name: 'a', inputKey: 'second' },
      ],
    });
    const suffix = '$&+:=@%21%27%28%29%2A~%20%25ti%E1%BA%BFng?a=%2A~+&a=%C4%91';
    const padding = CALL_API_MAX_URL_BYTES - url.origin.length - 1 - suffix.length;
    const form = CallApiConfigContract.parse({
      ...base,
      body: {
        type: 'FORM',
        fields: [
          { name: 'a', inputKey: 'first' },
          { name: 'a', inputKey: 'second' },
        ],
      },
    });
    for (const extra of [0, 1]) {
      expect(
        callApiLiteralBudgetsValid(url, {
          requestPath: literal('/' + 'x'.repeat(padding + extra) + "$&+:=@!'()*~ %tiếng"),
          first: literal('*~ '),
          second: literal('đ'),
        }),
      ).toBe(extra === 0);
      expect(
        callApiLiteralBudgetsValid(form, {
          requestPath: literal('/'),
          first: literal(
            'x'.repeat(CALL_API_MAX_TEXT_BODY_BYTES - 'a=%2A~+&a=%C4%91'.length + extra) + '*~ ',
          ),
          second: literal('đ'),
        }),
      ).toBe(extra === 0);
    }
    const json = CallApiConfigContract.parse({
      ...base,
      body: {
        type: 'JSON',
        template: { value: null, zero: -0 },
        slots: [{ pointer: '/value', inputKey: 'value' }],
      },
    });
    for (const value of ['<>&\u2028\u2029', 'tiếng 📷']) {
      const encoded = JSON.stringify(value).replace(
        /[<>&\u2028\u2029]/g,
        (character) => '\\u' + character.charCodeAt(0).toString(16).padStart(4, '0'),
      );
      const size = Buffer.byteLength('{"value":,"zero":-0}' + encoded, 'utf8');
      for (const extra of [0, 1]) {
        expect(
          callApiLiteralBudgetsValid(json, {
            requestPath: literal('/'),
            value: literal('x'.repeat(CALL_API_MAX_TEXT_BODY_BYTES - size + extra) + value),
          }),
        ).toBe(extra === 0);
      }
    }
  });
  it('bounds malformed/deep config before Zod, including save/validation envelopes and IR nodes', () => {
    const c = httpConfig();
    let nested: unknown = 0;
    for (let i = 0; i < CALL_API_MAX_JSON_DEPTH; i++) nested = [nested];
    c.body = { type: 'JSON', template: nested, slots: [] };
    expect(callApiConfigWithinEnvelope(c)).toBe(true);
    c.body.template = [nested];
    expect(CallApiConfigContract.safeParse(c).success).toBe(false);
    let deep: unknown = 'secret';
    for (let i = 0; i < 10000; i++) deep = [deep];
    c.body.template = deep;
    const graph = structuredClone(httpFixture.editorGraph);
    graph.nodes[2].config = c;
    expect(EditorGraph.safeParse(graph).success).toBe(false);
    expect(
      SaveProjectDraftInput.safeParse({
        expectedVersion: 0,
        editorGraph: graph,
        inputSchema: {},
        runtimeIr: null,
        validationSummary: {},
      }).success,
    ).toBe(false);
    expect(
      RuntimeIrNode.safeParse({
        ...graph.nodes[2],
        runtimeHandler: CALL_API_TYPE,
        inputs: {},
        timeoutMs: 30000,
        retryPolicy: { maxAttempts: 1, delayMs: 0 },
      }).success,
    ).toBe(false);
    const oversized = httpConfig();
    oversized.body.template = 'ế'.repeat(CALL_API_MAX_CONFIG_BYTES);
    expect(CallApiConfigContract.safeParse(oversized).success).toBe(false);
    expect(
      CallApiConfigContract.safeParse({ ...httpConfig(), origin: 'https://api.example.com:0' })
        .success,
    ).toBe(false);
  });
  it('preserves scalar types and exact Unicode, rejecting authority, malformed strings and injection', () => {
    for (const origin of [
      'http://api.example.com',
      'https://api.example.com/',
      'https://user@api.example.com',
      'https://API.example.com',
      'https://api.example.com:443',
      'https://api.example.com/path',
    ])
      expect(isCallApiOrigin(origin)).toBe(false);
    for (const origin of [
      'https://api.example.com',
      'https://api.example.com:8443',
      'https://127.0.0.1',
      'https://[2606:4700:4700::1111]',
    ])
      expect(isCallApiOrigin(origin)).toBe(true);
    expect(isCallApiValueValid('ế📷', 'text')).toBe(true);
    expect(isCallApiValueValid(false, 'json')).toBe(true);
    expect(isCallApiValueValid(1.5, 'form')).toBe(true);
    for (const [value, location] of [
      ['//evil.example', 'path'],
      ['/%?', 'path'],
      ['\ud800', 'text'],
      ['a\r\nb', 'header'],
      ['', 'apiKeyHeader'],
      [true, 'artifact'],
      [null, 'json'],
      [{}, 'json'],
      [Number.MAX_SAFE_INTEGER + 1, 'query'],
    ] as const)
      expect(isCallApiValueValid(value, location)).toBe(false);
  });
});

describe('Save Report definition and scalar contracts', () => {
  const config = { fields: [{ name: 'Result', type: 'string' as const, inputKey: 'value1' }] };
  const definition = BASIC_NODE_DEFINITIONS.find(({ type }) => type === SAVE_REPORT_TYPE)!;

  it('publishes strict typed metadata and refuses corrupted system definitions', () => {
    expect(NodeDefinitionContract.parse(definition)).toMatchObject({
      runtimeHandler: SAVE_REPORT_TYPE,
      category: 'UTILITY',
      minimumRuntimeVersion: '0.4.0',
      capabilities: [],
      inputSchema: { dynamicInputs: { reportValue: { valueTypeFrom: 'config.fields[].type' } } },
      outputSchema: { properties: {}, required: [] },
    });
    for (const override of [
      { runtimeHandler: 'flow.set_variable' },
      { minimumRuntimeVersion: '0.3.0' },
      { category: 'FLOW' },
      { category: 'ANDROID' },
      { capabilities: ['android.device.control'] },
      { inputSchema: { ...definition.inputSchema, dynamicInputs: {} } },
      { inputSchema: { ...definition.inputSchema, required: ['value'] } },
      { outputSchema: { ...definition.outputSchema, properties: { value: { type: 'string' } } } },
      { configSchema: { ...definition.configSchema, required: [] } },
      { outputPorts: { ports: ['success'] } },
      { editorHints: { bindingKinds: ['LITERAL'] } },
    ])
      expect(NodeDefinitionContract.safeParse({ ...definition, ...override }).success).toBe(false);
    const first = saveReportInputs(config);
    first.properties.value1.type = 'boolean';
    expect(saveReportInputs(config).properties.value1.type).toBe('string');
    expect(definition.inputSchema.properties).toEqual({});
  });

  it('keeps Unicode labels and rejects malformed, duplicate or oversized definitions', () => {
    for (const name of ['Shop name', 'Cửa hàng 📷', '📷'.repeat(100), '__proto__'])
      expect(
        SaveReportConfigContract.safeParse({ fields: [{ ...config.fields[0], name }] }).success,
      ).toBe(true);
    for (const name of [
      '',
      ' leading',
      'trailing\u00a0',
      '\ufeffstart',
      'a\u0085b',
      '\ud800',
      '📷'.repeat(101),
    ])
      expect(
        SaveReportConfigContract.safeParse({ fields: [{ ...config.fields[0], name }] }).success,
      ).toBe(false);
    for (const bad of [
      { fields: [] },
      { ...config, mode: 'APPEND' },
      { fields: [{ ...config.fields[0], required: false }] },
      { fields: [config.fields[0], { ...config.fields[0], inputKey: 'value2' }] },
      { fields: [config.fields[0], { ...config.fields[0], name: 'Other' }] },
      { fields: [{ ...config.fields[0], type: 'integer' }] },
      { fields: [{ ...config.fields[0], inputKey: 'bad_key' }] },
    ])
      expect(SaveReportConfigContract.safeParse(bad).success).toBe(false);
    const fields = Array.from({ length: 100 }, (_, i) => ({
      name: 'Column ' + i,
      type: 'string',
      inputKey: 'value' + i,
    }));
    expect(SaveReportConfigContract.safeParse({ fields }).success).toBe(true);
    expect(
      SaveReportConfigContract.safeParse({
        fields: [...fields, { name: 'Extra', type: 'string', inputKey: 'extra' }],
      }).success,
    ).toBe(false);
  });

  it('counts encoded snapshots, safe object keys and mixed-source lower bounds', () => {
    const size = SAVE_REPORT_MAX_BYTES - goJsonBytes({ Result: '' });
    for (const [count, valid] of [
      [size, true],
      [size + 1, false],
    ] as const)
      expect(
        saveReportLiteralBudgetsValid(config, {
          value1: { kind: 'LITERAL', value: 'a'.repeat(count) },
        }),
      ).toBe(valid);
    const escaped = { fields: [{ ...config.fields[0], name: '<&\u2028📷' }] };
    const count = SAVE_REPORT_MAX_BYTES - goJsonBytes({ '<&\u2028📷': '' });
    expect(
      saveReportLiteralBudgetsValid(escaped, {
        value1: { source: 'LITERAL', value: 'a'.repeat(count) },
      }),
    ).toBe(true);
    expect(
      saveReportLiteralBudgetsValid(escaped, {
        value1: { source: 'LITERAL', value: 'a'.repeat(count + 1) },
      }),
    ).toBe(false);
    const proto = { fields: [{ ...config.fields[0], name: '__proto__' }] };
    expect(
      saveReportLiteralBudgetsValid(proto, {
        value1: { kind: 'LITERAL', value: 'a'.repeat(SAVE_REPORT_MAX_BYTES) },
      }),
    ).toBe(false);
    const mixed = {
      fields: [...config.fields, { name: 'OK', type: 'boolean' as const, inputKey: 'value2' }],
    };
    const limit = SAVE_REPORT_MAX_BYTES - goJsonBytes({ Result: '', OK: true });
    expect(
      saveReportLiteralBudgetsValid(mixed, {
        value1: { kind: 'LITERAL', value: 'x'.repeat(limit) },
        value2: { kind: 'GLOBAL_VARIABLE', name: 'ok' },
      }),
    ).toBe(true);
    expect(
      saveReportLiteralBudgetsValid(mixed, {
        value1: { kind: 'LITERAL', value: 'x'.repeat(limit + 1) },
      }),
    ).toBe(false);
    expect(goJsonBytes({ n: -0 })).toBe(Buffer.byteLength('{"n":-0}'));
    for (const [value, type, valid] of [
      ['', 'string', true],
      ['Việt 📷', 'string', true],
      [false, 'boolean', true],
      [0, 'number', true],
      [1.5, 'number', true],
      [-0, 'number', true],
      [Number.MAX_SAFE_INTEGER, 'number', true],
      [Number.MAX_SAFE_INTEGER + 1, 'number', false],
      [NaN, 'number', false],
      [Infinity, 'number', false],
      [null, 'string', false],
      [{}, 'string', false],
      ['\ud800', 'string', false],
      ['2', 'number', false],
    ] as const)
      expect(isSaveReportValueValid(value, type)).toBe(valid);
  });
});

it('matches portable Save Report Unicode and byte-boundary vectors', () => {
  const fixture = JSON.parse(
    readFileSync(
      new URL('../../workflow-validation/test/fixtures/save-report-parity.json', import.meta.url),
      'utf8',
    ),
  ) as {
    nameCases: Array<{ name: string; value: string; repeat?: number; valid: boolean }>;
    sizeCases: Array<{
      name: string;
      fieldName: string;
      character: string;
      count: number;
      valid: boolean;
    }>;
  };
  for (const test of fixture.nameCases)
    expect(
      SaveReportConfigContract.safeParse({
        fields: [{ name: test.value.repeat(test.repeat ?? 1), type: 'string', inputKey: 'value1' }],
      }).success,
      test.name,
    ).toBe(test.valid);
  for (const test of fixture.sizeCases)
    expect(
      saveReportLiteralBudgetsValid(
        { fields: [{ name: test.fieldName, type: 'string', inputKey: 'value1' }] },
        { value1: { kind: 'LITERAL', value: test.character.repeat(test.count) } },
      ),
      test.name,
    ).toBe(test.valid);
});
