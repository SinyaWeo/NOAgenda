import { BadRequestException } from '@nestjs/common';
import { NodeStatus } from '../../node/node.entity';
import { IMPORT_UNREADABLE, type ImportNode, type ImportParser } from '../import.types';
import { arr, assertItemCount, isObject, num, parseJson, statusFromName, str } from './common';
import { saneDate } from './dates';

/** Trello's label colour names (the `_light`/`_dark` variants map to the same base colour). */
const COLORS: Record<string, string> = {
  green: '#4bce97',
  yellow: '#f5cd47',
  orange: '#fea362',
  red: '#f87168',
  purple: '#9f8fef',
  blue: '#579dff',
  sky: '#6cc3e0',
  lime: '#94c748',
  pink: '#e774bb',
  black: '#8590a2',
};

const byPos = (a: Record<string, unknown>, b: Record<string, unknown>) => (num(a.pos) ?? 0) - (num(b.pos) ?? 0);
const parseWhen = (v: unknown): Date | null => {
  const s = str(v);
  return s ? saneDate(new Date(s)) : null;
};

/**
 * A Trello board exported as JSON (board menu → Print, export and share → Export as JSON). Open lists
 * become the project's board columns (a column named like "Done" or "Doing" gets that status), open
 * cards its tasks, checklist items their subtasks (under a subtask with the checklist's name when a card has several),
 * and card comments their comments. Links attached to a card are added to its description; files are only counted. A card id listed twice
 * is taken once, and a card without an id gets no checklists or comments: otherwise a small file could hang the
 * same list on thousands of cards.
 */
export const parseTrello: ImportParser = (content, _timeZone, skip) => {
  const board = parseJson(content);
  if (!isObject(board) || !Array.isArray(board.lists) || !Array.isArray(board.cards))
    throw new BadRequestException(IMPORT_UNREADABLE);
  /** A date, or null; one that is there but unreadable is reported (the card is kept without it). */
  const when = (v: unknown): Date | null => {
    const d = parseWhen(v);
    if (!d && str(v)) skip('invalidDate');
    return d;
  };

  const lists = arr(board.lists)
    .filter(isObject)
    .filter((l) => !l.closed)
    .sort(byPos);
  const columnOf = new Map(lists.map((l, i) => [str(l.id), i]));
  const buckets = lists.map((l) => ({ title: str(l.name), status: statusFromName(str(l.name)), limit: null }));

  const labels = new Map<string, { title: string; color: string | null }>(
    arr(board.labels)
      .filter(isObject)
      .map((l) => {
        const color = str(l.color).replace(/_(light|dark)$/, '');
        return [str(l.id), { title: str(l.name) || color, color: COLORS[color] ?? null }];
      }),
  );

  const checklists = new Map<string, Record<string, unknown>[]>();
  for (const c of arr(board.checklists).filter(isObject)) {
    const list = checklists.get(str(c.idCard)) ?? [];
    list.push(c);
    checklists.set(str(c.idCard), list);
  }

  // Actions come newest first: put each card's comments back in the order they were written.
  const comments = new Map<string, string[]>();
  for (const a of [...arr(board.actions)].reverse().filter(isObject)) {
    if (a.type !== 'commentCard' || !isObject(a.data) || !isObject(a.data.card)) continue;
    const author = isObject(a.memberCreator) ? str(a.memberCreator.fullName) : '';
    const date = str(a.date).slice(0, 10);
    const head = [author, date].filter(Boolean).join(' · ');
    const body = str(a.data.text);
    if (!body.trim()) continue;
    const list = comments.get(str(a.data.card.id)) ?? [];
    list.push(head ? `${head}\n${body}` : body);
    comments.set(str(a.data.card.id), list);
  }

  const allCards = arr(board.cards).filter(isObject);
  const cards = allCards
    .filter((c) => !c.closed && columnOf.has(str(c.idList)))
    .sort((a, b) => (columnOf.get(str(a.idList)) ?? 0) - (columnOf.get(str(b.idList)) ?? 0) || byPos(a, b));

  // Archived cards, and cards in archived lists, are left out.
  if (allCards.length > cards.length) skip('archived', allCards.length - cards.length);

  const seen = new Set<string>();
  const unique = cards.filter((c) => {
    const id = str(c.id);
    if (!id) return true;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
  const checklistsOf = (id: string) => (id ? (checklists.get(id) ?? []) : []);
  assertItemCount(
    unique.reduce((n, c) => n + checklistsOf(str(c.id)).reduce((m, cl) => m + arr(cl.checkItems).length, 1), 0),
  );

  const itemOf = (i: Record<string, unknown>): ImportNode => ({
    type: 'task',
    title: str(i.name),
    status: i.state === 'complete' ? NodeStatus.DONE : NodeStatus.OPEN,
    due: when(i.due),
    dueTimed: !!parseWhen(i.due),
    children: [],
  });

  const children: ImportNode[] = unique.map((c) => {
    const id = str(c.id);
    const bucket = columnOf.get(str(c.idList)) as number;
    const status = c.dueComplete === true ? NodeStatus.DONE : buckets[bucket].status;
    const cardLabels = arr(c.idLabels)
      .map((id) => labels.get(str(id)))
      .filter((l): l is { title: string; color: string | null } => !!l);
    const lists = checklistsOf(id)
      .sort(byPos)
      .map((cl) => ({ title: str(cl.name), items: arr(cl.checkItems).filter(isObject).sort(byPos).map(itemOf) }))
      .filter((cl) => cl.items.length);
    const attachments = arr(c.attachments).filter(isObject);
    // `isUpload` false: a link somebody pasted, which works outside Trello too.
    const links = attachments.filter((a) => a.isUpload === false && str(a.url));
    if (attachments.length > links.length) skip('attachments', attachments.length - links.length);
    const linkLines = links.map(
      (a) => (str(a.name) && str(a.name) !== str(a.url) ? `${str(a.name)}: ` : '') + str(a.url),
    );
    return {
      type: 'task',
      title: str(c.name),
      description: [str(c.desc), linkLines.join('\n')].filter(Boolean).join('\n\n') || null,
      status,
      bucket,
      // Trello always stores a time with its dates.
      start: when(c.start),
      due: when(c.due),
      startTimed: !!parseWhen(c.start),
      dueTimed: !!parseWhen(c.due),
      labels: cardLabels,
      comments: (id && comments.get(id)) || [],
      children:
        lists.length > 1
          ? lists.map((cl) => ({
              type: 'task',
              title: cl.title,
              status: cl.items.every((i) => i.status === NodeStatus.DONE) ? NodeStatus.DONE : NodeStatus.OPEN,
              children: cl.items,
            }))
          : (lists[0]?.items ?? []),
    };
  });

  return { type: 'project', title: str(board.name), description: str(board.desc) || null, buckets, children };
};
