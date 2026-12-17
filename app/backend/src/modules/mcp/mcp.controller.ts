import type { Response } from 'express';
import { All, Controller, Request, Res, UseGuards } from '@nestjs/common';
import type { AuthRequest } from '../../common/auth-user';
import { AllowReadOnlyToken } from '../../common/decorators/allow-read-only-token.decorator';
import { NotInDemoGuard } from '../../common/guards/not-in-demo.guard';
import { McpGuard } from './mcp.guard';
import { McpService } from './mcp.service';

/** One address for AI agents: MCP over Streamable HTTP, `Authorization: Bearer noa_...`. */
@Controller('mcp')
@UseGuards(NotInDemoGuard, McpGuard)
@AllowReadOnlyToken()
export class McpController {
  constructor(private readonly mcp: McpService) {}

  /** POST carries the messages; the SDK answers any other method with 405. */
  @All()
  handle(@Request() req: AuthRequest, @Res() res: Response): Promise<void> {
    return this.mcp.handle(req, res);
  }
}
