import { z } from 'zod';
import { zDate } from '../../shared/utils/zod.ts';

export const LauncherProductEntitlement = z.object({
  id: z.uuid(),
  startsAt: zDate(),
  expiresAt: zDate().nullable(),
});

export const LauncherProductRelease = z.object({
  id: z.uuid(),
  version: z.string(),
  packageHash: z.string(),
  publishedAt: zDate(),
});

export const LauncherProductItem = z.object({
  productId: z.uuid(),
  name: z.string(),
  shortDescription: z.string().nullable(),
  thumbnailUrl: z.string().nullable(),
  publisherDisplayName: z.string(),
  entitlement: LauncherProductEntitlement,
  currentRelease: LauncherProductRelease,
});

export const LauncherProductListOutput = z.object({
  items: z.array(LauncherProductItem),
});

export type LauncherProductEntitlementType = z.infer<typeof LauncherProductEntitlement>;
export type LauncherProductReleaseType = z.infer<typeof LauncherProductRelease>;
export type LauncherProductItemType = z.infer<typeof LauncherProductItem>;
export type LauncherProductListOutputType = z.infer<typeof LauncherProductListOutput>;

// Beta items answer a different question from the public library, so they get their own
// shape rather than a nullable field bolted onto the public one. `entitlement` is null for
// the OWNER branch: the Publisher reaches their own beta through ownership, not a grant.
export const LauncherBetaRelease = LauncherProductRelease.extend({
  packageSize: z.number().int().nonnegative(),
  minimumLauncherVersion: z.string(),
  minimumRuntimeVersion: z.string(),
});

export const LauncherBetaItem = z.object({
  productId: z.uuid(),
  name: z.string(),
  shortDescription: z.string().nullable(),
  thumbnailUrl: z.string().nullable(),
  publisherDisplayName: z.string(),
  accessSource: z.enum(['INVITATION', 'OWNER']),
  entitlement: LauncherProductEntitlement.nullable(),
  currentBeta: LauncherBetaRelease,
});

export const LauncherBetaListOutput = z.object({ items: z.array(LauncherBetaItem) });

export type LauncherBetaItemType = z.infer<typeof LauncherBetaItem>;
export type LauncherBetaListOutputType = z.infer<typeof LauncherBetaListOutput>;
