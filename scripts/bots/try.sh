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

# Once more with a person in it: the bots wait for "I'm ready", let him bid, and stop when he says so.
AS="select set_config('request.jwt.claim.sub', (select id::text from auth.users where email = 'csk@ipl2027.test'), false)"
sql() { psql "$DB_URL" -X -q -At -v ON_ERROR_STOP=1 -c "$AS" -c "$1" | tail -1; }
RUN=$(sql "select bots_start('{\"games\": 1, \"me\": \"CSK\", \"spend\": 50, \"chance\": 50, \"mischief\": 30, \"speed\": \"fast\", \"until\": \"auction\", \"season\": 2026, \"seed\": 5, \"teams\": [{\"code\": \"CSK\", \"style\": \"random\"}, {\"code\": \"GT\", \"style\": \"steady\"}, {\"code\": \"RR\", \"style\": \"stars\"}]}')")
GAME=$(sql "select id from games where bot_run = $RUN")
RUN=$RUN node --experimental-transform-types scripts/bots/play.ts & BOTS=$!
sleep 20
[[ "$(sql "select count(*) from lots where game_id = $GAME and status <> 'queued'")" == 0 ]] || { echo "They didn't wait"; exit 1; }
sql "select bots_go($GAME)" > /dev/null
MINE=0
for _ in $(seq 1 60); do
  sleep 1
  if [[ $MINE -lt 6 ]] && sql "select set_config('app.game_now', '$GAME', false); select place_bid(l.id, coalesce(l.current_lakh + 50, l.base_lakh)) from lots l where l.game_id = $GAME and l.status = 'live'" 2> /dev/null | grep -q '"id"'; then MINE=$((MINE + 1)); fi
done
UP=$(sql "select count(*) from lots where game_id = $GAME and status in ('sold', 'unsold')")
sql "select bots_stop($RUN)" > /dev/null
wait $BOTS
echo "RESULT with a person: $UP players done in a minute, $MINE bids by the person, status $(sql "select status from bot_runs where id = $RUN"), $(sql "select count(*) from bot_log where run_id = $RUN and level = 'bug'") bugs"
[[ "$UP" -ge 1 && "$MINE" -ge 1 && "$(sql "select status from bot_runs where id = $RUN")" == stopped && "$(sql "select count(*) from bot_log where run_id = $RUN and level = 'bug'")" == 0 ]]
