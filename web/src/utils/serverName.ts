/** "Navidrome 0.58.0" from what a server says about itself (either part may be missing). */
export function serverName(name?: string, version?: string): string {
  const named = name ? name.charAt(0).toUpperCase() + name.slice(1) : '';
  return [named, version].filter(Boolean).join(' ');
}
