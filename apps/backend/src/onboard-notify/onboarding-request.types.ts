import type { Request } from 'express';
import { OnboardingRecord } from './entities/onboarding-record.entity';

/**
 * An Express request after OnboardingTokenGuard has run.
 *
 * `ExecutionContext.getRequest()` is generic and returns `any` when called
 * without a type argument, which is what made every `req.params.token` and
 * `req.onboardingRecord` read an unsafe-member-access. Passing this type in
 * gives the guard, the decorator and the controllers a checked shape instead,
 * and means renaming the attached property breaks compilation rather than
 * silently yielding `undefined` at runtime.
 */
export interface OnboardingRequest extends Request {
  /**
   * Narrowed from Express' `string | string[]` index signature: `:token` is a
   * single path segment, so it is always a string when the route matched.
   */
  params: { token: string };

  /** Set by OnboardingTokenGuard. Absent on any route the guard does not cover. */
  onboardingRecord?: OnboardingRecord;
}
