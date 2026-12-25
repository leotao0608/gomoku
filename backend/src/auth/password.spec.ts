import { checkPassword, hashPassword } from './password';

describe('password hashes', () => {
  it('accept the right password only', async () => {
    const stored = await hashPassword('correct horse');
    expect(await checkPassword('correct horse', stored)).toBe(true);
    expect(await checkPassword('Correct horse', stored)).toBe(false);
    expect(await checkPassword('', stored)).toBe(false);
  });

  it('do not contain the password, and are different every time (salt)', async () => {
    const [a, b] = await Promise.all([
      hashPassword('correct horse'),
      hashPassword('correct horse'),
    ]);
    expect(a).toMatch(
      /^scrypt\$16384\$8\$5\$[A-Za-z0-9+/=]{24}\$[A-Za-z0-9+/=]{44}$/,
    );
    expect(a).not.toContain('correct');
    expect(a).not.toBe(b);
  });

  it('treat both ways to write an accented letter as the same password', async () => {
    const stored = await hashPassword('caf\u00e9 au lait'); // é as one character
    expect(await checkPassword('cafe\u0301 au lait', stored)).toBe(true); // e + accent
  });

  it('a damaged hash is an error, never "correct"', async () => {
    await expect(checkPassword('x', 'plain text')).rejects.toThrow(
      'unknown password hash',
    );
  });
});
