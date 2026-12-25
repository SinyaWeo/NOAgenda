import { omit } from '../../common/omit';
import type { AuthRequest } from '../../common/auth-user';
import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  Query,
  Request,
  BadRequestException,
  NotFoundException,
  HttpCode,
  HttpStatus,
  UseGuards,
} from '@nestjs/common';
import { NoApiTokenGuard } from '../auth/no-api-token.guard';
import { Throttle } from '@nestjs/throttler';
import { WebhookService } from './webhook.service';
import { WebhookDispatcher, DeliveryResult } from './webhook-dispatcher.service';
import { Webhook } from './webhook.entity';
import { NodeAccessService } from '../node/node-access.service';
import { CreateWebhookDto, UpdateWebhookDto } from './dto/webhook.dto';
import { UserService } from '../user/user.service';
import type { UserSummary } from '../../common/public-user';
import { NotInDemoGuard } from '../../common/guards/not-in-demo.guard';
import { assertPublicHttpUrl } from '../../common/url-guard';

/** A project webhook as Managers see it: who set it up, and whether it stopped because they no longer manage the project or
 * their account is locked. */
export type ProjectWebhookView = MaskedWebhook & { author: UserSummary | null; stopped: boolean };

export const SECRET_FOR_NEW_URL = 'Enter the signing secret again for the new address, or remove it';

/** The signing secret is write-only: responses say whether one is set, never what it is. */
export type MaskedWebhook = Omit<Webhook, 'secret'> & { hasSecret: boolean };

function maskSecret(w: Webhook): MaskedWebhook {
  return { ...omit(w, 'secret'), hasSecret: !!w.secret };
}

@Controller('webhooks')
export class WebhookController {
  constructor(
    private readonly webhookService: WebhookService,
    private readonly access: NodeAccessService,
    private readonly dispatcher: WebhookDispatcher,
    private readonly users: UserService,
  ) {}

  /**
   * User webhooks belong to their owner only. Project webhooks (which expose
   * secrets) require ADMIN on the project.
   */
  private async assertCan(webhook: Webhook, userId: number): Promise<void> {
    if (webhook.projectId != null) return this.access.assertAdmin(userId, webhook.projectId);
    if (webhook.userId == null || webhook.userId !== userId) throw new NotFoundException();
  }

  @Get()
  async findAll(@Request() req: AuthRequest, @Query('projectId') projectId?: string): Promise<MaskedWebhook[]> {
    if (projectId) {
      await this.access.assertAdmin(req.user.userId, Number(projectId));
      return this.ofProject(await this.webhookService.findAll({ projectId: Number(projectId) }));
    }
    // user-level webhooks: no projectId
    return (await this.webhookService.findAll({ userId: req.user.userId })).map(maskSecret);
  }

  private async ofProject(hooks: Webhook[]): Promise<ProjectWebhookView[]> {
    const authors = await this.users.summaries(hooks.flatMap((h) => (h.createdBy != null ? [h.createdBy] : [])));
    const reachable = await this.users.reachable(hooks.flatMap((h) => (h.createdBy != null ? [h.createdBy] : [])));
    return Promise.all(
      hooks.map(async (h) => ({
        ...maskSecret(h),
        author: (h.createdBy != null && authors.get(h.createdBy)) || null,
        stopped: (h.createdBy != null && !reachable.has(h.createdBy)) || !(await this.dispatcher.stillManaged(h)),
      })),
    );
  }

  @Get(':id')
  async findById(@Param('id') id: number, @Request() req: AuthRequest): Promise<Webhook | null> {
    const webhook = await this.webhookService.findById(id);
    if (!webhook) throw new NotFoundException();
    await this.assertCan(webhook, req.user.userId);
    return maskSecret(webhook);
  }

  // A lasting channel (it would keep working after the token is revoked): interactive sessions only.
  @Post()
  @UseGuards(NoApiTokenGuard, NotInDemoGuard)
  async create(@Request() req: AuthRequest, @Body() body: CreateWebhookDto): Promise<Webhook> {
    const projectId = body.projectId;
    if (projectId !== undefined) await this.access.assertAdmin(req.user.userId, projectId);
    await assertPublicHttpUrl(body.url);
    return maskSecret(
      await this.webhookService.create({
        url: body.url,
        event: body.event ?? '*',
        secret: body.secret,
        active: body.active,
        config: body.config,
        projectId,
        userId: projectId !== undefined ? undefined : req.user.userId,
        createdBy: projectId !== undefined ? req.user.userId : null,
      }),
    );
  }

  // A lasting channel (it would keep working after the token is revoked): interactive sessions only.
  @Put(':id')
  @UseGuards(NoApiTokenGuard, NotInDemoGuard)
  async update(
    @Param('id') id: number,
    @Body() body: UpdateWebhookDto,
    @Request() req: AuthRequest,
  ): Promise<Webhook | null> {
    const webhook = await this.webhookService.findById(id);
    if (!webhook) throw new NotFoundException();
    await this.assertCan(webhook, req.user.userId);
    const moved = body.url !== undefined && body.url !== webhook.url;
    // Or whoever changes the address would receive messages signed with a secret somebody else set, and could pass them
    // off as genuine at the address before.
    if (moved && webhook.secret && body.secret === undefined) throw new BadRequestException(SECRET_FOR_NEW_URL);
    if (body.url !== undefined) await assertPublicHttpUrl(body.url);
    // A new address starts without the failures of the one before, and switching it back on gives it a clean slate (it
    // may have been switched off after repeated failures).
    // Whoever saves a project webhook answers for it from now on (`Webhook.createdBy`).
    const updated = await this.webhookService.update(id, {
      ...body,
      ...(body.secret !== undefined ? { secret: body.secret || null } : {}),
      ...(moved
        ? { failureCount: 0, failingSince: null, lastError: null, lastStatus: null, lastDeliveryAt: null }
        : {}),
      ...(body.active ? { failureCount: 0, failingSince: null, droppedAt: null, suspendedAt: null } : {}),
      ...(webhook.projectId != null ? { createdBy: req.user.userId } : {}),
    });
    return updated ? maskSecret(updated) : null;
  }

  /** Send a `ping` to the webhook now and report what its server answered. */
  @Post(':id/test')
  @UseGuards(NotInDemoGuard)
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  @HttpCode(HttpStatus.OK)
  async test(@Param('id') id: number, @Request() req: AuthRequest): Promise<DeliveryResult> {
    const webhook = await this.webhookService.findById(id);
    if (!webhook) throw new NotFoundException();
    await this.assertCan(webhook, req.user.userId);
    return this.dispatcher.sendTest(webhook);
  }

  @Delete(':id')
  @UseGuards(NoApiTokenGuard) // deleted for good, with its signing secret
  async remove(@Param('id') id: number, @Request() req: AuthRequest): Promise<void> {
    const webhook = await this.webhookService.findById(id);
    if (!webhook) throw new NotFoundException();
    await this.assertCan(webhook, req.user.userId);
    return this.webhookService.remove(id);
  }
}
