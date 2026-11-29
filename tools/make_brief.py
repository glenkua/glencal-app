"""Daily market brief for GlenCal, built once a day at 7am Singapore time from news.json and markets.json.
Qualitative only: one line on the overall tone (worked out from the actual moves) and 4-5 headline bullets,
one per theme, from the NY session of the previous US business day. No AI and nothing invented: every bullet
is a real headline with its source and link. Standard library only.
Keeps the existing brief.json until it's time for a new one (after 07:00 SGT, when the US business day has changed)."""
import json, re, sys
from datetime import datetime, timedelta, timezone

SGT = timezone(timedelta(hours=8))
now = datetime.now(SGT)
force = "--force" in sys.argv

def load(name):
    try: return json.load(open(name, encoding="utf-8"))
    except Exception: return {}

# the US business day the brief covers: the last weekday before today's Singapore date
asof = (now - timedelta(days=1)).date()
while asof.weekday() >= 5: asof -= timedelta(days=1)
old = load("brief.json")
if not force and old.get("v") == 3 and (now.hour < 7 or old.get("asof") == asof.isoformat()):
    print("keep brief", old.get("asof")); sys.exit(0)

news = load("news.json").get("items", [])
mkt = {q["k"]: q for q in load("markets.json").get("items", [])}

# NY session in Singapore time: from 6pm SGT on the business day to 7am SGT the next morning
lo = datetime(asof.year, asof.month, asof.day, 18, 0, tzinfo=SGT).strftime("%Y-%m-%d %H:%M")
hi = (datetime(asof.year, asof.month, asof.day, 7, 0, tzinfo=SGT) + timedelta(days=1)).strftime("%Y-%m-%d %H:%M")
pool = [n for n in news if lo <= n["t"] <= hi and not (n.get("sg") and not re.search(r"\b(mas|sgd|singapore dollar|sti)\b", n["title"], re.I))]

SRC_W = {"BBG": 3, "FT": 3, "FED": 3, "ECB": 2, "BOJ": 2, "BOE": 2, "RBNZ": 1, "CNBC": 2, "FXS": 2, "INV": 1, "ST": 1}
THEMES = [  # (key, label, emoji, pattern) in display order
    ("cb", "Central banks", "🏛", r"\b(fed|fomc|powell|federal reserve|ecb|lagarde|european central bank|boj|bank of japan|ueda|boe|bank of england|bailey|rba|reserve bank of australia|bullock|rbnz|reserve bank of new zealand|boc|bank of canada|macklem|snb|swiss national bank|norges bank|riksbank|mas|monetary authority of singapore|pboc|people's bank of china|central banks)\b"),
    ("rates", "Rates", "📉", r"\b(treasuries|treasury (yields?|notes?|bonds?|bills?|market|auction|curve)|yields?|bond (market|traders|investors|sale)|bonds|gilts?|bunds?|jgbs?|note auction|yield curve|basis points?|duration)\b"),
    ("fx", "FX", "💱", r"\b(dollar|greenback|dxy|euro|yen|sterling|pound|swiss franc|franc|aussie|australian dollar|kiwi|new zealand dollar|loonie|canadian dollar|sgd|singapore dollar|currenc(y|ies)|fx|forex|(fx|currency|yen) intervention)\b"),
    ("eq", "Equities", "📈", r"\b(stocks?|shares|equit(y|ies)|s&p|nasdaq|dow|nikkei|hang seng|kospi|earnings|rally|selloff|sell-off|tech|chipmakers?|nvidia)\b"),
    ("cmd", "Commodities", "🛢", r"\b(oil|crude|brent|wti|opec|gold|silver|copper|lng|natural gas|commodit(y|ies))\b"),
    ("macro", "Macro", "🌐", r"\b(inflation|cpi|pce|gdp|jobs|payrolls|jobless|unemployment|pmi|retail sales|tariffs?|trade (war|deal|talks|deficit|surplus|tensions)|recession|economy|china|war|sanctions?|ceasefire)\b"),
]
POLICY = re.compile(r"\b(rates?|policy|monetary|fomc|minutes|inflation|decision|statement|hike|cut|hold|pause|easing|tightening|speech|remarks|testimony|outlook|governing council|mpc)\b", re.I)
ADMIN = re.compile(r"\b(agreement|thresholds?|enforcement|appoint\w*|announces? (the )?(results|approval)|consumer|banking organi[sz]ations?|application|supervis\w*|payments? system|t2|target2|staff|museum|careers?|decisions taken|in addition to decisions|non-monetary)\b", re.I)
EQ = re.compile(THEMES[4][3], re.I)
USCLOSE = re.compile(r"\b(us stocks|u\.s\. stocks|wall street|s&p 500|nasdaq|dow|stocks close|close (higher|lower))\b", re.I)
# emerging markets you don't follow (LatAm, EMEA, most of EM Asia): kept out of every theme
EM = re.compile(r"\b(peso|pesos|rand|lira|ruble|rouble|rupee|rupees|rupiah|ringgit|baht|zloty|forint|koruna|naira|shekel|cedi|colombia\w*|brazil\w*|mexic\w*|chile\w*|peru\w*|argentin\w*|turk\w*|south africa\w*|nigeria\w*|egypt\w*|kenya\w*|hungar\w*|poland|polish|czech|romania\w*|serbia\w*|israel\w*|ukrain\w*|kazakh\w*|pakistan\w*|sri lanka\w*|emerging(-market)?s?|latam|latin america\w*|banxico|copom|rbi|reserve bank of india|bank of korea|bank indonesia|bangko sentral|bank of thailand|frontier markets?)\b", re.I)
USDX = re.compile(r"\b(dollar|greenback|dxy|dollar index)\b", re.I)
G10N = {"EUR": r"euro", "GBP": r"sterling|pound", "JPY": r"yen", "AUD": r"aussie|australian dollar", "NZD": r"kiwi|new zealand dollar",
        "CHF": r"swiss franc|franc", "CAD": r"loonie|canadian dollar", "SGD": r"sgd|singapore dollar"}
SOFT = re.compile(r"\b(opinion|podcast|video|live:|how to|what to know|explainer|newsletter|quiz|watch:)\b", re.I)

# tone, from the moves themselves (words only; the numbers are already on the Brief)
daily = load("hist-2y.json").get("s", {})
def closes(k):   # (previous close, close) for the business day the brief covers, from daily bars; falls back to live quotes
    s = daily.get(k)
    if s:
        # Yahoo stamps daily bars at the session start (US stocks ~14:30 UTC, FX ~23:00 UTC the evening before);
        # shifting by 6 hours puts both on the right trading date
        days = [((datetime.fromtimestamp(s["t0"] + m * 60, timezone.utc) + timedelta(hours=6)).date(), c) for m, c in zip(s["m"], s["c"])]
        for i in range(1, len(days)):
            if days[i][0] == asof: return days[i - 1][1], days[i][1]
    q = mkt.get(k)
    return (q.get("prev"), q.get("price")) if q else (None, None)
def pct(k):
    a, b = closes(k)
    return (b - a) / a * 100 if a and b else None
def bp(k):
    a, b = closes(k)
    return (b - a) * 100 if a and b else None
def say(v, lo_, hi_, words_):   # words_: (big down, down, flat, up, big up)
    if v is None: return None
    return words_[0] if v <= -hi_ else words_[1] if v <= -lo_ else words_[4] if v >= hi_ else words_[3] if v >= lo_ else words_[2]
# the day's standout G10 currency against the dollar (move of 0.5% or more, and the biggest one)
STRENGTH = {"EUR": ("EURUSD", 1), "GBP": ("GBPUSD", 1), "AUD": ("AUDUSD", 1), "NZD": ("NZDUSD", 1), "JPY": ("USDJPY", -1), "CHF": ("USDCHF", -1), "CAD": ("USDCAD", -1)}
NAME = {"EUR": "euro", "GBP": "sterling", "AUD": "Aussie", "NZD": "kiwi", "JPY": "yen", "CHF": "franc", "CAD": "loonie"}
moves = {c: (pct(k) or 0) * sgn for c, (k, sgn) in STRENGTH.items()}
star = max(moves, key=lambda c: abs(moves[c])) if moves else None
if star and abs(moves[star]) < 0.5: star = None

def words(t): return set(w for w in re.findall(r"[a-z]{4,}", t.lower()))
picked, used = [], []
for key, label, emo, pat in THEMES:
    rx = re.compile(pat, re.I)
    cands = [n for n in pool if rx.search(n["title"]) and not SOFT.search(n["title"]) and not EM.search(n["title"]) and n["url"] not in used
             and not any(len(words(n["title"]) & words(p["t"])) / max(1, len(words(n["title"]) | words(p["t"]))) > 0.4 for p in picked)]
    if key == "cb": cands = [n for n in cands if POLICY.search(n["title"]) and not ADMIN.search(n["title"])]
    else: cands = [n for n in cands if not n.get("cb")]   # central-bank press releases only count as central-bank news
    if key == "macro": cands = [n for n in cands if not EQ.search(n["title"])]   # stock stories belong to Equities
    if not cands: continue
    if key == "eq": bonus = lambda n: 3 if USCLOSE.search(n["title"]) else 0   # equities: the US close, not an earlier global wrap
    elif key == "fx": bonus = lambda n: (4 if USDX.search(n["title"]) else 0) + (3 if star and re.search(r"\b(" + G10N[star] + r")\b", n["title"], re.I) else 0) + (2 if re.search(r"\b(sgd|singapore dollar|mas)\b", n["title"], re.I) else 0)
    elif key == "cb": bonus = lambda n: 2 if re.search(r"\b(fed|fomc|powell|federal reserve)\b", n["title"], re.I) else 1 if re.search(r"\b(ecb|lagarde|boj|bank of japan|ueda|boe|bank of england|mas)\b", n["title"], re.I) else 0
    else: bonus = lambda n: 0
    best = max(cands, key=lambda n: (SRC_W.get(n["src"], 1) * 2 + (1 if n.get("cb") else 0) + bonus(n), n["t"]))
    picked.append({"k": key, "label": label, "e": emo, "t": best["title"].strip()[:140], "src": best["src"], "url": best["url"]})
    used.append(best["url"])
    if len(picked) >= 5: break
picked = [p for p in picked if p["k"] != "macro"]   # macro stories are left to Headlines

spx, ust, dxy, oil, gold = pct("SPX"), bp("UST 10Y"), pct("DXY"), pct("BRENT"), pct("XAUUSD")
parts = [p for p in [
    say(spx, 0.25, 1.0, ("stocks sold off", "stocks softer", "stocks flat", "stocks firmer", "stocks rallied")),
    say(ust, 2, 6, ("Treasuries rallied hard", "yields lower", "yields little changed", "yields higher", "Treasuries sold off")),
    say(dxy, 0.15, 0.5, ("dollar slid", "dollar softer", "dollar steady", "dollar firmer", "dollar surged")),
    say(oil, 0.75, 2.5, ("oil slumped", "oil lower", "oil steady", "oil higher", "oil jumped")),
] if p]
score = sum(x for x in [(1 if (spx or 0) > 0.25 else -1 if (spx or 0) < -0.25 else 0), (1 if (dxy or 0) < -0.15 else -1 if (dxy or 0) > 0.15 else 0)])
mood = "Risk-on" if score >= 1 else "Risk-off" if score <= -1 else "Mixed"
tone = mood + ": " + ", ".join(parts) + "." if parts else ""
spx_days = daily.get("SPX")
if spx_days and not any(((datetime.fromtimestamp(spx_days["t0"] + m * 60, timezone.utc) + timedelta(hours=6)).date() == asof) for m in spx_days["m"]):
    if (datetime.fromtimestamp(spx_days["t0"] + spx_days["m"][-1] * 60, timezone.utc) + timedelta(hours=6)).date() < asof:
        tone = "US holiday: stock and bond markets were closed, so moves were thin."   # no S&P bar for that day, and later days exist or none yet
        gold = None
if star and tone and not tone.startswith("US holiday"): tone = tone[:-1] + "; " + NAME[star] + (" led G10 gains" if moves[star] > 0 else " led G10 losses") + "."
sgd = pct("USDSGD")
if sgd is not None and abs(sgd) >= 0.3 and tone and not tone.startswith("US holiday"): tone = tone[:-1] + "; SGD " + ("weaker" if sgd > 0 else "firmer") + "."
if gold is not None and abs(gold) >= 1: tone = tone[:-1] + "; gold " + ("up sharply" if gold > 0 else "down sharply") + "."

out = {"v": 3, "asof": asof.isoformat(), "label": "NY close " + asof.strftime("%a %d %b"), "made": now.strftime("%Y-%m-%d %H:%M"),
       "tone": tone, "items": picked, "note": "Headlines from the NY session (6pm–7am SGT). Tone from the day's moves."}
json.dump(out, open("brief.json", "w", encoding="utf-8"), ensure_ascii=False, indent=0)
print("brief", out["label"], "|", tone, "|", len(picked), "items")
for p in picked: print("  ", p["e"], p["label"], "|", p["t"][:90], "|", p["src"])
