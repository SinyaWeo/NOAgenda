import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'http';
import type { AddressInfo } from 'net';
import * as dns from 'dns';
import * as dnsPromises from 'dns/promises';
import { MAX_ANSWER_BYTES, publicFetch } from '../public-fetch';
import { BLOCKED_ADDRESS } from '../url-guard';

jest.mock('dns', () => ({ ...jest.requireActual<typeof dns>('dns'), lookup: jest.fn() }));
jest.mock('dns/promises', () => ({ ...jest.requireActual<typeof dnsPromises>('dns/promises'), lookup: jest.fn() }));

let server: Server;
let base: string;
let answer: (req: IncomingMessage, res: ServerResponse) => void;
const hits = jest.fn();

/** What the name resolves to when it is checked, and when the connection is made. */
function resolvesTo(checked: string, connected: string) {
  (dnsPromises.lookup as unknown as jest.Mock).mockResolvedValue([{ address: checked, family: 4 }]);
  (dns.lookup as unknown as jest.Mock).mockImplementation(
    (_h: string, _o: unknown, cb: (e: null, l: dns.LookupAddress[]) => void) =>
      cb(null, [{ address: connected, family: 4 }]),
  );
}

beforeAll(async () => {
  server = createServer((req, res) => {
    hits();
    answer(req, res);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://idp.example:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise((r) => server.close(r)));
beforeEach(() => {
  hits.mockClear();
  delete process.env.WEBHOOK_ALLOW_PRIVATE;
});
afterAll(() => delete process.env.WEBHOOK_ALLOW_PRIVATE);

describe('publicFetch', () => {
  it('refuses a name that turns internal between the check and the connection (DNS rebinding)', async () => {
    resolvesTo('93.184.216.34', '127.0.0.1');
    await expect(publicFetch(base, { method: 'GET', headers: {} })).rejects.toMatchObject({ code: BLOCKED_ADDRESS });
    expect(hits).not.toHaveBeenCalled();
  });

  it('refuses internal addresses written out', async () => {
    for (const url of ['http://127.0.0.1/', 'http://[::1]/', 'http://169.254.169.254/latest'])
      await expect(publicFetch(url, { method: 'GET', headers: {} })).rejects.toThrow('public address');
  });

  describe('with a reachable server', () => {
    beforeEach(() => {
      process.env.WEBHOOK_ALLOW_PRIVATE = 'true';
      resolvesTo('127.0.0.1', '127.0.0.1');
    });

    it('sends the method, headers and body and gives back a Response', async () => {
      answer = (req, res) => {
        let body = '';
        req.on('data', (c: Buffer) => (body += c.toString()));
        req.on('end', () => {
          res.writeHead(201, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ method: req.method, auth: req.headers.authorization, body }));
        });
      };
      const res = await publicFetch(base, { method: 'POST', headers: { authorization: 'Basic x' }, body: 'a=ž' });
      expect(res).toBeInstanceOf(Response);
      expect([res.status, res.headers.get('content-type')]).toEqual([201, 'application/json']);
      expect(await res.json()).toEqual({ method: 'POST', auth: 'Basic x', body: 'a=ž' });
    });

    it('does not follow a redirect', async () => {
      answer = (_req, res) => res.writeHead(302, { location: 'http://127.0.0.1/secret' }).end();
      expect((await publicFetch(base, { method: 'GET', headers: {} })).status).toBe(302);
      expect(hits).toHaveBeenCalledTimes(1);
    });

    it('gives up on an endless answer and on the caller’s signal', async () => {
      answer = (_req, res) => void res.end(Buffer.alloc(MAX_ANSWER_BYTES + 1));
      await expect(publicFetch(base, { method: 'GET', headers: {} })).rejects.toThrow('too large');
      answer = () => undefined; // never answers
      const signal = AbortSignal.timeout(50);
      await expect(publicFetch(base, { method: 'GET', headers: {}, signal })).rejects.toThrow();
      server.closeAllConnections();
    });
  });
});
