import { applyDecorators } from '@nestjs/common';
import { IsDateString, ValidateBy } from 'class-validator';

/** Outside these years a date is a typo, and everything that counts from it (repeats, calendars) makes no sense. */
export const MIN_YEAR = 1900;
export const MAX_YEAR = 2200;

export const isSaneYear = (year: number) => year >= MIN_YEAR && year <= MAX_YEAR;

/** An ISO date (`@IsDateString()`) in a year someone can mean. */
export function IsSaneDate(): PropertyDecorator {
  return applyDecorators(
    IsDateString(),
    ValidateBy({
      name: 'isSaneDate',
      validator: {
        validate: (value) => typeof value === 'string' && isSaneYear(new Date(value).getUTCFullYear()),
        defaultMessage: () => `The date must be between the years ${MIN_YEAR} and ${MAX_YEAR}`,
      },
    }),
  );
}
