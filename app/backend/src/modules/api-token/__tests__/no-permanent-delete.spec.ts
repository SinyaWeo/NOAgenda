import { NoApiTokenGuard } from '../../auth/no-api-token.guard';
import { AttachmentController } from '../../attachment/attachment.controller';
import { CommentController } from '../../comment/comment.controller';
import { IdeaController } from '../../idea/idea.controller';
import { NodeTrashController } from '../../node/node-trash.controller';

const guardsOf = (handler: object): unknown[] => (Reflect.getMetadata('__guards__', handler) as unknown[]) ?? [];

describe('API tokens cannot delete for good', () => {
  it.each<[string, object]>([
    ['a trashed task or project', NodeTrashController.prototype.purge],
    ['a trashed idea', IdeaController.prototype.purge],
    ['a comment', CommentController.prototype.remove],
    ['the text of a comment, by overwriting it', CommentController.prototype.update],
    ['an attachment', AttachmentController.prototype.remove],
  ])('%s', (_what, handler) => {
    expect(guardsOf(handler)).toContain(NoApiTokenGuard);
  });

  it('but can still restore from the trash', () => {
    expect(guardsOf(NodeTrashController.prototype.restore)).not.toContain(NoApiTokenGuard);
    expect(guardsOf(IdeaController.prototype.restore)).not.toContain(NoApiTokenGuard);
  });
});
