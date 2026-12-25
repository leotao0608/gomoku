import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

/**
 * How passwords are stored: never the password itself, only a HASH of it. A hash can be calculated from
 * the password but not turned back into it, so even someone who steals the database can only guess.
 *
 *   salt    random bytes, different for every user: the same password gives different hashes, so a list
 *           of hashes prepared in advance is useless
 *   scrypt  slow on purpose (~0.3 s, 16 MB): one login doesn't notice, billions of guesses do
 *
 * Stored as text, together with the settings, so they can be raised later without breaking old hashes:
 *   scrypt$N$r$p$salt$hash
 */
interface Cost {
  N: number;
  r: number;
  p: number;
}
const COST: Cost = { N: 16384, r: 8, p: 5 }; // one of the settings recommended by OWASP
const SALT_BYTES = 16;
const HASH_BYTES = 32;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const hash = await derive(password, salt, HASH_BYTES, COST);
  const { N, r, p } = COST;
  return `scrypt$${N}$${r}$${p}$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export async function checkPassword(
  password: string,
  stored: string,
): Promise<boolean> {
  const [kind, N, r, p, salt, hash] = stored.split('$');
  if (kind !== 'scrypt' || !hash) throw new Error('unknown password hash');
  const expected = Buffer.from(hash, 'base64');
  const cost = { N: Number(N), r: Number(r), p: Number(p) };
  const saltBytes = Buffer.from(salt, 'base64');
  const actual = await derive(password, saltBytes, expected.length, cost);
  return timingSafeEqual(actual, expected); // takes equally long wherever the first difference is
}

function derive(
  password: string,
  salt: Buffer,
  length: number,
  cost: Cost,
): Promise<Buffer> {
  // normalize: an "é" typed on a Mac and on Windows can be different bytes, but is the same password
  const text = password.normalize('NFKC');
  return new Promise((resolve, reject) => {
    scrypt(text, salt, length, cost, (error, key) =>
      error ? reject(error) : resolve(key),
    );
  });
}
