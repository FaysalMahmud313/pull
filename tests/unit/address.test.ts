import { networkInterfaces } from 'node:os';
import { describe, expect, it } from 'vitest';
import { isPublicAddress, normalizeAddress } from '../../src/main/net/address';

describe('address check', () => {
  it.each(['8.8.8.8', '1.1.1.1', '93.184.215.14', '2606:4700:4700::1111', '2a00:1450:4001::1', '::ffff:8.8.8.8'])(
    'allows public %s',
    (address) => expect(isPublicAddress(address)).toBe(true),
  );

  it.each([
    '0.0.0.0',
    '10.1.2.3',
    '100.64.0.1',
    '127.0.0.1',
    '127.255.255.254',
    '169.254.169.254',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '198.18.0.1',
    '224.0.0.1',
    '255.255.255.255',
    '::',
    '::1',
    '::127.0.0.1',
    'fe80::1',
    'fe80::1%5',
    'fc00::1',
    'fd12:3456::1',
    'ff02::1',
    '64:ff9b::7f00:1',
    '2001:0:7f00:1::',
    '2001:db8::1',
    '2002:7f00:1::',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '::FFFF:192.168.0.1',
    '0:0:0:0:0:ffff:0a00:0001',
    'localhost',
    '127.1',
    '',
  ])('blocks %s', (address) => expect(isPublicAddress(address)).toBe(false));

  it('blocks every address of this PC', () => {
    for (const entry of Object.values(networkInterfaces()).flatMap((entries) => entries ?? [])) {
      expect(isPublicAddress(entry.address)).toBe(false);
    }
  });

  it('unwraps mapped addresses', () => {
    expect(normalizeAddress('::ffff:7f00:1')).toBe('127.0.0.1');
    expect(normalizeAddress('::ffff:1.2.3.4')).toBe('1.2.3.4');
    expect(normalizeAddress('2606:4700::1')).toBe('2606:4700::1');
  });
});
