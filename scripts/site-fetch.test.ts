// 标注页的取数：有时限、三态（取到 / 没有这个文件 / 没取到）。用假的 fetch 与假时钟，不连网、不起浏览器。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createFetcher, type FetchOutcome } from '../site/src/fetching.js'

/** 假时钟：只管 setTimeout / clearTimeout / now，按到期先后触发 */
function fakeClock() {
  let now = 0
  let seq = 0
  const timers = new Map<number, { at: number; fn: () => void }>()
  return {
    now: () => now,
    setTimeout: (fn: () => void, ms: number) => { seq += 1; timers.set(seq, { at: now + ms, fn }); return seq },
    clearTimeout: (id: unknown) => { timers.delete(id as number) },
    pending: () => timers.size,
    async advance(ms: number) {
      const end = now + ms
      await flush()
      for (;;) {
        const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0]
        if (!due) break
        timers.delete(due[0])
        now = due[1].at
        due[1].fn()
        await flush()
      }
      now = end
      await flush()
    },
  }
}
const flush = async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve() }
const response = (status: number, text = '') => ({ status, ok: status >= 200 && status < 300, text: async () => text })
/** 手里攥着的请求：测试决定它什么时候回、回什么 */
function deferredFetch() {
  const calls: Array<{ url: string; signal: AbortSignal | undefined; resolve: (r: ReturnType<typeof response>) => void; reject: (e: unknown) => void }> = []
  const fetch = (url: string, init?: { signal?: AbortSignal }) => new Promise<ReturnType<typeof response>>((resolve, reject) => {
    calls.push({ url, signal: init?.signal, resolve, reject })
    init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
  })
  return { fetch, calls }
}
const settled = (p: Promise<FetchOutcome>) => { let v: FetchOutcome | 'waiting' = 'waiting'; void p.then((x) => { v = x }); return () => v }

test('取到、没有这个文件（404）、服务器错误、网络错误：四种结果分得开', async () => {
  const clock = fakeClock()
  const answers: Record<string, () => Promise<ReturnType<typeof response>>> = {
    '/ok': async () => response(200, 'body'),
    '/absent': async () => response(404),
    '/boom': async () => response(500, 'boom'),
    '/down': async () => { throw new TypeError('network') },
  }
  const fetchText = createFetcher({ ...clock, fetch: (url) => answers[url]!(), stallMs: 1000 })
  assert.deepEqual(await fetchText('/ok'), { kind: 'ok', text: 'body' })
  assert.deepEqual(await fetchText('/absent'), { kind: 'absent' })
  assert.deepEqual(await fetchText('/boom'), { kind: 'failed', why: 'error' })
  assert.deepEqual(await fetchText('/down'), { kind: 'failed', why: 'error' })
  assert.equal(clock.pending(), 0, '回来之后不留计时器')
})

// @spec SMT-SITE-014
test('请求一直不回：过了时限算「没取到（超时）」，并中途取消这个请求', async () => {
  const clock = fakeClock()
  const net = deferredFetch()
  const fetchText = createFetcher({ ...clock, fetch: net.fetch, stallMs: 1000 })
  const state = settled(fetchText('/hung'))
  await clock.advance(999)
  assert.equal(state(), 'waiting', '时限之内继续等')
  await clock.advance(1)
  assert.deepEqual(state(), { kind: 'failed', why: 'timeout' })
  assert.equal(net.calls[0]!.signal?.aborted, true, '挂住的请求被取消')
})

// @spec SMT-SITE-014
test('浏览器不支持中途取消时：同样到时限就不再等；迟到的回应不改结论', async () => {
  const clock = fakeClock()
  const net = deferredFetch()
  const fetchText = createFetcher({ ...clock, fetch: net.fetch, stallMs: 1000, AbortController: null })
  const state = settled(fetchText('/hung'))
  await clock.advance(1000)
  assert.deepEqual(state(), { kind: 'failed', why: 'timeout' })
  assert.equal(net.calls[0]!.signal, undefined, '没有取消信号可传')
  net.calls[0]!.resolve(response(200, 'late'))
  await flush()
  assert.deepEqual(state(), { kind: 'failed', why: 'timeout' })
})

test('时限量的是「多久没有任何请求有进展」：排在后面的请求不因为前面的还在下而被判超时', async () => {
  const clock = fakeClock()
  const net = deferredFetch()
  const fetchText = createFetcher({ ...clock, fetch: net.fetch, stallMs: 1000 })
  const a = settled(fetchText('/a'))
  const b = settled(fetchText('/b'))
  const c = settled(fetchText('/c'))
  await clock.advance(800)
  net.calls[0]!.resolve(response(200, 'A'))
  await clock.advance(800)
  // 距 /a 回来才 800 毫秒：/b、/c 虽然已经等了 1600 毫秒，仍然在等
  assert.deepEqual(a(), { kind: 'ok', text: 'A' })
  assert.equal(b(), 'waiting')
  net.calls[1]!.resolve(response(200, 'B'))
  await clock.advance(999)
  assert.equal(c(), 'waiting')
  // 此后再没有任何进展：满一个时限，/c 判超时
  await clock.advance(1)
  assert.deepEqual(b(), { kind: 'ok', text: 'B' })
  assert.deepEqual(c(), { kind: 'failed', why: 'timeout' })
})

test('回应头到了、正文一直读不完：同样判超时', async () => {
  const clock = fakeClock()
  const fetchText = createFetcher({ ...clock, fetch: async () => ({ status: 200, ok: true, text: () => new Promise<string>(() => { /* 永远读不完 */ }) }), stallMs: 1000 })
  const state = settled(fetchText('/slow-body'))
  await clock.advance(999)
  assert.equal(state(), 'waiting')
  await clock.advance(1)
  assert.deepEqual(state(), { kind: 'failed', why: 'timeout' })
})
