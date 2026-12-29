export type Check<T> = (value: unknown) => T;

export class InvalidMessage extends Error {
  constructor() {
    super('Invalid message');
  }
}

export const text =
  (maxLength: number): Check<string> =>
  (value) => {
    if (typeof value !== 'string' || value.length > maxLength) throw new InvalidMessage();
    return value;
  };

export const oneOf =
  <T extends string>(values: readonly T[]): Check<T> =>
  (value) => {
    if (!values.includes(value as T)) throw new InvalidMessage();
    return value as T;
  };

export const ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export const identifier: Check<string> = (value) => {
  if (typeof value !== 'string' || !ID.test(value)) throw new InvalidMessage();
  return value;
};

export const exactObject =
  <T extends Record<string, unknown>>(shape: { [K in keyof T]: Check<T[K]> }): Check<T> =>
  (value) => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new InvalidMessage();
    const expected = Object.keys(shape);
    const received = Reflect.ownKeys(value);
    if (received.length !== expected.length) throw new InvalidMessage();
    const result: Partial<T> = {};
    for (const key of expected as (keyof T & string)[]) {
      if (!Object.hasOwn(value, key)) throw new InvalidMessage();
      result[key] = shape[key]((value as Record<string, unknown>)[key]);
    }
    return result as T;
  };
