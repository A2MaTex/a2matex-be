// Private builds only. STRICT_SEMANTIC_VERSION_PATTERN stays untouched: node-catalog,
// studio-release and workflow-compiler all share it and none of them accept a suffix.
//
// This pattern rejects a plain three-number version on purpose, so a private release can
// never carry a version that reads like a public one even if the generator misbehaves.
export const PRIVATE_BETA_VERSION_PATTERN =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)-beta\.(0|[1-9]\d*)$/;

export const PRIVATE_BETA_VERSION_PREFIX = '0.0.1-beta.';

export const PRIVATE_BETA_DEFAULT_CHANGELOG = 'Beta build';

// A private beta is handed to a named tester by the Publisher, so the floor is open.
// Known cost: a tester on an older client downloads a package it cannot run and finds out
// at execution time rather than being told to update. Accepted 2026-12-16.
export const PRIVATE_BETA_MIN_LAUNCHER_VERSION = '0.0.0';
export const PRIVATE_BETA_MIN_RUNTIME_VERSION = '0.0.0';

// The review block exists because the public schema demands one. Nothing reads it: a
// private submission is approved by the scan, never by a person.
export const PRIVATE_BETA_REVIEW_CONTEXT: {
  purpose: string;
  testInstructions: string;
  knownLimitations: string[];
} = {
  purpose: 'Private beta build',
  testInstructions: 'Automatically approved after a passing scan. No marketplace review.',
  knownLimitations: [],
};

export const PRIVATE_BETA_CHANGELOG_MAX_LENGTH = 2_000;

// Bounds how many invitations one Publisher can create in a window. It does not bound
// failed email lookups — those write nothing to count. What keeps those contained is the
// ownership check running before the lookup: only the owner of the shared Product reaches it.
export const INVITATION_RATE_LIMIT = 20;
export const INVITATION_RATE_WINDOW_MS = 60 * 60 * 1000;

// Findings beyond this are counted, not listed: a scan can return many and an email is not
// where someone works through them. Studio shows the full list.
export const PRIVATE_BETA_EMAIL_MAX_FINDINGS = 10;

// Written into the audit trail, so it is bounded like any other stored string.
export const PRIVATE_BETA_REVOKE_REASON_MAX_LENGTH = 500;

// Lives here, not in post-scan.service.ts, so a test can read the real values without
// loading the service — which pulls in the email service and, through it, config.ts.
export const PostScanOutcome = {
  NOT_PRIVATE: 'NOT_PRIVATE',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
  PENDING: 'PENDING',
  RETRY: 'RETRY',
} as const;

export type PostScanOutcomeType = (typeof PostScanOutcome)[keyof typeof PostScanOutcome];
