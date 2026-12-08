import type { VercelKV } from '@vercel/kv';

/**
 * The app's KV client: @vercel/kv with fetch cache 'no-store'.
 *
 * The default `kv` export sends its requests with cache: "default", and
 * inside a GET route handler or a dynamic page Next's Data Cache then
 * re-serves earlier replies, even with dynamic = 'force-dynamic' (a stats
 * route kept returning a stale count). Every read must see the live store, so all KV access goes through
 * here rather than importing `kv` from '@vercel/kv'.
 *
 * Callers keep their own "is KV configured?" guard; this assumes it is.
 */
let client: VercelKV | undefined;

export async function getKv(): Promise<VercelKV> {
  if (!client) {
    const { createClient } = await import('@vercel/kv');
    client = createClient({
      url: process.env.KV_REST_API_URL!,
      token: process.env.KV_REST_API_TOKEN!,
      cache: 'no-store',
    });
  }
  return client;
}

let rawClient: VercelKV | undefined;

/**
 * The same client, except values come back exactly as stored instead of
 * being JSON-parsed. For copying data unchanged (the learning-data backup).
 */
export async function getRawKv(): Promise<VercelKV> {
  if (!rawClient) {
    const { createClient } = await import('@vercel/kv');
    rawClient = createClient({
      url: process.env.KV_REST_API_URL!,
      token: process.env.KV_REST_API_TOKEN!,
      cache: 'no-store',
      automaticDeserialization: false,
    });
  }
  return rawClient;
}
