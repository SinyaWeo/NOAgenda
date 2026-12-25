import { RepeatMode } from '../node/node.entity';
import { RelationKind } from '../task-relation/task-relation.entity';
import { TEMPLATE_VERSION, type TemplateNode, type TemplateTree } from './template.types';

/**
 * Starter templates every user sees. Texts are message keys (`src/i18n/locales/<lang>/template.json`),
 * translated into the user's language when listed and when used.
 */
const task = (title: string, extra: Partial<TemplateNode> = {}): TemplateNode => ({
  type: 'task',
  title,
  description: null,
  priority: null,
  labels: [],
  reminders: [],
  children: [],
  ...extra,
});

const project = (title: string, children: TemplateNode[]): TemplateNode => ({
  type: 'project',
  title,
  description: null,
  priority: null,
  labels: [],
  reminders: [],
  children,
});

/** A whole day (no `dueTimed`): its time of day is never used. */
const due = (day: number) => ({ due: { day, time: '12:00' } });
const daily = (time: string): Partial<TemplateNode> => ({
  due: { day: 0, time },
  dueTimed: true,
  repeatMode: RepeatMode.DEFAULT,
  repeatAfter: 1,
});

const tree = (root: TemplateNode): TemplateTree => ({
  version: TEMPLATE_VERSION,
  kind: 'project',
  root,
  relations: [],
});

export interface BuiltinTemplate {
  key: string;
  /** Message key of the template's description in the list. */
  description: string;
  tree: TemplateTree;
}

export const BUILTIN_TEMPLATES: readonly BuiltinTemplate[] = [
  {
    key: 'simple-project',
    description: 'template.simple.description',
    tree: tree(
      project('template.simple.name', [
        task('template.simple.plan'),
        task('template.simple.do'),
        task('template.simple.review'),
      ]),
    ),
  },
  {
    key: 'book',
    description: 'template.book.description',
    tree: {
      ...tree(
        project('template.book.name', [
          task('template.book.idea', due(7)),
          task('template.book.outline', {
            ...due(14),
            children: [task('template.book.chapters', due(12)), task('template.book.keyPoints', due(14))],
          }),
          task('template.book.research', due(30)),
          task('template.book.draft', {
            ...due(120),
            children: [
              task('template.book.chapter1', due(50)),
              task('template.book.chapter2', due(85)),
              task('template.book.chapter3', due(120)),
            ],
          }),
          task('template.book.revise', due(150)),
          task('template.book.betaReaders', due(165)),
          task('template.book.edit', due(180)),
          task('template.book.cover', due(190)),
          task('template.book.publish', { ...due(200), priority: 3 }),
        ]),
      ),
      // Revising waits for the draft, publishing for the final edit (indices in pre-order, see `walk`).
      relations: [
        { from: 6, to: 10, kind: RelationKind.BLOCKS },
        { from: 12, to: 14, kind: RelationKind.BLOCKS },
      ],
    },
  },
  {
    key: 'daily-schedule',
    description: 'template.daily.description',
    tree: tree(
      project('template.daily.name', [
        task('template.daily.morning', daily('07:00')),
        task('template.daily.plan', daily('08:00')),
        task('template.daily.focus', daily('09:00')),
        task('template.daily.lunch', daily('12:00')),
        task('template.daily.exercise', daily('17:00')),
        task('template.daily.tomorrow', daily('21:00')),
      ]),
    ),
  },
  {
    key: 'daily-checklist',
    description: 'template.checklist.description',
    tree: {
      version: TEMPLATE_VERSION,
      kind: 'task',
      root: task('template.checklist.name', {
        ...daily('20:00'),
        isChecklist: true,
        checklist: [
          'template.checklist.water',
          'template.checklist.move',
          'template.checklist.read',
          'template.checklist.tidy',
          'template.checklist.sleep',
        ],
      }),
      relations: [],
    },
  },
];

export function builtinTemplate(key: string): BuiltinTemplate | undefined {
  return BUILTIN_TEMPLATES.find((t) => t.key === key);
}
