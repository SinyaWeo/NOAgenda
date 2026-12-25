import { BadRequestException } from '@nestjs/common';
import { NodeStatus, RepeatMode } from '../../node/node.entity';
import { parseTrello } from '../parsers/trello';
import { nestByParent } from '../parsers/common';
import { MAX_IMPORT_NODES } from '../import.types';
import { parseTodoist } from '../parsers/todoist';
import { parseVikunja } from '../parsers/vikunja';
import { parseGenericCsv } from '../parsers/csv-generic';
import { exportHasTime, isAmbiguousDate, parseExportDate, slashOrder } from '../parsers/dates';
import { htmlToText } from '../html-text';
import type { ImportParser } from '../import.types';

const TZ = 'Europe/Prague';
const noSkip = () => undefined;
/** Run a parser and collect what it reports as left out. */
function withSkips(parser: ImportParser, content: string) {
  const skipped: Record<string, number> = {};
  const root = parser(content, TZ, (reason, count = 1) => {
    skipped[reason] = (skipped[reason] ?? 0) + count;
  });
  return { root, skipped };
}

describe('parseExportDate', () => {
  it('reads timestamps as is and bare days as whole days', () => {
    expect(parseExportDate('2026-12-05T09:00:00.000Z', TZ)?.toISOString()).toBe('2026-12-05T09:00:00.000Z');
    // Without an offset it is the user's clock, whatever zone the server runs in.
    expect(parseExportDate('2026-12-05T09:00', TZ)?.toISOString()).toBe('2026-12-05T08:00:00.000Z');
    expect(parseExportDate('2026-12-05T09:00:30.123', TZ)?.toISOString()).toBe('2026-12-05T08:00:30.000Z');
    expect(parseExportDate('2026-12-05T09:00:00+0300', TZ)).toEqual(new Date('2026-12-05T09:00:00+0300'));
    expect(parseExportDate('2026-02-31T09:00', TZ)).toBeNull();
    expect(parseExportDate('2026-12-05', TZ)?.toISOString()).toBe('2026-12-05T12:00:00.000Z');
    expect(parseExportDate('5. 12. 2026', TZ)?.toISOString()).toBe('2026-12-05T12:00:00.000Z');
    expect(parseExportDate('12/05/2026', TZ)?.toISOString()).toBe('2026-12-05T12:00:00.000Z');
  });
  it('rejects nonsense and Vikunja’s empty date', () => {
    for (const v of [
      '',
      '0500-01-01',
      '1.1.9999',
      '+012000-01-01T00:00:00Z',
      '9999-01-01T00:00:00Z',
      'tomorrow',
      '2026-02-31',
      '0001-01-01T00:00:00Z',
      null,
      5,
    ])
      expect(parseExportDate(v, TZ)).toBeNull();
  });
});

describe('parseTrello', () => {
  const board = {
    name: 'Website',
    desc: 'Relaunch',
    lists: [
      { id: 'l2', name: 'Doing', pos: 2 },
      { id: 'l1', name: 'To Do', pos: 1 },
      { id: 'l3', name: 'Done', pos: 3 },
      { id: 'lx', name: 'Old', pos: 4, closed: true },
    ],
    labels: [
      { id: 'g', name: 'Design', color: 'green_light' },
      { id: 'r', name: '', color: 'red' },
    ],
    cards: [
      { id: 'c2', name: 'Build', idList: 'l2', pos: 1, idLabels: ['r'], due: '2026-12-05T17:00:00.000Z' },
      { id: 'c1', name: 'Sketch', desc: 'paper', idList: 'l1', pos: 2, idLabels: ['g'], dueComplete: true },
      { id: 'c0', name: 'Brief', idList: 'l1', pos: 1 },
      { id: 'c3', name: 'Archived', idList: 'l1', closed: true },
      { id: 'c4', name: 'In closed list', idList: 'lx' },
    ],
    checklists: [
      {
        id: 'k',
        idCard: 'c2',
        checkItems: [
          { name: 'Footer', state: 'incomplete', pos: 2 },
          { name: 'Header', state: 'complete', pos: 1 },
        ],
      },
    ],
    actions: [
      {
        type: 'commentCard',
        date: '2026-11-02T10:00:00Z',
        data: { text: 'second', card: { id: 'c2' } },
        memberCreator: { fullName: 'Eva' },
      },
      { type: 'commentCard', date: '2026-11-01T10:00:00Z', data: { text: 'first', card: { id: 'c2' } } },
      { type: 'updateCard', data: { card: { id: 'c2' } } },
    ],
  };

  it('maps lists to columns, cards to tasks, checklists to subtasks and comments in order', () => {
    const root = parseTrello(JSON.stringify(board), TZ, noSkip);
    expect(root).toMatchObject({ type: 'project', title: 'Website', description: 'Relaunch' });
    expect(root.buckets).toEqual([
      { title: 'To Do', status: NodeStatus.OPEN, limit: null },
      { title: 'Doing', status: NodeStatus.IN_PROGRESS, limit: null },
      { title: 'Done', status: NodeStatus.DONE, limit: null },
    ]);
    expect(root.children.map((c) => c.title)).toEqual(['Brief', 'Sketch', 'Build']);
    const [, sketch, build] = root.children;
    expect(sketch).toMatchObject({ status: NodeStatus.DONE, bucket: 0, description: 'paper' });
    expect(sketch.labels).toEqual([{ title: 'Design', color: '#4bce97' }]);
    expect(build).toMatchObject({ status: NodeStatus.IN_PROGRESS, bucket: 1 });
    expect(build.due?.toISOString()).toBe('2026-12-05T17:00:00.000Z');
    expect(build.dueTimed).toBe(true);
    expect(root.children[0].dueTimed).toBe(false);
    expect(build.labels).toEqual([{ title: 'red', color: '#f87168' }]);
    expect(build.children.map((c) => [c.title, c.status])).toEqual([
      ['Header', NodeStatus.DONE],
      ['Footer', NodeStatus.OPEN],
    ]);
    expect(build.comments).toEqual(['2026-11-01\nfirst', 'Eva · 2026-11-02\nsecond']);
  });

  it('rejects something that is not a board', () => {
    expect(() => parseTrello('{"foo":1}', TZ, noSkip)).toThrow(BadRequestException);
    expect(() => parseTrello('not json', TZ, noSkip)).toThrow(BadRequestException);
  });
});

describe('parseTodoist', () => {
  const csv = [
    'TYPE,CONTENT,DESCRIPTION,PRIORITY,INDENT,AUTHOR,RESPONSIBLE,DATE,DATE_LANG,TIMEZONE',
    'task,Inbox zero @email,,1,1,,,2026-12-05,en,',
    'note,Remember the archive,,,,,,,,',
    'section,Next week,,,,,,,,',
    'task,Plan trip @travel @family,Book early,4,1,,,every 2 weeks,en,',
    'task,Flights,,3,2,,,,en,',
    'task,Seats,,2,3,,,next friday,en,',
    'task,Hotel,,1,2,,,,en,',
    'task,"Pack, finally",,1,1,,,,en,',
  ].join('\n');

  it('nests by indent, puts tasks in sections, reads labels, priorities, notes and dates', () => {
    const root = parseTodoist(csv, TZ, noSkip);
    expect(root.buckets).toEqual([{ title: 'Next week', status: NodeStatus.OPEN, limit: null }]);
    const [inbox, trip, pack] = root.children;
    expect(inbox).toMatchObject({ title: 'Inbox zero', priority: 4, comments: ['Remember the archive'] });
    expect(inbox.bucket).toBeUndefined();
    expect(inbox.labels).toEqual([{ title: 'email' }]);
    expect(inbox.due?.toISOString()).toBe('2026-12-05T12:00:00.000Z');
    expect(inbox.dueTimed).toBe(false);
    expect(trip).toMatchObject({ title: 'Plan trip', priority: null, bucket: 0, description: 'Book early' });
    expect(trip.repeat).toEqual({ mode: RepeatMode.WEEKLY, after: 2 });
    expect(trip.labels).toEqual([{ title: 'travel' }, { title: 'family' }]);
    expect(trip.children.map((c) => c.title)).toEqual(['Flights', 'Hotel']);
    expect(trip.children[0].children[0]).toMatchObject({
      title: 'Seats',
      priority: 3,
      description: 'Todoist: next friday',
      due: null,
    });
    expect(pack).toMatchObject({ title: 'Pack, finally', bucket: 0 });
  });

  it('rejects a CSV without Todoist columns', () => {
    expect(() => parseTodoist('a,b\n1,2', TZ, noSkip)).toThrow(BadRequestException);
  });
});

describe('parseVikunja', () => {
  const data = [
    {
      id: 1,
      title: 'Home',
      description: '',
      parent_project_id: 0,
      tasks: [
        {
          id: 10,
          title: 'Paint',
          done: false,
          priority: 3,
          percent_done: 0.5,
          due_date: '2026-12-05T10:00:00Z',
          start_date: '0001-01-01T00:00:00Z',
          repeat_after: 604800,
          repeat_mode: 0,
          labels: [{ title: 'diy', hex_color: 'e8e8e8' }],
        },
        { id: 11, title: 'Buy paint', done: true, related_tasks: { parenttask: [{ id: 10 }] } },
      ],
    },
    { id: 2, title: 'Garden', parent_project_id: 1, tasks: [{ id: 20, title: 'Mow', repeat_mode: 1 }] },
    { id: 3, title: 'Work', parent_project_id: 0, tasks: [] },
    { id: 4, title: 'Old', parent_project_id: 0, is_archived: true, tasks: [{ id: 40, title: 'x' }] },
  ];

  it('keeps project nesting and subtasks; several top projects get a common root', () => {
    const root = parseVikunja(JSON.stringify(data), TZ, noSkip);
    expect(root.title).toBe('');
    expect(root.children.map((c) => c.title)).toEqual(['Home', 'Work']);
    const home = root.children[0];
    expect(home.children.map((c) => [c.type, c.title])).toEqual([
      ['project', 'Garden'],
      ['task', 'Paint'],
    ]);
    const paint = home.children[1];
    expect(paint).toMatchObject({
      priority: 3,
      percentDone: 50,
      start: null,
      startTimed: false,
      dueTimed: true,
      status: NodeStatus.OPEN,
    });
    expect(paint.repeat).toEqual({ mode: RepeatMode.DEFAULT, after: 7 });
    expect(paint.labels).toEqual([{ title: 'diy', color: '#e8e8e8' }]);
    expect(paint.children).toMatchObject([{ title: 'Buy paint', status: NodeStatus.DONE }]);
    expect(home.children[0].children[0].repeat).toEqual({ mode: RepeatMode.MONTHLY, after: 1 });
  });

  it('uses a single top project as the root, and survives a parent cycle', () => {
    const one = parseVikunja(JSON.stringify({ projects: [data[0]] }), TZ, noSkip);
    expect(one.title).toBe('Home');
    const cyclic = [
      { id: 1, title: 'A', parent_project_id: 2, tasks: [] },
      { id: 2, title: 'B', parent_project_id: 1, tasks: [] },
    ];
    const root = parseVikunja(JSON.stringify(cyclic), TZ, noSkip);
    // The member of the cycle listed last stays at the top, the other hangs under it.
    expect(root).toMatchObject({ title: 'B', children: [{ title: 'A' }] });
  });

  it('takes a repeated project id once, so a small file cannot multiply into a huge tree', () => {
    // Each id twice, chained by parent: nesting both copies doubled the paths at every level (exponential time).
    const levels = 60;
    const projects = Array.from({ length: levels }, (_, i) => ({
      id: i + 1,
      title: `P${i + 1}`,
      ...(i + 1 < levels ? { parent_project_id: i + 2 } : {}),
      tasks: [],
    })).flatMap((p) => [p, { ...p }]);
    const started = Date.now();
    let node = parseVikunja(JSON.stringify(projects), TZ, noSkip);
    expect(Date.now() - started).toBeLessThan(1000);
    let depth = 1;
    while (node.children.length) {
      expect(node.children).toHaveLength(1);
      node = node.children[0];
      depth++;
    }
    expect(depth).toBe(levels);
  });

  it('nests a long chain of subtasks without recursion and breaks a task cycle', () => {
    interface Item {
      id: number;
      children: Item[];
    }
    const items = new Map(
      Array.from({ length: 20000 }, (_, i): [number, Item] => [i + 1, { id: i + 1, children: [] }]),
    );
    const top = nestByParent(
      items,
      (id) => (id === 1 ? 20000 : id - 1), // 1 under 20000 closes one big cycle
      (parent, child) => parent.children.push(child),
    );
    // 20000 is listed last in the cycle, so it is the one left at the top; 1..19999 hang below it in a chain.
    expect(top.map((c) => c.id)).toEqual([20000]);
    let count = 0;
    for (let n: Item | undefined = top[0]; n; n = n.children[0]) count++;
    expect(count).toBe(20000);
  });

  it('rejects something that is not an export', () => {
    expect(() => parseVikunja('{"a":1}', TZ, noSkip)).toThrow(BadRequestException);
  });
});

describe('parseGenericCsv', () => {
  it('reads English or Czech columns in any order', () => {
    const root = parseGenericCsv(
      [
        'Stav;Název;Termín;Priorita;Štítky;Sloupec',
        'hotovo;Uklidit;5.12.2026;vysoká;doma, rychlé;Hotovo',
        ';Vynést koš;;2;;K řešení',
        'ne;;;;;',
      ].join('\n'),
      TZ,
      noSkip,
    );
    expect(root.children.map((c) => c.title)).toEqual(['Uklidit', 'Vynést koš']);
    const [a, b] = root.children;
    expect(a).toMatchObject({ status: NodeStatus.DONE, priority: 3, bucket: 0 });
    expect(a.labels).toEqual([{ title: 'doma' }, { title: 'rychlé' }]);
    expect(a.due?.toISOString()).toBe('2026-12-05T12:00:00.000Z');
    expect(a.dueTimed).toBe(false);
    expect(b).toMatchObject({ status: NodeStatus.OPEN, priority: 2, bucket: 1 });
    expect(root.buckets).toEqual([
      { title: 'Hotovo', status: NodeStatus.DONE, limit: null },
      { title: 'K řešení', status: NodeStatus.OPEN, limit: null },
    ]);
  });

  it('a full timestamp is a timed date', () => {
    const root = parseGenericCsv('title,due\nCall,2026-12-05T13:00:00Z', TZ, noSkip);
    expect(root.children[0]).toMatchObject({ dueTimed: true });
    expect(root.children[0].due?.toISOString()).toBe('2026-12-05T13:00:00.000Z');
  });

  it('joins two columns for the description or labels and names what it leaves out', () => {
    const { root, skipped } = withSkips(
      parseGenericCsv,
      [
        'Task,Name,Description,Notes,Labels,Labels,Priority,Assignee,Empty',
        'A,B,one,two,x,y,Critical,Bob,',
        'C,C,same,same,x,,Whenever,,',
        'D,,,,,,none,,',
      ].join('\n'),
    );
    expect(root.children.map((c) => [c.title, c.description, c.labels?.map((l) => l.title), c.priority])).toEqual([
      ['A', 'one\n\ntwo', ['x', 'y'], 4],
      ['C', 'same', ['x'], null],
      ['D', null, [], null],
    ]);
    expect(skipped).toEqual({ secondColumn: 1, priority: 1, unknownColumn: 1 });
  });

  it('knows the priority words the Czech app shows', () => {
    const csv =
      'název;priorita\n' + ['Nízká', 'Střední', 'Vysoká', 'Naléhavá', 'Ihned'].map((p) => `x;${p}`).join('\n');
    expect(parseGenericCsv(csv, TZ, noSkip).children.map((c) => c.priority)).toEqual([1, 2, 3, 4, 5]);
  });

  it('a "Completed" column may hold the day it was done', () => {
    const csv = 'title,status,completed\nA,in progress,2026-12-01\nB,in progress,\nC,,no\nD,,yes\nE,,5. 12. 2026';
    expect(parseGenericCsv(csv, TZ, noSkip).children.map((c) => c.status)).toEqual([
      NodeStatus.DONE,
      NodeStatus.IN_PROGRESS,
      NodeStatus.OPEN,
      NodeStatus.DONE,
      NodeStatus.DONE,
    ]);
  });

  it('a "Completed" value finishes a task only when it says so, and what is not understood is reported', () => {
    const read = (value: string) => {
      const { root, skipped } = withSkips(parseGenericCsv, `title,status,completed\nA,in progress,"${value}"`);
      return [root.children[0].status, skipped];
    };
    const now = new Date();
    const day = (days: number) => new Date(now.getTime() + days * 86400000).toISOString().slice(0, 10);
    for (const v of [
      'x',
      'TRUE',
      '100%',
      day(-1),
      `${day(-1)}T10:00:00Z`,
      '2026/01/05',
      'January 5, 2026 9:30 AM',
      '5 Jan 2026',
      '05/12/2025',
      '05-Jan-2026',
      '5-Jan-26',
      '05.01.26',
      '5. 1. 26 14:00',
      '1/5/26',
      '01-05-2026',
      '5 Jan 2026 9:30 PM',
      'Jan. 5th, 2026',
      'Monday, January 5, 2026',
      'Mon, 05 Jan 2026 14:00:00 GMT',
      '2026-01-05 14:00:00+01:00',
      '2026-01-05 14:00:00.123456+00',
      '2026-01-05 14:00:00 +0000 UTC',
      '2026-01-05T14:00:00+00',
      '5 Jan 2026 14:00 EST',
      'Jan 5, 2026 9:30 AM PST',
    ])
      expect([v, ...read(v)]).toEqual([v, NodeStatus.DONE, {}]);
    for (const v of [
      '',
      '0',
      '0.0',
      '0%',
      'no',
      'FALSE',
      '-',
      'No (planned for 2027)',
      'Not yet',
      'ne',
      '0001-01-01T00:00:00Z',
    ])
      expect([v, ...read(v)]).toEqual([v, NodeStatus.IN_PROGRESS, {}]);
    for (const v of [
      '0/5',
      '3/10',
      '50.5%',
      '1.5',
      '1.5.',
      'Bob',
      'task 5 2026',
      '5-Jan',
      '31-Feb-2026',
      '05.13.26',
    ].concat(['5 Jan 2026 or later', '1-5-26', '1/2/3', 'May 5']))
      expect([v, ...read(v)]).toEqual([v, NodeStatus.IN_PROGRESS, { done: 1 }]);
    for (const v of [
      day(2),
      '2131-01-01',
      `${day(2)}T10:00:00Z`,
      '05-Dec-2131',
      '05.12.99',
      'Wed, 05 Dec 2131 14:00:00 GMT',
    ])
      expect([v, ...read(v)]).toEqual([v, NodeStatus.IN_PROGRESS, { doneLater: 1 }]);
  });

  it('a plan is told from a completed day by the other rows, in every way to write it', () => {
    jest.useFakeTimers({ now: new Date('2027-03-01T12:00:00Z') });
    try {
      for (const [known, plan] of [
        ['25/11/2026', '01/12/2027'],
        ['25/11/26', '01/12/27'],
        ['25-11-2026', '01-12-2027'],
      ]) {
        const { root, skipped } = withSkips(parseGenericCsv, `title,completed\nA,${known}\nB,${plan}`);
        expect([plan, root.children.map((c) => c.status), skipped]).toEqual([
          plan,
          [NodeStatus.DONE, NodeStatus.OPEN],
          { doneLater: 1 },
        ]);
      }
    } finally {
      jest.useRealTimers();
    }
  });

  it('today counts as completed, wherever the user is', () => {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());
    expect(parseGenericCsv(`title,completed\nA,${today}`, TZ, noSkip).children[0].status).toBe(NodeStatus.DONE);
  });

  it('reports cells without a heading, and takes titles from one column', () => {
    const milk = withSkips(parseGenericCsv, 'Task\nBuy milk, eggs, bread');
    expect([milk.root.children[0].title, milk.skipped]).toEqual(['Buy milk', { extraCells: 2 }]);
    const people = withSkips(parseGenericCsv, 'Task,Name\nPaint,Bob\n,Alice');
    expect([people.root.children.map((c) => c.title), people.skipped]).toEqual([
      ['Paint'],
      { secondColumn: 1, untitled: 1 },
    ]);
    // An empty "Title" column does not stand in the way of the one that is used.
    expect(parseGenericCsv('Title,Name\n,Paint', TZ, noSkip).children[0].title).toBe('Paint');
  });

  it('needs a title column', () => {
    expect(() => parseGenericCsv('foo,bar\n1,2', TZ, noSkip)).toThrow(BadRequestException);
  });
});

describe('what the parsers report as left out', () => {
  it('Trello: archived cards and cards in archived lists, unreadable dates', () => {
    const board = {
      lists: [
        { id: 'a', name: 'Open' },
        { id: 'z', name: 'Old', closed: true },
      ],
      cards: [
        { name: 'kept', idList: 'a', due: 'soon-ish' },
        { name: 'archived', idList: 'a', closed: true },
        { name: 'in archived list', idList: 'z' },
      ],
    };
    const { root, skipped } = withSkips(parseTrello, JSON.stringify(board));
    expect(root.children.map((c) => c.title)).toEqual(['kept']);
    expect(root.children[0].due).toBeNull();
    expect(skipped).toEqual({ archived: 2, invalidDate: 1 });
  });

  it('Todoist: tasks without text and rows of an unknown kind', () => {
    const csv = [
      'TYPE,CONTENT,PRIORITY,INDENT,DATE',
      'task,Real,1,1,',
      'task,@onlylabel,1,1,',
      'meta,view_style=board,,,',
      'reminder,whatever,,,',
      ',,,,',
    ].join('\n');
    const { root, skipped } = withSkips(parseTodoist, csv);
    expect(root.children.map((c) => c.title)).toEqual(['Real']);
    expect(skipped).toEqual({ untitled: 1, unknownRow: 1 });
  });

  it('Vikunja: an archived project counts with its tasks', () => {
    const data = [
      { id: 1, title: 'Live', tasks: [{ id: 1, title: 't' }] },
      {
        id: 2,
        title: 'Old',
        is_archived: true,
        tasks: [
          { id: 2, title: 'a' },
          { id: 3, title: 'b' },
        ],
      },
    ];
    expect(withSkips(parseVikunja, JSON.stringify(data)).skipped).toEqual({ archived: 3 });
  });

  it('spreadsheet: rows without a title and unreadable dates', () => {
    const { root, skipped } = withSkips(
      parseGenericCsv,
      'title,due\nA,next week\n,2026-01-01\nB,2026-02-30\nC,2026-03-01',
    );
    expect(root.children.map((c) => [c.title, c.due?.toISOString() ?? null])).toEqual([
      ['A', null],
      ['B', null],
      ['C', '2026-03-01T12:00:00.000Z'],
    ]);
    expect(skipped).toEqual({ untitled: 1, invalidDate: 2 });
  });
});

describe('a small hostile file cannot cost much', () => {
  const trello = (board: object) =>
    parseTrello(JSON.stringify({ lists: [{ id: 'l', name: 'A' }], ...board }), TZ, noSkip);

  it('Trello: a card id listed twice is taken once, so its checklist and comments are not multiplied', () => {
    const root = trello({
      cards: Array.from({ length: 6000 }, () => ({ id: 'c', idList: 'l', name: 'Card' })),
      checklists: [{ idCard: 'c', checkItems: Array.from({ length: 2000 }, () => ({ name: 'i' })) }],
      actions: [{ type: 'commentCard', data: { card: { id: 'c' }, text: 'hello' } }],
    });
    expect(root.children).toHaveLength(1);
    expect(root.children[0].children).toHaveLength(2000);
    expect(root.children[0].comments).toEqual(['hello']);
  });

  it('Trello: cards without an id are all kept, but never share a checklist or comments', () => {
    const root = trello({
      cards: [
        { idList: 'l', name: 'One' },
        { idList: 'l', name: 'Two' },
      ],
      checklists: [{ checkItems: [{ name: 'i' }] }],
      actions: [{ type: 'commentCard', data: { card: {}, text: 'hello' } }],
    });
    expect(root.children.map((c) => [c.title, c.children.length, c.comments])).toEqual([
      ['One', 0, []],
      ['Two', 0, []],
    ]);
  });

  it('Trello and Vikunja: too many items are refused before anything is built', () => {
    const many = Array.from({ length: MAX_IMPORT_NODES + 1 }, () => ({}));
    expect(() =>
      trello({ cards: [{ id: 'c', idList: 'l' }], checklists: [{ idCard: 'c', checkItems: many }] }),
    ).toThrow('too many items');
    expect(() => parseVikunja(JSON.stringify([{ id: 1, title: 'P', tasks: many }]), TZ, noSkip)).toThrow(
      'too many items',
    );
  });

  it('Todoist: thousands of notes on one task are read in linear time', () => {
    const started = Date.now();
    const root = parseTodoist('TYPE,CONTENT,INDENT\ntask,a,1\n' + 'note,x\n'.repeat(19_000), TZ, noSkip);
    expect(root.children[0].comments).toHaveLength(19_000);
    // It took over half a second when every note copied the list; generous for a slow CI machine.
    expect(Date.now() - started).toBeLessThan(500);
  });

  it('Trello: a date in an absurd year is reported and left out, the card stays', () => {
    const { root, skipped } = withSkips(
      parseTrello,
      JSON.stringify({
        lists: [{ id: 'l', name: 'A' }],
        cards: [
          { idList: 'l', name: 'Old', due: '0500-01-01T00:00:00Z' },
          { idList: 'l', name: 'Far', due: '+275760-09-13T00:00:00Z' },
        ],
      }),
    );
    expect(root.children.map((c) => [c.title, c.due, c.dueTimed])).toEqual([
      ['Old', null, false],
      ['Far', null, false],
    ]);
    expect(skipped).toEqual({ invalidDate: 2 });
  });
});

describe('dates people write in spreadsheets', () => {
  it('reads a time of day after the date, in the user’s zone; midnight is a day without a time', () => {
    for (const v of ['2027-12-05 14:00', '5.12.2027 14:00', '12/05/2027 2:00 PM', '2027-12-05 14:00:00']) {
      expect(parseExportDate(v, TZ)?.toISOString()).toBe('2027-12-05T13:00:00.000Z');
      expect(exportHasTime(v)).toBe(true);
    }
    expect(parseExportDate('2027-12-05 00:00:00', TZ)?.toISOString()).toBe('2027-12-05T12:00:00.000Z');
    expect(exportHasTime('2027-12-05 00:00:00')).toBe(false);
    for (const v of ['2027-12-05 25:00', '12/05/2027 13:00 PM', '2027-12-05 14:00 or so', '31.2.2027 10:00'])
      expect(parseExportDate(v, TZ)).toBeNull();
  });

  it('tells day/month from month/day by the dates that read only one way', () => {
    expect(slashOrder(['05/12/2027', '13/12/2027'])).toBe('day');
    expect(slashOrder(['05/12/2027', '12/13/2027'])).toBe('month');
    expect(slashOrder(['5/12/27', '12/13/27'])).toBe('month');
    expect(slashOrder(['13-12-2027'])).toBe('day');
    expect(slashOrder(['05/12/2027', ''])).toBeNull();
    expect(slashOrder(['13/12/2027', '12/13/2027'])).toBeNull();
    expect([isAmbiguousDate('05/12/2027'), isAmbiguousDate('05/05/2027'), isAmbiguousDate('13/12/2027')]).toEqual([
      true,
      false,
      false,
    ]);
  });

  it('uses that order for the whole file, and reports dates nothing decides', () => {
    const known = withSkips(parseGenericCsv, 'title,due\nA,05/12/2027\nB,13/12/2027');
    expect(known.root.children.map((c) => c.due?.toISOString().slice(0, 10))).toEqual(['2027-12-05', '2027-12-13']);
    expect(known.skipped).toEqual({});
    const unknown = withSkips(parseGenericCsv, 'title,due\nA,05/12/2027');
    expect(unknown.root.children[0].due?.toISOString().slice(0, 10)).toBe('2027-05-12');
    expect(unknown.skipped).toEqual({ ambiguousDate: 1 });
  });
});

describe('spreadsheet status', () => {
  const statuses = (csv: string) => parseGenericCsv(csv, TZ, noSkip).children.map((c) => c.status);

  it('“not done” is not done', () => {
    expect(statuses('title,status\nA,Not done\nB,To be completed\nC,Není hotovo\nD,Incomplete\nE,Done')).toEqual([
      NodeStatus.OPEN,
      NodeStatus.OPEN,
      NodeStatus.OPEN,
      NodeStatus.OPEN,
      NodeStatus.DONE,
    ]);
  });

  it('comes from the column when the file has none, and wins over it otherwise', () => {
    expect(statuses('title,column\nA,Done\nB,Doing\nC,Backlog')).toEqual([
      NodeStatus.DONE,
      NodeStatus.IN_PROGRESS,
      NodeStatus.OPEN,
    ]);
    expect(statuses('title,column,status\nA,Done,open')).toEqual([NodeStatus.OPEN]);
  });
});

describe('what an export says besides the basics', () => {
  it('Todoist: a deadline is the due date, or a line in the description next to a date', () => {
    const root = parseTodoist(
      [
        'TYPE,CONTENT,DESCRIPTION,PRIORITY,INDENT,DATE,DEADLINE',
        'task,Alone,,1,1,,2027-03-01',
        'task,Both,text,1,1,2027-02-01,2027-03-01',
        'task,Timed,,1,1,2027-02-01 09:30,',
      ].join('\n'),
      TZ,
      noSkip,
    );
    const [alone, both, timed] = root.children;
    expect(alone.due?.toISOString().slice(0, 10)).toBe('2027-03-01');
    expect(alone.description).toBeNull();
    expect(both.due?.toISOString().slice(0, 10)).toBe('2027-02-01');
    expect(both.description).toBe('text\n\nTodoist deadline: 2027-03-01');
    expect(timed).toMatchObject({ dueTimed: true });
  });

  it('Trello: several checklists keep their names, links go to the description, files are counted', () => {
    const { root, skipped } = withSkips(
      parseTrello,
      JSON.stringify({
        lists: [{ id: 'l', name: 'Todo' }],
        cards: [
          {
            id: 'c',
            idList: 'l',
            name: 'Card',
            desc: 'd',
            attachments: [
              { url: 'https://trello.example/f.pdf', name: 'f.pdf', isUpload: true },
              { url: 'https://x.example/page', name: 'Page', isUpload: false },
              { url: 'https://x.example/bare', name: 'https://x.example/bare', isUpload: false },
            ],
          },
        ],
        checklists: [
          { idCard: 'c', name: 'Packing', pos: 2, checkItems: [{ name: 'Bag', state: 'incomplete' }] },
          { idCard: 'c', name: 'Shopping', pos: 1, checkItems: [{ name: 'Milk', state: 'complete' }] },
        ],
      }),
    );
    const [card] = root.children;
    expect(card.description).toBe('d\n\nPage: https://x.example/page\nhttps://x.example/bare');
    expect(card.children.map((c) => [c.title, c.status, c.children.map((i) => i.title)])).toEqual([
      ['Shopping', NodeStatus.DONE, ['Milk']],
      ['Packing', NodeStatus.OPEN, ['Bag']],
    ]);
    expect(skipped).toEqual({ attachments: 1 });
  });

  it('Vikunja: board columns, the order of subprojects, HTML as text, tasks without an id, files counted', () => {
    const { root, skipped } = withSkips(
      parseVikunja,
      JSON.stringify([
        {
          id: 1,
          title: 'Root',
          tasks: [
            { id: 1, title: 'T', description: '<p>Hi <strong>you</strong></p>', comments: [{ comment: '<p>c</p>' }] },
            { id: 2, title: 'D', done: true, attachments: [{}, {}] },
            { title: 'no id 1' },
            { title: 'no id 2' },
          ],
          views: [
            { id: 8, view_kind: 'list' },
            { id: 9, view_kind: 'kanban', done_bucket_id: 6 },
          ],
          buckets: [
            { id: 6, title: 'Shipped', project_view_id: 9, position: 2 },
            { id: 5, title: 'Doing', project_view_id: 9, position: 1, limit: 4 },
          ],
          task_buckets: [
            { task_id: 1, bucket_id: 5 },
            { task_id: 2, bucket_id: 6 },
          ],
        },
        ...[2, 3, 4].map((id) => ({ id, title: `Sub ${id}`, parent_project_id: 1, tasks: [] })),
      ]),
    );
    expect(root.buckets).toEqual([
      { title: 'Doing', status: NodeStatus.IN_PROGRESS, limit: 4 },
      { title: 'Shipped', status: NodeStatus.DONE, limit: null },
    ]);
    expect(root.children.map((c) => c.title)).toEqual(['Sub 2', 'Sub 3', 'Sub 4', 'T', 'D', 'no id 1', 'no id 2']);
    expect(root.children[3]).toMatchObject({
      bucket: 0,
      status: NodeStatus.IN_PROGRESS,
      description: 'Hi you',
      comments: ['c'],
    });
    expect(root.children[4]).toMatchObject({ bucket: 1, status: NodeStatus.DONE });
    expect(skipped).toEqual({ attachments: 2 });
  });
});

describe('htmlToText', () => {
  it('keeps paragraphs, lists, ticks, links and entities', () => {
    expect(
      htmlToText(
        '<h2>Plan</h2><p>a &lt; b &amp; c</p><ul><li><p>one</p></li><li data-checked="true"><p>two</p></li></ul>' +
          '<p>See <a href="https://x.example">this</a> &#128512;</p>',
      ),
    ).toBe('Plan\n\na < b & c\n- one\n- [x] two\n\nSee this (https://x.example) 😀');
  });

  it('leaves a text without HTML as it is', () => {
    for (const s of ['a < b > c', 'use <T> here', '- item\n\n\n**bold** &amp;', '']) expect(htmlToText(s)).toBe(s);
  });

  it('does not decode twice, nor make characters that do not exist', () => {
    expect(htmlToText('<p>&amp;lt; &#xD800; &#9999999;</p>')).toBe('&lt; &#xD800; &#9999999;');
  });

  it('takes linear time on hostile input', () => {
    const started = Date.now();
    for (const part of ['<', '<p', '<p ', '<a href="', '<a href="x">', '<li>', '&', '<p>', '</p>\n', '<pre> ', '\n- '])
      htmlToText('<p>' + part.repeat(100_000));
    expect(Date.now() - started).toBeLessThan(3000);
  });
});
