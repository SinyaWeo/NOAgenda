import type { AuthRequest } from '../../common/auth-user';
import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  ParseIntPipe,
  Post,
  Request,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/public.decorator';
import { NotInDemoGuard } from '../../common/guards/not-in-demo.guard';
import { NoApiTokenGuard } from '../auth/no-api-token.guard';
import { CreateShareLinkDto, ViewShareLinkDto, ViewSharedDocumentDto } from './dto/share-link.dto';
import {
  ShareLinkService,
  type MyShareLink,
  type ShareLinkInfo,
  type ShareLinksOfNode,
  type SharedDocumentText,
  type SharedView,
} from './share-link.service';

/**
 * What a link shows: no session, the secret token is the credential. It travels in the request body, never
 * in a URL: the page keeps it in the fragment (`/shared#nos_...`), which browsers do not send, so it stays
 * out of web server, proxy and API access logs.
 */
@Controller('shared')
export class SharedViewController {
  constructor(private readonly service: ShareLinkService) {}

  @Public()
  @Throttle({ default: { ttl: 60000, limit: 60 } })
  @Post()
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @Header('X-Robots-Tag', 'noindex, nofollow')
  @Header('Referrer-Policy', 'no-referrer')
  async view(@Body() body: ViewShareLinkDto): Promise<SharedView> {
    const view = await this.service.view(body.token);
    if (!view) throw new NotFoundException();
    return view;
  }

  /** The text of one document the link shows. Apart from the view, which stays small however much they hold. */
  @Public()
  @Throttle({ default: { ttl: 60000, limit: 60 } })
  @Post('document')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @Header('X-Robots-Tag', 'noindex, nofollow')
  @Header('Referrer-Policy', 'no-referrer')
  async document(@Body() body: ViewSharedDocumentDto): Promise<SharedDocumentText> {
    const found = await this.service.viewDocument(body.token, body.documentId);
    if (!found) throw new NotFoundException();
    return found;
  }
}

/** Managing share links needs an interactive login (publishing outside the app is a deliberate act). */
@Controller('share-links')
@UseGuards(NoApiTokenGuard)
export class ShareLinkController {
  constructor(private readonly service: ShareLinkService) {}

  /** All links the caller created. */
  @Get()
  mine(@Request() req: AuthRequest): Promise<MyShareLink[]> {
    return this.service.mine(req.user.userId);
  }

  /** The links of one project or task (empty for anyone but its owner). */
  @Get('node/:nodeId')
  forNode(@Param('nodeId', ParseIntPipe) nodeId: number, @Request() req: AuthRequest): Promise<ShareLinksOfNode> {
    return this.service.forNode(req.user.userId, nodeId);
  }

  @Post()
  @UseGuards(NotInDemoGuard)
  @HttpCode(HttpStatus.CREATED)
  create(@Body() body: CreateShareLinkDto, @Request() req: AuthRequest): Promise<ShareLinkInfo & { rawToken: string }> {
    return this.service.create(req.user.userId, body.nodeId, body);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Param('id', ParseIntPipe) id: number, @Request() req: AuthRequest): Promise<void> {
    return this.service.remove(req.user.userId, id);
  }
}
