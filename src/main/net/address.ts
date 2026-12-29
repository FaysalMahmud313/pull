import { BlockList, isIP, isIPv4, isIPv6 } from 'node:net';
import { networkInterfaces } from 'node:os';

const PRIVATE_V4: readonly [string, number][] = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
];

const RESERVED_V6: readonly [string, number][] = [
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
];

const PROVIDER_V4: readonly [string, number][] = [
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['172.16.0.0', 12],
];

const provider = new BlockList();
for (const [network, prefix] of PROVIDER_V4) provider.addSubnet(network, prefix, 'ipv4');

const blocked = new BlockList();
for (const [network, prefix] of PRIVATE_V4) blocked.addSubnet(network, prefix, 'ipv4');
for (const [network, prefix] of RESERVED_V6) blocked.addSubnet(network, prefix, 'ipv6');

const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');

function groups(address: string): number[] {
  let text = address;
  const dotted = /^(.*:)(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(address);
  if (dotted) {
    const [a, b, c, d] = dotted.slice(2).map(Number) as [number, number, number, number];
    text = `${dotted[1]}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head = '', tail] = text.split('::');
  const parse = (part: string) => (part ? part.split(':').map((group) => parseInt(group, 16)) : []);
  const start = parse(head);
  if (tail === undefined) return start;
  const end = parse(tail);
  return [...start, ...Array<number>(8 - start.length - end.length).fill(0), ...end];
}

export function normalizeAddress(address: string): string | null {
  if (isIPv4(address)) return address;
  if (!isIPv6(address) || address.includes('%')) return null;
  const parts = groups(address);
  if (parts.length !== 8) return null;
  const mapped = parts.slice(0, 5).every((part) => part === 0) && parts[5] === 0xffff;
  if (!mapped) return address;
  const [high, low] = [parts[6]!, parts[7]!];
  return [high >> 8, high & 255, low >> 8, low & 255].join('.');
}

function ownNetworks(): BlockList {
  const own = new BlockList();
  for (const entry of Object.values(networkInterfaces()).flatMap((entries) => entries ?? [])) {
    if (entry.family === 'IPv4') {
      own.addSubnet(entry.address, Number(entry.cidr?.split('/')[1] ?? 32), 'ipv4');
    } else if (globalV6.check(entry.address, 'ipv6')) {
      own.addSubnet(entry.address, Math.min(64, Number(entry.cidr?.split('/')[1] ?? 64)), 'ipv6');
    }
  }
  return own;
}

export function isPublicAddress(address: string): boolean {
  const normal = normalizeAddress(address);
  if (normal === null) return false;
  const family = isIP(normal) === 4 ? 'ipv4' : 'ipv6';
  if (family === 'ipv6' && !globalV6.check(normal, family)) return false;
  return !blocked.check(normal, family) && !ownNetworks().check(normal, family);
}

export function isProviderAddress(address: string): boolean {
  const normal = normalizeAddress(address);
  return normal !== null && isIPv4(normal) && provider.check(normal, 'ipv4') && !ownNetworks().check(normal, 'ipv4');
}
