import { Equals, IsBoolean, IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';
import { MayBeLeftOut } from '../../../common/may-be-left-out';
import { IsSaneDate } from '../../../common/is-sane-date';

export class CreateShareLinkDto {
  @IsInt()
  @Min(1)
  nodeId!: number;

  /** When the link stops working (ISO date-time, in the future); omitted = until revoked. */
  @IsOptional()
  @IsSaneDate()
  expiresAt?: string;

  /** Whoever has the link can read the documents too, also ones added later. */
  @MayBeLeftOut()
  @IsBoolean()
  includesDocuments?: boolean;

  /** The creator confirmed the warning about publishing outside the app. */
  @IsBoolean()
  @Equals(true)
  acknowledged!: boolean;
}

/** One document of the public view. */
export class ViewSharedDocumentDto {
  @IsString()
  @MaxLength(64)
  token!: string;

  @IsInt()
  @Min(1)
  documentId!: number;
}

/** The public view: the raw token from the link (checked for its exact shape by the service). */
export class ViewShareLinkDto {
  @IsString()
  @MaxLength(64)
  token!: string;
}
