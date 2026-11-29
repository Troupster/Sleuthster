#!/usr/bin/env python3
"""
sleuthster.py - Sleuthster: find "Pixel stolen in shipping / empty box" reports on r/GooglePixel.

Uses Reddit's official API with YOUR OWN app credentials (no third-party packages).

Setup (one time):
  1. Log in to Reddit, open https://www.reddit.com/prefs/apps
  2. "create another app..." -> type: script -> name: anything -> redirect uri: http://localhost
  3. Copy the client ID (short string under the app name) and the secret.

Run:
  Windows:  set REDDIT_CLIENT_ID=xxxx
            set REDDIT_CLIENT_SECRET=yyyy
            python sleuthster.py
  Options:  --days 30   how far back to look (default 30)
            --sub GooglePixel
            --out pixel_thefts

Output:
  pixel_thefts.csv       one row per victim report (posts AND comments), tracker columns
  pixel_thefts_raw.json  full text of every matched post and its comments
"""
import argparse
import base64
import csv
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone

USER_AGENT = "windows:sleuthster:v1.0 (personal research script)"

SEARCH_QUERIES = [
    "empty box",
    "stolen",
    "stolen shipping",
    "missing from box",
    "missing phone",
    "FedEx empty",
    "FedEx stolen",
    "never arrived",
    "no phone in box",
    "tampered",
    "theft",
    "box was empty",
]

THEFT_RE = re.compile(
    r"empty box|box (was|is|came|arrived) empty|stolen|stole\b|theft|thief|thieves|"
    r"missing (from|phone|pixel|device)|phone (was|is) missing|no phone|never arrived|"
    r"never (got|received)|tamper|resealed|re-sealed|nothing (inside|in the box)|"
    r"without (the|a) phone|box only",
    re.I,
)
CONTEXT_RE = re.compile(
    r"pixel|phone|fedex|ups\b|usps|dhl|ontrac|google store|order|deliver|shipment|shipping|package",
    re.I,
)
FIRST_PERSON_RE = re.compile(
    r"\b(my|mine|me too|same (thing|here|boat|issue|problem)|happened to me|"
    r"i (also |just |too )?(got|received|ordered|opened|had)|i'm|i am|we (got|received|ordered))\b",
    re.I,
)

PHONE_RE = re.compile(
    r"pixel\s*(\d{1,2}a?)\s*(pro\s*xl|pro\s*fold|pro|xl|fold|a)?|\b(p\d{1,2}\s*pro\s*xl|p\d{1,2}\s*pro|p\d{1,2}a?)\b",
    re.I,
)
SHIPPERS = [
    ("FedEx", re.compile(r"fed\s?ex", re.I)),
    ("UPS", re.compile(r"\bUPS\b")),
    ("USPS", re.compile(r"\busps\b|postal service", re.I)),
    ("DHL", re.compile(r"\bdhl\b", re.I)),
    ("OnTrac", re.compile(r"\bontrac\b", re.I)),
    ("Amazon", re.compile(r"amazon logistics|\bAMZL\b", re.I)),
    ("Purolator", re.compile(r"purolator", re.I)),
    ("DPD", re.compile(r"\bDPD\b")),
]
STATES = (
    "AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|"
    "NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC|"
    "ON|QC|BC|AB|MB|SK|NS|NB"
)
# "Memphis, TN" / "FORT WORTH, TX" / "Salt Lake City UT"
LOCATION_RE = re.compile(
    r"\b([A-Z][A-Za-z.'-]+(?:[ ][A-Z][A-Za-z.'-]+){0,2}),?[ ](" + STATES + r")\b"
)
TRACKING_RE = re.compile(r"\b(1Z[0-9A-Z]{16}|9[2-5]\d{20}|\d{22}|\d{20}|\d{15}|\d{12})\b")
DATE_RE = re.compile(
    r"\b(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(?:st|nd|rd|th)?"
    r"(?:,?\s+\d{4})?|\d{1,2}/\d{1,2}(?:/\d{2,4})?)"
    r"(?:\s+(?:at\s+)?\d{1,2}:\d{2}\s*(?:am|pm)?)?",
    re.I,
)
NOT_A_CITY = {"I", "The", "My", "It", "In", "On", "At", "To", "From", "And", "But", "So", "Was", "Is"}


# ---------------------------------------------------------------- Reddit API

def get_token(client_id, client_secret):
    body = urllib.parse.urlencode({"grant_type": "client_credentials"}).encode()
    req = urllib.request.Request("https://www.reddit.com/api/v1/access_token", data=body)
    basic = base64.b64encode(f"{client_id}:{client_secret}".encode()).decode()
    req.add_header("Authorization", "Basic " + basic)
    req.add_header("User-Agent", USER_AGENT)
    with urllib.request.urlopen(req, timeout=30) as resp:
        data = json.load(resp)
    if "access_token" not in data:
        sys.exit("Reddit refused the credentials: " + json.dumps(data))
    return data["access_token"]


def api_get(token, path, params=None):
    url = "https://oauth.reddit.com" + path
    if params:
        url += "?" + urllib.parse.urlencode(params)
    for attempt in range(5):
        req = urllib.request.Request(url)
        req.add_header("Authorization", "Bearer " + token)
        req.add_header("User-Agent", USER_AGENT)
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                time.sleep(1.1)  # stay well under Reddit's rate limit
                return json.load(resp)
        except urllib.error.HTTPError as e:
            if e.code in (429, 500, 502, 503, 504):
                wait = 10 * (attempt + 1)
                print(f"  HTTP {e.code}, waiting {wait}s...", file=sys.stderr)
                time.sleep(wait)
                continue
            raise
        except urllib.error.URLError as e:
            print(f"  network error ({e.reason}), retrying...", file=sys.stderr)
            time.sleep(5)
    sys.exit("Reddit kept failing on " + url)


def listing(token, path, params, cutoff, max_pages=10):
    """Yield posts from a paginated listing, newest first, stopping at cutoff."""
    after = None
    for _ in range(max_pages):
        p = dict(params, limit=100, raw_json=1)
        if after:
            p["after"] = after
        data = api_get(token, path, p).get("data", {})
        children = data.get("children", [])
        if not children:
            return
        for child in children:
            yield child["data"]
        after = data.get("after")
        if not after:
            return
        if params.get("sort") == "new" or path.endswith("/new"):
            if children[-1]["data"].get("created_utc", 0) < cutoff:
                return


def fetch_comments(token, sub, post_id):
    data = api_get(token, f"/r/{sub}/comments/{post_id}", {"limit": 500, "depth": 10, "raw_json": 1})
    out = []

    def walk(children):
        for child in children:
            if child.get("kind") != "t1":
                continue
            d = child["data"]
            out.append({
                "id": d.get("id"),
                "author": d.get("author"),
                "created_utc": d.get("created_utc"),
                "body": d.get("body", ""),
                "permalink": "https://www.reddit.com" + d.get("permalink", ""),
            })
            replies = d.get("replies")
            if isinstance(replies, dict):
                walk(replies.get("data", {}).get("children", []))

    if isinstance(data, list) and len(data) > 1:
        walk(data[1].get("data", {}).get("children", []))
    return out


# ---------------------------------------------------------------- extraction

def uniq(items):
    seen, out = set(), []
    for item in items:
        key = item.lower()
        if key not in seen:
            seen.add(key)
            out.append(item)
    return out


def find_phones(text):
    found = []
    for m in PHONE_RE.finditer(text):
        if m.group(1):
            name = "Pixel " + m.group(1)
            if m.group(2):
                variant = re.sub(r"\s+", " ", m.group(2)).title().replace("Xl", "XL")
                name += variant if variant == "a" else " " + variant
        else:
            short = re.sub(r"\s+", " ", m.group(3)).upper()
            name = "Pixel " + short[1:].title().replace("Xl", "XL")
        found.append(name)
    found = uniq(found)
    # drop "Pixel 11" when "Pixel 11 Pro" is also present for the same number
    return [f for f in found if not any(o != f and o.startswith(f + " ") for o in found)] or found


def find_shippers(text):
    return [name for name, rx in SHIPPERS if rx.search(text)]


def find_locations(text):
    locs = []
    for m in LOCATION_RE.finditer(text):
        city = m.group(1)
        first = city.split()[0]
        if first in NOT_A_CITY:
            city = " ".join(city.split()[1:])
            if not city:
                continue
        locs.append(f"{city.title()}, {m.group(2)}")
    return uniq(locs)


def utc(ts):
    return datetime.fromtimestamp(ts, tz=timezone.utc).strftime("%Y-%m-%d %H:%M UTC") if ts else ""


def is_theft_post(post):
    text = f"{post.get('title', '')}\n{post.get('selftext', '')}"
    return bool(THEFT_RE.search(text) and CONTEXT_RE.search(text))


def is_victim_comment(body):
    return bool(THEFT_RE.search(body) and FIRST_PERSON_RE.search(body) and len(body) > 40)


def make_row(kind, url, author, created, title, text, inherit_phone="", inherit_shipper=""):
    locs = find_locations(text)
    return {
        "Reddit thread": url,
        "Reddit username": author or "[deleted]",
        "Phone": ", ".join(find_phones(f"{title}\n{text}")) or inherit_phone,
        "Shipper": ", ".join(find_shippers(f"{title}\n{text}")) or inherit_shipper,
        "Origin": "",
        "Destination": "",
        "Origin time": "",
        "Destination time": "",
        "Detailed routing": " > ".join(locs),
        "Tracking number": ", ".join(uniq(TRACKING_RE.findall(text))),
        "Notes": "",
        "Report type": kind,
        "Posted": utc(created),
        "Thread title": title,
        "Dates mentioned": ", ".join(uniq(m.group(0).strip() for m in DATE_RE.finditer(text))),
        "Text": re.sub(r"\s+", " ", text).strip()[:1500],
    }


def process_post(post, comments):
    title = post.get("title", "")
    url = "https://www.reddit.com" + post.get("permalink", "")
    op = make_row("post", url, post.get("author"), post.get("created_utc"), title, post.get("selftext", ""))
    rows = [op]
    # OP's own follow-up comments often hold the tracking details: fold them into the OP row
    op_extra = [c["body"] for c in comments if c["author"] == post.get("author") and c["author"] != "[deleted]"]
    if op_extra:
        merged = post.get("selftext", "") + "\n" + "\n".join(op_extra)
        op.update({k: v for k, v in make_row("post", url, post.get("author"), post.get("created_utc"),
                                              title, merged).items() if k != "Text"})
    for c in comments:
        if c["author"] in (post.get("author"), "AutoModerator", None):
            continue
        if is_victim_comment(c["body"]):
            rows.append(make_row("comment", c["permalink"], c["author"], c["created_utc"], title, c["body"]))
    return rows


# ---------------------------------------------------------------- main

def main():
    ap = argparse.ArgumentParser(description="Find Pixel shipping-theft reports on Reddit.")
    ap.add_argument("--sub", default="GooglePixel")
    ap.add_argument("--days", type=int, default=30)
    ap.add_argument("--out", default="pixel_thefts")
    ap.add_argument("--client-id", default=os.environ.get("REDDIT_CLIENT_ID"))
    ap.add_argument("--client-secret", default=os.environ.get("REDDIT_CLIENT_SECRET"))
    args = ap.parse_args()
    if not args.client_id or not args.client_secret:
        sys.exit("Set REDDIT_CLIENT_ID and REDDIT_CLIENT_SECRET (see the top of this file).")

    cutoff = time.time() - args.days * 86400
    token = get_token(args.client_id, args.client_secret)
    posts = {}

    print(f"Sweeping newest posts in r/{args.sub}...")
    for p in listing(token, f"/r/{args.sub}/new", {}, cutoff):
        if p.get("created_utc", 0) >= cutoff and is_theft_post(p):
            posts[p["id"]] = p

    for q in SEARCH_QUERIES:
        print(f"Searching: {q}")
        params = {"q": q, "restrict_sr": 1, "sort": "new", "t": "year" if args.days > 31 else "month"}
        for p in listing(token, f"/r/{args.sub}/search", params, cutoff, max_pages=3):
            if p.get("created_utc", 0) >= cutoff and is_theft_post(p):
                posts[p["id"]] = p

    print(f"{len(posts)} matching threads. Reading comments...")
    rows, raw = [], []
    for p in sorted(posts.values(), key=lambda x: x.get("created_utc", 0), reverse=True):
        comments = fetch_comments(token, args.sub, p["id"])
        rows.extend(process_post(p, comments))
        raw.append({
            "id": p["id"], "title": p.get("title"), "author": p.get("author"),
            "created_utc": p.get("created_utc"), "url": "https://www.reddit.com" + p.get("permalink", ""),
            "selftext": p.get("selftext", ""), "comments": comments,
        })

    if not rows:
        sys.exit("No matching reports found.")
    with open(args.out + ".csv", "w", newline="", encoding="utf-8-sig") as f:
        writer = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
        writer.writeheader()
        writer.writerows(rows)
    with open(args.out + "_raw.json", "w", encoding="utf-8") as f:
        json.dump(raw, f, indent=1)

    n_posts = sum(1 for r in rows if r["Report type"] == "post")
    print(f"Done: {n_posts} threads + {len(rows) - n_posts} victim comments -> {args.out}.csv, {args.out}_raw.json")


if __name__ == "__main__":
    main()
