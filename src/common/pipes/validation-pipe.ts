import type { ValidationError } from '@nestjs/common';
import { BadRequestException, ValidationPipe } from '@nestjs/common';

/**
 * The app's request validation. main.ts installs it globally; X402Guard runs
 * the same rules before settling a payment, so a request the route would
 * refuse is never charged, and both answer with the same error body.
 */
export function createValidationPipe(): ValidationPipe {
  return new ValidationPipe({
    whitelist: true,
    transform: true,
    exceptionFactory: (errors: ValidationError[]) =>
      new BadRequestException({
        message: 'Validation failed',
        details: errors.map((error) => ({
          field: error.property,
          constraints: error.constraints,
        })),
      }),
  });
}
