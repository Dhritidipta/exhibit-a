import '../recorder/sensitive.js';

const { soundsSecret, looksLikeCard } = globalThis.exhibitA;

export const REDACTED = '[redacted]';

const TOKEN_SHAPES = [
  [/\b(Bearer|Basic)\s+[\w\-.~+/]+=*/gi, `$1 ${REDACTED}`],
  [/\beyJ[\w-]+\.[\w-]+\.[\w-]*/g, REDACTED],
  [/\b(?:AKIA|ASIA)[A-Z\d]{16}\b/g, REDACTED],
  [/\bgh[pousr]_[A-Za-z\d]{20,}\b/g, REDACTED],
];

const QUERY_PAIR = /([?&#])([^=&#\s]{1,60})=([^&#\s:)"'<>]+)/g;

const JSON_PAIR = /"([^"\\]{1,60})"\s*:\s*("(?:[^"\\]|\\.)*"?|-?[\d.]+)/g;

/**
 * Removes credentials recognisable by shape, secret parameters of any URL quoted in the text (stack traces do that),
 * and values that follow a secret key in logged or cut short JSON.
 */
export const scrubText = (text) =>
  TOKEN_SHAPES.reduce((out, [shape, replacement]) => out.replace(shape, replacement), String(text ?? ''))
    .replace(QUERY_PAIR, (pair, mark, name) => (soundsSecret(name) ? `${mark}${name}=redacted` : pair))
    .replace(JSON_PAIR, (pair, key) => (soundsSecret(key) ? `"${key}":"${REDACTED}"` : pair));

/** Blanks query parameters with secret-sounding names, and any user:password@. */
export function scrubUrl(address) {
  let url;
  try {
    url = new URL(address);
  } catch {
    return scrubText(address);
  }
  if (url.username || url.password) {
    url.username = '';
    url.password = '';
  }
  for (const name of [...url.searchParams.keys()]) {
    if (soundsSecret(name)) url.searchParams.set(name, 'redacted');
  }
  const fragment = new URLSearchParams(url.hash.slice(1));
  if ([...fragment.keys()].some((name) => soundsSecret(name))) url.hash = 'redacted';
  return scrubText(url.href);
}

function scrubValue(value, name) {
  if (value === null) return value;
  if (name && soundsSecret(name)) return REDACTED;
  if (Array.isArray(value)) return value.map((item) => scrubValue(item, name));
  if (typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, scrubValue(child, key)]));
  }
  if (looksLikeCard(String(value))) return REDACTED;
  return typeof value === 'string' ? scrubText(value) : value;
}

/** Scrubs a request or response body: JSON by key, forms by field, the rest by shape. */
export function scrubBody(body) {
  if (body == null) return null;
  try {
    const data = JSON.parse(body);
    if (data && typeof data === 'object') return JSON.stringify(scrubValue(data));
  } catch { /* not JSON, or JSON cut short */ }
  if (/^[\w.%+\-[\]]+=[^\s]*$/.test(body)) {
    const form = new URLSearchParams(body);
    for (const [name, value] of [...form]) if (soundsSecret(name) || looksLikeCard(value)) form.set(name, 'redacted');
    return form.toString();
  }
  return scrubText(body);
}
