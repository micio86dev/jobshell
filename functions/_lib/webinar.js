// Availability for the first Jobshell webinar: validation, storage and the public aggregate.
// The form opens once the waitlist reaches the threshold and takes answers from adherents only; Alessandro picks the date by hand from
// the aggregate. Like the waitlist, it runs without the Pages runtime and falls back to memory
// when no D1 database is bound.
import { EMAIL_RE, MAX_BODY_BYTES, clean, firstTouch, json, rateLimited, sameHost, storeFor } from './waitlist.js';
import { notifyAnswer } from './webinar-email.js';
import { SLOTS, THRESHOLD, TIMEZONE } from './webinar-slots.js';

/** The version of the consent text a person agreed to (see the privacy notice). */
export const CONSENT_VERSION = '2026-12-21.1';
export const RATE_LIMIT = { max: 10, windowMs: 60 * 60 * 1000 };

const SLOT_IDS = SLOTS.map((s) => s.id);

/** Validates a raw payload. Returns `{ ok: true, value }` or `{ ok: false, fields }` with error codes. */
export function validate(input, now = Date.now()) {
  const body = input && typeof input === 'object' ? input : {};
  const fields = {};

  const email = clean(body.email, 254).toLowerCase();
  if (!email) fields.email = 'required';
  else if (!EMAIL_RE.test(email)) fields.email = 'invalid';

  const picked = Array.isArray(body.slots) ? body.slots : [];
  const slots = SLOT_IDS.filter((id) => picked.includes(id));
  if (slots.length === 0) fields.slots = 'required';

  if (body.consent !== true) fields.consent = 'required';

  if (Object.keys(fields).length > 0) return { ok: false, fields };
  return { ok: true, value: { email, slots, note: clean(body.note, 280), ...firstTouch(body, now) } };
}

/** Turns `{ responses, counts }` into the public view: most requested first, then by date. */
export function summarize({ responses, counts }) {
  return {
    responses,
    slots: SLOTS.map((slot) => {
      const count = counts[slot.id] ?? 0;
      return { ...slot, count, pct: responses ? Math.round((count / responses) * 100) : 0 };
    }).sort((a, b) => b.count - a.count || a.id.localeCompare(b.id)),
  };
}

function tally(lists) {
  const counts = {};
  for (const list of lists) for (const id of list) counts[id] = (counts[id] ?? 0) + 1;
  return { responses: lists.length, counts };
}

export function createMemoryWebinarStore() {
  const byEmail = new Map();
  return {
    async upsert(entry) {
      const created = !byEmail.has(entry.email);
      byEmail.set(entry.email, entry);
      return { created };
    },
    async aggregate() {
      return tally([...byEmail.values()].map((e) => e.slots));
    },
  };
}

export function createD1WebinarStore(db) {
  return {
    async upsert(entry) {
      // The first touch is written with the row and never updated: a later answer keeps it.
      // created_at is written once: getting back this request's time means the row is new.
      const row = await db
        .prepare(
          'INSERT INTO webinar_availability (email, slots, note, consent_version, consent_at, created_at, updated_at, utm_source, utm_medium, utm_campaign, utm_content, ref, referrer_host, landing_path, first_touch_at) VALUES (?1, ?2, ?3, ?4, ?5, ?5, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13) ON CONFLICT (email) DO UPDATE SET slots = excluded.slots, note = excluded.note, consent_version = excluded.consent_version, consent_at = excluded.consent_at, updated_at = excluded.updated_at RETURNING created_at',
        )
        .bind(entry.email, JSON.stringify(entry.slots), entry.note, CONSENT_VERSION, entry.now, entry.utmSource ?? '', entry.utmMedium ?? '', entry.utmCampaign ?? '', entry.utmContent ?? '', entry.ref ?? '', entry.referrerHost ?? '', entry.landingPath ?? '', entry.firstTouchAt ?? '')
        .first();
      return { created: row?.created_at === entry.now };
    },
    async aggregate() {
      const rows = await db.prepare('SELECT slots FROM webinar_availability').all();
      return tally((rows.results ?? []).map((r) => JSON.parse(r.slots)));
    },
  };
}

let sharedMemoryStore;
function webinarStoreFor(env) {
  if (env?.DB) return createD1WebinarStore(env.DB);
  sharedMemoryStore ??= createMemoryWebinarStore();
  return sharedMemoryStore;
}

// `deps` lets tests and the dev server supply their own stores; production passes none.
function resolve(env, deps) {
  return { waitlist: deps.waitlist ?? storeFor(env), store: deps.store ?? webinarStoreFor(env) };
}

// The adherent count comes from the waitlist itself: there is no switch to open the form early.
async function gate(waitlist) {
  const adherents = Number((await waitlist.stats()).total);
  return { open: adherents >= THRESHOLD, adherents, threshold: THRESHOLD, timezone: TIMEZONE };
}

/** GET /api/webinar: aggregate only, never anything about a person. */
export async function handleWebinarGet(env = {}, deps = {}) {
  const { waitlist, store } = resolve(env, deps);
  const state = await gate(waitlist);
  if (!state.open) return json(200, state);
  return json(200, { ...state, ...summarize(await store.aggregate()) });
}

/** POST /api/webinar: saves or updates one person's availability. */
export async function handleWebinarPost(request, env = {}, deps = {}) {
  const now = deps.now ?? Date.now();
  const origin = request.headers.get('origin');
  if (origin && !sameHost(origin, request.url)) return json(403, { error: 'forbidden' });

  const client = request.headers.get('cf-connecting-ip') ?? 'local';
  if (rateLimited(`webinar:${client}`, now, RATE_LIMIT)) return json(429, { error: 'rate_limited' });

  const text = await request.text();
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) return json(413, { error: 'too_large' });
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return json(400, { error: 'invalid', fields: {} });
  }

  const { waitlist, store } = resolve(env, deps);
  if (!(await gate(waitlist)).open) return json(403, { error: 'closed' });

  // Honeypot: a bot gets a normal-looking success and nothing is stored.
  if (typeof body?.website === 'string' && body.website.trim() !== '') {
    return json(200, { ok: true, updated: false, selected: [], aggregate: summarize(await store.aggregate()) });
  }

  const checked = validate(body, now);
  if (!checked.ok) return json(400, { error: 'invalid', fields: checked.fields });

  // Only adherents answer, so nothing they already gave when joining is asked again.
  const role = await waitlist.roleFor(checked.value.email);
  if (!role) return json(403, { error: 'not_member' });
  const { created } = await store.upsert({ ...checked.value, now: new Date(now).toISOString() });
  const aggregate = summarize(await store.aggregate());
  const mail = notifyAnswer(env, { entry: { ...checked.value, role }, updated: !created, aggregate }, { fetch: deps.fetch, log: deps.log });
  // Cloudflare's waitUntil answers the visitor at once; elsewhere the send is awaited.
  if (deps.waitUntil) deps.waitUntil(mail);
  else await mail;
  return json(200, { ok: true, updated: !created, selected: checked.value.slots, aggregate });
}
