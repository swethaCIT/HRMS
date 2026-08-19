import {
  Controller,
  Post,
  Get,
  Body,
  HttpCode,
  HttpStatus,
  UseGuards,
  Req,
  ForbiddenException,
} from '@nestjs/common';
import type { Request } from 'express';
import { ApiTags, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { ConfigService } from '@nestjs/config';
import { Throttle } from '@nestjs/throttler';
import { AuthService } from './auth.service';
import { LoginDto } from './dto/login.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import { CreateUserDto } from '../users/dto/create-user.dto';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { EmployeesService } from '../employees/employees.service';
import { User } from '../users/entities/user.entity';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly employeesService: EmployeesService,
    private readonly config: ConfigService,
  ) {}

  /**
   * Self-service account creation. **Disabled unless ALLOW_PUBLIC_REGISTRATION
   * is set**, and off by default.
   *
   * Nothing in the product calls this. Accounts are provisioned by an admin
   * through POST /users plus POST /employees; candidate onboarding collects
   * details via the portal but deliberately creates no login of its own.
   * This endpoint only ever created a User, leaving a half-provisioned account
   * whose owner could sign in but had no employee record — every personal
   * endpoint then 403'd on an `undefined` id.
   *
   * Worse, it was an unauthenticated way into a company's HR system: a stranger
   * could mint a valid token and read the staff directory. That second half is
   * now also fixed at the source (see employee-visibility.ts), but an open
   * registration endpoint on an HRMS is not something to leave switched on.
   */
  @Post('register')
  @ApiOperation({
    summary:
      'Self-service registration (disabled unless ALLOW_PUBLIC_REGISTRATION=true)',
  })
  register(@Body() dto: CreateUserDto, @Req() req: Request) {
    const allowed =
      String(
        this.config.get('ALLOW_PUBLIC_REGISTRATION') ?? '',
      ).toLowerCase() === 'true';
    if (!allowed) {
      throw new ForbiddenException(
        'Self-service registration is disabled. Ask HR to send you an onboarding invite.',
      );
    }
    return this.authService.register(dto, {
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  // Credential endpoints get their own tight limit. The global 300/60s ceiling
  // is sized for a chatty mobile client and is far too generous for brute force.
  @Post('login')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  login(@Body() dto: LoginDto, @Req() req: Request) {
    return this.authService.login(dto, {
      ip:
        (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() ||
        req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  /**
   * Exchange a refresh token for a new access token. The refresh token is
   * ROTATED, so the one presented here stops working immediately — replaying it
   * is treated as theft and ends every session in that family.
   */
  @Post('refresh')
  @Throttle({ default: { limit: 30, ttl: 300_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Exchange a refresh token for a new access token' })
  refresh(@Body() dto: RefreshTokenDto, @Req() req: Request) {
    return this.authService.refresh(dto.refresh_token, {
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  /** End this session. Always succeeds, so a client can sign out offline-ish. */
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Revoke a refresh token (sign out)' })
  logout(@Body() dto: RefreshTokenDto) {
    return this.authService.logout(dto.refresh_token);
  }

  @Post('forgot-password')
  @Throttle({ default: { limit: 5, ttl: 300_000 } })
  @HttpCode(HttpStatus.OK)
  forgotPassword(@Body() dto: ForgotPasswordDto) {
    return this.authService.forgotPassword(dto.email);
  }

  @Post('reset-password')
  @Throttle({ default: { limit: 10, ttl: 300_000 } })
  @HttpCode(HttpStatus.OK)
  resetPassword(@Body() dto: ResetPasswordDto) {
    return this.authService.resetPassword(dto.email, dto.otp, dto.password);
  }

  /** Profile of the signed-in user + their employee record. */
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @Get('me')
  async me(@CurrentUser() user: User) {
    const employee = await this.employeesService.findByUserId(user.id);
    return {
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
        isActive: user.isActive,
      },
      employee,
    };
  }
}
