// Waitlist logic for the Jobshell platform validation: validation, storage and public statistics.
// It has no dependency on the Pages runtime, so it runs the same in Cloudflare Pages Functions,
// in the local dev server and in the tests.
//
// Storage: a Cloudflare D1 database bound as `DB` in production. Without that binding the logic
// falls back to an in-memory store (demo mode): nothing is persisted and the API says so.

export const ROLES = ['creator', 'developer', 'seeker', 'freelance', 'senior', 'other'];
export const INTERESTS = ['ai', 'webinar', 'events', 'work', 'training', 'discord'];

export const EMAIL_RE = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;
export const MAX_BODY_BYTES = 4096;
const LATEST_LIMIT = 5;

/** The version of the consent text and privacy notice a person agreed to (kept with their entry). */
export const CONSENT_VERSION = '2026-12-21.1';

export const RATE_LIMIT = { max: 5, windowMs: 60 * 60 * 1000 };

export const clean = (value, max) =>
  typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';

// Campaign source from the link the visitor arrived with: a short plain label, never markup.
const source = (value) =>
  typeof value === 'string' ? value.replace(/[^A-Za-z0-9._~:+ -]/g, '').trim().slice(0, 100) : '';

const HOST_RE = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/;
const PATH_RE = /^\/[A-Za-z0-9/._~-]*$/;
const ISO_RE = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The first touch of a visit, from the page's own report: the campaign labels, the host of the
 * referring site, the landing page and the arrival time. Everything is allowlisted and capped, and
 * anything that does not fit is dropped, never repaired: no full referrer, no query, no identifier.
 * An arrival time that is not a recent ISO time is replaced by the time of this request.
 */
export function firstTouch(body, now = Date.now()) {
  const text = (v) => (typeof v === 'string' ? v : '');
  const host = text(body.referrerHost).trim().toLowerCase();
  const path = text(body.landingPath).trim();
  const at = text(body.firstTouchAt).trim();
  const time = ISO_RE.test(at) ? Date.parse(at) : NaN;
  const plausible = Number.isFinite(time) && time <= now + 60_000 && time >= now - DAY_MS;
  return {
    utmSource: source(body.utmSource), utmMedium: source(body.utmMedium),
    utmCampaign: source(body.utmCampaign), utmContent: source(body.utmContent), ref: source(body.ref),
    referrerHost: host.length <= 253 && HOST_RE.test(host) ? host : '',
    landingPath: path.length <= 200 && PATH_RE.test(path) ? path : '',
    firstTouchAt: new Date(plausible ? time : now).toISOString(),
  };
}

/** Validates a raw payload. Returns `{ ok: true, value }` or `{ ok: false, fields }` with error codes. */
export function validate(input, now = Date.now()) {
  const body = input && typeof input === 'object' ? input : {};
  const fields = {};

  const name = clean(body.name, 80);
  if (name.length < 2) fields.name = 'required';

  const email = clean(body.email, 254).toLowerCase();
  if (!email) fields.email = 'required';
  else if (!EMAIL_RE.test(email)) fields.email = 'invalid';

  const role = typeof body.role === 'string' ? body.role : '';
  if (!ROLES.includes(role)) fields.role = 'required';

  const city = clean(body.city, 60);

  const interests = Array.isArray(body.interests)
    ? [...new Set(body.interests.filter((i) => INTERESTS.includes(i)))]
    : [];

  if (body.consent !== true) fields.consent = 'required';
  // Appearing in the public counter is a separate, optional choice: off unless exactly true.
  const publicListing = body.publicListing === true;

  if (Object.keys(fields).length > 0) return { ok: false, fields };
  return { ok: true, value: { name, email, role, city, interests, publicListing, ...firstTouch(body, now) } };
}

/** Initials for the public list: at most two letters, never the full name. */
export function initials(name) {
  const parts = clean(name, 80).split(' ').filter(Boolean);
  const letters = parts.length > 1 ? [parts[0], parts[parts.length - 1]] : [parts[0] ?? ''];
  return letters.map((p) => [...p][0]?.toUpperCase() ?? '').join('') || '?';
}

/** Builds the public statistics from rows that never carry an email. */
export function buildStats({ total, byRole, latest }, demo) {
  const roles = {};
  for (const role of ROLES) roles[role] = Number(byRole[role] ?? 0);
  return {
    total: Number(total),
    byRole: roles,
    latest: latest.slice(0, LATEST_LIMIT).map((row) => ({
      initials: initials(row.name),
      role: row.role,
      city: row.city || '',
    })),
    demo,
  };
}

export function createMemoryStore() {
  const rows = [];
  return {
    demo: true,
    async add(entry) {
      if (rows.some((r) => r.email === entry.email)) return { duplicate: true };
      rows.push({ ...entry, id: rows.length + 1 });
      return { duplicate: false };
    },
    async roleFor(email) {
      return rows.find((r) => r.email === email)?.role ?? '';
    },
    async stats() {
      const byRole = {};
      for (const r of rows) byRole[r.role] = (byRole[r.role] ?? 0) + 1;
      return { total: rows.length, byRole, latest: [...rows].reverse().filter((r) => r.publicListing) };
    },
  };
}

export function createD1Store(db) {
  return {
    demo: false,
    async add(entry) {
      const result = await db
        .prepare(
          'INSERT OR IGNORE INTO waitlist (name, email, role, city, interests, created_at, public_listing, consent_version, utm_source, utm_medium, utm_campaign, ref, utm_content, referrer_host, landing_path, first_touch_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)',
        )
        .bind(entry.name, entry.email, entry.role, entry.city, JSON.stringify(entry.interests), entry.createdAt, entry.publicListing ? 1 : 0, CONSENT_VERSION, entry.utmSource ?? '', entry.utmMedium ?? '', entry.utmCampaign ?? '', entry.ref ?? '', entry.utmContent ?? '', entry.referrerHost ?? '', entry.landingPath ?? '', entry.firstTouchAt ?? '')
        .run();
      return { duplicate: (result.meta?.changes ?? 0) === 0 };
    },
    async roleFor(email) {
      const row = await db.prepare('SELECT role FROM waitlist WHERE email = ?1').bind(email).first();
      return row?.role ?? '';
    },
    async stats() {
      const total = await db.prepare('SELECT COUNT(*) AS n FROM waitlist').first();
      const roles = await db.prepare('SELECT role, COUNT(*) AS n FROM waitlist GROUP BY role').all();
      const latest = await db
        .prepare('SELECT name, role, city FROM waitlist WHERE public_listing = 1 ORDER BY id DESC LIMIT ?1')
        .bind(LATEST_LIMIT)
        .all();
      const byRole = {};
      for (const r of roles.results ?? []) byRole[r.role] = r.n;
      return { total: total?.n ?? 0, byRole, latest: latest.results ?? [] };
    },
  };
}

// The in-memory store lives for the lifetime of the isolate, so demo data survives between requests.
let sharedMemoryStore;
export function storeFor(env) {
  if (env?.DB) return createD1Store(env.DB);
  sharedMemoryStore ??= createMemoryStore();
  return sharedMemoryStore;
}

// Best-effort limiter, per isolate: it stops a single client hammering one instance. A Cloudflare
// rate-limiting rule on /api/waitlist is the production guarantee (see website/README.md).
const hits = new Map();
export function rateLimited(key, now = Date.now(), limit = RATE_LIMIT) {
  const recent = (hits.get(key) ?? []).filter((t) => now - t < limit.windowMs);
  if (recent.length >= limit.max) {
    hits.set(key, recent);
    return true;
  }
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 5000) for (const [k, v] of hits) if (v.every((t) => now - t >= limit.windowMs)) hits.delete(k);
  return false;
}
export function resetRateLimit() {
  hits.clear();
}

export const json = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });

// A malformed Origin (sandboxed iframes send the literal "null") is refused, never a 500.
export function sameHost(origin, url) {
  try {
    return new URL(origin).host === new URL(url).host;
  } catch {
    return false;
  }
}

/** POST /api/waitlist */
export async function handleJoin(request, env = {}, now = Date.now()) {
  const origin = request.headers.get('origin');
  if (origin && !sameHost(origin, request.url)) return json(403, { error: 'forbidden' });

  const client = request.headers.get('cf-connecting-ip') ?? 'local';
  if (rateLimited(client, now)) return json(429, { error: 'rate_limited' });

  const text = await request.text();
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) return json(413, { error: 'too_large' });
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return json(400, { error: 'invalid', fields: {} });
  }

  const store = storeFor(env);

  // Honeypot: a bot fills the hidden field. It gets a normal-looking success and nothing is stored.
  if (typeof body?.website === 'string' && body.website.trim() !== '') {
    return json(200, { ok: true, stats: buildStats(await store.stats(), store.demo) });
  }

  const checked = validate(body, now);
  if (!checked.ok) return json(400, { error: 'invalid', fields: checked.fields });

  const { duplicate } = await store.add({ ...checked.value, createdAt: new Date(now).toISOString() });
  if (duplicate) return json(409, { error: 'duplicate' });
  return json(200, { ok: true, stats: buildStats(await store.stats(), store.demo) });
}

/** GET /api/waitlist/stats */
export async function handleStats(env = {}) {
  const store = storeFor(env);
  return json(200, buildStats(await store.stats(), store.demo));
}
