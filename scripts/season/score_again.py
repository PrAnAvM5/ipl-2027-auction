"""Works out Dream11 T20 points a second time, straight from Dream11's published table and Cricsheet's files.

Shares no code with src/lib/scoring on purpose: if both agree on every player of every match, neither has a slip.
Usage: score_again.py <folder with Cricsheet json> <output.json>
"""
import csv, glob, json, os, sys
from collections import Counter, defaultdict
from fractions import Fraction
from decimal import Decimal, ROUND_HALF_UP

roles = {}
with open("data/players_2027.csv") as f:
    role_of = {r["name"]: r["role"] for r in csv.DictReader(f)}
with open("data/cricsheet_ids.csv") as f:
    for r in csv.DictReader(f):
        roles[r["cricsheet_id"]] = role_of[r["name"]]


def two(x: Fraction) -> Decimal:
    return (Decimal(x.numerator) / Decimal(x.denominator)).quantize(Decimal("0.01"), ROUND_HALF_UP)


def points(match: dict) -> dict:
    people = match["info"]["registry"]["people"]
    c = defaultdict(Counter)
    for squad in match["info"]["players"].values():
        for name in squad:
            c[name]["played"] = 1
    for innings in match["innings"]:
        if innings.get("super_over"):
            continue
        for over in innings.get("overs", []):
            by_bowler = defaultdict(list)
            for ball in over["deliveries"]:
                extras = ball.get("extras", {})
                wide, no = extras.get("wides", 0), extras.get("noballs", 0)
                bat, bowl, off_bat = ball["batter"], ball["bowler"], ball["runs"]["batter"]
                c[bat]["runs"] += off_bat
                c[bat]["faced"] += 0 if wide else 1
                if off_bat in (4, 6) and not ball["runs"].get("non_boundary"):
                    c[bat]["fours" if off_bat == 4 else "sixes"] += 1
                against = off_bat + wide + no
                fair = not wide and not no
                by_bowler[bowl].append((fair, against))
                c[bowl]["against"] += against
                c[bowl]["bowled"] += fair
                c[bowl]["dots"] += fair and against == 0
                for w in ball.get("wickets", []):
                    kind, who = w["kind"], [f for f in w.get("fielders", [])]
                    if kind in ("retired hurt", "retired not out"):
                        continue
                    c[w["player_out"]]["dismissed"] = 1
                    if kind in ("bowled", "lbw", "caught", "caught and bowled", "stumped", "hit wicket"):
                        c[bowl]["wickets"] += 1
                    if kind in ("bowled", "lbw"):
                        c[bowl]["clean"] += 1
                    if kind == "caught and bowled":
                        c[bowl]["catches"] += 1
                    own = [f["name"] for f in who if "name" in f and not f.get("substitute")]
                    if kind == "caught" and who and who[0].get("name") in own:
                        c[who[0]["name"]]["catches"] += 1
                    if kind == "stumped" and who and who[0].get("name") in own:
                        c[who[0]["name"]]["stumpings"] += 1
                    if kind == "run out":
                        if len(who) == 1 and own:
                            c[own[0]]["direct"] += 1
                        elif len(who) > 1:
                            for f in who[-2:]:
                                if "name" in f and not f.get("substitute"):
                                    c[f["name"]]["helped"] += 1
            for bowl, balls in by_bowler.items():
                if sum(f for f, _ in balls) == 6 and sum(r for _, r in balls) == 0:
                    c[bowl]["maidens"] += 1
    out = {}
    for name, s in c.items():
        pid = people[name]
        bowler = roles.get(pid, "Batter") == "Bowler"
        p = 4 + s["runs"] + 4 * s["fours"] + 6 * s["sixes"]
        p += next((b for limit, b in ((100, 16), (75, 12), (50, 8), (25, 4)) if s["runs"] >= limit), 0)
        if not bowler:
            p -= 2 if s["dismissed"] and not s["runs"] else 0
            if s["faced"] >= 10:
                r = two(Fraction(100 * s["runs"], s["faced"]))
                p += 6 if r > 170 else 4 if r > 150 else 2 if r >= 130 else 0 if r > 70 else -2 if r >= 60 else -4 if r >= 50 else -6
        p += 30 * s["wickets"] + 8 * s["clean"] + s["dots"] + 12 * s["maidens"]
        p += {3: 4, 4: 8}.get(s["wickets"], 12 if s["wickets"] >= 5 else 0)
        if s["bowled"] >= 12:
            e = two(Fraction(6 * s["against"], s["bowled"]))
            p += 6 if e < 5 else 4 if e < 6 else 2 if e <= 7 else 0 if e < 10 else -2 if e <= 11 else -4 if e <= 12 else -6
        p += 8 * s["catches"] + (4 if s["catches"] >= 3 else 0) + 12 * s["stumpings"] + 12 * s["direct"] + 6 * s["helped"]
        out[pid] = p
    return out


result = {}
for path in sorted(glob.glob(os.path.join(sys.argv[1], "*.json"))):
    with open(path) as f:
        m = json.load(f)
    if m["info"].get("event", {}).get("name") == "Indian Premier League":
        result[os.path.basename(path)[:-5]] = points(m)
with open(sys.argv[2], "w") as f:
    json.dump(result, f)
print(f"Second calculation: {len(result)} IPL matches.")
