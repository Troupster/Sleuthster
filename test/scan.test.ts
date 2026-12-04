import {createDevvitTest} from '@devvit/test/server/vitest'
import {reddit} from '@devvit/web/server'
import {expect, vi} from 'vitest'
import {getState, startScan, tick} from '../src/server/scan.ts'

const test = createDevvitTest()

function listing<T>(items: T[]) {
  return {all: async () => items, get: async () => items, children: items}
}
function post(id: string, title: string, body: string, ageDays: number) {
  return {
    id: `t3_${id}`, title, body, authorName: `user_${id}`,
    createdAt: new Date(Date.now() - ageDays * 86_400_000),
    permalink: `/r/GooglePixel/comments/${id}/x/`,
  }
}
function comment(id: string, authorName: string, body: string, replies: unknown[] = []) {
  return {id: `t1_${id}`, authorName, body, createdAt: new Date(), permalink: `/c/${id}/`, replies: {children: replies}}
}

test('full scan writes CSV to the wiki', async ({mocks}) => {
  const a = post('a', 'FedEx delivered an empty box', 'My Pixel 11 Pro went via Memphis, TN to Denver, CO. Box was empty.\n11/22/26\n3:42 PM, 11/23/26\n1:06 PM', 2)
  const b = post('b', 'Pixel 11 camera is great', 'Love it', 1)
  const c = post('c', 'Pixel stolen in shipping', 'Old report, phone never arrived', 90)
  const d = post('d', 'Stolen Pixel 11', 'FedEx lost my phone, stolen at Hutchins, TX', 5)
  vi.spyOn(reddit, 'getNewPosts').mockReturnValue(listing([a, b, c]) as never)
  vi.spyOn(reddit, 'searchPosts').mockImplementation(((o: {query: string}) =>
    listing(o.query === 'stolen' ? [a, d] : [])) as never)
  vi.spyOn(reddit, 'getComments').mockImplementation(((o: {postId: string}) => {
    if (o.postId === 't3_d') throw new Error('boom')
    return listing([
      comment('1', 'vic', 'Same thing happened to me, my Pixel 11 box arrived empty from FedEx after Memphis, TN', [
        comment('2', 'vic2', 'Me too, I received an empty box and my phone was missing, FedEx Ontario, CA'),
      ]),
      comment('3', 'rando', 'that sucks'),
    ])
  }) as never)
  const pages = new Map<string, string>()
  vi.spyOn(reddit, 'updateWikiPage').mockImplementation((async (o: {page: string; content: string}) => {
    if (!pages.has(o.page)) throw new Error('PAGE_NOT_FOUND')
    pages.set(o.page, o.content)
  }) as never)
  vi.spyOn(reddit, 'createWikiPage').mockImplementation((async (o: {page: string; content: string}) => {
    pages.set(o.page, o.content)
  }) as never)

  await startScan('mytestsub')
  for (let i = 0; i < 20; i++) {
    const s = await getState()
    if (s?.phase === 'done' || s?.phase === 'error') break
    await tick()
  }
  const state = await getState()
  expect(state?.phase).toBe('done')
  expect(state?.postsFound).toBe(2)
  expect(state?.rowCount).toBe(4)
  const csv = pages.get('sleuthster/csv1') ?? ''
  expect(csv.split('\n').length).toBe(5)
  expect(csv.split('\n').every(line => line.startsWith('    '))).toBe(true)
  expect(csv).toContain('user_a')
  expect(csv).toContain('vic2')
  expect(csv).toContain('Comments could not be read')
  expect(pages.get('sleuthster')).toContain('4 reports')
  expect(mocks.scheduler).toBeDefined()
  console.log(csv)
})
