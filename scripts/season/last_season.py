"""Every player's latest T20 season, for the figures in the auction (src/lib/room/last-season.json).

IPL when he ever played there, his latest season; otherwise his latest season in another T20 league.
Usage: python3 last_season.py <Cricsheet zip, all matches or the IPL alone>   Prints lines starting with FIGURES or LOOK.
"""
import collections
import csv
import json
import sys
import zipfile

LEAGUES = {
    "Indian Premier League": "IPL", "Syed Mushtaq Ali Trophy": "SMAT", "Big Bash League": "BBL", "SA20": "SA20",
    "Caribbean Premier League": "CPL", "Pakistan Super League": "PSL", "International League T20": "ILT20",
    "Bangladesh Premier League": "BPL", "Lanka Premier League": "LPL", "Major League Cricket": "MLC",
    "Super Smash": "Super Smash", "CSA T20 Challenge": "CSA T20", "Vitality Blast": "T20 Blast", "Vitality Blast Men": "T20 Blast", "NatWest T20 Blast": "T20 Blast",
}
BOWLERS_WICKET = {"bowled", "lbw", "caught", "caught and bowled", "stumped", "hit wicket"}

ids = {r["cricsheet_id"]: r["name"] for r in csv.DictReader(open("data/cricsheet_ids.csv")) if r["cricsheet_id"]}
everyone = [r["name"] for r in csv.DictReader(open("data/players_2027.csv"))]
unknown = [n for n in everyone if n not in ids.values()]
seasons = collections.defaultdict(lambda: collections.defaultdict(collections.Counter))
latest = {}
look = collections.Counter()

archive = zipfile.ZipFile(sys.argv[1])
for name in archive.namelist():
    if not name.endswith(".json"):
        continue
    raw = archive.read(name)
    if b'"T20"' not in raw[:6000] and b'"IT20"' not in raw[:6000]:
        continue
    m = json.loads(raw)
    info = m["info"]
    if info["gender"] != "male" or info["match_type"] not in ("T20", "IT20"):
        continue
    event = info.get("event", {}).get("name", "")
    league = LEAGUES.get(event) or ("T20I" if info.get("team_type") == "international" else None)
    if not league:
        continue
    year = info["dates"][-1][:4]
    people = info["registry"]["people"]
    line = collections.defaultdict(collections.Counter)
    for team, names in info["players"].items():
        for n in names:
            line[n]["matches"] += 1
            for u in unknown:  # no Cricsheet id yet: same last name and first letter, for a person to look at
                a, b = u.split(), n.split()
                if league in ("IPL", "SMAT") and a[-1] == b[-1] and a[0][0] == b[0][0]:
                    look[(u, n, people[n], team, year)] += 1
    for innings in m["innings"]:
        if innings.get("super_over"):
            continue
        for over in innings.get("overs", []):
            for d in over["deliveries"]:
                extras = d.get("extras", {})
                bat, bowl = line[d["batter"]], line[d["bowler"]]
                bat["runs"] += d["runs"]["batter"]
                bat["balls"] += "wides" not in extras
                bowl["legal"] += "wides" not in extras and "noballs" not in extras
                bowl["conceded"] += d["runs"]["total"] - extras.get("byes", 0) - extras.get("legbyes", 0) - extras.get("penalty", 0)
                bowl["wickets"] += sum(w["kind"] in BOWLERS_WICKET for w in d.get("wickets", []))
    for n, x in line.items():
        player = ids.get(people.get(n))
        if player:
            seasons[player][(league, year)].update(x)
            latest[(player, league, year)] = max(latest.get((player, league, year), ""), info["dates"][-1])

out = {}
for player, all_seasons in seasons.items():
    # The IPL first, then other leagues, then internationals; within those the most recent.
    league, year = max(all_seasons, key=lambda k: ({"IPL": 2, "T20I": 0}.get(k[0], 1), latest[(player, *k)]))
    x = all_seasons[(league, year)]
    out[player] = [f"{league} {year}", x["matches"], x["runs"], round(x["runs"] / x["balls"] * 100, 1) if x["balls"] >= 10 else None,
                   x["wickets"], round(x["conceded"] / x["legal"] * 6, 2) if x["legal"] >= 12 else None]
rows = sorted(out.items())
for i in range(0, len(rows), 25):
    print("FIGURES", json.dumps(dict(rows[i:i + 25]), ensure_ascii=False, separators=(",", ":")))
print("LOOK without figures:", ", ".join(sorted(set(everyone) - set(out))))
for k, n in sorted(look.items()):
    print("LOOK maybe:", *k, n)
