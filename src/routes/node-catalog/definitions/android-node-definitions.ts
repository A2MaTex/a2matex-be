import {
  ANDROID_KEY_EVENT_MIN_RUNTIME_VERSION,
  ANDROID_ELEMENT_QUERY_MIN_RUNTIME_VERSION,
  AndroidKeyCode,
  DEFAULT_ANDROID_NODE_TIMEOUT_MS,
  DEFAULT_ANDROID_CHECK_ELEMENT_TIMEOUT_MS,
  MAX_ANDROID_COORDINATE,
  MAX_ANDROID_INPUT_TEXT_LENGTH,
  MAX_ANDROID_ELEMENT_WAIT_MS,
  MAX_ANDROID_PACKAGE_NAME_LENGTH,
  MAX_SWIPE_DURATION_MS,
  NodeCapability,
  NodeCategory,
  NodeOutputPort,
  ANDROID_FIND_ELEMENT_MIN_RUNTIME_VERSION,
  ANDROID_FIND_ELEMENT_TYPE,
  DEFAULT_ANDROID_FIND_ELEMENT_TIMEOUT_MS,
  FIND_ELEMENT_OPERAND_PATHS,
  FindElementBooleanAttribute,
  FindElementDirection,
  FindElementMatchPolicy,
  FindElementOperator,
  FindElementRelation,
  FindElementStringAttribute,
  FindElementTargetKind,
  NODE_FIELD_NAME_MAX_LENGTH,
} from '../node-catalog.constant.ts';
import type { NodeDefinitionType } from '../node-definition.model.ts';
import { WorkflowBindingKind } from '../../../shared/constants/workflow-validation.constant.ts';
const EMPTY_OBJECT_SCHEMA: NodeDefinitionType['configSchema'] = {
  type: 'object',
  properties: {},
  required: [],
  additionalProperties: false,
};

const SUCCESS_AND_ERROR_PORTS: NodeDefinitionType['outputPorts'] = {
  ports: [NodeOutputPort.SUCCESS, NodeOutputPort.ERROR],
};

const DEVICE_CONTROL_CAPABILITY: NodeDefinitionType['capabilities'] = [
  NodeCapability.ANDROID_DEVICE_CONTROL,
];
const ALL_BINDING_KINDS: NodeDefinitionType['editorHints']['bindingKinds'] =
  Object.values(WorkflowBindingKind);

const PIXEL_COORDINATE_FIELD = {
  type: 'integer',
  minimum: 0,
  maximum: MAX_ANDROID_COORDINATE,
} as const;
const PERCENT_COORDINATE_FIELD = {
  type: 'integer',
  minimum: 0,
  maximum: 100,
} as const;
const SCREENSHOT_PIXEL_EDGE_FIELD = {
  type: 'integer',
  minimum: 0,
  maximum: 4096,
} as const;
const SELECTOR_ID_FIELD = {
  type: 'string',
  pattern: '^[^\\s:]+:id/[^\\s/]+$',
} as const;
const SWIPE_DURATION_FIELD = {
  type: 'integer',
  minimum: 1,
  maximum: MAX_SWIPE_DURATION_MS,
} as const;
const HOLD_DURATION_FIELD = {
  type: 'integer',
  minimum: 1,
} as const;

// Catalog metadata follows the same explicit object/array vocabulary as Switch.
// Runtime selector values and cross-field rules are validated by the Find model.
const FIND_ELEMENT_PREDICATE_FIELD = {
  type: 'object',
  properties: {
    attribute: {
      type: 'string',
      enum: [
        ...Object.values(FindElementStringAttribute),
        ...Object.values(FindElementBooleanAttribute),
      ],
    },
    operator: { type: 'string', enum: Object.values(FindElementOperator) },
    inputKey: {
      type: 'string',
      maxLength: NODE_FIELD_NAME_MAX_LENGTH,
      pattern: '^[a-z][a-zA-Z0-9_]*$',
    },
  },
  required: ['attribute', 'operator', 'inputKey'],
  additionalProperties: false,
};
const FIND_ELEMENT_QUERY_FIELD = {
  type: 'object',
  properties: {
    steps: {
      type: 'array',
      minimumItems: 1,
      items: {
        type: 'object',
        properties: {
          relation: { type: 'string', enum: Object.values(FindElementRelation) },
          predicates: {
            type: 'array',
            minimumItems: 1,
            items: FIND_ELEMENT_PREDICATE_FIELD,
          },
        },
        required: ['relation', 'predicates'],
        additionalProperties: false,
      },
    },
  },
  required: ['steps'],
  additionalProperties: false,
};
const FIND_ELEMENT_CONFIG_SCHEMA: NodeDefinitionType['configSchema'] = {
  type: 'object',
  properties: {
    container: FIND_ELEMENT_QUERY_FIELD,
    item: FIND_ELEMENT_QUERY_FIELD,
    conditions: {
      type: 'array',
      minimumItems: 1,
      items: FIND_ELEMENT_QUERY_FIELD,
    },
    target: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: Object.values(FindElementTargetKind) },
        query: FIND_ELEMENT_QUERY_FIELD,
      },
      required: ['kind'],
      additionalProperties: false,
    },
    matchPolicy: { type: 'string', enum: Object.values(FindElementMatchPolicy) },
    search: {
      type: 'object',
      properties: {
        direction: { type: 'string', enum: Object.values(FindElementDirection) },
        maxScrolls: { type: 'integer', minimum: 0 },
        searchTimeoutMs: { type: 'integer', minimum: 1 },
        distancePercent: {
          type: 'integer',
          minimum: 1,
          maximum: 100,
        },
        durationMs: SWIPE_DURATION_FIELD,
        settleMs: { type: 'integer', minimum: 0 },
        gestureArea: {
          type: 'object',
          properties: {
            startXPercent: PERCENT_COORDINATE_FIELD,
            startYPercent: PERCENT_COORDINATE_FIELD,
            endXPercent: PERCENT_COORDINATE_FIELD,
            endYPercent: PERCENT_COORDINATE_FIELD,
          },
          required: ['startXPercent', 'startYPercent', 'endXPercent', 'endYPercent'],
          additionalProperties: false,
        },
      },
      required: [
        'direction',
        'maxScrolls',
        'searchTimeoutMs',
        'distancePercent',
        'durationMs',
        'settleMs',
      ],
      additionalProperties: false,
    },
  },
  required: ['container', 'item', 'conditions', 'target', 'matchPolicy', 'search'],
  additionalProperties: false,
};

type TargetingContract = NonNullable<NodeDefinitionType['editorHints']['targeting']>;
type TargetingModeDefinition = TargetingContract['modes'][number];

function targetingMode(
  mode: TargetingModeDefinition['mode'],
  properties: TargetingModeDefinition['bindingSchema']['properties'],
): TargetingModeDefinition {
  const required = Object.keys(properties);
  return {
    mode,
    bindingSchema: {
      type: 'object',
      properties,
      required,
      additionalProperties: false,
    },
  };
}

const POINT_TARGETING: TargetingContract = {
  modes: [
    targetingMode('ABSOLUTE_PIXELS', {
      x: PIXEL_COORDINATE_FIELD,
      y: PIXEL_COORDINATE_FIELD,
    }),
    targetingMode('SCREEN_PERCENT', {
      xPercent: PERCENT_COORDINATE_FIELD,
      yPercent: PERCENT_COORDINATE_FIELD,
    }),
    targetingMode('SELECTOR_ID', { selector_id: SELECTOR_ID_FIELD }),
  ],
};

const SWIPE_TARGETING: TargetingContract = {
  modes: [
    targetingMode('ABSOLUTE_PIXELS', {
      startX: PIXEL_COORDINATE_FIELD,
      startY: PIXEL_COORDINATE_FIELD,
      endX: PIXEL_COORDINATE_FIELD,
      endY: PIXEL_COORDINATE_FIELD,
      durationMs: SWIPE_DURATION_FIELD,
    }),
    targetingMode('SCREEN_PERCENT', {
      startXPercent: PERCENT_COORDINATE_FIELD,
      startYPercent: PERCENT_COORDINATE_FIELD,
      endXPercent: PERCENT_COORDINATE_FIELD,
      endYPercent: PERCENT_COORDINATE_FIELD,
      durationMs: SWIPE_DURATION_FIELD,
    }),
  ],
};

const LONG_PRESS_TARGETING: TargetingContract = {
  modes: POINT_TARGETING.modes.map((definition) => ({
    ...definition,
    bindingSchema: {
      ...definition.bindingSchema,
      properties: {
        ...definition.bindingSchema.properties,
        durationMs: HOLD_DURATION_FIELD,
      },
      required: [...definition.bindingSchema.required, 'durationMs'],
    },
  })),
};

const SCREENSHOT_TARGETING: TargetingContract = {
  modes: [
    targetingMode('FULL_SCREEN', {}),
    targetingMode('ABSOLUTE_PIXELS', {
      startX: SCREENSHOT_PIXEL_EDGE_FIELD,
      startY: SCREENSHOT_PIXEL_EDGE_FIELD,
      endX: SCREENSHOT_PIXEL_EDGE_FIELD,
      endY: SCREENSHOT_PIXEL_EDGE_FIELD,
    }),
    targetingMode('SCREEN_PERCENT', {
      startXPercent: PERCENT_COORDINATE_FIELD,
      startYPercent: PERCENT_COORDINATE_FIELD,
      endXPercent: PERCENT_COORDINATE_FIELD,
      endYPercent: PERCENT_COORDINATE_FIELD,
    }),
  ],
};

function targetModeConfig(targeting: TargetingContract): NodeDefinitionType['configSchema'] {
  return {
    type: 'object',
    properties: {
      targetMode: {
        type: 'string',
        enum: targeting.modes.map(({ mode }) => mode),
      },
    },
    required: ['targetMode'],
    additionalProperties: false,
  };
}

export const ANDROID_NODE_DEFINITIONS: NodeDefinitionType[] = [
  {
    type: 'android.launch_app',
    name: 'Launch App',
    description: 'Launch an installed Android application by package name.',
    category: NodeCategory.ANDROID,
    runtimeHandler: 'android.launch_app',
    minimumRuntimeVersion: '0.1.0',
    defaultTimeoutMs: DEFAULT_ANDROID_NODE_TIMEOUT_MS,
    configSchema: EMPTY_OBJECT_SCHEMA,
    inputSchema: {
      type: 'object',
      properties: {
        packageName: {
          type: 'string',
          minLength: 3,
          maxLength: MAX_ANDROID_PACKAGE_NAME_LENGTH,
          pattern: '^[A-Za-z][A-Za-z0-9_]*(?:\\.[A-Za-z][A-Za-z0-9_]*)+$',
        },
      },
      required: ['packageName'],
      additionalProperties: false,
    },
    outputSchema: EMPTY_OBJECT_SCHEMA,
    outputPorts: SUCCESS_AND_ERROR_PORTS,
    editorHints: { bindingKinds: ALL_BINDING_KINDS },
    capabilities: DEVICE_CONTROL_CAPABILITY,
  },
  {
    type: 'android.tap',
    name: 'Tap',
    description: 'Tap a selected target on the Android device.',
    category: NodeCategory.ANDROID,
    runtimeHandler: 'android.tap',
    minimumRuntimeVersion: '0.1.0',
    defaultTimeoutMs: DEFAULT_ANDROID_NODE_TIMEOUT_MS,
    configSchema: targetModeConfig(POINT_TARGETING),
    inputSchema: EMPTY_OBJECT_SCHEMA,
    outputSchema: EMPTY_OBJECT_SCHEMA,
    outputPorts: SUCCESS_AND_ERROR_PORTS,
    editorHints: {
      bindingKinds: ALL_BINDING_KINDS,
      targeting: POINT_TARGETING,
    },
    capabilities: DEVICE_CONTROL_CAPABILITY,
  },
  {
    type: 'android.swipe',
    name: 'Swipe',
    description: 'Swipe between two selected points on the Android device.',
    category: NodeCategory.ANDROID,
    runtimeHandler: 'android.swipe',
    minimumRuntimeVersion: '0.1.0',
    defaultTimeoutMs: DEFAULT_ANDROID_NODE_TIMEOUT_MS,
    configSchema: targetModeConfig(SWIPE_TARGETING),
    inputSchema: EMPTY_OBJECT_SCHEMA,
    outputSchema: EMPTY_OBJECT_SCHEMA,
    outputPorts: SUCCESS_AND_ERROR_PORTS,
    editorHints: {
      bindingKinds: ALL_BINDING_KINDS,
      targeting: SWIPE_TARGETING,
    },
    capabilities: DEVICE_CONTROL_CAPABILITY,
  },
  {
    type: 'android.input_text',
    name: 'Input Text',
    description: 'Enter text into the currently focused Android field.',
    category: NodeCategory.ANDROID,
    runtimeHandler: 'android.input_text',
    minimumRuntimeVersion: '0.1.0',
    defaultTimeoutMs: DEFAULT_ANDROID_NODE_TIMEOUT_MS,
    configSchema: EMPTY_OBJECT_SCHEMA,
    inputSchema: {
      type: 'object',
      properties: {
        text: {
          type: 'string',
          maxLength: MAX_ANDROID_INPUT_TEXT_LENGTH,
        },
      },
      required: ['text'],
      additionalProperties: false,
    },
    outputSchema: EMPTY_OBJECT_SCHEMA,
    outputPorts: SUCCESS_AND_ERROR_PORTS,
    editorHints: { bindingKinds: ALL_BINDING_KINDS },
    capabilities: DEVICE_CONTROL_CAPABILITY,
  },
  {
    type: 'android.key_event',
    name: 'Key Event',
    description:
      'Send one supported Android key event to the selected device. Enter may submit or insert a newline; Search depends on app support.',
    category: NodeCategory.ANDROID,
    runtimeHandler: 'android.key_event',
    minimumRuntimeVersion: ANDROID_KEY_EVENT_MIN_RUNTIME_VERSION,
    defaultTimeoutMs: DEFAULT_ANDROID_NODE_TIMEOUT_MS,
    configSchema: {
      type: 'object',
      properties: {
        keyCode: { type: 'string', enum: Object.values(AndroidKeyCode) },
      },
      required: ['keyCode'],
      additionalProperties: false,
    },
    inputSchema: EMPTY_OBJECT_SCHEMA,
    outputSchema: EMPTY_OBJECT_SCHEMA,
    outputPorts: SUCCESS_AND_ERROR_PORTS,
    editorHints: {},
    capabilities: DEVICE_CONTROL_CAPABILITY,
  },
  {
    type: 'android.press_back',
    name: 'Press Back',
    description: 'Press the Android back button.',
    category: NodeCategory.ANDROID,
    runtimeHandler: 'android.press_back',
    minimumRuntimeVersion: '0.1.0',
    defaultTimeoutMs: DEFAULT_ANDROID_NODE_TIMEOUT_MS,
    configSchema: EMPTY_OBJECT_SCHEMA,
    inputSchema: EMPTY_OBJECT_SCHEMA,
    outputSchema: EMPTY_OBJECT_SCHEMA,
    outputPorts: SUCCESS_AND_ERROR_PORTS,
    editorHints: {},
    capabilities: DEVICE_CONTROL_CAPABILITY,
  },
  {
    type: 'android.press_home',
    name: 'Press Home',
    description: 'Press the Android home button.',
    category: NodeCategory.ANDROID,
    runtimeHandler: 'android.press_home',
    minimumRuntimeVersion: '0.1.0',
    defaultTimeoutMs: DEFAULT_ANDROID_NODE_TIMEOUT_MS,
    configSchema: EMPTY_OBJECT_SCHEMA,
    inputSchema: EMPTY_OBJECT_SCHEMA,
    outputSchema: EMPTY_OBJECT_SCHEMA,
    outputPorts: SUCCESS_AND_ERROR_PORTS,
    editorHints: {},
    capabilities: DEVICE_CONTROL_CAPABILITY,
  },
  {
    type: 'android.screenshot',
    name: 'Screenshot',
    description:
      'Capture the selected Android device screen or a region as a local execution artifact.',
    category: NodeCategory.ANDROID,
    runtimeHandler: 'android.screenshot',
    minimumRuntimeVersion: '0.1.0',
    defaultTimeoutMs: DEFAULT_ANDROID_NODE_TIMEOUT_MS,
    configSchema: targetModeConfig(SCREENSHOT_TARGETING),
    inputSchema: EMPTY_OBJECT_SCHEMA,
    outputSchema: {
      type: 'object',
      properties: {
        artifactId: {
          type: 'string',
          minLength: 1,
        },
      },
      required: ['artifactId'],
      additionalProperties: false,
    },
    outputPorts: SUCCESS_AND_ERROR_PORTS,
    editorHints: {
      bindingKinds: ALL_BINDING_KINDS,
      targeting: SCREENSHOT_TARGETING,
    },
    capabilities: [NodeCapability.ANDROID_SCREEN_CAPTURE],
  },
  {
    type: 'android.long_press',
    name: 'Long Press',
    description: 'Press and hold a point on the selected Android device.',
    category: NodeCategory.ANDROID,
    runtimeHandler: 'android.long_press',
    minimumRuntimeVersion: '0.1.0',
    defaultTimeoutMs: DEFAULT_ANDROID_NODE_TIMEOUT_MS,
    configSchema: targetModeConfig(LONG_PRESS_TARGETING),
    inputSchema: EMPTY_OBJECT_SCHEMA,
    outputSchema: EMPTY_OBJECT_SCHEMA,
    outputPorts: SUCCESS_AND_ERROR_PORTS,
    editorHints: {
      bindingKinds: ALL_BINDING_KINDS,
      targeting: LONG_PRESS_TARGETING,
    },
    capabilities: DEVICE_CONTROL_CAPABILITY,
  },
  {
    type: 'android.read_text',
    name: 'Read Text',
    description: 'Read exposed text from one visible Android element by resource ID.',
    category: NodeCategory.ANDROID,
    runtimeHandler: 'android.read_text',
    minimumRuntimeVersion: ANDROID_ELEMENT_QUERY_MIN_RUNTIME_VERSION,
    defaultTimeoutMs: DEFAULT_ANDROID_NODE_TIMEOUT_MS,
    configSchema: EMPTY_OBJECT_SCHEMA,
    inputSchema: {
      type: 'object',
      properties: { selector_id: SELECTOR_ID_FIELD },
      required: ['selector_id'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: { text: { type: 'string' } },
      required: ['text'],
      additionalProperties: false,
    },
    outputPorts: SUCCESS_AND_ERROR_PORTS,
    editorHints: { bindingKinds: ALL_BINDING_KINDS },
    capabilities: DEVICE_CONTROL_CAPABILITY,
  },
  {
    type: 'android.check_element',
    name: 'Check Element',
    description: 'Check once or wait for a visible Android element by resource ID.',
    category: NodeCategory.ANDROID,
    runtimeHandler: 'android.check_element',
    minimumRuntimeVersion: ANDROID_ELEMENT_QUERY_MIN_RUNTIME_VERSION,
    defaultTimeoutMs: DEFAULT_ANDROID_CHECK_ELEMENT_TIMEOUT_MS,
    configSchema: EMPTY_OBJECT_SCHEMA,
    inputSchema: {
      type: 'object',
      properties: {
        selector_id: SELECTOR_ID_FIELD,
        waitMs: { type: 'integer', minimum: 0, maximum: MAX_ANDROID_ELEMENT_WAIT_MS, default: 0 },
      },
      required: ['selector_id'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: { exists: { type: 'boolean' } },
      required: ['exists'],
      additionalProperties: false,
    },
    outputPorts: SUCCESS_AND_ERROR_PORTS,
    editorHints: { bindingKinds: ALL_BINDING_KINDS },
    capabilities: DEVICE_CONTROL_CAPABILITY,
  },
  {
    type: ANDROID_FIND_ELEMENT_TYPE,
    name: 'Find Element',
    description:
      'Find one visible target inside a matching Android list item, optionally scrolling the selected container.',
    category: NodeCategory.ANDROID,
    runtimeHandler: ANDROID_FIND_ELEMENT_TYPE,
    minimumRuntimeVersion: ANDROID_FIND_ELEMENT_MIN_RUNTIME_VERSION,
    defaultTimeoutMs: DEFAULT_ANDROID_FIND_ELEMENT_TIMEOUT_MS,
    configSchema: FIND_ELEMENT_CONFIG_SCHEMA,
    inputSchema: {
      ...EMPTY_OBJECT_SCHEMA,
      dynamicInputs: {
        selectorOperand: {
          bindingKeyFrom: [...FIND_ELEMENT_OPERAND_PATHS],
          valueTypeFrom: 'predicate.attribute',
          bindingKinds: ALL_BINDING_KINDS,
        },
      },
    },
    outputSchema: {
      ...EMPTY_OBJECT_SCHEMA,
      properties: {
        x: PIXEL_COORDINATE_FIELD,
        y: PIXEL_COORDINATE_FIELD,
        left: PIXEL_COORDINATE_FIELD,
        top: PIXEL_COORDINATE_FIELD,
        right: PIXEL_COORDINATE_FIELD,
        bottom: PIXEL_COORDINATE_FIELD,
        text: { type: 'string' },
        contentDescription: { type: 'string' },
      },
      required: ['x', 'y', 'left', 'top', 'right', 'bottom', 'text', 'contentDescription'],
    },
    outputPorts: SUCCESS_AND_ERROR_PORTS,
    editorHints: { bindingKinds: ALL_BINDING_KINDS },
    capabilities: DEVICE_CONTROL_CAPABILITY,
  },
];
