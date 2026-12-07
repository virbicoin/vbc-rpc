import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import {
  CLIENT_LIMIT,
  MAX_CLIENTS,
  UNKNOWN_CLIENTS_LIMIT,
  clientIp,
  createRateLimiter,
  limitRequest,
  resetRateLimits,
} from '../src/app/api/nodes/rate-limit.ts';

const request = (headers: Record<string, string> = {}) =>
  new Request('https://rpc.example/api/nodes', { headers });

describe('clientIp', () => {
  it('reads the trusted header only, never X-Forwarded-For or X-Real-IP', () => {
    assert.equal(clientIp(request({ 'x-client-ip': '203.0.113.5' }), {}), '203.0.113.5');
    assert.equal(clientIp(request({ 'x-forwarded-for': '203.0.113.5' }), {}), null);
    assert.equal(clientIp(request({ 'x-real-ip': '203.0.113.5' }), {}), null);
  });

  it('takes IPv4 and IPv6 addresses and nothing else', () => {
    const from = (value: string) => clientIp(request({ 'x-client-ip': value }), {});
    assert.equal(from(' 198.51.100.7 '), '198.51.100.7');
    assert.equal(from('2001:DB8::1'), '2001:db8::1');
    assert.equal(from('[2001:db8::1]'), '2001:db8::1');
    for (const value of ['', 'evil', '999.1.1.1', '203.0.113.5, 198.51.100.7', 'localhost']) {
      assert.equal(from(value), null, `"${value}" is not an address`);
    }
    assert.equal(clientIp(request(), {}), null);
  });

  it('honours TRUSTED_IP_HEADER', () => {
    const env = { TRUSTED_IP_HEADER: 'CF-Connecting-IP' };
    assert.equal(clientIp(request({ 'cf-connecting-ip': '203.0.113.9' }), env), '203.0.113.9');
    assert.equal(clientIp(request({ 'x-client-ip': '203.0.113.9' }), env), null);
    // a value that is no header name leaves the client unknown instead of failing the request
    assert.equal(
      clientIp(request({ 'x-client-ip': '203.0.113.9' }), { TRUSTED_IP_HEADER: 'not a header' }),
      null
    );
  });
});

describe('createRateLimiter', () => {
  beforeEach(() => {
    mock.method(console, 'warn', () => {});
  });
  afterEach(() => mock.restoreAll());

  it('allows the limit in a minute, then tells how long to wait', () => {
    let time = 1_000_000;
    const limiter = createRateLimiter(() => time);
    for (let i = 0; i < 3; i++) assert.equal(limiter.hit('a', 3), 0);
    assert.equal(limiter.hit('a', 3), 60);
    time += 20_500;
    assert.equal(limiter.hit('a', 3), 40);
    time += 39_499;
    assert.equal(limiter.hit('a', 3), 1);
    // the next minute starts a new count
    time += 1;
    assert.equal(limiter.hit('a', 3), 0);
  });

  it('counts every key by itself', () => {
    const limiter = createRateLimiter(() => 0);
    assert.equal(limiter.hit('a', 1), 0);
    assert.notEqual(limiter.hit('a', 1), 0);
    assert.equal(limiter.hit('b', 1), 0);
  });

  it('warns once a minute for a key over its limit, not for every request', () => {
    const warn = mock.method(console, 'warn', () => {});
    let time = 0;
    const limiter = createRateLimiter(() => time);
    for (let i = 0; i < 50; i++) limiter.hit('203.0.113.5', 2);
    assert.equal(warn.mock.callCount(), 1);
    assert.match(String(warn.mock.calls[0]?.arguments[0]), /203\.0\.113\.5/);
    time += 60_000;
    for (let i = 0; i < 50; i++) limiter.hit('203.0.113.5', 2);
    assert.equal(warn.mock.callCount(), 2);
  });

  it('keeps a bounded number of keys, and never drops the count of the unknown clients', () => {
    let time = 0;
    const limiter = createRateLimiter(() => time);
    assert.equal(limiter.hit('unknown', 1), 0);
    // made-up addresses, all within one minute
    for (let i = 0; i < MAX_CLIENTS + 500; i++) limiter.hit(`client-${i}`, 1);
    assert.ok(limiter.size() <= MAX_CLIENTS, `${limiter.size()} keys kept`);
    assert.notEqual(limiter.hit('unknown', 1), 0);

    // a minute later their windows are over and they are forgotten when room is needed
    time += 60_000;
    for (let i = 0; i < 600; i++) limiter.hit(`later-${i}`, 1);
    assert.ok(limiter.size() <= 601, `${limiter.size()} keys kept after the windows ended`);
  });
});

describe('limitRequest', () => {
  beforeEach(() => {
    resetRateLimits();
    mock.method(console, 'warn', () => {});
  });
  afterEach(() => {
    mock.timers.reset();
    mock.restoreAll();
  });

  it('answers 429 with Retry-After to a client over its limit, and goes on for the others', async () => {
    const client = { 'x-client-ip': '203.0.113.20' };
    for (let i = 0; i < CLIENT_LIMIT; i++) assert.equal(limitRequest(request(client)), null);

    const refused = limitRequest(request(client));
    assert.equal(refused?.status, 429);
    assert.deepEqual(await refused?.json(), { error: 'Too many requests' });
    const retryAfter = Number(refused?.headers.get('Retry-After'));
    assert.ok(retryAfter >= 1 && retryAfter <= 60, `Retry-After ${retryAfter}`);

    assert.equal(limitRequest(request({ 'x-client-ip': '203.0.113.21' })), null);
    assert.equal(limitRequest(request()), null);
  });

  it('lets the client in again a minute later', () => {
    mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 });
    const client = { 'x-client-ip': '203.0.113.22' };
    for (let i = 0; i < CLIENT_LIMIT; i++) limitRequest(request(client));
    assert.equal(limitRequest(request(client))?.status, 429);
    mock.timers.tick(59_999);
    assert.equal(limitRequest(request(client))?.status, 429);
    mock.timers.tick(1);
    assert.equal(limitRequest(request(client)), null);
  });

  it('counts the clients without a known address together, with a larger limit', () => {
    // no header, an address in a header that is not trusted, and no address at all
    const unknown: Array<Record<string, string>> = [
      {},
      { 'x-forwarded-for': '203.0.113.30' },
      { 'x-client-ip': 'evil' },
    ];
    for (let i = 0; i < UNKNOWN_CLIENTS_LIMIT; i++) {
      assert.equal(limitRequest(request(unknown[i % unknown.length])), null);
    }
    for (const headers of unknown) {
      assert.equal(limitRequest(request(headers))?.status, 429);
    }
    assert.ok(UNKNOWN_CLIENTS_LIMIT > CLIENT_LIMIT);
    // a client the proxy names is not held back by them
    assert.equal(limitRequest(request({ 'x-client-ip': '203.0.113.31' })), null);
  });
});
