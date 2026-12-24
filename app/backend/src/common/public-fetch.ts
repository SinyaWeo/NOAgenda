import { request as httpRequest, type IncomingMessage } from 'http';
import { request as httpsRequest } from 'https';
import { assertPublicHttpUrl, publicLookup } from './url-guard';

/** Largest answer accepted; discovery documents, key sets and token answers are a few kilobytes. */
export const MAX_ANSWER_BYTES = 1024 * 1024;

export interface PublicFetchOptions {
  method: string;
  headers: Record<string, string>;
  body?: string | Uint8Array;
  signal?: AbortSignal;
}

/**
 * A small `fetch` for public addresses only. The global `fetch` resolves the name again after
 * `assertPublicHttpUrl` has checked it, so a name could be switched to an internal address in between; here the
 * connection uses the very DNS answer that was checked ({@link publicLookup}), as in `safePost`.
 * Redirects are returned, never followed.
 */
export async function publicFetch(rawUrl: string, options: PublicFetchOptions): Promise<Response> {
  await assertPublicHttpUrl(rawUrl); // also refuses internal IP literals, which never reach the lookup
  const url = new URL(rawUrl);
  const request = url.protocol === 'https:' ? httpsRequest : httpRequest;
  const { method, body, signal } = options;
  const headers = new Headers(options.headers);
  headers.set('accept-encoding', 'identity'); // nothing here decompresses the answer
  if (body !== undefined) headers.set('content-length', String(Buffer.byteLength(body)));
  const res = await new Promise<IncomingMessage>((resolve, reject) => {
    const req = request(url, { method, headers: Object.fromEntries(headers), lookup: publicLookup, signal }, resolve);
    req.on('error', reject);
    req.end(body);
  });
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of res as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_ANSWER_BYTES) throw new Error('The answer is too large'); // leaving the loop closes the connection
    chunks.push(chunk);
  }
  const answerHeaders = new Headers();
  for (const [name, values] of Object.entries(res.headersDistinct))
    for (const value of values ?? []) answerHeaders.append(name, value);
  const status = res.statusCode ?? 502;
  const noBody = [204, 205, 304].includes(status);
  return new Response(noBody ? null : Buffer.concat(chunks), { status, headers: answerHeaders });
}
