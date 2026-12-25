import { asMock, authReq } from '../../../common/__tests__/test-utils';
import type { NodeAccessService } from '../../node/node-access.service';
import type { NodeService } from '../../node/node.service';
import { NodeRevisionController } from '../node-revision.controller';
import type { NodeRevisionService } from '../node-revision.service';

function build(isChecklist: boolean, description: string | null) {
  const update = jest.fn(async (id: number, patch: object) => ({ id, ...patch }));
  const ctrl = new NodeRevisionController(
    asMock<NodeRevisionService>({ findById: async () => ({ id: 1, nodeId: 7, title: 'Old', description }) }),
    asMock<NodeService>({ findById: async () => ({ id: 7, isChecklist }), update }),
    asMock<NodeAccessService>({ assertCanModify: jest.fn() }),
  );
  return { restore: () => ctrl.restore(1, authReq(2)), patches: () => update.mock.calls.map((c) => c[1]) };
}

describe('restoring a version', () => {
  it('puts the title and the text back', async () => {
    const { restore, patches } = build(false, 'text');
    await restore();
    expect(patches()).toEqual([{ description: 'text', title: 'Old' }]);
  });

  it('of a task that is a checklist now: turns it into text first, so the text can be seen', async () => {
    const { restore, patches } = build(true, 'text');
    await restore();
    expect(patches()).toEqual([{ isChecklist: false }, { description: 'text', title: 'Old' }]);
  });

  it('without a text, on a checklist: only the title', async () => {
    const { restore, patches } = build(true, '');
    await restore();
    expect(patches()).toEqual([{ title: 'Old' }]);
  });
});
