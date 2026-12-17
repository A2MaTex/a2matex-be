/**
 * A package that can never be built from this input.
 *
 * Separate from every other error the build can throw, because the build service treats a
 * thrown error as transient and asks the queue to retry. For input that is simply wrong —
 * a runtime floor below what the compiled IR needs, a malformed Runtime IR — retrying
 * produces the same result forever: the release sits at BUILDING, no email goes out, and
 * the message quietly dead-letters.
 */
export class PackageInputInvalidError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PackageInputInvalidError';
  }
}
