import { normalizeParentRefs } from '../node-payload';

describe('normalizeParentRefs', () => {
  it.each<[string, object, number | null | undefined]>([
    ['nothing given', { title: 'x' }, undefined],
    ['parentId as it is', { parentId: null, projectId: 5 }, null],
    ['a project', { projectId: 5 }, 5],
    ['a project reference', { project: { id: '5' } }, 5],
    ['the task wins over the project', { parentTaskId: 7, projectId: 5 }, 7],
    ['no project', { projectId: null }, null],
    ['no project, as a reference', { project: null }, null],
    ['no parent task', { parentTaskId: null }, null],
    ['no parent task, but a project', { parentTaskId: null, projectId: 5 }, 5],
  ])('%s', (_name, body, parentId) => {
    const out = normalizeParentRefs(body);
    expect(out.parentId).toBe(parentId);
    expect(Object.keys(out).filter((k) => /project|parentTask/.test(k))).toEqual([]);
  });
});
