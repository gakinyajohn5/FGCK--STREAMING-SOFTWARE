/** Removes secrets from any text that could be logged, shown or sent to a window. */

const GENERIC = [
  /sk-[A-Za-z0-9_-]{16,}/g, // OpenAI and Anthropic style keys
  /AIza[0-9A-Za-z_-]{20,}/g, // Google keys
  /(authorization|x-api-key|x-goog-api-key)\s*[:=]\s*\S+/gi,
  /bearer\s+[A-Za-z0-9._~+/=-]{12,}/gi,
];

export function redact(text: string, secrets: Array<string | null | undefined> = []): string {
  let out = String(text);
  for (const s of secrets) {
    if (!s || s.length < 4) continue;
    for (const variant of new Set([s, encodeURIComponent(s), JSON.stringify(s).slice(1, -1)])) {
      if (variant) out = out.split(variant).join('[key hidden]');
    }
  }
  for (const re of GENERIC) out = out.replace(re, '[key hidden]');
  return out;
}
