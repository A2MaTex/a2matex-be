/* oxlint-disable no-control-regex -- HTTP/path validation must reject control bytes. */
import { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client.ts';
import {
  CALL_API_TYPE,
  CALL_API_MAX_CONFIG_BYTES,
  CALL_API_MAX_JSON_DEPTH,
  CALL_API_CONFIG_TEMPLATE_DEPTH,
  CALL_API_MAX_URL_BYTES,
  CALL_API_MAX_HEADER_BYTES,
  CALL_API_MAX_TEXT_BODY_BYTES,
  CALL_API_HEADER_NAME_PATTERN,
  CALL_API_RESERVED_HEADERS,
  CALL_API_NETWORK_SCHEMA_VERSION,
  CallApiMethod,
  CallApiResponseMode,
  NODE_FIELD_NAME_MAX_LENGTH,
  NODE_FIELD_NAME_PATTERN,
} from './node-catalog.constant.ts';
import { WORKFLOW_INPUT_MAX_FIELDS } from '../workflow-compiler/workflow-compiler.constant.ts';

/** Count encoding/json's compact UTF-8 representation, without changing stored JSON. */
function requestJsonBytes(value: unknown): number {
  let negativeZeros = 0;
  const encoded = JSON.stringify(value, (_key, child: unknown) => {
    if (Object.is(child, -0)) negativeZeros++;
    return child;
  });
  // Go escapes these characters as six ASCII bytes. JSON.stringify normalizes -0 to 0.
  const escaped = encoded.replace(
    /[<>&\u2028\u2029]/g,
    (character) => '\\u' + character.charCodeAt(0).toString(16).padStart(4, '0'),
  );
  return Buffer.byteLength(escaped, 'utf8') + negativeZeros;
}

/** Preserve row order and duplicates while matching net/url.QueryEscape. */
function requestForm(rows: Array<[string, string]>): string {
  return new URLSearchParams(rows).toString().replace(/\*/g, '%2A').replace(/%7E/g, '~');
}

const validUnicode = (value: string) => !/[\uD800-\uDFFF]/u.test(value);
const Text = z.string().refine(validUnicode, 'Enter valid Unicode text');
const InputKey = z.string().max(NODE_FIELD_NAME_MAX_LENGTH).regex(NODE_FIELD_NAME_PATTERN);
const Name = Text.min(1)
  .max(NODE_FIELD_NAME_MAX_LENGTH)
  .refine(
    (value) => !/[\u0000-\u001f\u007f]/.test(value),
    'Names cannot contain control characters',
  );
const ValueRow = z.strictObject({ name: Name, inputKey: InputKey });
const Authorization = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('NONE') }),
  z.strictObject({ type: z.literal('BEARER'), inputKey: InputKey }),
  z.strictObject({
    type: z.literal('API_KEY'),
    name: Name,
    placement: z.enum(['HEADER', 'QUERY']),
    inputKey: InputKey,
  }),
]);
const Body = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('NONE') }),
  z.strictObject({
    type: z.literal('JSON'),
    template: z.custom<Prisma.JsonValue>().transform((value) => structuredClone(value)),
    slots: z.array(z.strictObject({ pointer: Text, inputKey: InputKey })),
  }),
  z.strictObject({ type: z.literal('FORM'), fields: z.array(ValueRow) }),
  z.strictObject({
    type: z.literal('MULTIPART'),
    fields: z.array(
      ValueRow.extend({
        type: z.enum(['TEXT', 'ARTIFACT']),
      }),
    ),
    artifactRetention: z.enum(['KEEP', 'RELEASE_AFTER_CONFIRM']),
  }),
]);

const ResponseField = z.strictObject({
  name: InputKey,
  pointer: Text.refine(
    (value) => value.startsWith('/') && !/~(?![01])/.test(value),
    'Enter a JSON Pointer',
  ),
  type: z.enum(['string', 'integer', 'number', 'boolean']),
  required: z.boolean(),
  defaultValue: z
    .union([
      Text,
      z.number().finite().min(-Number.MAX_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER),
      z.boolean(),
    ])
    .optional(),
});

export const CALL_API_BASE_OUTPUTS = [
  'statusCode',
  'httpOk',
  'responseText',
  'responseTruncated',
  'uploadedBytes',
] as const;

export function isCallApiOrigin(value: string): boolean {
  if (!validUnicode(value) || /[\u0000-\u0020\u007f]/.test(value)) return false;
  try {
    const url = new URL(value);
    return (
      url.protocol === 'https:' &&
      !!url.hostname &&
      (!url.port || Number(url.port) > 0) &&
      !url.username &&
      !url.password &&
      url.origin === value &&
      url.pathname === '/' &&
      !url.search &&
      !url.hash
    );
  } catch {
    return false;
  }
}

/** Bound work before recursive Zod parsing/canonicalization, including malformed templates. */
export function callApiConfigWithinEnvelope(config: unknown): boolean {
  const stack = [{ value: config, depth: 1 }];
  const seen = new Set<object>();
  let bytes = 0;
  while (stack.length) {
    const { value, depth } = stack.pop()!;
    if (value !== null && typeof value === 'object') {
      if (
        !Array.isArray(value) &&
        Object.getPrototypeOf(value) !== Object.prototype &&
        Object.getPrototypeOf(value) !== null
      )
        return false;
      if (depth > CALL_API_MAX_JSON_DEPTH + CALL_API_CONFIG_TEMPLATE_DEPTH || seen.has(value))
        return false;
      seen.add(value);
      const entries = Object.entries(value);
      if (entries.length > CALL_API_MAX_CONFIG_BYTES) return false;
      bytes += 2 + Math.max(0, entries.length - 1);
      for (const [key, child] of entries) {
        if (!Array.isArray(value)) {
          if (!validUnicode(key)) return false;
          bytes += requestJsonBytes(key) + 1;
        }
        stack.push({ value: child, depth: depth + 1 });
      }
    } else {
      if (value !== null && !['string', 'number', 'boolean'].includes(typeof value)) return false;
      if (typeof value === 'string' && !validUnicode(value)) return false;
      if (
        typeof value === 'number' &&
        (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER)
      )
        return false;
      bytes += requestJsonBytes(value);
    }
    if (bytes > CALL_API_MAX_CONFIG_BYTES) return false;
  }
  return true;
}

/** Generic z.json removes __proto__. Restore only preflighted Call API config data. */
function restoreCallApiConfig<T>(raw: unknown, parsed: T): T {
  if (raw === null || typeof raw !== 'object' || parsed === null || typeof parsed !== 'object')
    return parsed;
  if (
    'type' in raw &&
    typeof raw.type === 'string' &&
    raw.type.trim() === CALL_API_TYPE &&
    'config' in raw &&
    'config' in parsed
  ) {
    Object.assign(parsed, { config: structuredClone(raw.config) });
  } else if (
    'nodes' in raw &&
    Array.isArray(raw.nodes) &&
    'nodes' in parsed &&
    Array.isArray(parsed.nodes)
  ) {
    const nodes = raw.nodes;
    parsed.nodes.forEach((node: unknown, i: number) => restoreCallApiConfig(nodes[i], node));
  }
  return parsed;
}

/** Keep Zod's normal validation/unknown-key rules, without losing JSON template keys. */
export function parseCallApiJson<T>(
  schema: z.ZodType<T>,
  preflight: (raw: unknown, ctx: z.RefinementCtx) => unknown,
) {
  const preserved = z.unknown().transform((raw, ctx) => {
    preflight(raw, ctx);
    if (ctx.issues.length) return z.NEVER;
    const result = schema.safeParse(raw);
    if (!result.success) {
      for (const issue of result.error.issues)
        ctx.addIssue({
          code: 'custom',
          path: issue.path,
          message: issue.message,
          ...(issue.code === 'custom' && issue.params ? { params: issue.params } : {}),
        });
      return z.NEVER;
    }
    return restoreCallApiConfig(raw, result.data);
  });
  // Same documentation hook as shared zDate/zStoredJsonObject: parsing remains checked,
  // while nestjs-zod documents the original object shape rather than a transform.
  preserved._zod.toJSONSchema = () => z.toJSONSchema(schema);
  return preserved;
}

const ConfigShape = z.strictObject({
  method: z.enum(CallApiMethod),
  origin: Text.refine(isCallApiOrigin, 'Enter a canonical HTTPS origin'),
  query: z.array(ValueRow),
  headers: z.array(ValueRow),
  authorization: Authorization,
  body: Body,
  responseMode: z.enum(CallApiResponseMode),
  responseFields: z.array(ResponseField).optional(),
});
export type CallApiConfig = z.infer<typeof ConfigShape>;
const KeyField = {
  type: 'string',
  maxLength: NODE_FIELD_NAME_MAX_LENGTH,
  pattern: NODE_FIELD_NAME_PATTERN.source,
};
const RowProperties = {
  name: { type: 'string', minLength: 1, maxLength: NODE_FIELD_NAME_MAX_LENGTH },
  inputKey: KeyField,
};
const RowsField = {
  type: 'array',
  items: {
    type: 'object',
    properties: RowProperties,
    required: ['name', 'inputKey'],
    additionalProperties: false,
  },
};
// Catalog object/array metadata follows existing definitions; the union's cross-field rules
// belong to the single executable Config contract above, not another schema interpreter.
export const CALL_API_CONFIG_SCHEMA = {
  type: 'object' as const,
  properties: {
    method: { type: 'string', enum: [...CallApiMethod] },
    origin: { type: 'string', minLength: 1 },
    query: RowsField,
    headers: RowsField,
    authorization: {
      type: 'object',
      properties: {
        type: { type: 'string', enum: ['NONE', 'BEARER', 'API_KEY'] },
        name: RowProperties.name,
        placement: { type: 'string', enum: ['HEADER', 'QUERY'] },
        inputKey: KeyField,
      },
      required: ['type'],
      additionalProperties: false,
    },
    body: {
      type: 'object',
      properties: {
        type: { type: 'string', enum: ['NONE', 'JSON', 'FORM', 'MULTIPART'] },
        template: { type: ['object', 'array', 'string', 'number', 'boolean', 'null'] },
        slots: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              pointer: { type: 'string' },
              inputKey: KeyField,
            },
            required: ['pointer', 'inputKey'],
            additionalProperties: false,
          },
        },
        fields: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              ...RowProperties,
              type: { type: 'string', enum: ['TEXT', 'ARTIFACT'] },
            },
            required: ['name', 'inputKey'],
            additionalProperties: false,
          },
        },
        artifactRetention: { type: 'string', enum: ['KEEP', 'RELEASE_AFTER_CONFIRM'] },
      },
      required: ['type'],
      additionalProperties: false,
    },
    responseMode: { type: 'string', enum: [...CallApiResponseMode] },
    responseFields: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: KeyField,
          pointer: { type: 'string', minLength: 1 },
          type: { type: 'string', enum: ['string', 'integer', 'number', 'boolean'] },
          required: { type: 'boolean' },
          defaultValue: { type: ['string', 'number', 'boolean'] },
        },
        required: ['name', 'pointer', 'type', 'required'],
        additionalProperties: false,
      },
    },
  },
  required: ['method', 'origin', 'query', 'headers', 'authorization', 'body', 'responseMode'],
  additionalProperties: false as const,
};
export type CallApiInputLocation =
  | 'path'
  | 'query'
  | 'header'
  | 'bearer'
  | 'apiKeyQuery'
  | 'apiKeyHeader'
  | 'json'
  | 'form'
  | 'text'
  | 'artifact';
export type CallApiInput = { location: CallApiInputLocation; path: Array<string | number> };

export function callApiInputs(config: CallApiConfig): Map<string, CallApiInput> {
  const fields = new Map<string, CallApiInput>([['requestPath', { location: 'path', path: [] }]]);
  const rows = (
    values: Array<{ inputKey: string }>,
    location: CallApiInputLocation,
    path: string[],
  ) =>
    values.forEach(({ inputKey }, i) =>
      fields.set(inputKey, { location, path: [...path, i, 'inputKey'] }),
    );
  rows(config.query, 'query', ['query']);
  rows(config.headers, 'header', ['headers']);
  if (config.authorization.type !== 'NONE')
    fields.set(config.authorization.inputKey, {
      location:
        config.authorization.type === 'BEARER'
          ? 'bearer'
          : config.authorization.placement === 'HEADER'
            ? 'apiKeyHeader'
            : 'apiKeyQuery',
      path: ['authorization', 'inputKey'],
    });
  if (config.body.type === 'JSON') rows(config.body.slots, 'json', ['body', 'slots']);
  else if (config.body.type === 'FORM') rows(config.body.fields, 'form', ['body', 'fields']);
  else if (config.body.type === 'MULTIPART')
    config.body.fields.forEach((field, i) =>
      fields.set(field.inputKey, {
        location: field.type === 'ARTIFACT' ? 'artifact' : 'text',
        path: ['body', 'fields', i, 'inputKey'],
      }),
    );
  return fields;
}

export function callApiAcceptsType(location: CallApiInputLocation, type: unknown): boolean {
  const scalar = type === 'string' || type === 'number' || type === 'integer' || type === 'boolean';
  return ['path', 'bearer', 'apiKeyQuery', 'apiKeyHeader', 'artifact'].includes(location)
    ? type === 'string'
    : scalar;
}

export function isCallApiValueValid(value: unknown, location: CallApiInputLocation): boolean {
  if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean')
    return false;
  if (!callApiAcceptsType(location, typeof value)) return false;
  if (
    typeof value === 'number' &&
    (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER)
  )
    return false;
  if (typeof value === 'string' && !validUnicode(value)) return false;
  if (location === 'path')
    return (
      typeof value === 'string' &&
      value.startsWith('/') &&
      !value.startsWith('//') &&
      !/[\\?#\u0000-\u001f\u007f]/.test(value)
    );
  if (location === 'bearer')
    return typeof value === 'string' && value.length > 0 && !/[\s\u0000-\u001f\u007f]/u.test(value);
  if (location === 'apiKeyQuery' || location === 'artifact')
    return typeof value === 'string' && value.length > 0;
  if (location === 'apiKeyHeader' && (typeof value !== 'string' || !value.length)) return false;
  return (
    !['header', 'apiKeyHeader'].includes(location) ||
    !/[\u0000-\u0008\u000a-\u001f\u007f]/.test(String(value))
  );
}

/** Own properties only; no evaluation, implicit array indices or prototype traversal. */
export function resolveCallApiPointer(
  template: unknown,
  pointer: string,
): { value: unknown } | undefined {
  if (!pointer.startsWith('/')) return;
  let value: unknown = template;
  for (const encoded of pointer.slice(1).split('/')) {
    if (/~(?![01])/.test(encoded)) return;
    const key = encoded.replace(/~1/g, '/').replace(/~0/g, '~');
    if (value === null || typeof value !== 'object' || !Object.hasOwn(value, key)) return;
    if (Array.isArray(value) && !/^(0|[1-9]\d*)$/.test(key)) return;
    value = (value as Record<string, unknown>)[key];
  }
  return value === null || typeof value !== 'object' ? { value } : undefined;
}

export const CallApiConfigContract = z
  .unknown()
  .superRefine((value, ctx) => {
    if (!callApiConfigWithinEnvelope(value))
      ctx.addIssue({ code: 'custom', message: 'Request config exceeds its safe JSON envelope' });
  })
  .pipe(
    ConfigShape.superRefine((config, ctx) => {
      const issue = (path: Array<string | number>, message: string) =>
        ctx.addIssue({ code: 'custom', path, message });
      const outputNames = new Set<string>(CALL_API_BASE_OUTPUTS);
      for (const [index, field] of (config.responseFields ?? []).entries()) {
        const path = ['responseFields', index];
        if (outputNames.has(field.name))
          issue([...path, 'name'], 'Choose a unique response output name');
        outputNames.add(field.name);
        const hasDefault = Object.hasOwn(field, 'defaultValue');
        if (field.required ? hasDefault : !hasDefault)
          issue(
            [...path, 'defaultValue'],
            field.required
              ? 'Required fields cannot have a default'
              : 'Provide a typed default for an optional field',
          );
        if (
          hasDefault &&
          !(field.type === 'integer'
            ? typeof field.defaultValue === 'number' && Number.isSafeInteger(field.defaultValue)
            : typeof field.defaultValue === field.type)
        )
          issue([...path, 'defaultValue'], 'Default must match the response output type');
      }
      if (
        CALL_API_BASE_OUTPUTS.length + (config.responseFields?.length ?? 0) >
        WORKFLOW_INPUT_MAX_FIELDS
      )
        issue(['responseFields'], 'Response outputs exceed the shared field budget');
      if (['GET', 'HEAD'].includes(config.method) && config.body.type !== 'NONE')
        issue(['body'], 'This method requires No body');
      const keys = new Set(['requestPath']);
      const declared: Array<{ inputKey: string; path: Array<string | number> }> = [];
      for (const group of ['query', 'headers'] as const)
        config[group].forEach((r, i) =>
          declared.push({ inputKey: r.inputKey, path: [group, i, 'inputKey'] }),
        );
      if (config.authorization.type !== 'NONE')
        declared.push({
          inputKey: config.authorization.inputKey,
          path: ['authorization', 'inputKey'],
        });
      const bodyRows =
        config.body.type === 'JSON'
          ? config.body.slots
          : config.body.type === 'NONE'
            ? []
            : config.body.fields;
      bodyRows.forEach((r, i) =>
        declared.push({
          inputKey: r.inputKey,
          path: ['body', config.body.type === 'JSON' ? 'slots' : 'fields', i, 'inputKey'],
        }),
      );
      for (const { inputKey, path } of declared) {
        if (keys.has(inputKey)) issue(path, 'Each request field needs a distinct input key');
        keys.add(inputKey);
      }
      if (
        keys.size > WORKFLOW_INPUT_MAX_FIELDS ||
        config.query.length + config.headers.length + bodyRows.length > WORKFLOW_INPUT_MAX_FIELDS
      )
        issue([], 'Request exceeds the shared field budget');
      const headers = new Set<string>();
      config.headers.forEach(({ name }, i) => {
        const lower = name.toLowerCase();
        if (
          !CALL_API_HEADER_NAME_PATTERN.test(name) ||
          CALL_API_RESERVED_HEADERS.has(lower) ||
          lower.startsWith('proxy-') ||
          headers.has(lower)
        )
          issue(['headers', i, 'name'], 'Choose a unique header not managed by Runtime');
        headers.add(lower);
      });
      const auth = config.authorization;
      if (auth.type === 'API_KEY') {
        const lower = auth.name.toLowerCase();
        if (
          auth.placement === 'HEADER'
            ? !CALL_API_HEADER_NAME_PATTERN.test(auth.name) ||
              CALL_API_RESERVED_HEADERS.has(lower) ||
              lower.startsWith('proxy-') ||
              headers.has(lower)
            : config.query.some((r) => r.name === auth.name)
        )
          issue(['authorization', 'name'], 'API key name conflicts with the request');
      }
      if (config.body.type === 'JSON') {
        const pointers = new Set<string>();
        config.body.slots.forEach(({ pointer }, i) => {
          if (
            pointers.has(pointer) ||
            !resolveCallApiPointer(
              config.body.type === 'JSON' ? config.body.template : null,
              pointer,
            )
          )
            issue(['body', 'slots', i, 'pointer'], 'Select an existing scalar JSON value once');
          pointers.add(pointer);
        });
      }
    }),
  );

/** Named fields are guaranteed on success, including optional fields with typed defaults. */
export function callApiResponseOutputs(config: unknown): Map<string, string> {
  const parsed = CallApiConfigContract.safeParse(config);
  return new Map(
    parsed.success
      ? (parsed.data.responseFields ?? []).map((field) => [field.name, field.type])
      : [],
  );
}

export const NetworkRequirements = z
  .strictObject({
    schemaVersion: z.literal(CALL_API_NETWORK_SCHEMA_VERSION),
    destinations: z
      .array(
        z.strictObject({ origin: Text.refine(isCallApiOrigin), uploadsArtifacts: z.boolean() }),
      )
      .min(1),
  })
  .superRefine(({ destinations }, ctx) => {
    for (let i = 1; i < destinations.length; i++)
      if (destinations[i - 1].origin >= destinations[i].origin)
        ctx.addIssue({
          code: 'custom',
          path: ['destinations', i],
          message: 'Destinations must be unique and sorted',
        });
  });
export type NetworkRequirementsType = z.infer<typeof NetworkRequirements>;

/** Undefined for malformed frozen sources as well as graphs without this feature. */
export function deriveNetworkRequirements(
  nodes: ReadonlyArray<{ type: string; config?: unknown }>,
  definitions: ReadonlyArray<{
    type: string;
    runtimeHandler: string;
    capabilities?: string[];
    capabilityCodes?: string[];
  }>,
): NetworkRequirementsType | undefined {
  const byType = new Map(definitions.map((d) => [d.type, d]));
  const origins = new Map<string, boolean>();
  for (const node of nodes) {
    if (node.type !== CALL_API_TYPE) continue;
    const definition = byType.get(node.type);
    const config = CallApiConfigContract.safeParse(node.config);
    if (
      !config.success ||
      definition?.runtimeHandler !== CALL_API_TYPE ||
      !(definition.capabilities ?? definition.capabilityCodes)?.includes(CALL_API_TYPE)
    )
      return;
    const uploads =
      config.data.body.type === 'MULTIPART' &&
      config.data.body.fields.some((f) => f.type === 'ARTIFACT');
    origins.set(config.data.origin, (origins.get(config.data.origin) ?? false) || uploads);
  }
  if (!origins.size) return;
  return {
    schemaVersion: CALL_API_NETWORK_SCHEMA_VERSION,
    destinations: [...origins]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([origin, uploadsArtifacts]) => ({ origin, uploadsArtifacts })),
  };
}

/** Check known literal components only. Dynamic values are checked again by Runtime. */
export function callApiLiteralBudgetsValid(
  config: CallApiConfig,
  bindings: Record<string, unknown>,
): boolean {
  const known = (key: string): string | number | boolean | undefined => {
    const b = bindings[key];
    const value =
      b !== null && typeof b === 'object' && 'kind' in b && b.kind === 'LITERAL' && 'value' in b
        ? b.value
        : undefined;
    return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
      ? value
      : undefined;
  };
  const knownText = (key: string) => String(known(key) ?? '');
  for (const [key, field] of callApiInputs(config)) {
    const value = known(key);
    // The binding pass owns these errors; do not encode a malformed scalar here.
    if (value !== undefined && !isCallApiValueValid(value, field.location)) return true;
  }
  const params: Array<[string, string]> = config.query.map((r) => [r.name, knownText(r.inputKey)]);
  const auth = config.authorization;
  if (auth.type === 'API_KEY' && auth.placement === 'QUERY')
    params.push([auth.name, knownText(auth.inputKey)]);
  const path = known('requestPath');
  const encodedPath =
    typeof path === 'string'
      ? path
          .split('/')
          .map((segment) =>
            encodeURIComponent(segment)
              .replace(
                /[!'()*]/g,
                (character) => '%' + character.charCodeAt(0).toString(16).toUpperCase(),
              )
              .replace(/%(24|26|2B|3A|3D|40)/g, decodeURIComponent),
          )
          .join('/')
      : '/';
  const query = requestForm(params);
  if (
    Buffer.byteLength(config.origin + encodedPath + (query ? '?' + query : ''), 'utf8') >
    CALL_API_MAX_URL_BYTES
  )
    return false;
  let headers = 2;
  for (const r of config.headers)
    headers += Buffer.byteLength(`${r.name}: ${knownText(r.inputKey)}\r\n`, 'utf8');
  if (auth.type === 'BEARER')
    headers += Buffer.byteLength(`Authorization: Bearer ${knownText(auth.inputKey)}\r\n`, 'utf8');
  if (auth.type === 'API_KEY' && auth.placement === 'HEADER')
    headers += Buffer.byteLength(`${auth.name}: ${knownText(auth.inputKey)}\r\n`, 'utf8');
  if (headers > CALL_API_MAX_HEADER_BYTES) return false;
  if (config.body.type === 'FORM') {
    const fields = requestForm(
      config.body.fields.map((r) => [r.name, String(known(r.inputKey) ?? '')]),
    );
    if (Buffer.byteLength(fields, 'utf8') > CALL_API_MAX_TEXT_BODY_BYTES) return false;
  }
  if (config.body.type === 'JSON') {
    const template = structuredClone(config.body.template);
    for (const slot of config.body.slots) {
      const keys = slot.pointer
        .slice(1)
        .split('/')
        .map((k) => k.replace(/~1/g, '/').replace(/~0/g, '~'));
      let object: unknown = template;
      for (const key of keys.slice(0, -1)) object = (object as Record<string, unknown>)[key];
      Object.defineProperty(object, keys[keys.length - 1], {
        value: known(slot.inputKey) ?? 0,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    if (requestJsonBytes(template) > CALL_API_MAX_TEXT_BODY_BYTES) return false;
  }
  if (config.body.type === 'MULTIPART') {
    const minimumTextBytes = config.body.fields.reduce(
      (bytes, field) =>
        bytes +
        Buffer.byteLength(field.name, 'utf8') +
        (field.type === 'TEXT'
          ? Buffer.byteLength(String(known(field.inputKey) ?? ''), 'utf8')
          : 0),
      0,
    );
    if (minimumTextBytes > CALL_API_MAX_TEXT_BODY_BYTES) return false;
  }
  return requestJsonBytes(config) <= CALL_API_MAX_CONFIG_BYTES;
}
