import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Res,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Response } from 'express';
import { OnboardingCredentialsService } from './onboarding-credentials.service';
import { PortalLoginDto } from './dto/portal-login.dto';
import { renderOnboardingFormPage } from './onboard-notify-public.page';

/**
 * The candidate portal — the link that goes in the welcome email.
 *
 * Deliberately mounted on its own `onboard-portal` prefix rather than under
 * `onboard-notify`: the HR controller declares `@Get(':id')` on that prefix,
 * so a `/onboard-notify/portal` route would be shadowed by it depending on
 * registration order, and the request would be rejected by JwtAuthGuard
 * instead of serving the page.
 *
 * Unlike the per-token deep link, this URL is the same for every candidate and
 * grants nothing on its own — the login id and password are the access check.
 */
@ApiExcludeController()
@Controller('onboard-portal')
export class OnboardPortalController {
  constructor(private readonly credentials: OnboardingCredentialsService) {}

  /** The sign-in page. Always 200s; all state is resolved client-side. */
  @Get()
  page(@Res() res: Response) {
    res.type('html').send(renderOnboardingFormPage('portal'));
  }

  /**
   * Rate-limited far tighter than the app default. The per-record lockout in
   * OnboardingCredentialsService stops an attacker grinding one candidate;
   * this throttle stops them spreading guesses across many references from a
   * single address.
   */
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  login(@Body() dto: PortalLoginDto) {
    return this.credentials.login(dto.loginId, dto.password);
  }
}
