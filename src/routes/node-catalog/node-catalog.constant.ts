export const NodeCategory = {
  FLOW: 'FLOW',
  UTILITY: 'UTILITY',
  ANDROID: 'ANDROID',
} as const;

export const NodeErrorPolicy = {
  STOP: 'STOP',
  ERROR_BRANCH: 'ERROR_BRANCH',
} as const;

export const NodeCapability = {
  ANDROID_DEVICE_CONTROL: 'android.device.control',
  ANDROID_SCREEN_CAPTURE: 'android.screen.capture',
} as const;

export const NodeOutputPort = {
  SUCCESS: 'success',
  ERROR: 'error',
  DEFAULT: 'default',
  TRUE: 'true',
  FALSE: 'false',
  BODY: 'body',
  COMPLETED: 'completed',
} as const;

export const AndroidKeyCode = {
  ENTER: 'KEYCODE_ENTER',
  SEARCH: 'KEYCODE_SEARCH',
  TAB: 'KEYCODE_TAB',
  BACK: 'KEYCODE_BACK',
  HOME: 'KEYCODE_HOME',
} as const;

export const ANDROID_KEY_EVENT_MIN_RUNTIME_VERSION = '0.1.1';
export const ANDROID_ELEMENT_QUERY_MIN_RUNTIME_VERSION = '0.3.0';

export const SwitchOperator = {
  EQ: 'EQ',
  NE: 'NE',
  LT: 'LT',
  LTE: 'LTE',
  GT: 'GT',
  GTE: 'GTE',
  CONTAINS: 'CONTAINS',
  NOT_CONTAINS: 'NOT_CONTAINS',
  STARTS_WITH: 'STARTS_WITH',
  ENDS_WITH: 'ENDS_WITH',
  IS_EMPTY: 'IS_EMPTY',
  IS_NOT_EMPTY: 'IS_NOT_EMPTY',
  IS_TRUE: 'IS_TRUE',
  IS_FALSE: 'IS_FALSE',
} as const;

export const NODE_TYPE_MAX_LENGTH = 255;
export const NODE_NAME_MAX_LENGTH = 255;
export const NODE_CATEGORY_MAX_LENGTH = 100;
export const NODE_RUNTIME_HANDLER_MAX_LENGTH = 255;
export const NODE_RUNTIME_VERSION_MAX_LENGTH = 100;
export const NODE_FIELD_NAME_MAX_LENGTH = 100;
export const NODE_CAPABILITY_CODE_MAX_LENGTH = 255;

export const DEFAULT_FLOW_NODE_TIMEOUT_MS = 1_000;
export const DEFAULT_ANDROID_NODE_TIMEOUT_MS = 30_000;
export const MAX_NODE_TIMEOUT_MS = 600_000;

export const MAX_DELAY_DURATION_MS = 300_000;
export const MAX_LOG_MESSAGE_LENGTH = 4_000;
export const MAX_SWITCH_RULES = 32;
export const MAX_ANDROID_PACKAGE_NAME_LENGTH = 255;
export const MAX_ANDROID_COORDINATE = 100_000;
export const MAX_SWIPE_DURATION_MS = 60_000;
export const MAX_ANDROID_INPUT_TEXT_LENGTH = 10_000;
export const MAX_ANDROID_ELEMENT_WAIT_MS = 300_000;
export const DEFAULT_ANDROID_CHECK_ELEMENT_TIMEOUT_MS =
  MAX_ANDROID_ELEMENT_WAIT_MS + DEFAULT_ANDROID_NODE_TIMEOUT_MS;

export const ANDROID_FIND_ELEMENT_TYPE = 'android.find_element';
export const ANDROID_FIND_ELEMENT_MIN_RUNTIME_VERSION = '0.4.0';
export const DEFAULT_ANDROID_FIND_ELEMENT_TIMEOUT_MS =
  MAX_ANDROID_ELEMENT_WAIT_MS + DEFAULT_ANDROID_NODE_TIMEOUT_MS;

export const FindElementRelation = {
  SELF: 'SELF',
  CHILD: 'CHILD',
  DESCENDANT: 'DESCENDANT',
} as const;
export const FindElementOperator = {
  EQ: 'EQ',
  CONTAINS: 'CONTAINS',
  STARTS_WITH: 'STARTS_WITH',
  ENDS_WITH: 'ENDS_WITH',
} as const;
export const FindElementStringAttribute = {
  RESOURCE_ID: 'resourceId',
  CLASS_NAME: 'className',
  PACKAGE_NAME: 'packageName',
  TEXT: 'text',
  CONTENT_DESCRIPTION: 'contentDescription',
} as const;
export const FindElementBooleanAttribute = {
  ENABLED: 'enabled',
  CLICKABLE: 'clickable',
  LONG_CLICKABLE: 'longClickable',
  CHECKABLE: 'checkable',
  CHECKED: 'checked',
  SELECTED: 'selected',
  SCROLLABLE: 'scrollable',
} as const;
export const FindElementMatchPolicy = { FIRST: 'FIRST', REQUIRE_UNIQUE: 'REQUIRE_UNIQUE' } as const;
export const FindElementDirection = {
  DOWN: 'DOWN',
  UP: 'UP',
  LEFT: 'LEFT',
  RIGHT: 'RIGHT',
} as const;
export const FindElementTargetKind = { SELF: 'SELF', QUERY: 'QUERY' } as const;
export const FIND_ELEMENT_OPERAND_PATHS = [
  'config.container.steps[].predicates[].inputKey',
  'config.item.steps[].predicates[].inputKey',
  'config.conditions[].steps[].predicates[].inputKey',
  'config.target.query.steps[].predicates[].inputKey',
] as const;

// example: android.device.startApp, flow.branch.condition, flow.delay
export const NODE_TYPE_PATTERN = /^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+$/;
export const NODE_RUNTIME_HANDLER_PATTERN = NODE_TYPE_PATTERN;
export const NODE_CAPABILITY_CODE_PATTERN = NODE_TYPE_PATTERN;
export const NODE_FIELD_NAME_PATTERN = /^[a-z][a-zA-Z0-9]*$/;
export const STRICT_SEMANTIC_VERSION_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
