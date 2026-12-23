// Only immutable public resources are shared. Account data, scans and HTML stay in page caches.
export const STATIC_CACHE = 'otzaria-book-offline-static-v1'
export function sharedOfflineAsset(url) {
  const { pathname } = new URL(url, location.origin)
  return pathname.startsWith('/_next/static/') || /^\/fonts\/[^/]+\.[a-f0-9]{8,}\./.test(pathname)
}
export async function offlineAsset(url, pageCache) {
  if (!sharedOfflineAsset(url)) return { cache: pageCache, response: null }
  const cache = await caches.open(STATIC_CACHE)
  return { cache, response: await cache.match(url) }
}
