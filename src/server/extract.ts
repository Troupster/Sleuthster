// Pure text extraction: no Reddit or Devvit imports, so it can be unit-tested.

export const SEARCH_QUERIES: readonly string[] = [
  'empty box',
  'stolen',
  'stolen shipping',
  'missing from box',
  'missing phone',
  'FedEx empty',
  'FedEx stolen',
  'never arrived',
  'no phone in box',
  'tampered',
  'theft',
  'box was empty',
]

const THEFT_RE =
  /empty box|box (was|is|came|arrived) empty|stolen|stole(?![a-z])|theft|thief|thieves|missing (from|phone|pixel|device)|phone (was|is) missing|no phone|never arrived|never (got|received)|tamper|resealed|re-sealed|nothing (inside|in the box)|without (the|a) phone|box only|phone (was|is) gone|phone did(n't| not) (arrive|come)|did(n't| not) receive (my|the|a) (pixel|phone)|pried|re-?taped|taped (shut|closed|back)|only (had |contained )?(the )?trade.?in|kit arrived, phone did not/i
const CONTEXT_RE =
  /pixel|phone|fedex|ups\b|usps|dhl|ontrac|google store|order|deliver|shipment|shipping|package/i
const FIRST_PERSON_RE =
  /\b(my|mine|me too|same (thing|here|boat|issue|problem)|happened to me|i (also |just |too )?(got|received|ordered|opened|had)|i'm|i am|we (got|received|ordered))\b/i

const PHONE_RE =
  /pixel\s*(\d{1,2}a?)\b\s*(?:(pro\s*xl|pro\s*fold|pro|xl|fold)\b)?|\b(p\d{1,2}\s*pro\s*xl|p\d{1,2}\s*pro|p\d{1,2}a?)\b/gi
const SHIPPERS: readonly (readonly [string, RegExp])[] = [
  ['FedEx', /fed\s?ex/i],
  ['UPS', /\bUPS\b/],
  ['USPS', /\busps\b|postal service/i],
  ['DHL', /\bdhl\b/i],
  ['OnTrac', /\bontrac\b/i],
  ['Amazon', /amazon logistics|\bAMZL\b/i],
  ['Purolator', /purolator/i],
  ['DPD', /\bDPD\b/],
]
const STATES =
  'AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|' +
  'NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC|ON|QC|BC|AB|MB|SK|NS|NB'
// "Memphis, TN" / "FORT WORTH, TX" / "Salt Lake City UT"
const LOCATION_RE = new RegExp(
  `\\b([A-Z][A-Za-z.'-]+(?:[ ][A-Z][A-Za-z.'-]+){0,2}),?[ ](${STATES})\\b`,
  'g',
)
const TRACKING_RE = /(?<![-#\w])(1Z[0-9A-Z]{16}|9[2-5]\d{20}|\d{22}|\d{20}|\d{15}|\d{12})\b/g
const DATE_RE =
  /\b(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+\d{4})?|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)(?:\s+(?:at\s+)?\d{1,2}:\d{2}\s*(?:am|pm)?)?/gi
const WEIGHT_RE = /(?<![\w.])(?:\d+(?:\.\d+)?|\.\d+)\s?(?:lbs?|pounds?|oz|ounces?|kg|g|grams?)\b/gi
/** Phrases that look like "City, ST" but are not places. */
const NOT_A_PLACE = new Set(['case, id', 'caller, id', 'apple, id', 'order, id', 'us, nc', 'us., nc'])
const TEXT_LIMIT = 6000
const NOT_A_CITY = new Set([
  'Ceva', 'Via', 'Through', 'Left', 'Arrived', 'Departed', 'Delivered', 'I', 'The', 'My', 'It', 'In', 'On', 'At', 'To', 'From', 'And', 'But', 'So', 'Was', 'Is',
])

const WEIGHT_TEST_RE = /(?<![\w.])(?:\d+(?:\.\d+)?|\.\d+)\s?(?:lbs?|pounds?|oz|ounces?)\b/i
const WEIGHT_CONTEXT_RE = /fed\s?ex|\bups\b|ceva|label|intact|empty/i
/** "11 Pro" with no "Pixel" in front, as people write it in Pixel threads. */
const BARE_PIXEL_RE = /(?<!iphone\s?)(?<![\d.])\b([6-9]|1[01])\s?(pro\s?xl|pro\s?fold|pro)\b/gi
const CITY_ABBREVIATIONS = new Set(['St.', 'Ft.', 'Mt.', 'N.', 'S.', 'E.', 'W.'])
const SHIPPING_RE = /fed\s?ex|\bups\b|usps|\bdhl\b|ontrac|shipp|deliver|package|in transit|tracking|\bbox\b/i
const INTACT_RE =
  /arrived (just |perfectly )?(fine|intact|safely)|did arrive intact|delivered (just fine|fine|successfully|without (incident|issue))|received (it|mine|my \w+)( just)? (fine|without (incident|issue)|with no issue)|(shipped|delivered|arrived|received) suc+ess?fully|without incident|no issues? (at all|with (the )?delivery)|was not empty|not empty|got mine (just )?fine|was in the box|everything expected was inside|with (the )?phones? inside/i

/** Products other than phones named by number, so non-Pixel thefts can be tracked separately. */
const PRODUCTS: readonly (readonly [string, RegExp])[] = [
  ['Pixel', /pixel|google store|google fi|\bp\d{1,2}\s?(pro|a|xl)\b/i],
  ['Steam Deck', /steam ?deck/i],
  ['Apple', /iphone|ipad|macbook|airpods|apple watch|\bimac\b|mac (mini|studio)/i],
  ['Samsung', /samsung|galaxy (s|z|a)\d|galaxy (fold|flip|watch)/i],
]
const OTHER_DEVICE_RE =
  /iphone\s?\d{1,2}e?(\s?(pro max|pro|plus|air|mini))?|ipad(\s?(pro|air|mini))?|macbook(\s?(pro|air))?|airpods(\s?(pro|max))?|apple watch|steam deck(\s?oled)?|galaxy\s?[sza]\d{1,2}(\s?(ultra|plus|fe))?/gi

/** Where the item was bought, when the writer says so. */
const SELLERS: readonly (readonly [string, RegExp])[] = [
  ['Google Store', /google store|store\.google|from google directly|directly from google|ordered from google/i],
  ['Google Fi', /google fi\b|\bfi (store|order|support|app|promo)|through fi\b|from fi\b/i],
  ['Play Store', /play store/i],
  ['Verizon', /verizon/i],
  ['T-Mobile', /t-?mobile/i],
  ['AT&T', /\bat&t\b|\batt\b/i],
  ['Best Buy', /best ?buy/i],
  ['Amazon', /amazon/i],
  ['Walmart', /walmart/i],
  ['Target', /from target|at target|target\.com/i],
  ['Costco', /costco/i],
  ['Apple', /apple store|apple\.com|from apple|ordered (it )?(directly )?from apple/i],
  ['Samsung', /samsung\.com|from samsung|samsung store/i],
  ['Steam', /from (steam|valve)|steam store|valve (shipped|sent)/i],
  ['eBay', /\bebay\b/i],
]

export function findSellers(text: string): string[] {
  return SELLERS.filter(([, rx]) => rx.test(text)).map(([name]) => name)
}

/** Every product family the text mentions; the default applies when none is named. */
export function findProducts(text: string, fallback = ''): string[] {
  const found = PRODUCTS.filter(([, rx]) => rx.test(text)).map(([name]) => name)
  return found.length ? found : fallback ? [fallback] : []
}

/** "Missing", "Arrived intact", "Both mentioned" or blank, from the wording alone. */
export function findOutcome(text: string): string {
  const missing = THEFT_RE.test(text)
  const intact = INTACT_RE.test(text)
  if (missing && intact) return 'Both mentioned'
  if (missing) return 'Missing'
  return intact ? 'Arrived intact' : ''
}

/** Searches for subreddits about one product, where shipping words are required as well. */
export const PRODUCT_QUERIES: readonly string[] = [
  'empty box',
  'box was empty',
  'missing from box',
  'stolen in transit',
  'FedEx stolen',
  'UPS stolen',
]

/** Extra searches for subreddits that are not about Pixels, where a plain "stolen" would match everything. */
export const GENERAL_QUERIES: readonly string[] = [
  'pixel empty box',
  'pixel stolen',
  'pixel missing',
  'google store empty box',
  'google pixel',
]

const PIXEL_RE = /pixel|google store|google fi|\bp\d{1,2}\s?(pro|a|xl)\b/i

/** True when the text is about a Google device; used to filter general subreddits. */
export function mentionsPixel(title: string, body: string): boolean {
  return PIXEL_RE.test(`${title}\n${body}`)
}

export type RawPost = {
  id: string
  subreddit: string
  /** Product assumed when the text names none, e.g. "Steam Deck" for r/SteamDeck. */
  defaultProduct?: string
  title: string
  body: string
  author: string
  createdMs: number
  permalink: string
}

export type RawComment = {
  id: string
  author: string
  body: string
  createdMs: number
  permalink: string
}

export const COLUMNS = [
  'Reddit thread',
  'Reddit username',
  'Phone',
  'Purchased from',
  'Shipper',
  'Origin',
  'Destination',
  'Origin time',
  'Destination time',
  'Detailed routing',
  'Tracking number',
  'Notes',
  'Report type',
  'Subreddit',
  'Product',
  'Outcome',
  'Posted',
  'Thread title',
  'Dates mentioned',
  'Weights mentioned',
  'Text',
] as const

export type Row = Record<(typeof COLUMNS)[number], string>

function uniq(items: readonly string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of items) {
    const key = item.toLowerCase()
    if (!seen.has(key)) {
      seen.add(key)
      out.push(item)
    }
  }
  return out
}

function titleCase(s: string): string {
  return s.toLowerCase().replace(/(^|[\s.'-])([a-z])/g, (_m, sep: string, ch: string) => sep + ch.toUpperCase())
}

export function findPhones(text: string): string[] {
  const found: string[] = []
  for (const m of text.matchAll(PHONE_RE)) {
    if (m[1]) {
      let name = `Pixel ${m[1].toLowerCase()}`
      if (m[2]) {
        name += ` ${titleCase(m[2].replace(/\s+/g, ' ')).replace('Xl', 'XL')}`
      }
      found.push(name)
    } else if (m[3]) {
      const short = m[3].replace(/\s+/g, ' ').slice(1)
      found.push(`Pixel ${titleCase(short).replace('Xl', 'XL')}`)
    }
  }
  for (const m of text.matchAll(BARE_PIXEL_RE)) {
    found.push(`Pixel ${m[1]} ${titleCase((m[2] ?? '').replace(/\s+/g, ' ')).replace('Xl', 'XL')}`)
  }
  const all = uniq(found)
  // Drop "Pixel 11" when "Pixel 11 Pro" is also present.
  const specific = all.filter(f => !all.some(o => o !== f && o.startsWith(`${f} `)))
  return specific.length ? specific : all
}

/** Pixels plus other named devices (iPhone 17 Pro, Steam Deck OLED, Galaxy S26). */
export function findDevices(text: string): string[] {
  const others = [...text.matchAll(OTHER_DEVICE_RE)].map(m =>
    titleCase(m[0].replace(/\s+/g, ' '))
      .replace(/^Iphone/, 'iPhone')
      .replace(/^Ipad/, 'iPad')
      .replace(/^Macbook/, 'MacBook')
      .replace(/^Airpods/, 'AirPods')
      .replace(/Oled$/, 'OLED'),
  )
  return uniq([...findPhones(text), ...others])
}

export function findShippers(text: string): string[] {
  return SHIPPERS.filter(([, rx]) => rx.test(text)).map(([name]) => name)
}

export function findLocations(text: string): string[] {
  const locs: string[] = []
  for (const m of text.matchAll(LOCATION_RE)) {
    let words = (m[1] ?? '').split(' ')
    // "CEVA Logistics. Niles" is two sentences: keep only what follows the full stop.
    const stop = words.findLastIndex((w, i) => i < words.length - 1 && w.endsWith('.') && !CITY_ABBREVIATIONS.has(w))
    if (stop >= 0) words = words.slice(stop + 1)
    if (words[0] && NOT_A_CITY.has(titleCase(words[0]))) words = words.slice(1)
    if (!words.length) continue
    const place = `${titleCase(words.join(' '))}, ${m[2]}`
    if (NOT_A_PLACE.has(place.toLowerCase())) continue
    locs.push(place)
  }
  return uniq(locs)
}

/** With strict set, the post must also use shipping words; used where "stolen" usually means street theft. */
export function isTheftPost(title: string, body: string, strict = false): boolean {
  const text = `${title}\n${body}`
  if (!THEFT_RE.test(text) || !CONTEXT_RE.test(text)) return false
  return !strict || SHIPPING_RE.test(text)
}

/**
 * A comment worth keeping: someone reporting their own missing item, their own intact
 * delivery, or shipping details (a place plus a weight or a first-person statement).
 */
export function isReportComment(body: string): boolean {
  if (body.length <= 40) return false
  const firstPerson = FIRST_PERSON_RE.test(body)
  if (firstPerson && THEFT_RE.test(body)) return true
  if (firstPerson && INTACT_RE.test(body) && SHIPPING_RE.test(body)) return true
  const weight = WEIGHT_TEST_RE.test(body)
  if (weight && WEIGHT_CONTEXT_RE.test(body)) return true
  return findLocations(body).length > 0 && (firstPerson || weight)
}

function utc(ms: number): string {
  if (!ms) return ''
  return `${new Date(ms).toISOString().slice(0, 16).replace('T', ' ')} UTC`
}

function link(permalink: string): string {
  return permalink.startsWith('http') ? permalink : `https://www.reddit.com${permalink}`
}

export function makeRow(
  kind: 'post' | 'comment',
  subreddit: string,
  permalink: string,
  author: string,
  createdMs: number,
  title: string,
  text: string,
  defaultProduct = '',
): Row {
  const both = `${title}\n${text}`
  return {
    'Reddit thread': link(permalink),
    'Reddit username': author || '[deleted]',
    Phone: findDevices(both).join(', '),
    // A seller named in a thread title belongs to the poster, not to each commenter.
    'Purchased from': findSellers(kind === 'post' ? both : text).join(', '),
    Shipper: findShippers(both).join(', '),
    Origin: '',
    Destination: '',
    'Origin time': '',
    'Destination time': '',
    'Detailed routing': findLocations(text).join(' > '),
    'Tracking number': uniq([...text.matchAll(TRACKING_RE)].map(m => m[0])).join(', '),
    Notes: '',
    'Report type': kind,
    Subreddit: subreddit,
    Product: findProducts(both, defaultProduct).join(', '),
    // For a comment the thread title says nothing about what happened to the commenter.
    Outcome: findOutcome(kind === 'post' ? both : text),
    Posted: utc(createdMs),
    'Thread title': title,
    'Dates mentioned': uniq([...text.matchAll(DATE_RE)].map(m => m[0].trim())).join(', '),
    'Weights mentioned': uniq([...text.matchAll(WEIGHT_RE)].map(m => m[0].trim())).join(', '),
    Text: text.replace(/\s+/g, ' ').trim().slice(0, TEXT_LIMIT),
  }
}

/** One row for the post (with the author's own follow-up comments folded in) plus one per report in the comments. */
export function processPost(post: RawPost, comments: readonly RawComment[]): Row[] {
  const own = comments
    .filter(c => c.author === post.author && c.author !== '[deleted]')
    .map(c => c.body)
  const merged = own.length ? `${post.body}\n${own.join('\n')}` : post.body
  const op = makeRow(
    'post',
    post.subreddit,
    post.permalink,
    post.author,
    post.createdMs,
    post.title,
    merged,
    post.defaultProduct,
  )
  // Keep the author's own follow-up comments with the post text; they often hold the tracking details.
  const withFollowUps = own.length ? `${post.body} [Follow-up comments] ${own.join(' | ')}` : post.body
  op.Text = withFollowUps.replace(/\s+/g, ' ').trim().slice(0, TEXT_LIMIT)
  const rows = [op]
  for (const c of comments) {
    if (c.author === post.author || c.author === 'AutoModerator') continue
    if (isReportComment(c.body)) {
      rows.push(
        makeRow(
          'comment',
          post.subreddit,
          c.permalink,
          c.author,
          c.createdMs,
          post.title,
          c.body,
          post.defaultProduct,
        ),
      )
    }
  }
  return rows
}

function csvCell(raw: string | undefined): string {
  // Rows saved by an older version of the app can lack newer columns.
  // Every row must stay on one line: the wiki code block ends at the first unindented line.
  const value = (raw ?? '').replace(/\s+/g, ' ').trim()
  return /[",]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value
}

export function toCsvLines(rows: readonly Row[]): string[] {
  const lines = [COLUMNS.join(',')]
  for (const row of rows) lines.push(COLUMNS.map(col => csvCell(row[col])).join(','))
  return lines
}

/** Splits CSV lines into chunks under maxChars, repeating the header in each chunk. */
export function chunkCsv(lines: readonly string[], maxChars: number): string[][] {
  const header = lines[0] ?? ''
  const chunks: string[][] = []
  let current: string[] = [header]
  let size = header.length
  for (const line of lines.slice(1)) {
    if (current.length > 1 && size + line.length + 5 > maxChars) {
      chunks.push(current)
      current = [header]
      size = header.length
    }
    current.push(line)
    size += line.length + 5
  }
  chunks.push(current)
  return chunks
}
