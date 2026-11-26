/// <reference types="@cloudflare/workers-types" />

export interface Env {
  ROOM: DurableObjectNamespace;
  APP_ENV?: string;
  ALLOW_CROSS_SITE_COOKIE?: string;
  SITE_PASSWORD?: string;
  DO_LOCATION_HINT?: string;
  TIME_SCALE?: string;
  TURN_URLS?: string;
  TURN_USERNAME?: string;
  TURN_CREDENTIAL?: string;
  TURN_KEY_ID?: string;
  TURN_KEY_API_TOKEN?: string;
  CF_TURN_KEY_ID?: string;
  CF_TURN_API_TOKEN?: string;
  CF_TURN_KEY_API_TOKEN?: string;
  CLOUDFLARE_TURN_KEY_ID?: string;
  CLOUDFLARE_TURN_API_TOKEN?: string;
  TURN_API_TOKEN?: string;
  METERED_APP_NAME?: string;
  METERED_API_KEY?: string;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
  TMDB_API_KEY?: string;
  AVATARS?: R2Bucket;
  ASSETS?: Fetcher;
}

declare global {
  namespace Cloudflare {
    interface Env extends Env {}
  }
}
