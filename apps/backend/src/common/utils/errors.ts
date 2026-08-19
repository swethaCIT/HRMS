/**
 * Narrowing helpers for values caught in a `catch`.
 *
 * TypeScript types a caught value as `unknown`, and the codebase's usual
 * workaround — `catch (err: any)` followed by `err.message` — is what most of
 * the `no-unsafe-member-access` findings are. Annotating the binding `any`
 * silences the compiler but throws away the one guarantee worth having: that
 * nothing is known about a thrown value until it has been checked. Anything
 * can be thrown in JavaScript, including a string, `undefined`, or a rejected
 * promise carrying a plain object.
 *
 * These take `unknown` and return something safe, so call sites keep reading
 * the way they did without the cast.
 */

/**
 * Best-effort human-readable message for any thrown value.
 *
 * Falls back to the given default rather than the string "undefined", which is
 * what `String(err?.message)` produces for a non-Error throw and which has a
 * habit of reaching users and log lines verbatim.
 */
export function errorMessage(err: unknown, fallback = 'unknown error'): string {
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === 'string' && err) return err;
  if (typeof err === 'object' && err !== null && 'message' in err) {
    const message = err.message;
    if (typeof message === 'string' && message) return message;
  }
  return fallback;
}

/**
 * HTTP status carried by a thrown value, defaulting to 500.
 *
 * Nest's HttpException exposes `status`; some libraries use `statusCode`. Both
 * are checked, and anything else — a plain `throw 'boom'`, a rejected promise
 * with no shape — is treated as a server error, which is what it is.
 */
export function httpStatusOf(err: unknown, fallback = 500): number {
  if (typeof err !== 'object' || err === null) return fallback;
  const e = err as Record<string, unknown>;
  if (typeof e.status === 'number') return e.status;
  if (typeof e.statusCode === 'number') return e.statusCode;
  return fallback;
}

/**
 * A driver error carrying a SQLSTATE code. `pg` sets `code` on the error it
 * rejects with; TypeORM passes it through untouched, so this is how unique
 * violations (`23505`) are distinguished from real failures.
 */
export interface DatabaseError {
  code?: string;
  detail?: string;
  message?: string;
}

export function asDatabaseError(err: unknown): DatabaseError {
  if (typeof err !== 'object' || err === null) return {};
  const e = err as Record<string, unknown>;
  return {
    code: typeof e.code === 'string' ? e.code : undefined,
    detail: typeof e.detail === 'string' ? e.detail : undefined,
    message: typeof e.message === 'string' ? e.message : undefined,
  };
}

/**
 * True when the error is Postgres' unique-violation and its detail mentions
 * `column`. The column check matters: a table can carry several unique
 * indexes, and retrying a generated value only helps for the one that is
 * actually generated.
 */
export function isUniqueViolation(err: unknown, column?: string): boolean {
  const e = asDatabaseError(err);
  if (e.code !== '23505') return false;
  if (!column) return true;
  return `${e.detail ?? ''}${e.message ?? ''}`.includes(column);
}
