#!/usr/bin/env bash
# Kept for the old habit: deletion is handled by scripts/gdpr.mjs. Usage: scripts/waitlist-delete.sh <email>
exec node "$(dirname "$0")/gdpr.mjs" delete "${1:-}"
