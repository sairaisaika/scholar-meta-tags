/**
 * 取本站的静态文件：三态结果，带时限。
 *
 * - `ok` 取到；`absent` 服务器明说没有这个文件（404）；`failed` 没取到（网络、服务器错误、超时）——**没取到不等于没有**，调用方不许把它当成空。
 * - 时限量的是「多久没有任何请求有进展」，不是单个请求从发出到回来的时间：页面一次发出几百个请求，浏览器排着队取，
 *   排在后面的不该因为前面的还在下就被判超时。任何一个请求的回应头到了、或正文读完了，都算有进展。
 * - 到时限：能中途取消（`AbortController`）就取消；不能就不再等它——迟到的回应不改结论，也不算进展。
 * - 已知的限制：正文正在下载不算进展（只在回应头到达、正文读完这两个时刻各记一次）。单个文件要在时限内下完，
 *   否则在很慢的网络上会被误判超时；而页面的「再取一次」是整份重取、不走缓存，同样的网速下会原样再失败。
 *   现在导出里最大的单个文件是一百多 KB，要慢到每秒几 KB 才碰得到；分片变大之前要改成流式读正文、每块记一次进展，
 *   或让重试只补缺的部分。这一条是按代码推出来的，没有在真实的慢网络上测过。
 *
 * 这个文件不碰页面的全局量，可以在测试里用假的 fetch 与假时钟直接跑。
 */
export type FetchOutcome =
  | { kind: 'ok'; text: string }
  | { kind: 'absent' }
  | { kind: 'failed'; why: 'timeout' | 'error' }

/** 多久没有任何进展就不再等（毫秒） */
export const FETCH_STALL_MS = 30_000

interface ResponseLike { status: number; ok: boolean; text(): Promise<string> }
interface AbortLike { signal: AbortSignal; abort(): void }

export interface FetcherOptions {
  fetch?: (url: string, init: { cache: 'no-store'; signal?: AbortSignal }) => Promise<ResponseLike>
  /** 传 `null` ＝ 当作浏览器不支持中途取消 */
  AbortController?: (new () => AbortLike) | null
  setTimeout?: (fn: () => void, ms: number) => unknown
  clearTimeout?: (id: never) => void
  now?: () => number
  stallMs?: number
}

export function createFetcher(options: FetcherOptions = {}): (url: string) => Promise<FetchOutcome> {
  const doFetch = options.fetch ?? ((url, init) => fetch(url, init))
  const Abort = options.AbortController !== undefined ? options.AbortController : typeof AbortController === 'function' ? AbortController : null
  const later = options.setTimeout ?? ((fn, ms) => setTimeout(fn, ms))
  const cancel = (options.clearTimeout ?? ((id: never) => clearTimeout(id as ReturnType<typeof setTimeout>))) as (id: unknown) => void
  const now = options.now ?? (() => Date.now())
  const stallMs = options.stallMs ?? FETCH_STALL_MS
  /** 这个取数器上一次有进展的时刻（各请求共用） */
  let lastProgress = Number.NEGATIVE_INFINITY

  return (url) => new Promise<FetchOutcome>((resolve) => {
    const started = now()
    let done = false
    let timer: unknown
    let controller: AbortLike | null = null
    try { controller = Abort ? new Abort() : null } catch { controller = null }
    const finish = (outcome: FetchOutcome) => {
      if (done) return
      done = true
      cancel(timer)
      resolve(outcome)
    }
    const watch = (ms: number) => {
      timer = later(() => {
        const idle = now() - Math.max(started, lastProgress)
        if (idle < stallMs) { watch(stallMs - idle); return }
        finish({ kind: 'failed', why: 'timeout' })
        try { controller?.abort() } catch { /* 取消不了也已经不等了 */ }
      }, ms)
    }
    watch(stallMs)
    let request: Promise<ResponseLike>
    try { request = doFetch(url, controller ? { cache: 'no-store', signal: controller.signal } : { cache: 'no-store' }) } catch { finish({ kind: 'failed', why: 'error' }); return }
    request.then(async (res) => {
      if (done) return
      lastProgress = now()
      if (res.status === 404) { finish({ kind: 'absent' }); return }
      if (!res.ok) { finish({ kind: 'failed', why: 'error' }); return }
      const text = await res.text()
      if (done) return
      lastProgress = now()
      finish({ kind: 'ok', text })
    }).catch(() => finish({ kind: 'failed', why: 'error' }))
  })
}

/** 页面共用的取数器（真的 fetch、真的时钟） */
export const fetchText = createFetcher()
