import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Not, Repository } from 'typeorm';
import { Label } from './label.entity';
import { BUILTIN_LABELS } from './label.builtins';

@Injectable()
export class LabelService implements OnApplicationBootstrap {
  private readonly logger = new Logger(LabelService.name);

  constructor(
    @InjectRepository(Label)
    private readonly labelRepository: Repository<Label>,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      await this.syncBuiltins();
    } catch (err) {
      this.logger.error(`Could not create the built-in labels: ${(err as Error).message}`);
    }
  }

  async syncBuiltins(): Promise<void> {
    await syncBuiltinLabels(this.labelRepository);
  }

  /** The labels a user can pick: every built-in (first, in pack order) plus the user's own. */
  async findAll(userId: number): Promise<Label[]> {
    const [builtins, own] = await Promise.all([
      this.labelRepository.find({ where: { builtinKey: Not(IsNull()) }, order: { id: 'ASC' } }),
      this.labelRepository.find({ where: { createdBy: userId }, order: { title: 'ASC' } }),
    ]);
    const order = new Map<string, number>(BUILTIN_LABELS.map((b, i) => [b.key, i]));
    const rank = (l: Label) => order.get(l.builtinKey ?? '') ?? BUILTIN_LABELS.length;
    return [...builtins.sort((a, b) => rank(a) - rank(b)), ...own];
  }

  async findById(id: number): Promise<Label | null> {
    return this.labelRepository.findOne({ where: { id } });
  }

  /** Built-in rows by key (for templates and imports). */
  async findBuiltins(): Promise<Label[]> {
    return this.labelRepository.find({ where: { builtinKey: Not(IsNull()) } });
  }

  async create(label: Partial<Label>): Promise<Label> {
    const newLabel = this.labelRepository.create(label);
    return this.labelRepository.save(newLabel);
  }

  async update(id: number, data: Partial<Label>): Promise<Label | null> {
    await this.labelRepository.update(id, data);
    return this.findById(id);
  }

  async remove(id: number): Promise<void> {
    await this.labelRepository.delete(id);
  }
}

/** Whether `userId` may attach `label` to a task: built-ins always, personal labels only their own. */
export function canUseLabel(label: Pick<Label, 'createdBy' | 'builtinKey'>, userId: number): boolean {
  return label.builtinKey != null || label.createdBy === userId;
}

/** Creates missing built-in rows and refreshes title/colour of existing ones; never deletes (tasks use them). */
export async function syncBuiltinLabels(repo: Repository<Label>): Promise<Label[]> {
  const rows = await repo.findBy({ builtinKey: In(BUILTIN_LABELS.map((b) => b.key)) });
  const out: Label[] = [];
  for (const b of BUILTIN_LABELS) {
    const row = rows.find((r) => r.builtinKey === b.key);
    if (!row) {
      out.push(await repo.save(repo.create({ builtinKey: b.key, title: b.title, color: b.color })));
    } else {
      if (row.title !== b.title || row.color !== b.color) await repo.update(row.id, { title: b.title, color: b.color });
      out.push(Object.assign(row, { title: b.title, color: b.color }));
    }
  }
  return out;
}
