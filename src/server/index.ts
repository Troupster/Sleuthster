import type {IncomingMessage, ServerResponse} from 'node:http'
import {context, createServer, getServerPort} from '@devvit/web/server'
import type {UiResponse} from '@devvit/web/shared'
import {describe, getState, isRunning, scheduleTick, startScan, tick, WIKI_PAGE} from './scan.ts'

const STALLED_MS = 90_000

async function menuStart(): Promise<UiResponse> {
  const home = context.subredditName
  if (!home) return {showToast: 'Run this from a subreddit.'}
  const state = await getState()
  if (isRunning(state) && Date.now() - (state?.lastTickMs ?? 0) < STALLED_MS) {
    return {showToast: `A scan is already running. ${describe(state)}`}
  }
  await startScan(home)
  return {showToast: {text: 'Scan started. Use "Sleuthster: status" to check progress.', appearance: 'success'}}
}

async function menuStatus(): Promise<UiResponse> {
  const state = await getState()
  if (state && isRunning(state) && Date.now() - state.lastTickMs > STALLED_MS) {
    await scheduleTick()
    return {showToast: `Scan had stalled; resumed. ${describe(state)}`}
  }
  if (state?.phase === 'done') {
    return {
      showToast: {text: describe(state), appearance: 'success'},
      navigateTo: `https://www.reddit.com/r/${state.homeSubreddit}/wiki/${WIKI_PAGE}`,
    }
  }
  return {showToast: describe(state)}
}

async function route(req: IncomingMessage): Promise<object> {
  switch (req.url) {
    case '/internal/menu/start-scan':
      return menuStart()
    case '/internal/menu/status':
      return menuStatus()
    case '/internal/scheduler/scan-tick':
      await tick()
      return {status: 'ok'}
    default:
      return {error: 'not found', status: 404}
  }
}

async function onReq(req: IncomingMessage, rsp: ServerResponse): Promise<void> {
  let status = 200
  let body: object
  try {
    // Drain the request body; none of the endpoints need it.
    req.resume()
    body = await route(req)
    if ('status' in body && typeof body.status === 'number') status = body.status
  } catch (err) {
    const msg = err instanceof Error ? (err.stack ?? err.message) : String(err)
    console.error(`server error; ${msg}`)
    status = 500
    body = {error: msg, status}
  }
  const json = JSON.stringify(body)
  rsp.writeHead(status, {
    'Content-Length': Buffer.byteLength(json),
    'Content-Type': 'application/json',
  })
  rsp.end(json)
}

const server = createServer(onReq)
server.on('error', err => console.error(`server error; ${err.stack}`))
server.listen(getServerPort())
