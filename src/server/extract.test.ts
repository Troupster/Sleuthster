import assert from 'node:assert/strict'
import {test} from 'node:test'
import {
  chunkCsv,
  findDevices,
  findOutcome,
  findPhones,
  findProducts,
  findSellers,
  isReportComment,
  isTheftPost,
  mentionsPixel,
  processPost,
  toCsvLines,
} from './extract.ts'

const post = {
  id: 't3_x',
  subreddit: 'GooglePixel',
  title: 'Missing Pixel 11 Pro in FedEx shipment',
  body: 'Ordered from Google Store Nov 20. Shipped from Fort Worth, TX on 11/21, went through MEMPHIS, TN then Denver, CO. Delivered Nov 25 at 2:14 pm, box was empty. Tracking 123456789012',
  author: 'opuser',
  createdMs: 1795900000000,
  permalink: '/r/GooglePixel/comments/x/t/',
}
const comments = [
  {id: 't1_1', author: 'victim2', createdMs: 1795900500000, permalink: '/r/GooglePixel/comments/x/t/c1/',
   body: 'Same thing happened to me, my P11 Pro XL box arrived empty via FedEx, it sat in Memphis, TN for two days before Salt Lake City, UT.'},
  {id: 't1_2', author: 'rando', createdMs: 1795900600000, permalink: '/c2', body: 'FedEx is the worst lol'},
  {id: 't1_3', author: 'opuser', createdMs: 1795900700000, permalink: '/c3', body: 'Update: last scan was Henderson, CO'},
]

test('matches theft posts', () => {
  assert.equal(isTheftPost(post.title, post.body), true)
  assert.equal(isTheftPost('Pixel 11 camera review', 'Great phone'), false)
})

test('extracts post and victim comment rows', () => {
  const rows = processPost(post, comments)
  assert.equal(rows.length, 2)
  assert.equal(rows[0]?.Phone, 'Pixel 11 Pro')
  assert.equal(rows[0]?.Shipper, 'FedEx')
  assert.equal(rows[0]?.['Detailed routing'], 'Fort Worth, TX > Memphis, TN > Denver, CO > Henderson, CO')
  assert.equal(rows[0]?.['Tracking number'], '123456789012')
  assert.equal(rows[0]?.['Reddit thread'], 'https://www.reddit.com/r/GooglePixel/comments/x/t/')
  assert.equal(rows[1]?.['Reddit username'], 'victim2')
  assert.equal(rows[1]?.Phone, 'Pixel 11 Pro XL')
  assert.equal(rows[1]?.['Detailed routing'], 'Memphis, TN > Salt Lake City, UT')
})

test('weights and non-places', () => {
  const rows = processPost(
    {...post, body: 'Label says 2 lb but it weighs 10.4 oz. Stolen phone. Case ID 123, picked up Niles, IL'},
    [],
  )
  assert.equal(rows[0]?.['Weights mentioned'], '2 lb, 10.4 oz')
  assert.equal(rows[0]?.['Detailed routing'], 'Niles, IL')
})

test('general subreddit filter and follow-ups', () => {
  assert.equal(mentionsPixel('FedEx stole my package', 'It was a laptop'), false)
  assert.equal(mentionsPixel('FedEx stole my package', 'My P11 Pro from the Google Store'), true)
  const rows = processPost(post, comments)
  assert.equal(rows[0]?.Subreddit, 'GooglePixel')
  assert.match(rows[0]?.Text ?? '', /\[Follow-up comments\] Update: last scan was Henderson, CO/)
})

test('comments from a data-collection thread are kept', () => {
  // Structured reply with no theft wording at all.
  assert.equal(
    isReportComment('Ship-from: Niles, IL. Route Niles, IL > Chicago, IL > Syracuse, NY. Label 2 lb, box weighed 11 oz.'),
    true,
  )
  // Link text with "stole" followed by an underscore.
  assert.equal(isReportComment('Add me to your list, mine too: reddit.com/r/GoogleFi/comments/x/fedex_stole_my_phone/'), true)
  // Someone whose phone arrived.
  assert.equal(isReportComment('Mine shipped from Niles through FedEx and I received it without incident on the 21st.'), true)
  assert.equal(isReportComment('Kitchen scale is what I use for cooking, they are cheap.'), false)
})

test('outcome, products and devices', () => {
  assert.equal(findOutcome('My box was NOT empty, shipped via UPS'), 'Arrived intact')
  assert.equal(findOutcome('Opened the box: no phone, only the trade-in kit'), 'Missing')
  assert.equal(findOutcome('Empty box first; the replacement did arrive intact'), 'Both mentioned')
  assert.deepEqual(findProducts('My Steam Deck OLED box was empty'), ['Steam Deck'])
  assert.deepEqual(findProducts('box was empty', 'Apple'), ['Apple'])
  assert.deepEqual(findDevices('iphone 17 pro max and a steam deck oled'), ['iPhone 17 Pro Max', 'Steam Deck OLED'])
  assert.equal(isTheftPost('My iPhone was stolen', 'Someone grabbed my phone on the train', true), false)
  assert.equal(isTheftPost('Empty box', 'FedEx delivered my iPhone box with nothing inside, stolen in transit', true), true)
})

test('where it was bought', () => {
  assert.deepEqual(findSellers('Pixel 11 Pro, Google Store, FedEx Ground'), ['Google Store'])
  assert.deepEqual(findSellers('Ordered through Google Fi, support denied it'), ['Google Fi'])
  assert.deepEqual(findSellers('I got my 11 Pro XL from Verizon on an upgrade deal'), ['Verizon'])
  assert.deepEqual(findSellers('FedEx delivered an empty box'), [])
  const rows = processPost(post, comments)
  assert.equal(rows[0]?.['Purchased from'], 'Google Store')
  assert.equal(rows[1]?.['Purchased from'], '')
})

test('order numbers are not tracking numbers', () => {
  const rows = processPost({...post, body: 'Stolen phone. Order #: OCFS-SR-100843369262, tracking 123456789012'}, [])
  assert.equal(rows[0]?.['Tracking number'], '123456789012')
})

test('phone names', () => {
  assert.deepEqual(findPhones('my pixel 10a and Pixel 11 Pro Fold'), ['Pixel 10a', 'Pixel 11 Pro Fold'])
})

test('rows from an older version still export', () => {
  const [row] = processPost(post, [])
  const old = {...row} as Record<string, string>
  delete old.Subreddit
  const lines = toCsvLines([old as never])
  assert.equal(lines.length, 2)
})

test('csv quoting and chunking', () => {
  const lines = toCsvLines(processPost(post, comments))
  assert.equal(lines.length, 3)
  assert.match(lines[1] ?? '', /"Fort Worth, TX > Memphis, TN/)
  const chunks = chunkCsv(lines, 10)
  assert.equal(chunks.length, 2)
  assert.equal(chunks[1]?.[0], lines[0])
})
