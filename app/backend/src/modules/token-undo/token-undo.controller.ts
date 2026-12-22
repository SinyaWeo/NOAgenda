import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Request,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import type { AuthRequest } from '../../common/auth-user';
import { NoApiTokenGuard } from '../auth/no-api-token.guard';
import { UndoQueryDto, UndoRunDto } from './dto/token-undo.dto';
import { TokenUndoService, type UndoPreview, type UndoResultItem } from './token-undo.service';

/** Undo what an API token did. Only the signed-in user, never a token: an agent must not be able to undo itself away. */
@Controller('tokens/:tokenId/undo')
@UseGuards(NoApiTokenGuard)
export class TokenUndoController {
  constructor(private readonly undo: TokenUndoService) {}

  /** What would be undone, and what not and why; changes nothing. */
  @Get()
  preview(
    @Param('tokenId', ParseIntPipe) tokenId: number,
    @Query() q: UndoQueryDto,
    @Request() req: AuthRequest,
  ): Promise<UndoPreview> {
    return this.undo.preview(req.user.userId, tokenId, q.within);
  }

  @Post()
  @HttpCode(HttpStatus.OK)
  run(
    @Param('tokenId', ParseIntPipe) tokenId: number,
    @Body() body: UndoRunDto,
    @Request() req: AuthRequest,
  ): Promise<UndoResultItem[]> {
    const session = req.headers.authorization?.replace(/^bearer\s+/i, '');
    if (!session) throw new UnauthorizedException();
    return this.undo.run(req.user.userId, tokenId, body.entryIds, session);
  }
}
