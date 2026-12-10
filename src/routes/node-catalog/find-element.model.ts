import { z } from 'zod';
import {
  FindElementDirection,
  FindElementOperator,
  MAX_SWIPE_DURATION_MS,
} from './node-catalog.constant.ts';

export const FindElementConfigContract = z.strictObject({
  match: z.enum(FindElementOperator),
  search: z.strictObject({
    direction: z.enum(FindElementDirection),
    maxScrolls: z.number().int().min(0),
    searchTimeoutMs: z.number().int().positive(),
    distancePercent: z.number().int().min(1).max(100),
    durationMs: z.number().int().min(1).max(MAX_SWIPE_DURATION_MS),
    settleMs: z.number().int().min(0),
  }),
});

// Shared by both static inputs. Preserve Android's exact ID and Unicode keyword;
// reject lone surrogates so the compiled JSON can be consumed identically by Go.
export function isFindElementInputValid(value: string | number | boolean): boolean {
  return typeof value === 'string' && value.length > 0 && !/[\uD800-\uDFFF]/u.test(value);
}
