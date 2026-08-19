import type { Request } from 'express';
import { UserRole } from '../../users/entities/user.entity';

/**
 * The authenticated principal JwtStrategy.validate() attaches to the request.
 *
 * Only the fields guards and decorators actually read are declared. Deliberately
 * NOT the full `User` entity: `validate()` may return a cached copy, and the
 * password column is `select: false`, so promising the whole entity here would
 * be promising more than the request is guaranteed to carry.
 */
export interface AuthenticatedUser {
  id: string;
  email: string;
  role: UserRole;
  isActive: boolean;
}

/**
 * An Express request behind JwtAuthGuard.
 *
 * `ExecutionContext.getRequest()` returns `any` when called without a type
 * argument — the source of most `no-unsafe-member-access` findings on
 * `request.user`. Passing this in makes `user` a checked shape, and optional
 * because a guard can run on a route where authentication has not happened yet.
 */
export interface AuthenticatedRequest extends Request {
  user?: AuthenticatedUser;
}
