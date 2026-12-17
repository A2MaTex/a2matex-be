import { createHash } from 'node:crypto';

/** Count Go encoding/json's compact UTF-8 representation without changing stored JSON. */
export function goJsonBytes(value: unknown): number {
  let negativeZeros = 0;
  const encoded = JSON.stringify(value, (_key, child: unknown) => {
    if (Object.is(child, -0)) negativeZeros++;
    return child;
  });
  const escaped = encoded.replace(
    /[<>&\u2028\u2029]/g,
    (character) => '\\u' + character.charCodeAt(0).toString(16).padStart(4, '0'),
  );
  return Buffer.byteLength(escaped, 'utf8') + negativeZeros;
}

function normalizeForCanonicalJson(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(normalizeForCanonicalJson);
  }

  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, normalizeForCanonicalJson((value as Record<string, unknown>)[key])]),
    );
  }

  return value;
}

export function canonicalJson(value: unknown) {
  return JSON.stringify(normalizeForCanonicalJson(value));
}

export function sha256Hex(value: unknown) {
  return createHash('sha256').update(canonicalJson(value)).digest('hex');
}

export function isRuntimeVersionCompatible(currentVersion: string, minimumVersion: string) {
  const current = currentVersion.split('.').map(Number);
  const minimum = minimumVersion.split('.').map(Number);

  for (let index = 0; index < 3; index += 1) {
    if (current[index] > minimum[index]) {
      return true;
    }
    if (current[index] < minimum[index]) {
      return false;
    }
  }

  return true;
}
