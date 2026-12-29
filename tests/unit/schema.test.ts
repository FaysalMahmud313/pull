import { describe, expect, it } from 'vitest';
import { exactObject, text } from '../../src/main/schema';

const check = exactObject<{ link: string }>({ link: text(10) });

describe('message schema', () => {
  it('accepts the exact shape', () => {
    expect(check({ link: 'abc' })).toEqual({ link: 'abc' });
  });

  it.each([
    [undefined],
    [null],
    ['abc'],
    [[]],
    [['abc']],
    [{}],
    [{ link: 5 }],
    [{ link: { toString: () => 'abc' } }],
    [{ link: 'a'.repeat(11) }],
    [{ link: 'abc', path: 'C:\\Windows' }],
    [{ other: 'abc' }],
    [Object.create({ link: 'abc' })],
    [JSON.parse('{"link":"abc","__proto__":{"admin":true}}')],
    [{ link: 'abc', [Symbol('x')]: 1 }],
  ])('rejects %o', (message) => {
    expect(() => check(message)).toThrow('Invalid message');
  });
});
