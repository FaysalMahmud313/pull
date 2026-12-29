import { describe, expect, it } from 'vitest';
import { parseTarget } from '../../src/main/net/filter';
import { parseProxyAnswer } from '../../src/main/net/upstream';

describe('system proxy answers', () => {
  it('reads supported answers', () => {
    expect(parseProxyAnswer('DIRECT')).toBe('direct');
    expect(parseProxyAnswer('PROXY proxy.example:8080; DIRECT')).toEqual({ host: 'proxy.example', port: 8080 });
    expect(parseProxyAnswer('PROXY [::1]:3128')).toEqual({ host: '::1', port: 3128 });
  });

  it.each(['', 'SOCKS5 127.0.0.1:1080', 'HTTPS proxy.example:443', 'PROXY', 'nonsense'])(
    'never treats %j as a direct connection',
    (answer) => expect(parseProxyAnswer(answer)).toBe('unsupported'),
  );
});

describe('tunnel targets', () => {
  it('reads host and port', () => {
    expect(parseTarget('example.com:443')).toEqual({ host: 'example.com', port: 443 });
    expect(parseTarget('[::1]:443')).toEqual({ host: '[::1]', port: 443 });
  });

  it.each(['', 'example.com', 'example.com:0', 'example.com:99999', 'a b:443', 'http://a:80', 'a@b:443', '::1:443'])(
    'rejects %j',
    (target) => expect(parseTarget(target)).toBeNull(),
  );
});
