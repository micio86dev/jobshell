// One-click email opt-out (RFC 8058). The token is random and per person; the answer is the same
// whether or not it exists, so the endpoint never says who is on the list.
const TOKEN_RE = /^[0-9a-f]{32}$/;
const empty = (status, headers = {}) => new Response(null, { status, headers: { 'cache-control': 'no-store', ...headers } });

export async function handleUnsubscribe(request, env = {}, now = Date.now()) {
  const token = new URL(request.url).searchParams.get('token') ?? '';
  if (!TOKEN_RE.test(token)) return empty(400);
  // A link scanner opening the URL must not unsubscribe anyone: GET only shows the page.
  if (request.method !== 'POST') return empty(303, { location: `/unsubscribe.html?token=${token}` });
  if (!env.DB) return empty(503);
  await env.DB.prepare("UPDATE waitlist SET email_opt_out_at = ?1 WHERE unsubscribe_token = ?2 AND email_opt_out_at = ''")
    .bind(new Date(now).toISOString(), token)
    .run();
  return empty(200);
}
