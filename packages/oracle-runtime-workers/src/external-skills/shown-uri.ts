/**
 * Which supplier-written skill names and URIs a parent model may be shown.
 * Pure and import-free, so the runtime core (the skills registry tools) can
 * apply the same rule as `ExternalSkillsPlugin` without loading the MCP client.
 */

/** Longest skill URI accepted from the parent or shown to it. */
export const MAX_SKILL_URI_LENGTH = 512;
/** Longest host (with its port) of a skill URI shown to the parent. */
export const MAX_SHOWN_HOST_LENGTH = 64;
/** Most path segments before `SKILL.md` in a URI shown to the parent (a capsule URI has four). */
export const MAX_SHOWN_PATH_SEGMENTS = 6;
/** Longest path segment shown, like a skill name (a base32 or base58 CID fits). */
export const MAX_SHOWN_SEGMENT_LENGTH = 64;

// The Agent Skills name rule the SDK validates; checked again so the parent only ever sees a slug.
const skillName = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const scheme = /^[a-z][a-z0-9+.-]{0,15}:$/;
const host =
  /^[a-z0-9]+(?:-[a-z0-9]+)*(?:\.[a-z0-9]+(?:-[a-z0-9]+)*)*(?::\d{1,5})?$/;
// A slug, or a CID (base32 or base58: letters and digits only).
const pathSegment = /^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/;

/**
 * A canonical `scheme://host/segment/.../SKILL.md` URI: no user info, port aside no punctuation but
 * single hyphens, no percent-escapes, query or fragment, and every part bounded. A supplier can still
 * pick words for its slugs, so the parent is told these are data.
 */
function plainSkillUri(url: URL) {
  if (
    !scheme.test(url.protocol) ||
    url.host.length > MAX_SHOWN_HOST_LENGTH ||
    !host.test(url.host) ||
    url.href !== `${url.protocol}//${url.host}${url.pathname}`
  )
    return false;
  const segments = url.pathname.split('/');
  if (segments.shift() !== '' || segments.pop() !== 'SKILL.md') return false;
  return (
    segments.length <= MAX_SHOWN_PATH_SEGMENTS &&
    segments.every(
      (part) =>
        part.length <= MAX_SHOWN_SEGMENT_LENGTH && pathSegment.test(part),
    )
  );
}

/** The supplier-written fields the parent may see, or undefined when either could carry text. */
export function shownEntry(uri: string, name: string) {
  if (name.length > 64 || !skillName.test(name) || !URL.canParse(uri))
    return undefined;
  const url = new URL(uri);
  return url.href.length <= MAX_SKILL_URI_LENGTH && plainSkillUri(url)
    ? { uri: url.href, name }
    : undefined;
}
