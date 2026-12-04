# Sleuthster

Sleuthster compiles public r/GooglePixel reports of Pixel phones stolen during shipping
("FedEx delivered an empty box") into one table, so the shipping facilities the thefts
have in common can be spotted. It only reads public posts and comments. It never posts,
comments, votes or messages anyone.

It is for one person (the developer) running a one-off analysis. It is not meant to be
installed by other communities.

There are two versions in this repository:

| Version | File(s) | Needs |
| --- | --- | --- |
| Devvit app | `devvit.json`, `src/` | Node 24+, the Devvit CLI, a test subreddit you moderate |
| Standalone script | `sleuthster.py` | Python 3, approved Reddit API credentials |

## What the Devvit app does

1. Looks at the newest posts in r/GooglePixel and r/pixel_phones and runs a dozen searches
   in each ("empty box", "FedEx stolen", ...), limited to the last 30 days. It also checks
   r/GoogleFi, r/FedEx and r/UPS, keeping only posts that mention a Pixel, and r/SteamDeck,
   r/iphone and r/apple for the same kind of report about other products.
2. Keeps threads that look like shipping-theft reports and reads their comments.
3. Pulls out, for the poster and for each commenter reporting their own missing phone:
   username, phone model, carrier, tracking numbers, and every "City, ST" mentioned, in order.
4. Writes the result as CSV to wiki pages in the subreddit the app is installed in:
   `sleuthster` (summary) and `sleuthster/csv1`, `csv2`, ... (the data). These are in the
   original wiki, so open them on old.reddit.com.

Data kept: scan progress and the extracted rows, in the app's Redis storage for that
installation, overwritten by the next scan. Nothing is sent outside Reddit.

## Setup

```sh
npm install
npx devvit login
npx devvit upload        # creates the app and a private playtest subreddit
npx devvit playtest      # installs it there and streams logs
```

If `upload` says the app does not exist, run `npx devvit init` first and follow the
browser prompts. The app is registered as `sleuthsterdev`; change `name` in `devvit.json` if you register your own.

## Use

In your playtest subreddit, open the subreddit's "..." menu:

- **Sleuthster: start scan** starts a scan. It runs in the background in short steps
  and usually takes a few minutes.
- **Sleuthster: status** shows progress, restarts a stalled scan, and opens the results
  wiki page when the scan is finished.

To change the subreddits or the time window, edit `PIXEL_SUBREDDITS`, `GENERAL_SUBREDDITS`,
`PRODUCT_SUBREDDITS` and `DAYS_BACK` at the top of `src/server/scan.ts`.

## Development

```sh
npm run check   # type-check
npm test        # extraction tests + a full scan against Devvit's local test harness
npm run build   # bundle to dist/server/index.js
```

## Standalone script

See the comment at the top of `sleuthster.py`.
