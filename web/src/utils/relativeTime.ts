/** "12 seconds ago", "3 minutes ago"... in `lang`, for an age in seconds. */
export function relativeTime(ageSec: number, lang: string): string {
  const format = new Intl.RelativeTimeFormat(lang, { numeric: 'always' });
  if (ageSec < 60) return format.format(-Math.round(ageSec), 'second');
  if (ageSec < 3600) return format.format(-Math.floor(ageSec / 60), 'minute');
  return format.format(-Math.floor(ageSec / 3600), 'hour');
}
