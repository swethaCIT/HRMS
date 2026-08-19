import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { OnboardingRecord } from '../entities/onboarding-record.entity';
import { OnboardingRequest } from '../onboarding-request.types';

/** The record OnboardingTokenGuard resolved and attached to the request. Only usable behind that guard. */
export const CurrentOnboardingRecord = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): OnboardingRecord => {
    const req = ctx.switchToHttp().getRequest<OnboardingRequest>();
    // Non-null: the decorator is only valid behind OnboardingTokenGuard, which
    // throws rather than letting an unresolved request reach a handler.
    return req.onboardingRecord!;
  },
);
