#!/usr/bin/env bash
# Deletes one person's waitlist entry and webinar answer on request (GDPR art. 17). Usage: scripts/waitlist-delete.sh <email>
# Needs wrangler, CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID and D1_DATABASE_NAME.
set -euo pipefail

email="${1:-}"
# Only a plain address is accepted, so nothing but an email can reach the SQL string.
if [[ ! "$email" =~ ^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$ ]]; then
  echo "usage: $0 <email>" >&2
  exit 2
fi
: "${D1_DATABASE_NAME:?set D1_DATABASE_NAME}"

lower="$(printf '%s' "$email" | tr '[:upper:]' '[:lower:]')"
wrangler d1 execute "$D1_DATABASE_NAME" --remote --command "DELETE FROM waitlist WHERE email = '${lower}'"
wrangler d1 execute "$D1_DATABASE_NAME" --remote --command "DELETE FROM webinar_availability WHERE email = '${lower}'"
