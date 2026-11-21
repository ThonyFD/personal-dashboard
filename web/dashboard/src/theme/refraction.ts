// SVG-filter refraction inside backdrop-filter works only in Chromium. Safari
// and Firefox would drop the whole backdrop-filter (losing the blur), and
// iOS Chrome (CriOS) is WebKit, so it is excluded too.
export function supportsRefraction(
  supports: (prop: string, value: string) => boolean,
  userAgent: string,
): boolean {
  if (!supports('backdrop-filter', 'url(#glass-refract)')) return false
  return userAgent.includes('Chrome/') && !userAgent.includes('Firefox/')
}

// Call-site wrapper that injects the browser globals.
export function browserSupportsRefraction(): boolean {
  if (typeof CSS === 'undefined' || typeof CSS.supports !== 'function' || typeof navigator === 'undefined') {
    return false
  }
  return supportsRefraction((p, v) => CSS.supports(p, v), navigator.userAgent)
}
