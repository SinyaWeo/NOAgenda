import { applyDecorators } from '@nestjs/common';
import { Matches } from 'class-validator';
import { SingleLine } from './single-line';
import { VisibleName } from './visible-name';

/** People sign in with either their username or their email address, so a username must not look like an address. */
export const USERNAME = /^[^@]*$/;

/** The username of a new account. Older accounts may have one that does not fit this; they keep it. */
export const IsUsername = () =>
  applyDecorators(VisibleName(255), SingleLine(), Matches(USERNAME, { message: '$property must not contain @' }));
