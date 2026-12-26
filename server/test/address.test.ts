import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { addressKey } from '../src/address';
import { randomBase64url } from '../src/auth';
import { handle } from '../src/index';

function post(path: string, ip: string, body: unknown, token?: string): Promise<Response> {
  const headers = new Headers({ 'CF-Connecting-IP': ip, 'Content-Type': 'application/json' });
  if (token !== undefined) {
    headers.set('Authorization', 'Bearer ' + token);
  }
  return handle(new Request('https://webboard.rokass.org' + path, { method: 'POST', headers, body: JSON.stringify(body) }), env);
}

const device = (): Record<string, string> => ({ id: randomBase64url(8), name: 'Phone', app: 'webboard', platform: 'ios', channel: 'store' });

async function statuses(ips: readonly string[], call: (ip: string) => Promise<Response>): Promise<number[]> {
  return ips.reduce<Promise<number[]>>(async (done, ip) => {
    const seen = await done;
    return [...seen, (await call(ip)).status];
  }, Promise.resolve([]));
}

const within = (network: string, count: number): string[] => Array.from({ length: count }, (_, index) => `${network}:${index + 1}:0:0:${index + 1}`);

describe('the key an address is limited by', () => {
  it('is the address itself for IPv4 and the /64 for IPv6, however the address is written', () => {
    expect(
      [
        '203.0.113.7',
        '2001:db8:1:2:aaaa:bbbb:cccc:dddd',
        '2001:DB8:1:2::1',
        '2001:0db8:0001:0002:0:0:0:9',
        '2001:db8:1:3::1',
        '2001:db8::1',
        '::1',
        '::ffff:203.0.113.7',
      ].map(addressKey),
    ).toEqual([
      '203.0.113.7',
      '2001:db8:1:2::/64',
      '2001:db8:1:2::/64',
      '2001:db8:1:2::/64',
      '2001:db8:1:3::/64',
      '2001:db8:0:0::/64',
      '0:0:0:0::/64',
      '203.0.113.7',
    ]);
  });

  it('counts new accounts of one /64 together, and of another /64 apart', async () => {
    const open = (ip: string): Promise<Response> => post('/v1/accounts', ip, { device: device() });
    expect(await statuses(within('2001:db8:a:1', 6), open)).toEqual([200, 200, 200, 200, 200, 429]);
    expect(await statuses(within('2001:db8:a:2', 1), open)).toEqual([200]);
  });

  it('counts wrong codes and wrong setup secrets of one /64 together', async () => {
    const link = (ip: string): Promise<Response> => post('/v1/link/claim', ip, { code: '0000000000', device: device() });
    const share = (ip: string): Promise<Response> => post('/v1/shares/claim', ip, { code: '000000000000', deviceName: 'Phone' });
    const pair = (ip: string): Promise<Response> => post('/pair/claim', ip, { code: '00000000', deviceId: randomBase64url(8), deviceName: 'Phone' });
    const enrol = (ip: string): Promise<Response> => post('/space', ip, { deviceId: randomBase64url(8), deviceName: 'Phone' }, 'wrong');
    expect(await statuses(within('2001:db8:b:1', 6), link)).toEqual([404, 404, 404, 404, 404, 429]);
    expect(await statuses(within('2001:db8:b:2', 6), share)).toEqual([404, 404, 404, 404, 404, 429]);
    expect(await statuses(within('2001:db8:b:3', 6), pair)).toEqual([404, 404, 404, 404, 404, 429]);
    expect(await statuses(within('2001:db8:b:4', 6), enrol)).toEqual([401, 401, 401, 401, 401, 429]);
  });
});
