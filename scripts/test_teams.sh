#!/usr/bin/env bash
# Usage: DB_URL=... TEST_PASSWORD=... scripts/test_teams.sh
set -euo pipefail
: "${DB_URL:?}" "${TEST_PASSWORD:?}"
if [[ "$DB_URL" == *wixkzukpcdazuaocyfyn* ]]; then
  echo "Refusing to create test teams in the production project." >&2; exit 1
fi
if (( ${#TEST_PASSWORD} < 12 )); then echo "TEST_PASSWORD needs 12+ characters." >&2; exit 1; fi
psql "$DB_URL" -X -q -f "$(dirname "$0")/../supabase/staging/test_teams.sql"
