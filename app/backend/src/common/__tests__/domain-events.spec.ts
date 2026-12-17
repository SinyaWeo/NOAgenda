import { DomainEvents, type DomainEvent } from '../domain-events';
import { runInRequest } from '../request-context';
import { authReq } from './test-utils';

describe('DomainEvents and the API token in use', () => {
  const event: DomainEvent = { name: 'task.updated', data: {}, nodeId: 5 };
  const build = () => {
    const events = new DomainEvents();
    const seen: (string | null | undefined)[] = [];
    events.on((e) => void seen.push(e.apiTokenName));
    return { events, seen };
  };

  it('names the token of the current request, also after awaiting', async () => {
    const { events, seen } = build();
    await runInRequest(authReq(2, { viaApiToken: true, apiTokenName: 'OpenClaw' }), async () => {
      await new Promise((resolve) => setTimeout(resolve, 1));
      events.emit(event);
    });
    expect(seen).toEqual(['OpenClaw']);
  });

  it('names none for a session, or outside a request', () => {
    const { events, seen } = build();
    runInRequest(authReq(2), () => events.emit(event));
    events.emit(event);
    expect(seen).toEqual([null, null]);
  });
});
