import { asMock, listsNothing } from '../../../common/__tests__/test-utils';
import type { Node } from '../node.entity';
import { NodeService } from '../node.service';

describe('descriptions in lists', () => {
  it('are cut in the database and marked as shortened; short ones stay whole', async () => {
    const repo = listsNothing();
    const qb = repo.createQueryBuilder();
    repo.createQueryBuilder.mockReturnValue(qb);
    repo.metadata.columns = [{ propertyName: 'id' }, { propertyName: 'description' }];
    const text: Record<number, string | null> = {
      1: 'x'.repeat(501),
      2: 'short',
      3: null,
      4: 'y'.repeat(499) + '🎉🎉',
    };
    qb.getRawAndEntities.mockResolvedValue({
      entities: Object.keys(text).map((id) => ({ id: Number(id) })),
      raw: Object.entries(text).map(([id, listDescription]) => ({ node_id: id, listDescription })),
    });
    const args = [repo, ...Array<unknown>(12).fill({})] as unknown as ConstructorParameters<typeof NodeService>;
    const nodes = await asMock<NodeService>(new NodeService(...args)).findChildren(9);
    expect(qb.select).toHaveBeenCalledWith(['node.id']);
    expect(qb.addSelect).toHaveBeenCalledWith('LEFT(node.description, 501)', 'listDescription');
    expect(nodes.map((n: Node) => [n.description, n.descriptionShortened])).toEqual([
      ['x'.repeat(500) + '…', true],
      ['short', undefined],
      [null, undefined],
      ['y'.repeat(499) + '…', true], // never half an emoji
    ]);
  });
});
