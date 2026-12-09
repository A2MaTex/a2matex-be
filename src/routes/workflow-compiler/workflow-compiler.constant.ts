export const RUNTIME_IR_FORMAT_VERSION = 1;
export const RUNTIME_IR_DYNAMIC_TARGETING_MINIMUM_VERSION = '0.4.0';
export const RUNTIME_IR_CONTROLLED_LOOP_MINIMUM_VERSION = '0.2.0';
export const RUNTIME_IR_POST_DELAY_MINIMUM_VERSION = '0.3.0';
export const RUNTIME_IR_PUBLISHER_MESSAGES_MINIMUM_VERSION = '0.3.0';
export const RUNTIME_IR_MAX_CONTENT_BYTES = 1_048_576;
export const WORKFLOW_INPUT_MAX_FIELDS = 100;
export const WORKFLOW_INPUT_MAX_STRING_LENGTH = 10_000;

export const DYNAMIC_TARGETING_NODE_TYPES = new Set([
  'android.tap',
  'android.long_press',
  'android.swipe',
  'android.screenshot',
]);
