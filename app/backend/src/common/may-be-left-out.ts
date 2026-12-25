import { ValidateIf } from 'class-validator';

/** May be left out, but not null (`@IsOptional()` would let null through to the database). */
export const MayBeLeftOut = () => ValidateIf((_, value: unknown) => value !== undefined);
