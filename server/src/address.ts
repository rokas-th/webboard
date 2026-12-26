const GROUPS = 8;
const NETWORK_GROUPS = 4;
const MAPPED_PREFIX = '0:0:0:0:0:ffff';

function groupsOf(ip: string): string[] {
  const canonical = new URL(`http://[${ip}]`).hostname.slice(1, -1);
  const [head, tail] = canonical.split('::').map((part) => (part === '' ? [] : part.split(':')));
  return tail === undefined ? head : [...head, ...Array<string>(GROUPS - head.length - tail.length).fill('0'), ...tail];
}

function dotted(high: string, low: string): string {
  return [high, low]
    .map((group) => parseInt(group, 16))
    .flatMap((pair) => [pair >> 8, pair & 0xff])
    .join('.');
}

export function addressKey(ip: string): string {
  if (!ip.includes(':')) {
    return ip;
  }
  const groups = groupsOf(ip);
  if (groups.slice(0, 6).join(':') === MAPPED_PREFIX) {
    return dotted(groups[6], groups[7]);
  }
  return groups.slice(0, NETWORK_GROUPS).join(':') + '::/64';
}
