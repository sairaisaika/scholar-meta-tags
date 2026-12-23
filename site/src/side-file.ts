/**
 * 旁路文件（模型建议、同议题邻居、候选数字）共用的取法。规矩只写在这一处：
 *
 * - 没有这个文件（404）⇒ 调用方给的「空」；没取成（网络、服务器错误、超时、内容认不得）⇒ `failed`——**没取到不等于没有**。
 * - 同一个键只取一次，同时来问的共用同一次请求；没取成的不留在缓存里，下次再问就再取。
 * - 页面是从本地文件直接打开的（`file:`）⇒ 不取，当空。
 *
 * 这个文件要读页面的全局量（`location`、`crypto`），所以不放进 fetching.ts（那个文件约定不碰全局量）。
 */
import { fetchText, type FetchOutcome } from './fetching.js'

export type SideFailed = { status: 'failed' }

/** 测试用：换掉取文件的函数与「是不是从本地文件打开的」 */
export interface SideFileEnv { fetchText?: (url: string) => Promise<FetchOutcome>; localFile?: boolean }

const cache = new Map<string, Promise<unknown>>()

/** 作品键所在的分片：sha256(作品键) 的前两位十六进制，与作品分片同一种分法。浏览器算不了 sha256 就抛错（调用方那里算没取成） */
export async function shardOf(workId: string): Promise<string> {
  if (typeof crypto === 'undefined' || !crypto.subtle) throw new Error('这个浏览器算不了 sha256')
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(workId)))
  return (digest[0] ?? 0).toString(16).padStart(2, '0')
}

/**
 * @param key 缓存键，调用方自己带上前缀，免得几种旁路文件撞键
 * @param url 要取的地址；可以是要等的（分片路径要先算 sha256），算不出来算没取成
 * @param parse 取到的正文 → 结果；正文认不得时可以回 `failed`，抛错也算 `failed`
 * @param empty 没有这个文件时的结果
 */
export function cachedSideFile<S extends { status: 'ok' }>(
  key: string, url: () => string | Promise<string>, parse: (text: string) => S | SideFailed, empty: S, env: SideFileEnv = {},
): Promise<S | SideFailed> {
  const hit = cache.get(key) as Promise<S | SideFailed> | undefined
  if (hit) return hit
  const run = (async (): Promise<S | SideFailed> => {
    if (env.localFile ?? (typeof location !== 'undefined' && location.protocol === 'file:')) return empty
    const file = await (env.fetchText ?? fetchText)(await url())
    if (file.kind === 'absent') return empty
    if (file.kind === 'failed') return { status: 'failed' }
    return parse(file.text)
  })().catch((): SideFailed => ({ status: 'failed' }))
  cache.set(key, run)
  void run.then((r) => { if (r.status === 'failed' && cache.get(key) === run) cache.delete(key) })
  return run
}

/** 导出目录下的一个文件的地址（目录末尾多写的斜杠不算） */
export const sideUrl = (base: string, path: string): string => `${base.replace(/\/+$/, '')}/${path}`
