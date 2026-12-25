/** Absolute link to a frontend page (PUBLIC_URL, else the CORS origin, else local dev). */
export function frontendLink(path: string, query: Record<string, string> = {}): string {
  const base = (process.env.PUBLIC_URL || process.env.CORS_ORIGIN || 'http://localhost:5173').replace(/\/+$/, '');
  const qs = new URLSearchParams(query).toString();
  return `${base}${path}${qs ? '?' + qs : ''}`;
}
