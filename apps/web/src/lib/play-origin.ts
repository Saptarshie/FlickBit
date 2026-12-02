/**
 * Where the play origin is, as seen by the browser that asked.
 *
 * Artifacts are served by the worker on its own port, and the URL we hand to the client
 * has to be reachable *from that client*. A hard-coded `localhost:3001` works on the
 * machine running `pnpm start` and is wrong for every phone on the same wifi: the phone
 * resolves `localhost` to itself, the iframe never loads, and the card shows a broken frame.
 *
 * So: an explicitly configured origin wins (that is what production does), and otherwise
 * we mirror the host the request actually arrived on. Two hosts on one LAN, same build.
 */

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '0.0.0.0', '::1', '[::1]']);

export function isLocalOrigin(origin: string): boolean {
  try {
    return LOCAL_HOSTS.has(new URL(origin).hostname);
  } catch {
    return false;
  }
}

/** Hostname of a `Host:` header, without the port. */
export function hostnameOf(hostHeader: string | null | undefined): string {
  const raw = (hostHeader ?? '').trim();
  if (!raw) return 'localhost';
  // IPv6 literal: [::1]:3000
  if (raw.startsWith('[')) {
    const end = raw.indexOf(']');
    return end === -1 ? raw : raw.slice(0, end + 1);
  }
  const colon = raw.lastIndexOf(':');
  return colon === -1 ? raw : raw.slice(0, colon);
}

/**
 * @param hostHeader the incoming request's Host header
 * @param playPort   the worker's port (3001 in dev)
 */
export function playOriginFor(hostHeader: string | null | undefined, playPort = 3001): string {
  const configured = process.env.NEXT_PUBLIC_PLAY_ORIGIN || process.env.PLAY_ORIGIN;
  if (configured && !isLocalOrigin(configured)) return configured.replace(/\/+$/, '');

  const host = hostnameOf(hostHeader);
  return `http://${host}:${playPort}`;
}

/**
 * The same question on the client, where there is no Host header: keep a non-local
 * configured origin, otherwise mirror `window.location.hostname`.
 */
export function playOriginFromLocation(port = 3001): string {
  const configured = process.env.NEXT_PUBLIC_PLAY_ORIGIN;
  if (configured && !isLocalOrigin(configured)) return configured.replace(/\/+$/, '');
  if (typeof window === 'undefined') return configured ?? `http://localhost:${port}`;
  return `${window.location.protocol}//${window.location.hostname}:${port}`;
}
