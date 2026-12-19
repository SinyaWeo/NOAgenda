import type { LookupAddress, LookupOptions } from 'dns';
import { BadRequestException } from '@nestjs/common';
import { assertPublicHttpUrl, BLOCKED_ADDRESS, isPrivateAddress, publicLookup } from '../url-guard';

describe('isPrivateAddress', () => {
  it.each([
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '::1',
    '::',
    'fd12:3456::1',
    'fe80::1',
    '::ffff:127.0.0.1',
    '::ffff:10.0.0.5',
    // The same mapped addresses as the URL parser writes them (hex groups), and other spellings.
    '::ffff:7f00:1',
    '::ffff:a9fe:a9fe',
    '::FFFF:AC14:2',
    '0:0:0:0:0:ffff:7f00:1',
    '0000:0000:0000:0000:0000:0000:0000:0001',
    // IPv4-compatible, translated (SIIT), NAT64 and 6to4 forms of internal addresses; Teredo and local NAT64.
    '::7f00:1',
    '::127.0.0.1',
    '::ffff:0:7f00:1',
    '64:ff9b::7f00:1',
    '64:ff9b::169.254.169.254',
    '64:ff9b:1::808:808',
    '2002:7f00:1::1',
    '2002:a00:1::',
    '2001:0:4136:e378:8000:63bf:3fff:fdd2',
    'fec0::1',
    'ff02::1',
    '100::1',
    'not-an-ip',
  ])('treats %s as internal', (ip) => expect(isPrivateAddress(ip)).toBe(true));

  it.each([
    '8.8.8.8',
    '1.1.1.1',
    '172.15.0.1',
    '172.32.0.1',
    '203.0.113.9',
    '2606:4700:4700::1111',
    '::ffff:8.8.8.8',
    '::ffff:808:808',
    '64:ff9b::808:808', // NAT64 to a public address (IPv6-only hosts behind DNS64)
    '2002:808:808::1', // 6to4 of a public address
  ])('treats %s as public', (ip) => expect(isPrivateAddress(ip)).toBe(false));

  it.each([
    'http://[::ffff:127.0.0.1]:3000/',
    'http://[0:0:0:0:0:ffff:7f00:1]/',
    'http://[::ffff:169.254.169.254]/',
    'http://[::127.0.0.1]/',
    'http://[64:ff9b::10.0.0.1]/',
  ])('treats the host of %s, as the URL parser normalizes it, as internal', (raw) =>
    expect(isPrivateAddress(new URL(raw).hostname.replace(/^\[|\]$/g, ''))).toBe(true),
  );
});

describe('assertPublicHttpUrl', () => {
  const bad = (u: string) => expect(assertPublicHttpUrl(u)).rejects.toBeInstanceOf(BadRequestException);
  it('rejects internal and metadata targets, credentials and other schemes', async () => {
    await bad('http://127.0.0.1/hook');
    await bad('http://localhost:3000/hook');
    await bad('http://app.localhost/hook');
    await bad('http://169.254.169.254/latest/meta-data/');
    await bad('http://[::1]/hook');
    await bad('http://[::ffff:127.0.0.1]:3000/info');
    await bad('http://[::ffff:7f00:1]:3306/');
    await bad('http://[::ffff:a9fe:a9fe]/latest/meta-data/');
    await bad('http://[64:ff9b::a9fe:a9fe]/');
    await bad('http://10.0.0.7:8080/x');
    await bad('https://user:pass@8.8.8.8/hook');
    await bad('ftp://8.8.8.8/hook');
    await bad('file:///etc/passwd');
    await bad('not a url');
  });
  it('lets a name through that does not resolve (it cannot reach anything yet)', async () => {
    await expect(assertPublicHttpUrl('https://this-name-does-not-exist.invalid/hook')).resolves.toBeUndefined();
  });
  it('accepts a public address', async () => {
    await expect(assertPublicHttpUrl('https://8.8.8.8/hook')).resolves.toBeUndefined();
  });
  it('can be switched off for deliveries to internal services', async () => {
    process.env.WEBHOOK_ALLOW_PRIVATE = 'true';
    try {
      await expect(assertPublicHttpUrl('http://127.0.0.1/hook')).resolves.toBeUndefined();
    } finally {
      delete process.env.WEBHOOK_ALLOW_PRIVATE;
    }
  });
});

describe('publicLookup', () => {
  const run = (host: string, options: LookupOptions = {}) =>
    new Promise<{ err: NodeJS.ErrnoException | null; address: string | LookupAddress[]; family?: number }>((resolve) =>
      publicLookup(host, options, (err, address, family) => resolve({ err, address, family })),
    );
  afterEach(() => delete process.env.WEBHOOK_ALLOW_PRIVATE);

  it('blocks a name that resolves to an internal address', async () => {
    const { err } = await run('localhost');
    expect(err?.code).toBe(BLOCKED_ADDRESS);
  });

  it('blocks it in the all:true form too', async () => {
    const { err } = await run('localhost', { all: true });
    expect(err?.code).toBe(BLOCKED_ADDRESS);
  });

  it('lets internal addresses through when WEBHOOK_ALLOW_PRIVATE=true', async () => {
    process.env.WEBHOOK_ALLOW_PRIVATE = 'true';
    const { err, address } = await run('localhost');
    expect(err).toBeNull();
    expect(typeof address).toBe('string');
  });

  it('passes resolution errors through', async () => {
    const { err } = await run('nonexistent.invalid');
    expect(err).toBeTruthy();
    expect(err?.code).not.toBe(BLOCKED_ADDRESS);
  });
});
