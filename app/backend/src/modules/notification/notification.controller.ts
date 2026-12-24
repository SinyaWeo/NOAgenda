import type { AuthRequest } from '../../common/auth-user';
import { Controller, Get, Post, Delete, Body, Param, NotFoundException, Request, UseGuards } from '@nestjs/common';
import { NoApiTokenGuard } from '../auth/no-api-token.guard';
import { NotificationService } from './notification.service';
import { Notification } from './notification.entity';
import { CreateNotificationDto } from './dto/notification.dto';

@Controller('notifications')
export class NotificationController {
  constructor(private readonly notificationService: NotificationService) {}

  @Get()
  async findAll(@Request() req: AuthRequest): Promise<Notification[]> {
    return this.notificationService.findAll(req.user.userId);
  }

  @Get(':id')
  async findById(@Param('id') id: number, @Request() req: AuthRequest): Promise<Notification> {
    const notification = await this.notificationService.findById(id);
    if (!notification) throw new NotFoundException();
    if (notification.user?.id !== req.user.userId) throw new NotFoundException();
    return notification;
  }

  @Post()
  async create(@Body() body: CreateNotificationDto, @Request() req: AuthRequest): Promise<Notification> {
    // Notifications created via the API are always scoped to the requesting user
    return this.notificationService.create({ message: body.message, user: { id: req.user.userId } });
  }

  @Post('read/all')
  async markAllAsRead(@Request() req: AuthRequest): Promise<void> {
    return this.notificationService.markAllAsRead(req.user.userId);
  }

  @Post(':id/read')
  async markAsRead(@Param('id') id: number, @Request() req: AuthRequest): Promise<Notification> {
    const notification = await this.notificationService.findById(id);
    if (!notification) throw new NotFoundException();
    if (notification.user?.id !== req.user.userId) throw new NotFoundException();
    const updated = await this.notificationService.markAsRead(id);
    if (!updated) throw new NotFoundException();
    return updated;
  }

  @Delete(':id')
  @UseGuards(NoApiTokenGuard) // deleted for good, and some tell the owner what a token did
  async remove(@Param('id') id: number, @Request() req: AuthRequest): Promise<void> {
    const notification = await this.notificationService.findById(id);
    if (!notification) throw new NotFoundException();
    if (notification.user?.id !== req.user.userId) throw new NotFoundException();
    return this.notificationService.remove(id);
  }
}
