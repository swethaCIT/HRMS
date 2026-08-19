import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import {
  AuthenticatedRequest,
  AuthenticatedUser,
} from '../types/authenticated-request';

/**
 * `@CurrentUser()` yields the whole principal; `@CurrentUser('id')` yields one
 * field of it. The key is constrained to `keyof AuthenticatedUser`, so a typo
 * like `@CurrentUser('userId')` is now a compile error rather than `undefined`
 * arriving in a service and being written to a column.
 */
export const CurrentUser = createParamDecorator(
  (data: keyof AuthenticatedUser | undefined, ctx: ExecutionContext) => {
    const request = ctx.switchToHttp().getRequest<AuthenticatedRequest>();
    const user = request.user;
    return data ? user?.[data] : user;
  },
);
