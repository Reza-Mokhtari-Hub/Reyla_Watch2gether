/**
 * ICE / STUN / TURN credentials provider for ReyLa.
 * Supports STUN fallback, Cloudflare Realtime TURN, Metered/OpenRelay dynamic TURN,
 * and static TURN URLs (UDP, TCP, and TLS on port 443 for strict carrier NAT / CGNAT).
 */

import type { Env } from './env';

export interface RTCIceServerConfig {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export interface IceTransportSummary {
  hasTurn: boolean;
  hasStun: boolean;
  transports: {
    udp: boolean;
    tcp: boolean;
    tls443: boolean;
  };
  providers: string[];
  configured: {
    cloudflareTurn: boolean;
    meteredTurn: boolean;
    staticTurn: boolean;
  };
  errors: string[];
}

const cache = new Map<string, { servers: RTCIceServerConfig[]; expiresAt: number }>();

export const DEFAULT_STUN_SERVERS: RTCIceServerConfig[] = [
  {
    urls: [
      'stun:stun.cloudflare.com:3478',
      'stun:stun.l.google.com:19302',
      'stun:stun1.l.google.com:19302',
    ],
  },
];

function cleanEnvValue(val?: string): string {
  if (!val) return '';
  return val.trim().replace(/^["']|["']$/g, '').trim();
}

function timeoutSignal(ms: number): AbortSignal | undefined {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return AbortSignal.timeout(ms);
  }
  return undefined;
}

function extractUrls(server: RTCIceServerConfig): string[] {
  return Array.isArray(server.urls) ? server.urls : [server.urls];
}

function serverHasTurnUrl(server: RTCIceServerConfig): boolean {
  return extractUrls(server).some((u) => {
    const l = u.toLowerCase();
    return l.startsWith('turn:') || l.startsWith('turns:');
  });
}

export function analyzeIceServers(servers: RTCIceServerConfig[]): IceTransportSummary {
  let hasStun = false;
  let hasTurn = false;
  let udp = false;
  let tcp = false;
  let tls443 = false;

  for (const srv of servers) {
    for (const raw of extractUrls(srv)) {
      const u = raw.toLowerCase();
      if (u.startsWith('stun:')) {
        hasStun = true;
      } else if (u.startsWith('turn:') || u.startsWith('turns:')) {
        hasTurn = true;
        if (u.startsWith('turns:') || u.includes(':443')) {
          tls443 = true;
        }
        if (u.includes('transport=tcp')) {
          tcp = true;
        } else if (u.includes('transport=udp') || (!u.includes('transport=') && u.startsWith('turn:'))) {
          udp = true;
        }
      }
    }
  }

  return {
    hasTurn,
    hasStun,
    transports: { udp, tcp, tls443 },
    providers: [],
    configured: {
      cloudflareTurn: false,
      meteredTurn: false,
      staticTurn: false,
    },
    errors: [],
  };
}

/**
 * Returns ICE servers configured for the room, stacking STUN + any configured TURN providers.
 * Static TURN, Cloudflare Realtime TURN, and Metered dynamic TURN can be used individually or together.
 */
export async function getIceServersWithMeta(env: Env): Promise<{
  iceServers: RTCIceServerConfig[];
  meta: IceTransportSummary;
}> {
  const servers: RTCIceServerConfig[] = [...DEFAULT_STUN_SERVERS];
  const providers: string[] = ['stun'];
  const errors: string[] = [];
  const now = Date.now();

  const cfKeyId = cleanEnvValue(env.TURN_KEY_ID || env.CF_TURN_KEY_ID || env.CLOUDFLARE_TURN_KEY_ID);
  const cfToken = cleanEnvValue(
    env.TURN_KEY_API_TOKEN ||
      env.CF_TURN_API_TOKEN ||
      env.CF_TURN_KEY_API_TOKEN ||
      env.CLOUDFLARE_TURN_API_TOKEN ||
      env.TURN_API_TOKEN
  );
  const meteredApp = cleanEnvValue(env.METERED_APP_NAME).replace(/[^a-zA-Z0-9_-]/g, '');
  const meteredKey = cleanEnvValue(env.METERED_API_KEY);
  const staticUrlsRaw = cleanEnvValue(env.TURN_URLS);
  const staticUser = cleanEnvValue(env.TURN_USERNAME);
  const staticCred = cleanEnvValue(env.TURN_CREDENTIAL);

  const configured = {
    cloudflareTurn: Boolean(cfKeyId && cfToken),
    meteredTurn: Boolean(meteredApp && meteredKey),
    staticTurn: Boolean(staticUrlsRaw),
  };

  if ((cfKeyId && !cfToken) || (!cfKeyId && cfToken)) {
    errors.push(
      'Cloudflare TURN incomplete: both TURN_KEY_ID (or CF_TURN_KEY_ID) and TURN_KEY_API_TOKEN (or CF_TURN_API_TOKEN) must be set.'
    );
  }

  // 1. Cloudflare Realtime TURN (UDP 3478 + TCP 3478/80 + TLS 443/5349)
  if (cfKeyId && cfToken) {
    const cacheKey = `cf:${cfKeyId}`;
    const cached = cache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      servers.unshift(...cached.servers);
      providers.unshift('cloudflare-turn');
    } else {
      try {
        const resp = await fetch(
          `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(cfKeyId)}/credentials/generate-ice-servers`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${cfToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ ttl: 86400 }),
            signal: timeoutSignal(6000),
          }
        );

        if (resp.ok) {
          const data = (await resp.json()) as {
            iceServers?: RTCIceServerConfig | RTCIceServerConfig[];
            errorDescription?: string;
            errors?: Array<{ message?: string }>;
          };
          if (data.iceServers) {
            const rawCfServers = Array.isArray(data.iceServers) ? data.iceServers : [data.iceServers];
            const cfServers = rawCfServers.map((srv) => {
              const urlList = extractUrls(srv);
              const isCfTurn =
                Boolean(srv.username && srv.credential) &&
                urlList.some((u) => {
                  const l = u.toLowerCase();
                  return (l.startsWith('turn:') || l.startsWith('turns:')) && l.includes('turn.cloudflare.com');
                });
              if (!isCfTurn) return srv;
              const extraCfEndpoints = [
                'turns:turn.cloudflare.com:443?transport=tcp',
                'turns:turn.cloudflare.com:5349?transport=tcp',
                'turn:turn.cloudflare.com:3478?transport=udp',
                'turn:turn.cloudflare.com:3478?transport=tcp',
                'turn:turn.cloudflare.com:80?transport=tcp',
              ];
              const mergedUrls = Array.from(new Set([...extraCfEndpoints, ...urlList]));
              return {
                ...srv,
                urls: mergedUrls,
              };
            });
            const hasValidTurn = cfServers.some(serverHasTurnUrl);
            if (hasValidTurn) {
              cache.set(cacheKey, { servers: cfServers, expiresAt: now + 3600 * 1000 });
              servers.unshift(...cfServers);
              providers.unshift('cloudflare-turn');
            } else {
              errors.push('Cloudflare TURN returned no TURN relay URLs.');
            }
          } else {
            errors.push(
              `Cloudflare TURN empty response: ${data.errorDescription || data.errors?.[0]?.message || 'no iceServers'}`
            );
          }
        } else {
          const errBody = await resp.text().catch(() => '');
          errors.push(`Cloudflare TURN HTTP ${resp.status}: ${errBody.slice(0, 140) || resp.statusText}`);
        }
      } catch (err: any) {
        errors.push(`Cloudflare TURN fetch failed: ${err?.message || 'network/timeout'}`);
      }
    }
  }

  // 2. Metered / OpenRelay dynamic TURN credentials API (optional free tier)
  if (meteredApp && meteredKey) {
    const cacheKey = `metered:${meteredApp}`;
    const cached = cache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      servers.push(...cached.servers);
      providers.push('metered-turn');
    } else {
      try {
        const resp = await fetch(
          `https://${meteredApp}.metered.live/api/v1/turn/credentials?apiKey=${encodeURIComponent(meteredKey)}`,
          { signal: timeoutSignal(6000) }
        );
        if (resp.ok) {
          const data = (await resp.json()) as RTCIceServerConfig[];
          if (Array.isArray(data) && data.some(serverHasTurnUrl)) {
            cache.set(cacheKey, { servers: data, expiresAt: now + 1800 * 1000 });
            servers.push(...data);
            providers.push('metered-turn');
          } else {
            errors.push('Metered TURN returned no TURN servers.');
          }
        } else {
          errors.push(`Metered TURN HTTP ${resp.status}`);
        }
      } catch (err: any) {
        errors.push(`Metered TURN fetch failed: ${err?.message || 'network/timeout'}`);
      }
    }
  }

  // 3. Static TURN URLs (e.g., self-hosted coturn or static TURN over UDP/TCP/TLS 443)
  if (staticUrlsRaw) {
    const urls = staticUrlsRaw
      .split(/[\n,]+/)
      .map((u) => u.trim())
      .filter((u) => u.length > 0 && /^(stun|turn|turns):/i.test(u));
    if (urls.length > 0) {
      servers.push({
        urls,
        username: staticUser || undefined,
        credential: staticCred || undefined,
      });
      providers.push('static-turn');
    } else {
      errors.push('TURN_URLS is set but contains no valid stun:/turn:/turns: URLs.');
    }
  }

  const meta = analyzeIceServers(servers);
  meta.providers = providers;
  meta.configured = configured;
  meta.errors = errors;

  return { iceServers: servers, meta };
}

export async function getIceServers(env: Env): Promise<RTCIceServerConfig[]> {
  const { iceServers } = await getIceServersWithMeta(env);
  return iceServers;
}
