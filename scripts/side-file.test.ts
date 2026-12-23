// 旁路文件的取法：没有 ≠ 没取到、没取成的不留缓存、同键只取一次。用假的取文件函数，不连网、不起浏览器。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import type { FetchOutcome } from '../site/src/fetching.js'
import { cachedSideFile, shardOf, sideUrl } from '../site/src/side-file.js'

type State = { status: 'ok'; rows: string[] }
const EMPTY: State = { status: 'ok', rows: [] }
const parse = (text: string): State => ({ status: 'ok', rows: text.split('\n').filter(Boolean) })
/** 按顺序回给定的结果，并记下被问了哪些地址 */
function scripted(...outcomes: FetchOutcome[]) {
  const urls: string[] = []
  return { urls, fetchText: async (url: string): Promise<FetchOutcome> => { urls.push(url); return outcomes[urls.length - 1] ?? { kind: 'failed', why: 'error' } } }
}

test('旁路文件：服务器明说没有（404）⇒ 调用方给的空，并且记住', async () => {
  const f = scripted({ kind: 'absent' })
  const env = { fetchText: f.fetchText, localFile: false }
  assert.equal(await cachedSideFile('t:absent', () => 'x/a.jsonl', parse, EMPTY, env), EMPTY)
  assert.equal(await cachedSideFile('t:absent', () => 'x/a.jsonl', parse, EMPTY, env), EMPTY)
  assert.deepEqual(f.urls, ['x/a.jsonl'])
})

// @spec SMT-SITE-009
test('旁路文件：服务器出错（500）⇒ failed，不当成空；这次失败不留在缓存里，再取一次取成了就用取到的', async () => {
  const f = scripted({ kind: 'failed', why: 'error' }, { kind: 'ok', text: 'a\nb\n' })
  const env = { fetchText: f.fetchText, localFile: false }
  assert.deepEqual(await cachedSideFile('t:retry', () => 'x/b.jsonl', parse, EMPTY, env), { status: 'failed' })
  await Promise.resolve()
  assert.deepEqual(await cachedSideFile('t:retry', () => 'x/b.jsonl', parse, EMPTY, env), { status: 'ok', rows: ['a', 'b'] })
  // 取成之后不再取
  assert.deepEqual(await cachedSideFile('t:retry', () => 'x/b.jsonl', parse, EMPTY, env), { status: 'ok', rows: ['a', 'b'] })
  assert.equal(f.urls.length, 2)
})

test('旁路文件：同一个键同时来问，只取一次；不同的键各取各的', async () => {
  let release: (o: FetchOutcome) => void = () => {}
  const urls: string[] = []
  const env = { localFile: false, fetchText: (url: string) => { urls.push(url); return new Promise<FetchOutcome>((r) => { release = r }) } }
  const a = cachedSideFile('t:once', () => 'x/c.jsonl', parse, EMPTY, env)
  const b = cachedSideFile('t:once', () => 'x/c.jsonl', parse, EMPTY, env)
  assert.equal(a, b)
  await Promise.resolve()
  release({ kind: 'ok', text: 'z' })
  assert.deepEqual(await b, { status: 'ok', rows: ['z'] })
  assert.deepEqual(urls, ['x/c.jsonl'])
  const other = scripted({ kind: 'absent' })
  await cachedSideFile('t:once-other', () => 'x/d.jsonl', parse, EMPTY, { fetchText: other.fetchText, localFile: false })
  assert.deepEqual(other.urls, ['x/d.jsonl'])
})

// @spec SMT-SITE-009
test('旁路文件：正文认不得（解析回 failed 或抛错）、地址算不出来，都是 failed，也都不留缓存', async () => {
  const ok = (): Promise<FetchOutcome> => Promise.resolve({ kind: 'ok', text: '{' })
  const env = { fetchText: ok, localFile: false }
  assert.deepEqual(await cachedSideFile<State>('t:bad', () => 'x', () => ({ status: 'failed' }), EMPTY, env), { status: 'failed' })
  await Promise.resolve()
  assert.deepEqual(await cachedSideFile<State>('t:bad', () => 'x', (t) => { JSON.parse(t); return EMPTY }, EMPTY, env), { status: 'failed' })
  await Promise.resolve()
  assert.deepEqual(await cachedSideFile('t:bad', async () => { throw new Error('算不了') }, parse, EMPTY, env), { status: 'failed' })
  await Promise.resolve()
  assert.deepEqual(await cachedSideFile('t:bad', () => 'x', parse, EMPTY, env), { status: 'ok', rows: ['{'] })
})

test('旁路文件：从本地文件打开的页面不取，当空', async () => {
  const f = scripted({ kind: 'ok', text: 'a' })
  assert.equal(await cachedSideFile('t:local', () => 'x', parse, EMPTY, { fetchText: f.fetchText, localFile: true }), EMPTY)
  assert.deepEqual(f.urls, [])
})

test('旁路文件：分片 ＝ sha256(作品键) 的前两位十六进制；地址不受目录末尾斜杠影响', async () => {
  for (const id of ['openalex:W2741809807', 'doi:10.1000/x', '中文键']) {
    assert.equal(await shardOf(id), createHash('sha256').update(id).digest('hex').slice(0, 2))
  }
  assert.equal(sideUrl('export/v1//', 'neighbors/0a.jsonl'), 'export/v1/neighbors/0a.jsonl')
  assert.equal(sideUrl('export/v1', 'candidates.json'), 'export/v1/candidates.json')
})
