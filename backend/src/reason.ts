/** What went wrong, for the log. A refused connection has an empty message, only a code. */
export function reason(e: unknown): string {
  if (!(e instanceof Error)) return String(e);
  return e.message || (e as { code?: string }).code || e.name;
}
