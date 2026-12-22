import { canonicalBody, openTicket, sealTicket, TICKET_TTL_MS } from '../approval-ticket';

const req = (over: Partial<{ method: string; originalUrl: string; body: unknown }> = {}) => ({
  method: 'DELETE',
  originalUrl: '/tasks/5',
  body: undefined as unknown,
  ...over,
});
const seal = (over: Partial<{ method: string; path: string; body: string | null }> = {}, now = 1000) =>
  sealTicket({ proposalId: 3, tokenId: 7, method: 'delete', path: '/tasks/5', body: null, ...over }, now);

describe('approval tickets', () => {
  it('opens for exactly the request it was made for', () => {
    expect(openTicket(seal(), req(), 2000)).toMatchObject({ proposalId: 3, tokenId: 7, method: 'DELETE' });
    const body = { ids: [1, 2], data: { parentId: 9 } };
    const sealed = seal({ method: 'POST', path: '/tasks/bulk', body: canonicalBody(body) });
    expect(openTicket(sealed, req({ method: 'POST', originalUrl: '/tasks/bulk', body }), 2000)).not.toBeNull();
  });

  it('refuses another method, path or body', () => {
    expect(openTicket(seal(), req({ method: 'PUT' }), 2000)).toBeNull();
    expect(openTicket(seal(), req({ originalUrl: '/tasks/6' }), 2000)).toBeNull();
    expect(openTicket(seal(), req({ originalUrl: '/tasks/5?x=1' }), 2000)).toBeNull();
    expect(openTicket(seal(), req({ body: { parentId: 1 } }), 2000)).toBeNull();
    const sealed = seal({ method: 'POST', path: '/comments', body: canonicalBody({ taskId: 1, content: 'a' }) });
    const other = req({ method: 'POST', originalUrl: '/comments', body: { taskId: 1, content: 'b' } });
    expect(openTicket(sealed, other, 2000)).toBeNull();
  });

  it('refuses an expired, forged or damaged one', () => {
    expect(openTicket(seal({}, 1000), req(), 1000 + TICKET_TTL_MS)).toBeNull();
    const forged = JSON.stringify({ proposalId: 3, tokenId: 7, method: 'DELETE', path: '/tasks/5', expiresAt: 9e15 });
    expect(openTicket(forged, req(), 2000)).toBeNull();
    const sealed = seal();
    expect(openTicket(sealed.slice(0, -4) + 'AAAA', req(), 2000)).toBeNull();
  });

  it('writes the body out the same way however it arrived', () => {
    expect(canonicalBody(undefined)).toBeNull();
    expect(canonicalBody({})).toBe('{}');
    expect(canonicalBody(JSON.parse(canonicalBody({ a: 1, b: [2] })!))).toBe('{"a":1,"b":[2]}');
  });
});
