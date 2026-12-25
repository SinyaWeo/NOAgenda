import { BadRequestException, Injectable } from '@nestjs/common';
import { NodeType, type NodeStatus } from '../node/node.entity';
import { NodeAccessService } from '../node/node-access.service';
import { NodeService } from '../node/node.service';
import { TemplateService } from '../template/template.service';
import { Translator } from '../../i18n/translator.service';
import { toTemplateTree } from './import-tree';
import { IMPORT_WRONG_PARENT, type ImportParser, type ImportSource, type SkipReason } from './import.types';
import { decodeImport, detectSource, type ImportEncoding } from './import-input';
import { parseTrello } from './parsers/trello';
import { parseTodoist } from './parsers/todoist';
import { parseVikunja } from './parsers/vikunja';
import { parseGenericCsv } from './parsers/csv-generic';

const PARSERS: Record<ImportSource, ImportParser> = {
  trello: parseTrello,
  todoist: parseTodoist,
  vikunja: parseVikunja,
  csv: parseGenericCsv,
};

export interface ImportResult {
  id: number;
  name: string;
  projects: number;
  tasks: number;
  /** The importer that read the file: the chosen one, or the one its structure matched. */
  source: ImportSource;
  /** True when the file was recognised as another export than the chosen one. */
  detected: boolean;
  /** How the file was read: UTF-8, or Windows-1250 when it was not valid UTF-8. */
  encoding: ImportEncoding;
  /** What was left out (or kept without a value), by reason. */
  skipped: Partial<Record<SkipReason, number>>;
}

@Injectable()
export class ImportService {
  constructor(
    private readonly templates: TemplateService,
    private readonly translator: Translator,
    private readonly access: NodeAccessService,
    private readonly nodes: NodeService,
  ) {}

  /**
   * Create a new project from an export, in one transaction. It goes at the top level or under a project
   * the user may write to (the same rule as creating a project there). Every task is assigned to the user.
   */
  async run(
    source: ImportSource,
    file: Buffer,
    userId: number,
    opts: { name?: string; fileName?: string; parentId?: number | null },
  ): Promise<ImportResult> {
    const parentId = opts.parentId ?? null;
    if (parentId !== null) {
      await this.access.assertCanUseAsParent(userId, parentId);
      const parent = await this.nodes.findById(parentId);
      if (!parent || parent.type !== NodeType.PROJECT) throw new BadRequestException(IMPORT_WRONG_PARENT);
    }

    const { content, encoding } = decodeImport(file);
    // The file's own structure wins over the choice (a Todoist CSV picked as "spreadsheet" would lose its
    // sections and nesting); a file that matches nothing goes to the chosen importer, which refuses it.
    const used = detectSource(content) ?? source;
    const skipped: Partial<Record<SkipReason, number>> = {};
    const skip = (reason: SkipReason, count = 1) => {
      skipped[reason] = (skipped[reason] ?? 0) + count;
    };

    const { language, timeZone } = await this.templates.userSettings(userId);
    const parsed = PARSERS[used](content, timeZone, skip);
    const plan = toTemplateTree(
      parsed,
      timeZone,
      (s: NodeStatus) => this.translator.t(language, `kanban.default.${s}`),
      skip,
    );
    const name =
      opts.name?.trim() ||
      parsed.title.trim() ||
      (opts.fileName ?? '').replace(/\.[^.]+$/, '').trim() ||
      this.translator.t(language, `template.import.defaultName`);

    const root = await this.templates.instantiate(plan.tree, userId, {
      name: name.slice(0, 255),
      parentId,
      startDate: plan.startDate,
      imported: true,
      onLabelsLeftOut: (count) => (skipped.newLabels = count),
    });
    return {
      id: root.id,
      name: root.name ?? name,
      projects: plan.projects,
      tasks: plan.tasks,
      source: used,
      detected: used !== source,
      encoding,
      skipped,
    };
  }
}
