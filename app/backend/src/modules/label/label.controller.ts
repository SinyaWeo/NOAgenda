import type { AuthRequest } from '../../common/auth-user';
import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  NotFoundException,
  ForbiddenException,
  Request,
  UseGuards,
} from '@nestjs/common';
import { LimitedTokens } from '../../common/decorators/limited-tokens.decorator';
import { TokenNeeds } from '../../common/decorators/token-needs.decorator';
import { NoApiTokenGuard } from '../auth/no-api-token.guard';
import { LabelService, canUseLabel } from './label.service';
import { Label } from './label.entity';
import { CreateLabelDto, UpdateLabelDto } from './dto/label.dto';

@Controller('labels')
export class LabelController {
  constructor(private readonly labelService: LabelService) {}

  @Get()
  @LimitedTokens('open')
  async findAll(@Request() req: AuthRequest): Promise<Label[]> {
    return this.labelService.findAll(req.user.userId);
  }

  @Get(':id')
  async findById(@Param('id') id: number, @Request() req: AuthRequest): Promise<Label> {
    const label = await this.labelService.findById(id);
    if (!label) throw new NotFoundException();
    if (!canUseLabel(label, req.user.userId)) throw new NotFoundException();
    return label;
  }

  @Post()
  @TokenNeeds('add')
  async create(@Body() body: CreateLabelDto, @Request() req: AuthRequest): Promise<Label> {
    return this.labelService.create({ title: body.title, color: body.color, createdBy: req.user.userId });
  }

  @Put(':id')
  async update(@Param('id') id: number, @Body() body: UpdateLabelDto, @Request() req: AuthRequest): Promise<Label> {
    const label = await this.labelService.findById(id);
    if (!label) throw new NotFoundException();
    // Built-in labels (createdBy null) are read-only for everyone; someone else's label is as if it did not exist.
    if (label.builtinKey != null) throw new ForbiddenException();
    if (label.createdBy !== req.user.userId) throw new NotFoundException();
    const updated = await this.labelService.update(id, { title: body.title, color: body.color });
    if (!updated) throw new NotFoundException();
    return updated;
  }

  @Delete(':id')
  @UseGuards(NoApiTokenGuard) // deleted for good, also from every task
  async remove(@Param('id') id: number, @Request() req: AuthRequest): Promise<void> {
    const label = await this.labelService.findById(id);
    if (!label) throw new NotFoundException();
    if (label.builtinKey != null) throw new ForbiddenException();
    if (label.createdBy !== req.user.userId) throw new NotFoundException();
    return this.labelService.remove(id);
  }
}
