import { asMock, authReq } from '../../../common/__tests__/test-utils';
import { NotFoundException } from '@nestjs/common';
import { NoApiTokenGuard } from '../../auth/no-api-token.guard';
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

describe('putting back a text an API token replaced', () => {
  const build = (kept: object | null) => {
    const update = jest.fn(async () => ({}));
    const textBefore = jest.fn(async () => kept);
    const assertCanModify = jest.fn();
    const ctrl = new NodeRevisionController(
      asMock<NodeRevisionService>({ textBefore }),
      asMock<NodeService>({ findById: async () => ({ id: 7 }), update }),
      asMock<NodeAccessService>({ assertCanModify }),
    );
    return { ctrl, update, textBefore, assertCanModify };
  };

  it('writes the whole text, however long, after the access check', async () => {
    const description = 'x'.repeat(30000);
    const { ctrl, update, textBefore, assertCanModify } = build({ nodeId: 7, description });
    await ctrl.undoText({ entryId: 5 }, authReq(2));
    expect(textBefore).toHaveBeenCalledWith(5, 2);
    expect(assertCanModify).toHaveBeenCalledWith(2, { id: 7 });
    expect(update).toHaveBeenCalledWith(7, { description }, 2);
  });

  it('answers 404 for an entry of somebody else, and is not for API tokens', async () => {
    const { ctrl, update } = build(null);
    await expect(ctrl.undoText({ entryId: 5 }, authReq(2))).rejects.toThrow(NotFoundException);
    expect(update).not.toHaveBeenCalled();
    expect(Reflect.getMetadata('__guards__', NodeRevisionController.prototype.undoText)).toContain(NoApiTokenGuard);
  });
});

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
