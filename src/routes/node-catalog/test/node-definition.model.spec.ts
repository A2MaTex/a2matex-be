import { readFileSync } from 'node:fs';
import { BASIC_NODE_DEFINITIONS } from '../definitions/basic-node-definitions.ts';
import {
  AndroidKeyCode,
  ANDROID_KEY_EVENT_MIN_RUNTIME_VERSION,
  DEFAULT_ANDROID_NODE_TIMEOUT_MS,
  DEFAULT_ANDROID_CHECK_ELEMENT_TIMEOUT_MS,
  MAX_ANDROID_ELEMENT_WAIT_MS,
  ANDROID_ELEMENT_QUERY_MIN_RUNTIME_VERSION,
} from '../node-catalog.constant.ts';
import {
  NodeDefinitionCatalogContract,
  NodeDefinitionContract,
  NodeInputObjectSchema,
  NodeObjectSchema,
} from '../node-definition.model.ts';

const readFixture = (name: string) =>
  JSON.parse(
    readFileSync(
      new URL(`../../../../test/fixtures/node-catalog/${name}`, import.meta.url),
      'utf8',
    ),
  );

describe('NodeDefinitionContract', () => {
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

  it('validates all 18 predefined authoring nodes', () => {
    const result = NodeDefinitionCatalogContract.parse(BASIC_NODE_DEFINITIONS);

    expect(result).toHaveLength(18);
    expect(new Set(result.map(({ type }) => type)).size).toBe(18);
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
        pattern: '^[^\\s:]+:id/[^\\s/]+$',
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
    expect(definitions.get('android.tap')?.editorHints.bindingKinds).toEqual(['LITERAL']);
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
    expect(definition?.inputSchema.required).toEqual(['value']);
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
