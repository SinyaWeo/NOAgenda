import type { AuthRequest } from '../../common/auth-user';
import {
  BadRequestException,
  Body,
  Controller,
  Param,
  Post,
  Request,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { TokenNeeds } from '../../common/decorators/token-needs.decorator';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import { memoryStorage } from 'multer';
import { UTF8_FILE_NAMES } from '../../common/file-name';
import { OneAtATime } from '../../common/interceptors/one-at-a-time.interceptor';
import { ImportDto } from './dto/import.dto';
import { ImportService, type ImportResult } from './import.service';
import { IMPORT_SOURCES, IMPORT_UNREADABLE, MAX_IMPORT_FILE, type ImportSource } from './import.types';

@Controller('import')
export class ImportController {
  constructor(private readonly service: ImportService) {}

  /** `POST /import/trello|todoist|vikunja|csv` with the export as the multipart field `file`. */
  @Post(':source')
  @TokenNeeds('add')
  @Throttle({ default: { ttl: 3600000, limit: 30 } })
  @OneAtATime()
  @UseInterceptors(
    FileInterceptor('file', {
      ...UTF8_FILE_NAMES,
      storage: memoryStorage(),
      limits: { fileSize: MAX_IMPORT_FILE, files: 1 },
    }),
  )
  run(
    @Param('source') source: string,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() body: ImportDto,
    @Request() req: AuthRequest,
  ): Promise<ImportResult> {
    if (!(IMPORT_SOURCES as readonly string[]).includes(source)) throw new BadRequestException(IMPORT_UNREADABLE);
    if (!file?.buffer?.length) throw new BadRequestException(IMPORT_UNREADABLE);
    return this.service.run(source as ImportSource, file.buffer, req.user.userId, {
      name: body.name,
      fileName: file.originalname,
      parentId: body.parentId ?? null,
    });
  }
}
