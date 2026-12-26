const FIELD_LIMITS = Object.freeze({
  project: 120,
  title: 200,
  surface: 200,
  observed: 2000,
  teamReply: 2000,
  severity: 32,
});

export function createRateLimiter({ limit, windowMs, now = () => Date.now() }) {
  const buckets = new Map();

  return {
    check(key) {
      const current = now();
      const bucketKey = String(key || 'unknown');
      let bucket = buckets.get(bucketKey);
      if (!bucket || current >= bucket.resetAt) {
        bucket = { count: 0, resetAt: current + windowMs };
        buckets.set(bucketKey, bucket);
      }
      bucket.count += 1;

      // Opportunistic cleanup keeps the public demo process bounded.
      if (buckets.size > 10000) {
        for (const [candidate, value] of buckets) {
          if (current >= value.resetAt) buckets.delete(candidate);
        }
      }

      const allowed = bucket.count <= limit;
      return {
        allowed,
        limit,
        remaining: Math.max(0, limit - bucket.count),
        retryAfterSeconds: allowed ? 0 : Math.max(1, Math.ceil((bucket.resetAt - current) / 1000)),
        resetAt: new Date(bucket.resetAt).toISOString(),
      };
    },
  };
}

export function clientKey(req) {
  const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return forwarded || req.socket?.remoteAddress || 'unknown';
}

const SECRET_LIKE = /(\bBearer\s+\S+|\b(api[_ -]?key|access[_ -]?token|auth[_ -]?token|password|passwd|secret|private[_ -]?key|seed phrase)\s*(?:is|:|=)\s*\S+|\b(sk-[A-Za-z0-9_-]{12,}|ghp_[A-Za-z0-9_]{12,})\b)/i;
const SEVERITIES = new Set(['Info', 'Low', 'Medium', 'High', 'Critical']);
const AGENT_COMMANDS = new Set(['auto', 'classify', 'duplicate', 'draft', 'gate', 'next', 'explain']);

export function validateClassifyInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return 'JSON object required';
  }
  for (const field of ['project', 'title', 'surface', 'observed']) {
    if (typeof input[field] !== 'string' || !input[field].trim()) return `${field} is required`;
  }
  if (input.severity !== undefined && !SEVERITIES.has(input.severity)) return 'severity must be Info, Low, Medium, High, or Critical';
  for (const [field, limit] of Object.entries(FIELD_LIMITS)) {
    const value = input[field];
    if (value === undefined || value === null) continue;
    if (typeof value !== 'string') return `${field} must be a string`;
    if (value.length > limit) return `${field} exceeds ${limit} characters`;
    if (SECRET_LIKE.test(value)) return `${field} looks like a secret; remove it before using the public demo`;
  }
  return null;
}

export { FIELD_LIMITS };

export function validateAgentInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return 'JSON object required';
  if (typeof input.prompt !== 'string' || !input.prompt.trim()) return 'prompt is required';
  if (input.prompt.length > 4000) return 'prompt exceeds 4000 characters';
  if (input.command !== undefined && typeof input.command !== 'string') return 'command must be a string';
  if (input.command && input.command.length > 32) return 'command exceeds 32 characters';
  if (input.command && !AGENT_COMMANDS.has(input.command)) return 'unknown agent command';
  return null;
}
