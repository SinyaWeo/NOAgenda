import type { TestingModule } from '@nestjs/testing';
import { Test } from '@nestjs/testing';
import { TaskService } from '../task.service';
import { NodeService } from '../../node/node.service';
import { NodeType, RepeatMode } from '../../node/node.entity';

describe('TaskService', () => {
  let service: TaskService;
  let nodes: {
    findAll: jest.Mock;
    findById: jest.Mock;
    titlesOf: jest.Mock;
    projectIdsOf: jest.Mock;
    projectDeadlines: jest.Mock;
    userTimeZone: jest.Mock;
    checklistCounts: jest.Mock;
  };
  const deadline = { date: new Date('2030-01-10T12:00:00Z'), hasTime: false, projectId: 9 };

  beforeEach(async () => {
    nodes = {
      findAll: jest.fn(async () => [
        { id: 1, type: NodeType.TASK, parentId: 10 },
        { id: 2, type: NodeType.TASK, parentId: 1 },
        { id: 3, type: NodeType.TASK, parentId: null },
      ]),
      findById: jest.fn(),
      titlesOf: jest.fn(async (ids: number[]) => new Map(ids.map((id) => [id, `title ${id}`]))),
      projectIdsOf: jest.fn(
        async () =>
          new Map([
            [1, 10],
            [2, 10],
          ]),
      ),
      // Project 10 sits under project 9, whose due date is the stricter one.
      projectDeadlines: jest.fn(async () => new Map([[10, deadline]])),
      userTimeZone: jest.fn(async () => 'UTC'),
      checklistCounts: jest.fn(async () => new Map()),
    };
    const module: TestingModule = await Test.createTestingModule({
      providers: [TaskService, { provide: NodeService, useValue: nodes }],
    }).compile();
    service = module.get<TaskService>(TaskService);
  });

  it('lists each task with its project, also for subtasks; personal tasks get null', async () => {
    const tasks = await service.findAll({ userId: 7 });
    expect(nodes.projectIdsOf).toHaveBeenCalledWith([1, 2, 3]);
    expect(tasks.map((t) => [t.id, t.projectId])).toEqual([
      [1, 10],
      [2, 10],
      [3, null],
    ]);
  });

  it('names the task a subtask is part of, and asks for no other title', async () => {
    const tasks = await service.findAll({ userId: 7 });
    expect(nodes.titlesOf).toHaveBeenCalledTimes(1);
    const parents = tasks.map((t) => (t.parentId != null && t.parentId !== t.projectId ? `title ${t.parentId}` : null));
    expect(tasks.map((t) => t.parentTitle)).toEqual(parents);
    expect(parents.filter(Boolean)).toHaveLength(1);
  });

  it('gives each task the deadline it lives under, worked out in the user zone', async () => {
    const tasks = await service.findAll({ userId: 7 });
    expect(nodes.userTimeZone).toHaveBeenCalledWith(7);
    expect(nodes.projectDeadlines).toHaveBeenCalledWith([10], 'UTC');
    expect(tasks.map((t) => [t.id, t.projectDeadline])).toEqual([
      [1, deadline],
      [2, deadline],
      [3, null],
    ]);
  });

  it('a repeating series in a project stops at the project deadline', async () => {
    nodes.findAll.mockResolvedValue([
      {
        id: 1,
        type: NodeType.TASK,
        title: 'Daily',
        dueDate: new Date('2030-01-07T12:00:00Z'),
        dueHasTime: false,
        repeatAfter: 1,
        repeatMode: RepeatMode.DEFAULT,
      },
    ]);
    nodes.projectIdsOf.mockResolvedValue(new Map([[1, 10]]));
    const out = await service.occurrences(7, new Date('2030-01-01T00:00:00Z'), new Date('2030-01-31T00:00:00Z'));
    // Jan 8, 9 and 10: the deadline day itself is still in.
    expect(out.map((o) => o.dueDate.toISOString().slice(0, 10))).toEqual(['2030-01-08', '2030-01-09', '2030-01-10']);
  });
});
