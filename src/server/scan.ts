// The scan runs as a chain of short scheduler jobs because each Devvit request
// is limited to 30 seconds. Progress is kept in Redis between jobs.
import {reddit, redis, scheduler} from '@devvit/web/server'
import type {Comment, Post} from '@devvit/web/server'
import {
  chunkCsv,
  GENERAL_QUERIES,
  isTheftPost,
  PRODUCT_QUERIES,
  mentionsPixel,
  processPost,
  type RawComment,
  type RawPost,
  type Row,
  SEARCH_QUERIES,
  toCsvLines,
} from './extract.ts'

/** Pixel subreddits get the full query list; general ones only keep posts that mention a Pixel. */
export const PIXEL_SUBREDDITS: readonly string[] = ['GooglePixel', 'pixel_phones']
export const GENERAL_SUBREDDITS: readonly string[] = ['GoogleFi', 'FedEx', 'UPS']
/** Other products tracked separately. Posts here need shipping words as well as theft words. */
export const PRODUCT_SUBREDDITS: readonly (readonly [string, string])[] = [
  ['SteamDeck', 'Steam Deck'],
  ['iphone', 'Apple'],
  ['apple', 'Apple'],
]

type Step = {
  subreddit: string
  query: string | undefined
  pixelOnly: boolean
  strict: boolean
  defaultProduct: string
}

/** One step per subreddit for its newest posts, then one per search query. */
export const STEPS: readonly Step[] = [
  ...PIXEL_SUBREDDITS.flatMap(subreddit =>
    [undefined, ...SEARCH_QUERIES].map(query => ({
      subreddit,
      query,
      pixelOnly: false,
      strict: false,
      defaultProduct: 'Pixel',
    })),
  ),
  ...GENERAL_SUBREDDITS.flatMap(subreddit =>
    [undefined, ...GENERAL_QUERIES].map(query => ({
      subreddit,
      query,
      pixelOnly: true,
      strict: false,
      defaultProduct: 'Pixel',
    })),
  ),
  ...PRODUCT_SUBREDDITS.flatMap(([subreddit, defaultProduct]) =>
    [undefined, ...PRODUCT_QUERIES].map(query => ({
      subreddit,
      query,
      pixelOnly: false,
      strict: true,
      defaultProduct,
    })),
  ),
]
const ALL_SUBREDDITS = [...PIXEL_SUBREDDITS, ...GENERAL_SUBREDDITS, ...PRODUCT_SUBREDDITS.map(([s]) => s)]
  .map(s => `r/${s}`)
  .join(', ')
export const DAYS_BACK = 30
export const TICK_JOB = 'scan-tick'
export const WIKI_PAGE = 'sleuthster'

const TICK_BUDGET_MS = 15_000
const MAX_COMMENTS_PER_POST = 500
const MAX_ATTEMPTS = 2
const WIKI_CHUNK_CHARS = 300_000

const K_STATE = 'scan:state'
const K_POSTS = 'scan:posts'
const K_TODO = 'scan:todo'
const K_ROWS = 'scan:rows'

export type ScanState = {
  phase: 'search' | 'comments' | 'write' | 'done' | 'error'
  /** The subreddit the app is installed in; results are written to its wiki. */
  homeSubreddit: string
  startedMs: number
  lastTickMs: number
  cutoffMs: number
  /** Index into STEPS. */
  step: number
  postsFound: number
  postsRead: number
  rowCount: number
  pages: number
  errors: string[]
}

export async function getState(): Promise<ScanState | undefined> {
  const raw = await redis.get(K_STATE)
  return raw ? (JSON.parse(raw) as ScanState) : undefined
}

async function saveState(state: ScanState): Promise<void> {
  await redis.set(K_STATE, JSON.stringify(state))
}

export function isRunning(state: ScanState | undefined): boolean {
  return !!state && state.phase !== 'done' && state.phase !== 'error'
}

export async function scheduleTick(delayMs = 1000): Promise<void> {
  await scheduler.runJob({name: TICK_JOB, runAt: new Date(Date.now() + delayMs)})
}

export async function startScan(homeSubreddit: string): Promise<void> {
  await redis.del(K_POSTS, K_TODO, K_ROWS)
  const now = Date.now()
  await saveState({
    phase: 'search',
    homeSubreddit,
    startedMs: now,
    lastTickMs: now,
    cutoffMs: now - DAYS_BACK * 86_400_000,
    step: 0,
    postsFound: 0,
    postsRead: 0,
    rowCount: 0,
    pages: 0,
    errors: [],
  })
  await scheduleTick()
}

export function describe(state: ScanState | undefined): string {
  if (!state) return 'No scan has been run yet.'
  switch (state.phase) {
    case 'search':
      return `Searching r/${STEPS[state.step]?.subreddit ?? ''}: step ${state.step + 1}/${STEPS.length}, ${state.postsFound} threads so far.`
    case 'comments':
      return `Reading comments: ${state.postsRead}/${state.postsFound} threads, ${state.rowCount} reports.`
    case 'write':
      return `Writing ${state.rowCount} reports to the wiki.`
    case 'done':
      return `Done: ${state.rowCount} reports from ${state.postsFound} threads. See the "${WIKI_PAGE}" wiki page.`
    case 'error':
      return `Scan failed: ${state.errors.at(-1) ?? 'unknown error'}`
  }
}

function toRawPost(post: Post, step: Step): RawPost {
  return {
    id: post.id,
    subreddit: post.subredditName || step.subreddit,
    defaultProduct: step.defaultProduct,
    title: post.title,
    body: post.body ?? '',
    author: post.authorName || '[deleted]',
    createdMs: post.createdAt.getTime(),
    permalink: post.permalink,
  }
}

async function keepMatches(posts: readonly Post[], state: ScanState, step: Step): Promise<void> {
  const fields: Record<string, string> = {}
  const todo: Record<string, string> = {}
  for (const post of posts) {
    const raw = toRawPost(post, step)
    if (raw.createdMs < state.cutoffMs) continue
    if (!isTheftPost(raw.title, raw.body, step.strict)) continue
    if (step.pixelOnly && !mentionsPixel(raw.title, raw.body)) continue
    fields[raw.id] = JSON.stringify(raw)
    todo[raw.id] = '0'
  }
  if (Object.keys(fields).length) {
    await redis.hSet(K_POSTS, fields)
    // Don't re-queue threads already read.
    const known = new Set(await redis.hKeys(K_TODO))
    const rows = await redis.hKeys(K_ROWS)
    const done = new Set(rows.map(k => k.split('|')[0]))
    const fresh: Record<string, string> = {}
    for (const id of Object.keys(todo)) if (!known.has(id) && !done.has(id)) fresh[id] = '0'
    if (Object.keys(fresh).length) await redis.hSet(K_TODO, fresh)
  }
  state.postsFound = await redis.hLen(K_POSTS)
}

async function searchStep(state: ScanState): Promise<void> {
  const step = STEPS[state.step]
  if (step) {
    const listing = step.query
      ? reddit.searchPosts({
          query: step.query,
          subredditName: step.subreddit,
          sort: 'new',
          timeframe: DAYS_BACK > 31 ? 'year' : 'month',
          limit: 100,
          pageSize: 100,
        })
      : reddit.getNewPosts({subredditName: step.subreddit, limit: 300, pageSize: 100})
    await keepMatches(await listing.all(), state, step)
  }
  state.step += 1
  if (state.step >= STEPS.length) state.phase = 'comments'
}

function flatten(comments: readonly Comment[], out: RawComment[]): void {
  for (const c of comments) {
    out.push({
      id: c.id,
      author: c.authorName || '[deleted]',
      body: c.body ?? '',
      createdMs: c.createdAt.getTime(),
      permalink: c.permalink,
    })
    // Only walk replies that were already loaded with the page; don't fetch more.
    if (c.replies?.children?.length) flatten(c.replies.children, out)
  }
}

async function commentsStep(state: ScanState): Promise<void> {
  const todo = await redis.hGetAll(K_TODO)
  const id = Object.keys(todo)[0]
  if (!id) {
    state.phase = 'write'
    return
  }
  const attempts = Number(todo[id] ?? '0')
  const rawPost = await redis.hGet(K_POSTS, id)
  if (!rawPost) {
    await redis.hDel(K_TODO, [id])
    return
  }
  const post = JSON.parse(rawPost) as RawPost
  let comments: RawComment[] = []
  let note = ''
  if (attempts >= MAX_ATTEMPTS) {
    note = 'Comments could not be read.'
  } else {
    // Count the attempt first so a thread that times out is skipped next time.
    await redis.hSet(K_TODO, {[id]: String(attempts + 1)})
    try {
      const top = await reddit
        .getComments({
          postId: post.id as `t3_${string}`,
          limit: MAX_COMMENTS_PER_POST,
          pageSize: 100,
        })
        .all()
      flatten(top, comments)
    } catch (err) {
      comments = []
      note = `Comments could not be read: ${err instanceof Error ? err.message : String(err)}`
      state.errors.push(`${post.id}: ${note}`.slice(0, 200))
    }
  }
  const rows = processPost(post, comments)
  if (note && rows[0]) rows[0].Notes = note
  const fields: Record<string, string> = {}
  rows.forEach((row, i) => {
    fields[`${post.id}|${String(i).padStart(4, '0')}`] = JSON.stringify(row)
  })
  await redis.hSet(K_ROWS, fields)
  await redis.hDel(K_TODO, [id])
  state.postsRead += 1
  state.rowCount = await redis.hLen(K_ROWS)
}

async function putWikiPage(subredditName: string, page: string, content: string): Promise<void> {
  const reason = 'Sleuthster scan results'
  try {
    await reddit.updateWikiPage({subredditName, page, content, reason})
  } catch {
    await reddit.createWikiPage({subredditName, page, content, reason})
  }
}

async function writeStep(state: ScanState): Promise<void> {
  const stored = await redis.hGetAll(K_ROWS)
  const rows: Row[] = Object.keys(stored)
    .sort()
    .map(k => JSON.parse(stored[k] ?? '{}') as Row)
  // Newest threads first; comment rows stay under their thread.
  const posted = new Map<string, string>()
  for (const key of Object.keys(stored).sort()) {
    const postId = key.split('|')[0] ?? ''
    const row = JSON.parse(stored[key] ?? '{}') as Row
    if (!posted.has(postId)) posted.set(postId, row.Posted)
  }
  const ordered = Object.keys(stored)
    .sort((a, b) => {
      const pa = a.split('|')[0] ?? ''
      const pb = b.split('|')[0] ?? ''
      if (pa !== pb) return (posted.get(pb) ?? '').localeCompare(posted.get(pa) ?? '')
      return a.localeCompare(b)
    })
    .map(k => JSON.parse(stored[k] ?? '{}') as Row)

  const chunks = chunkCsv(toCsvLines(ordered.length ? ordered : rows), WIKI_CHUNK_CHARS)
  for (const [i, lines] of chunks.entries()) {
    // Four-space indent makes the wiki render the CSV as a copyable code block.
    const content = lines.map(line => `    ${line}`).join('\n')
    await putWikiPage(state.homeSubreddit, `${WIKI_PAGE}/csv${i + 1}`, content)
  }
  const threads = ordered.filter(r => r['Report type'] === 'post').length
  const index = [
    '# Sleuthster scan results',
    '',
    `Scanned ${ALL_SUBREDDITS}, last ${DAYS_BACK} days. Finished ${new Date().toISOString()}.`,
    '',
    `**${ordered.length} reports** (${threads} threads, ${ordered.length - threads} victim comments).`,
    '',
    'CSV pages (open one, click "edit", and copy everything in the text box):',
    '',
    // These pages live in the original wiki, which only old.reddit.com shows.
    ...chunks.map(
      (_c, i) =>
        `* [CSV part ${i + 1}](https://old.reddit.com/r/${state.homeSubreddit}/wiki/${WIKI_PAGE}/csv${i + 1})`,
    ),
    '',
    state.errors.length ? `Problems: ${state.errors.length}` : 'No errors.',
    ...state.errors.map(e => `* ${e}`),
  ].join('\n')
  await putWikiPage(state.homeSubreddit, WIKI_PAGE, index)
  state.pages = chunks.length
  state.phase = 'done'
}

/** Runs as many steps as fit in the time budget, then schedules the next tick. */
export async function tick(): Promise<void> {
  const state = await getState()
  if (!state || !isRunning(state)) return
  const deadline = Date.now() + TICK_BUDGET_MS
  state.lastTickMs = Date.now()
  await saveState(state)
  try {
    while (isRunning(state) && Date.now() < deadline) {
      if (state.phase === 'search') await searchStep(state)
      else if (state.phase === 'comments') await commentsStep(state)
      else if (state.phase === 'write') await writeStep(state)
      state.lastTickMs = Date.now()
      await saveState(state)
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    console.error(`scan step failed in phase ${state.phase}: ${msg}`)
    state.errors.push(`${state.phase}: ${msg}`.slice(0, 200))
    // A failed search step is skipped; a failed write ends the scan.
    if (state.phase === 'search') {
      state.step += 1
      if (state.step >= STEPS.length) state.phase = 'comments'
    } else if (state.phase === 'write') {
      state.phase = 'error'
    }
    await saveState(state)
  }
  if (isRunning(state)) await scheduleTick()
  else console.log(describe(state))
}
