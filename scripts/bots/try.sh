#!/usr/bin/env bash
# Two games at once with everything on, up to the end of the season, as if started on the bots page. For a throwaway database.
set -euo pipefail
[[ "$DB_URL" =~ localhost|127\.0\.0\.1 ]] || { echo "Only on a throwaway database"; exit 1; }
RUN=$(psql "$DB_URL" -X -q -At -v ON_ERROR_STOP=1 <<'SQL' | tail -1
select set_config('request.jwt.claim.sub', (select id::text from auth.users where email = 'csk@ipl2027.test'), false);
select bots_start('{"games": 2, "me": null, "spend": 50, "chance": 60, "mischief": 70, "speed": "fast", "until": "all", "season": 2026, "seed": 11,
  "teams": [{"code": "CSK", "style": "random"}, {"code": "GT", "style": "stars"}, {"code": "KKR", "style": "bargains"}, {"code": "LSG", "style": "early"},
            {"code": "PBKS", "style": "everyone"}, {"code": "RCB", "style": "busy"}, {"code": "RR", "style": "young"}, {"code": "SRH", "style": "steady"}]}');
SQL
)
RUN=$RUN node --experimental-transform-types scripts/bots/play.ts
psql "$DB_URL" -X -At -c "select 'RESULT ' || status || ', ' || (select count(*) from bot_log where run_id = r.id and level = 'bug') || ' bugs' from bot_runs r where id = $RUN"
[[ "$(psql "$DB_URL" -X -At -c "select count(*) from bot_log where run_id = $RUN and level = 'bug'")" == 0 ]]
