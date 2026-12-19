import { BadRequestException } from '@nestjs/common';
import { lookup, type LookupAddress } from 'dns';
import { lookup as lookupAsync } from 'dns/promises';
import { BlockList, isIP, type LookupFunction } from 'net';

/**
 * Address ranges a public webhook must never reach. `BlockList` compares addresses as numbers, not text, so
 * every spelling of an address matches (`::ffff:127.0.0.1`, `::ffff:7f00:1`, `0:0:0:0:0:ffff:7f00:1`), and it
 * checks an IPv4-mapped IPv6 address (`::ffff:0:0/96`) against the IPv4 ranges.
 */
const INTERNAL = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8], // "this network"
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // CGNAT
  ['127.0.0.0', 8],
  ['169.254.0.0', 16], // link-local, cloud metadata
  ['172.16.0.0', 12],
  ['192.0.0.0', 24], // IETF protocol assignments
  ['192.168.0.0', 16],
  ['198.18.0.0', 15], // benchmarking
  ['224.0.0.0', 3], // multicast and reserved, up to 255.255.255.255
] as const) {
  INTERNAL.addSubnet(net, bits, 'ipv4');
}
for (const [net, bits] of [
  ['::', 96], // unspecified, loopback and the deprecated IPv4-compatible form (::a.b.c.d)
  ['::ffff:0:0:0', 96], // IPv4-translated (SIIT)
  ['64:ff9b:1::', 48], // local-use NAT64: the IPv4 part is placed per network, so refuse it whole
  ['100::', 64], // discard
  ['2001::', 32], // Teredo: the IPv4 server/client are obfuscated
  ['fc00::', 7], // unique local
  ['fe80::', 10], // link-local
  ['fec0::', 10], // deprecated site-local
  ['ff00::', 8], // multicast
] as const) {
  INTERNAL.addSubnet(net, bits, 'ipv6');
}

/** The eight 16-bit groups of a valid IPv6 address (any spelling, including a trailing dotted IPv4 part). */
function ipv6Groups(ip: string): number[] {
  let text = ip.toLowerCase();
  const v4 = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(text);
  if (v4) {
    const [a, b, c, d] = v4.slice(1).map(Number);
    text = `${text.slice(0, v4.index)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head, tail] = text.split('::') as [string, string | undefined];
  const part = (s: string | undefined) => (s ? s.split(':').map((g) => parseInt(g, 16)) : []);
  const left = part(head);
  const right = part(tail);
  return [...left, ...new Array<number>(8 - left.length - right.length).fill(0), ...right];
}

/** The IPv4 address a NAT64 (`64:ff9b::/96`) or 6to4 (`2002::/16`) address leads to, if it is one. */
function embeddedIpv4(ip: string): string | null {
  const g = ipv6Groups(ip);
  const v4 = (hi: number, lo: number) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0)) return v4(g[6], g[7]);
  if (g[0] === 0x2002) return v4(g[1], g[2]);
  return null;
}

/**
 * Is this IP one a public webhook must never reach? Covers loopback, private (RFC 1918 / ULA),
 * link-local (including the cloud metadata address 169.254.169.254), CGNAT, "this network",
 * multicast/reserved, every IPv6 spelling that leads to an IPv4 address (mapped, compatible, translated,
 * NAT64, 6to4, Teredo) when that address is internal or cannot be told, and anything that is not an IP.
 */
export function isPrivateAddress(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) return INTERNAL.check(ip, 'ipv4');
  if (family !== 6) return true; // not an IP we understand: refuse
  if (INTERNAL.check(ip, 'ipv6')) return true;
  const inner = embeddedIpv4(ip);
  return inner !== null && INTERNAL.check(inner, 'ipv4');
}

/**
 * Throw unless `raw` is an http(s) URL without credentials whose host resolves only to public
 * addresses. Resolving here protects the stored value; whatever later SENDS the request must call
 * this again right before connecting (DNS can change), and must not follow redirects blindly.
 * Set WEBHOOK_ALLOW_PRIVATE=true to deliver to internal services on purpose.
 */
export async function assertPublicHttpUrl(raw: string): Promise<void> {
  if (process.env.WEBHOOK_ALLOW_PRIVATE === 'true') return;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new BadRequestException('url must be a valid http(s) URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:')
    throw new BadRequestException('url must be a valid http(s) URL');
  if (url.username || url.password) throw new BadRequestException('url must not contain a username or password');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (host.toLowerCase() === 'localhost' || host.toLowerCase().endsWith('.localhost')) {
    throw new BadRequestException('url must point to a public address, not an internal one');
  }
  const addresses = isIP(host)
    ? [host]
    : (await lookupAsync(host, { all: true }).catch(() => [])).map((a) => a.address);
  // A name that does not resolve (yet) reaches nothing, so it is not an internal target. DNS can change
  // later, which is why the code that delivers a webhook must check again right before connecting.
  if (addresses.length === 0) return;
  if (addresses.some(isPrivateAddress)) {
    throw new BadRequestException('url must point to a public address, not an internal one');
  }
}

/** Error code of a connection refused by {@link publicLookup}. */
export const BLOCKED_ADDRESS = 'EBLOCKED';

/**
 * A `lookup` function for `http(s).request` that refuses internal addresses. Passing it to the request makes the
 * check and the connection use the SAME DNS answer, so a name that resolves to a public address when saved
 * cannot be switched to an internal one (DNS rebinding) between {@link assertPublicHttpUrl} and the connect.
 * The hostname itself is untouched, so TLS (SNI and certificate checks) still works.
 */
export const publicLookup: LookupFunction = (hostname, options, callback) => {
  const opts = options ?? {};
  lookup(hostname, { ...opts, all: true }, (err, list: LookupAddress[]) => {
    if (err) return callback(err, '', 4);
    if (process.env.WEBHOOK_ALLOW_PRIVATE !== 'true' && list.some((a) => isPrivateAddress(a.address))) {
      const blocked: NodeJS.ErrnoException = new Error('url must point to a public address, not an internal one');
      blocked.code = BLOCKED_ADDRESS;
      return callback(blocked, '', 4);
    }
    if (opts.all) return (callback as unknown as (err: null, addresses: LookupAddress[]) => void)(null, list);
    callback(null, list[0].address, list[0].family);
  });
};
