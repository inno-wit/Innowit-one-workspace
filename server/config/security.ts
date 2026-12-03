import type { HelmetOptions } from 'helmet';

/**
 * Derives WebSocket origin(s) from an HTTP/HTTPS frontend URL for Socket.IO.
 */
function deriveWebSocketOrigin(origin: string): string | null {
  try {
    const parsed = new URL(origin);
    if (parsed.protocol === 'https:') {
      return `wss://${parsed.host}`;
    }
    if (parsed.protocol === 'http:') {
      return `ws://${parsed.host}`;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Builds strict Content-Security-Policy directives for production.
 * Avoids 'unsafe-eval' and broad wildcard permissions while allowing
 * required application origins (API, Socket.IO, and Google Fonts).
 */
export function buildCspDirectives(frontendUrl: string, apiUrl?: string): Record<string, string[]> {
  const connectSources = new Set<string>(["'self'"]);

  for (const rawUrl of [frontendUrl, apiUrl]) {
    if (!rawUrl) continue;
    try {
      const parsed = new URL(rawUrl);
      connectSources.add(parsed.origin);
      const wsOrigin = deriveWebSocketOrigin(parsed.origin);
      if (wsOrigin) {
        connectSources.add(wsOrigin);
      }
    } catch {
      // Ignore malformed origin; fall back to 'self'
    }
  }

  return {
    defaultSrc: ["'self'"],
    scriptSrc: ["'self'"],
    styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
    fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com'],
    imgSrc: ["'self'", 'data:', 'blob:'],
    connectSrc: Array.from(connectSources),
    objectSrc: ["'none'"],
    baseUri: ["'self'"],
    formAction: ["'self'"],
    frameAncestors: ["'none'"],
    upgradeInsecureRequests: [],
  };
}

/**
 * Builds Helmet options based on the runtime environment.
 * Production enforces strict CSP; development/test disables CSP for local Vite HMR.
 */
export function buildHelmetOptions(
  nodeEnv: string | undefined,
  frontendUrl: string,
  apiUrl?: string
): HelmetOptions {
  const isProduction = nodeEnv === 'production';

  return {
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    contentSecurityPolicy: isProduction
      ? {
          directives: buildCspDirectives(frontendUrl, apiUrl),
        }
      : false,
  };
}
