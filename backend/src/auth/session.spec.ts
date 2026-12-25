import { hashToken, newToken, readToken, SESSION_COOKIE } from './session';

describe('session tokens', () => {
  it('are long, random, and stored only as a hash', () => {
    const token = newToken();
    expect(token).toHaveLength(43);
    expect(newToken()).not.toBe(token);
    expect(hashToken(token)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToken(token)).toBe(hashToken(token));
  });

  it('are found between other cookies', () => {
    const token = newToken();
    const cookie = `${SESSION_COOKIE}=${token}`;
    expect(readToken(cookie)).toBe(token);
    expect(readToken(`a=1; ${cookie}; b=2`)).toBe(token);
  });

  it('are ignored if there is none, or it does not look like one', () => {
    expect(readToken(undefined)).toBeUndefined();
    expect(readToken('')).toBeUndefined();
    expect(readToken('a=1; b')).toBeUndefined();
    expect(readToken(`${SESSION_COOKIE}=oops`)).toBeUndefined();
    expect(readToken(`x${SESSION_COOKIE}=${newToken()}`)).toBeUndefined();
  });
});
