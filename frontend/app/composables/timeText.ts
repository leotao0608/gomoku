/** e.g. "Dec 24, 2026, 2:05 PM", in the time zone of the browser */
export function timeText(time: string): string {
  return new Date(time).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' });
}
