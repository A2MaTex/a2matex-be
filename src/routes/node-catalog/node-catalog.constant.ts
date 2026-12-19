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
  NETWORK_HTTP_REQUEST: 'network.http.request',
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
export const SET_VARIABLE_TYPE = 'flow.set_variable';
export const SET_VARIABLE_MIN_RUNTIME_VERSION = '0.5.0';
export const SET_VARIABLE_OPERATIONS = ['ASSIGN', 'CONVERT', 'CALCULATE', 'BUILD_TEXT'] as const;
export const SET_VARIABLE_OPERATORS = [
  'ADD',
  'SUBTRACT',
  'MULTIPLY',
  'DIVIDE',
  'REMAINDER',
] as const;
export const SET_VARIABLE_SCALAR_TYPES = ['string', 'number', 'boolean'] as const;
export const SET_VARIABLE_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]{0,99}$/;
export const SET_VARIABLE_BINDING_KEYS_FROM = [
  'config.initialInputKey',
  'config.steps[].inputKey',
  'config.parts[].inputKey',
] as const;
export const SAVE_REPORT_TYPE = 'flow.save_report';
export const SAVE_REPORT_MIN_RUNTIME_VERSION = '0.4.0';
export const SAVE_REPORT_MAX_BYTES = 64 * 1024;
export const SAVE_REPORT_SCALAR_TYPES = ['string', 'number', 'boolean'] as const;
export const CALL_API_TYPE = NodeCapability.NETWORK_HTTP_REQUEST;
export const CALL_API_MIN_RUNTIME_VERSION = '0.4.0';
export const DEFAULT_CALL_API_TIMEOUT_MS = 30_000;
export const CALL_API_MAX_CONFIG_BYTES = 64 * 1024;
export const CALL_API_MAX_TEXT_BODY_BYTES = 64 * 1024;
export const CALL_API_MAX_URL_BYTES = 8 * 1024;
export const CALL_API_MAX_HEADER_BYTES = 16 * 1024;
export const CALL_API_MAX_ARTIFACT_BYTES = 64 * 1024 * 1024;
export const CALL_API_MAX_RESPONSE_TEXT_BYTES = 2048;
export const CALL_API_MAX_JSON_DEPTH = 16;
export const CALL_API_CONFIG_TEMPLATE_DEPTH = 2;
export const CALL_API_NETWORK_SCHEMA_VERSION = 1;
export const CallApiMethod = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'] as const;
export const CallApiResponseMode = ['REQUIRE_2XX', 'RETURN_STATUS'] as const;
export const CALL_API_BINDING_KEYS_FROM = [
  'config.query[].inputKey',
  'config.headers[].inputKey',
  'config.authorization.inputKey',
  'config.body.slots[].inputKey',
  'config.body.fields[].inputKey',
] as const;
export const CALL_API_RESERVED_HEADERS = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'host',
  'content-type',
  'content-length',
  'transfer-encoding',
  'connection',
  'trailer',
  'te',
  'upgrade',
  'expect',
  'accept-encoding',
  'proxy-connection',
  'keep-alive',
]);
export const CALL_API_HEADER_NAME_PATTERN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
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

export const ANDROID_FIND_ITEM_TYPE = 'android.find_item';
export const ANDROID_FIND_ITEM_MIN_RUNTIME_VERSION = '0.4.0';
export const DEFAULT_ANDROID_FIND_ITEM_TIMEOUT_MS =
  MAX_ANDROID_ELEMENT_WAIT_MS + DEFAULT_ANDROID_NODE_TIMEOUT_MS;

export const FindItemOperator = { EQ: 'EQ', CONTAINS: 'CONTAINS' } as const;
export const FindItemDirection = {
  DOWN: 'DOWN',
  UP: 'UP',
  LEFT: 'LEFT',
  RIGHT: 'RIGHT',
} as const;
export const DEFAULT_FIND_ITEM_MATCH = FindItemOperator.CONTAINS;
export const DEFAULT_FIND_ITEM_SEARCH = {
  direction: FindItemDirection.DOWN,
  maxScrolls: 5,
  searchTimeoutMs: 30_000,
  distancePercent: 100,
  durationMs: 500,
  settleMs: 1_000,
} as const;

// example: android.device.startApp, flow.branch.condition, flow.delay
export const NODE_TYPE_PATTERN = /^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+$/;
export const NODE_RUNTIME_HANDLER_PATTERN = NODE_TYPE_PATTERN;
export const NODE_CAPABILITY_CODE_PATTERN = NODE_TYPE_PATTERN;
export const NODE_FIELD_NAME_PATTERN = /^[a-z][a-zA-Z0-9]*$/;
export const STRICT_SEMANTIC_VERSION_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
