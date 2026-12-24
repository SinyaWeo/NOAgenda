import { INTERNAL_HEADER, INTERNAL_KEY } from '../../common/shutdown';

/** A request the REST API refused. Its message is written for API users, so an agent may see it. */
export class McpApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** The request was kept as a proposal: the token's owner must approve it in NOAgenda first (HTTP 202). */
export class McpApprovalPending extends Error {
  constructor(
    readonly proposalId: number,
    readonly expiresAt: string,
  ) {
    super('Waiting for approval');
  }
}

export const NOT_FOUND = 'Not found (it does not exist, or you have no access to it)';

const TIMEOUT_MS = 30_000;

type Query = Record<string, string | number | boolean | undefined>;

/** Nest answers `{ message: string | string[] }`. */
function messageOf(status: number, body: unknown): string {
  if (status === 404) return NOT_FOUND;
  if (status === 429) return 'Too many requests, wait a minute and try again';
  if (status >= 500) return 'The server failed to handle this request';
  const message = (body as { message?: unknown } | null)?.message;
  if (Array.isArray(message)) return message.join('; ');
  return typeof message === 'string' ? message : `Request refused (${status})`;
}

function parseJson(bytes: ArrayBuffer): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null; // empty or not JSON: only the status matters
  }
}

function approvalOf(status: number, body: unknown): McpApprovalPending | null {
  const b = body as { approvalRequired?: unknown; proposalId?: unknown; expiresAt?: unknown } | null;
  if (status !== 202 || b?.approvalRequired !== true || typeof b.proposalId !== 'number') return null;
  return new McpApprovalPending(b.proposalId, String(b.expiresAt ?? ''));
}

/**
 * The app's own REST API, called over the loopback interface with the caller's API token. The MCP tools go
 * through it instead of calling services, because the access checks, validation, notifications and audit
 * entries belong to the routes: this way a tool can never do more than the same token could do over REST,
 * and a rule added to a route covers the agents as well.
 */
export class McpApi {
  constructor(
    private readonly base: string,
    /** A bearer credential (API token or session), or the headers that stand in for one (an approval ticket). */
    private readonly credential: string | Record<string, string>,
    /** The agent's address, so rate limits count it and not the loopback address. */
    private readonly clientIp?: string,
  ) {}

  get<T>(path: string, query: Query = {}): Promise<T> {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) if (value !== undefined) params.set(key, String(value));
    return this.send<T>('GET', params.size ? `${path}?${params}` : path);
  }

  post<T>(path: string, body: object): Promise<T> {
    return this.send<T>('POST', path, body);
  }

  put<T>(path: string, body: object): Promise<T> {
    return this.send<T>('PUT', path, body);
  }

  patch<T>(path: string, body: object): Promise<T> {
    return this.send<T>('PATCH', path, body);
  }

  async delete(path: string): Promise<void> {
    await this.send<unknown>('DELETE', path);
  }

  /** The body of a file as text; null when it is not UTF-8 text. */
  async getText(path: string): Promise<string | null> {
    const bytes = await this.request('GET', path);
    try {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      return text.includes('\0') ? null : text;
    } catch {
      return null;
    }
  }

  /** Any request, with its status: for replaying one exactly as it was asked. */
  async call(method: string, path: string, body?: object): Promise<{ status: number; body: unknown }> {
    const { status, bytes } = await this.fetch(method, path, body);
    return { status, body: parseJson(bytes) };
  }

  private async send<T>(method: string, path: string, body?: object): Promise<T> {
    return parseJson(await this.request(method, path, body)) as T;
  }

  private async request(method: string, path: string, body?: object): Promise<ArrayBuffer> {
    return (await this.fetch(method, path, body)).bytes;
  }

  /** Refused requests throw McpApiError; one kept for approval throws McpApprovalPending. */
  private async fetch(method: string, path: string, body?: object): Promise<{ status: number; bytes: ArrayBuffer }> {
    const auth = typeof this.credential === 'string' ? { authorization: `Bearer ${this.credential}` } : this.credential;
    const res = await fetch(this.base + path, {
      method,
      headers: {
        ...auth,
        ...(body ? { 'content-type': 'application/json' } : {}),
        [INTERNAL_HEADER]: INTERNAL_KEY,
        ...(this.clientIp ? { 'x-forwarded-for': this.clientIp } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const bytes = await res.arrayBuffer();
    if (!res.ok) throw new McpApiError(res.status, messageOf(res.status, parseJson(bytes)));
    const pending = approvalOf(res.status, parseJson(bytes));
    if (pending) throw pending;
    return { status: res.status, bytes };
  }
}
