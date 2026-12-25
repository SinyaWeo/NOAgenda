import { IsBoolean, IsInt, IsObject, IsOptional, IsString, IsUrl, MaxLength, Min } from 'class-validator';
import { MayBeLeftOut } from '../../../common/may-be-left-out';

const URL_OPTS = { protocols: ['http', 'https'], require_protocol: true, require_tld: false };

export class CreateWebhookDto {
  @IsUrl(URL_OPTS, { message: 'url must be a valid http(s) URL' })
  @MaxLength(2048)
  url!: string;

  /** Event name to subscribe to; "*" (the default) means all events. */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  event?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  secret?: string;

  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @IsOptional()
  @IsObject()
  config?: Record<string, unknown>;

  @IsOptional()
  @IsInt()
  @Min(1)
  projectId?: number;
}

export class UpdateWebhookDto {
  @MayBeLeftOut()
  @IsUrl(URL_OPTS, { message: 'url must be a valid http(s) URL' })
  @MaxLength(2048)
  url?: string;

  @MayBeLeftOut()
  @IsString()
  @MaxLength(100)
  event?: string;

  /** null (or an empty text) removes it: deliveries are not signed any more. */
  @IsOptional()
  @IsString()
  @MaxLength(255)
  secret?: string | null;

  @MayBeLeftOut()
  @IsBoolean()
  active?: boolean;

  @MayBeLeftOut()
  @IsObject()
  config?: Record<string, unknown>;
}
