// Which distribution channel a Submission, ProductRelease or Entitlement belongs to.
// One enum rather than three: the three are always compared against each other when
// authorizing a download or a lease, so separate enums would only add conversions.
export const ReleaseChannel = {
  PUBLIC: 'PUBLIC',
  PRIVATE: 'PRIVATE',
} as const;

export type ReleaseChannelValue = (typeof ReleaseChannel)[keyof typeof ReleaseChannel];

export const InvitationStatus = {
  PENDING: 'PENDING',
  ACCEPTED: 'ACCEPTED',
  CANCELLED: 'CANCELLED',
} as const;

export type InvitationStatusValue = (typeof InvitationStatus)[keyof typeof InvitationStatus];
