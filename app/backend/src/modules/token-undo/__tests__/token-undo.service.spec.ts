import { NotFoundException } from '@nestjs/common';
import type { HttpAdapterHost } from '@nestjs/core';
import type { Repository } from 'typeorm';
import { asMock } from '../../../common/__tests__/test-utils';
import type { Activity } from '../../activity/activity.entity';
import type { ApiToken } from '../../api-token/api-token.entity';
import { McpApi, McpApiError } from '../../mcp/mcp-api';
import { UNKNOWN_BUCKET, type NodeService } from '../../node/node.service';
import { TokenUndoService } from '../token-undo.service';

const entry = (over: Partial<Activity>): Activity =>
  ({
    nodeId: 10,
    nodeType: 'task',
    actorId: 1,
    apiTokenId: 7,
    apiTokenName: 'agent',
    createdAt: new Date(),
    changes: null,
    undoData: null,
    ...over,
  }) as Activity;

function build(rows: Activity[], ownToken: boolean, anyRow: Activity | null = null) {
  const qb = { where: jest.fn(), andWhere: jest.fn(), getMany: jest.fn(async () => []) };
  qb.where.mockReturnValue(qb);
  qb.andWhere.mockReturnValue(qb);
  const activities = {
    find: jest.fn(async () => rows),
    findOne: jest.fn(async () => anyRow),
    createQueryBuilder: jest.fn(() => qb),
  };
  const tokens = { findOne: jest.fn(async () => (ownToken ? { id: 7, name: 'agent' } : null)) };
  const nodes = {
    liveDescendantIds: jest.fn(async (): Promise<number[]> => []),
    findManyWithTrashed: jest.fn(async (): Promise<object[]> => [{ id: 10, title: 'b', deletedAt: null }]),
  };
  const http = { httpAdapter: { getHttpServer: () => ({ address: () => ({ port: 3999 }) }) } };
  const svc = new TokenUndoService(
    asMock<Repository<Activity>>(activities),
    asMock<Repository<ApiToken>>(tokens),
    asMock<NodeService>(nodes),
    asMock<HttpAdapterHost>(http),
  );
  return { svc, activities, nodes };
}

describe('TokenUndoService', () => {
  afterEach(() => jest.restoreAllMocks());

  it("answers 404 for a token that is not the caller's and never acted for them", async () => {
    const { svc } = build([], false, null);
    await expect(svc.preview(1, 7)).rejects.toThrow(NotFoundException);
  });

  it("previews a deleted token's changes by the log alone, only the caller's", async () => {
    const { svc, activities } = build(
      [entry({ id: 3, action: 'task.updated', changes: { title: { from: 'a', to: 'b' } } })],
      false,
    );
    const preview = await svc.preview(1, 7);
    expect(preview).toMatchObject({ tokenName: 'agent', more: false, items: [{ status: 'undo' }] });
    expect(preview.items[0].entry).not.toHaveProperty('undo');
    expect(activities.find).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ apiTokenId: 7, actorId: 1 }) }),
    );
  });

  it('runs the chosen steps as the user and stops when the server asks to slow down', async () => {
    const rows = [
      entry({ id: 5, action: 'task.label_changed', undoData: { labelId: 3, added: true } }),
      entry({ id: 4, action: 'comment.created', undoData: { commentId: 9 } }),
      entry({ id: 3, action: 'task.updated', changes: { title: { from: 'a', to: 'b' } } }),
    ];
    const { svc } = build(rows, true);
    const del = jest
      .spyOn(McpApi.prototype, 'delete')
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new McpApiError(429, 'slow down'));
    const put = jest.spyOn(McpApi.prototype, 'put').mockResolvedValue({});
    const results = await svc.run(1, 7, [5, 4, 3], 'jwt');
    expect(del).toHaveBeenCalledWith('/tasks/10/labels/3');
    expect(put).not.toHaveBeenCalled();
    expect(results.map((r) => r.status)).toEqual(['done', 'stopped', 'stopped']);
  });

  it('a board column that is gone does not keep the rest from coming back', async () => {
    const changes = { status: { from: 'open', to: 'done' }, bucketId: { from: 6, to: null } };
    const { svc, nodes } = build([entry({ id: 3, action: 'task.updated', changes })], true);
    nodes.findManyWithTrashed.mockResolvedValue([{ id: 10, status: 'done', bucketId: null, deletedAt: null }]);
    const put = jest
      .spyOn(McpApi.prototype, 'put')
      .mockRejectedValueOnce(new McpApiError(400, UNKNOWN_BUCKET))
      .mockResolvedValue({});
    expect(await svc.run(1, 7, [3], 'jwt')).toEqual([{ entryId: 3, status: 'done' }]);
    expect(put.mock.calls.map((c) => c[1])).toEqual([{ bucketId: 6, status: 'open' }, { status: 'open' }]);
  });

  it('reports a refused step and goes on', async () => {
    const rows = [
      entry({ id: 5, action: 'comment.created', undoData: { commentId: 9 } }),
      entry({ id: 3, action: 'task.updated', changes: { title: { from: 'a', to: 'b' } } }),
    ];
    const { svc } = build(rows, true);
    jest.spyOn(McpApi.prototype, 'delete').mockRejectedValue(new McpApiError(403, 'No'));
    jest.spyOn(McpApi.prototype, 'put').mockResolvedValue({});
    const results = await svc.run(1, 7, [5, 3], 'jwt');
    expect(results).toEqual([
      { entryId: 5, status: 'failed', message: 'No' },
      { entryId: 3, status: 'done' },
    ]);
  });

  it('does not delete what the token created while something older could not be moved out of it', async () => {
    const rows = [
      entry({ id: 5, nodeId: 11, action: 'task.updated', changes: { parentId: { from: 3, to: 10 } } }),
      entry({ id: 4, action: 'task.created' }),
    ];
    const { svc, nodes } = build(rows, true);
    nodes.liveDescendantIds.mockResolvedValue([11]);
    nodes.findManyWithTrashed.mockResolvedValue([
      { id: 10, title: 'b', deletedAt: null },
      { id: 11, title: 'mine', parentId: 10, deletedAt: null },
    ]);
    jest.spyOn(McpApi.prototype, 'patch').mockRejectedValue(new McpApiError(409, 'Archived'));
    const remove = jest.spyOn(McpApi.prototype, 'delete').mockResolvedValue(undefined as never);
    expect(await svc.run(1, 7, [4, 5], 'session')).toEqual([
      { entryId: 5, status: 'failed', message: 'Archived' },
      { entryId: 4, status: 'skip', reason: 'holds_moved' },
    ]);
    expect(remove).not.toHaveBeenCalled();
  });

  it('looks below restored items too', async () => {
    const { svc, nodes } = build([entry({ id: 3, action: 'task.restored' })], true);
    await svc.preview(1, 7);
    expect(nodes.liveDescendantIds).toHaveBeenCalledWith(10);
  });
});
