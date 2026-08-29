import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { Request, Response } from 'express';

/**
 * Pull a Postgres SQLSTATE off whatever the database driver threw. TypeORM wraps
 * the pg error in a QueryFailedError but keeps the original under `driverError`
 * (and, on recent versions, copies `code` onto the wrapper too).
 */
function pgErrorCode(exception: unknown): string | undefined {
  if (!exception || typeof exception !== 'object') return undefined;
  const e = exception as { code?: unknown; driverError?: { code?: unknown } };
  const code = e.code ?? e.driverError?.code;
  return typeof code === 'string' ? code : undefined;
}

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    // A malformed id in the URL (e.g. /employees/not-a-uuid) reaches Postgres as
    // `invalid input syntax for type uuid` (SQLSTATE 22P02) and would otherwise
    // escape as an unhandled 500. It is a bad request, not a server fault.
    const pgCode = pgErrorCode(exception);

    const status =
      exception instanceof HttpException
        ? exception.getStatus()
        : pgCode === '22P02'
          ? HttpStatus.BAD_REQUEST
          : HttpStatus.INTERNAL_SERVER_ERROR;

    // A NestJS HttpException's own response body is already the object
    // { statusCode, message, error } (message may be a string, or a string[]
    // from ValidationPipe). Unwrap that inner `message` instead of nesting the
    // whole object under our own `message` key below -- otherwise every
    // client's `err.response.data.message` is an object rather than the
    // string it expects, which crashes any UI that renders it directly.
    const body =
      exception instanceof HttpException ? exception.getResponse() : null;
    const message =
      typeof body === 'string'
        ? body
        : body &&
            typeof body === 'object' &&
            'message' in (body as Record<string, unknown>)
          ? (body as Record<string, unknown>).message
          : exception instanceof HttpException
            ? exception.message
            : pgCode === '22P02'
              ? 'Malformed identifier in request'
              : 'Internal server error';

    response.status(status).json({
      statusCode: status,
      timestamp: new Date().toISOString(),
      path: request.url,
      message,
    });
  }
}
