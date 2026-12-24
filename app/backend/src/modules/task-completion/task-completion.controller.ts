import type { AuthRequest } from '../../common/auth-user';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Post,
  Request,
  UseGuards,
} from '@nestjs/common';
import { LimitedTokens } from '../../common/decorators/limited-tokens.decorator';
import { NoApiTokenGuard } from '../auth/no-api-token.guard';
import { UndoCompletionDto } from './dto/undo-completion.dto';
import { NodeAccessService } from '../node/node-access.service';
import { CompletionHistory, TaskCompletionService } from './task-completion.service';

@LimitedTokens('nodes')
@Controller('tasks')
export class TaskCompletionController {
  constructor(
    private readonly completions: TaskCompletionService,
    private readonly access: NodeAccessService,
  ) {}

  /** GET /tasks/:id/completions: how often this repeating task was completed. */
  @Get(':id/completions')
  async history(@Param('id', ParseIntPipe) id: number, @Request() req: AuthRequest): Promise<CompletionHistory> {
    await this.access.assertRead(req.user.userId, id);
    return this.completions.history(id);
  }

  /** Take back a completion an API token made (`modules/token-undo`): session only, it removes history for good. */
  @Post(':id/completions/:completionId/undo')
  @UseGuards(NoApiTokenGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  async undo(
    @Param('id', ParseIntPipe) id: number,
    @Param('completionId', ParseIntPipe) completionId: number,
    @Body() body: UndoCompletionDto,
    @Request() req: AuthRequest,
  ): Promise<void> {
    await this.access.assertWrite(req.user.userId, id);
    return this.completions.undo(id, completionId, body);
  }
}
