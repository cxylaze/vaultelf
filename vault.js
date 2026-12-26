import { createHash } from 'node:crypto';

export const CATEGORIES = [
  ['bounty-evidence', /\b(bug bounty|team reply|triage|acknowledged|report|severity|receipt elf-)\b/i, 'Bounty Evidence'],
  ['receipt', /\b(receipt|invoice|struk|total|paid|payment|order #|kasir)\b/i, 'Receipts'],
  ['warranty', /\b(warranty|garansi|serial number|coverage until)\b/i, 'Warranties'],
  ['contract', /\b(contract|agreement|perjanjian|terms and conditions|signed)\b/i, 'Contracts'],
  ['travel', /\b(flight|boarding|hotel|itinerary|booking confirmation|pnr)\b/i, 'Travel'],
  ['medical', /\b(medical|doctor|prescription|lab result|diagnosis|resep)\b/i, 'Medical'],
  ['identity', /\b(passport|ktp|identity card|driver'?s license|birth certificate)\b/i, 'Identity'],
];

const SECRET_PATTERNS = [
  [/\bBearer\s+[A-Za-z0-9._~+\/-]+=*/gi, 'Bearer [REDACTED]'],
  [/\b(api[_ -]?key|access[_ -]?token|password|secret|private[_ -]?key)\s*(?:is|:|=)\s*\S+/gi, '$1=[REDACTED]'],
  [/\b(sk-[A-Za-z0-9_-]{12,}|ghp_[A-Za-z0-9_]{12,})\b/g, '[REDACTED]'],
];
export function redactSecrets(value=''){let t=String(value);for(const [p,r] of SECRET_PATTERNS)t=t.replace(p,r);return t;}

export function classifyDocument(raw='') {
  const text = redactSecrets(raw).trim().slice(0, 8000);
  const hit = CATEGORIES.find(([, pattern]) => pattern.test(text));
  const category = hit ? hit[0] : 'other';
  const folder = hit ? hit[2] : 'Inbox';
  const amount = text.match(/(?:Rp|IDR|USD|\$|€)\s?[\d.,]+/i)?.[0] || null;
  const date = text.match(/\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}[\/-]\d{1,2}[\/-]\d{2,4}\b/)?.[0] || null;
  const title = (text.split('\n').map(s=>s.trim()).find(Boolean) || 'Untitled document').slice(0, 90);
  const hash = createHash('sha256').update(text.toLowerCase().replace(/\s+/g,' ')).digest('hex');
  return { title, category, folder, amount, date, hash, text };
}

export function makeVaultRecord(input, existing=[]) {
  const doc = classifyDocument(input.text || input.observed || '');
  const duplicateOf = existing.find(r => r.hash === doc.hash)?.id || null;
  return {
    id: `VAULT-${doc.hash.slice(0,8).toUpperCase()}`,
    title: input.title || doc.title,
    category: doc.category, folder: doc.folder,
    amount: doc.amount, date: doc.date, hash: doc.hash,
    status: duplicateOf ? 'Duplicate — already filed' : 'Filed',
    duplicateOf,
    createdAt: new Date().toISOString(),
    summary: duplicateOf ? 'Same document already in the vault; not filed twice.' : `Filed to Box folder "${doc.folder}" and remembered for semantic search.`,
  };
}
export function recordText(r){return [`Title: ${r.title}`,`Category: ${r.category}`,`Folder: ${r.folder}`,`Amount: ${r.amount||''}`,`Date: ${r.date||''}`,`Hash: ${r.hash}`].join('\n');}
