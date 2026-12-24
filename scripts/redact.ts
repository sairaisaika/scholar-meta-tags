/**
 * 抹名：`pnpm redact gh:<id>`——全部断言里该账号的 `by.id` 换成 `redacted:<sha256(id + salt)[:12]>`（同一人仍同一键，裁决不变），
 * `data/actors.jsonl` 删掉该账号的行，`data/gold/*.jsonl` 里该账号标的标准答案的 `by` 同样换掉，`data/REDACTIONS.md` 追加日期与条数（不记登录名）。盐从 `REDACT_SALT` 环境变量来。
 * 如实声明：公开 issue 与 git 历史里的登录名抹不掉——这一步只管 `data/`。
 */
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { EvidenceAnnotation } from 'scholar-meta'
import { REPO_ROOT, listFiles, paths, readJsonl, sha256, writeJsonl } from './lib/store.js'
import type { ActorRow } from './lib/store.js'
import { argValue, runMain, showHelp } from './lib/cli.js'

export const redactedId = (id: string, salt: string) => `redacted:${sha256(`${id}${salt}`).slice(0, 12)}`

export function redact(id: string, salt: string, root: string = REPO_ROOT, now: Date = new Date()): { replaced: number; files: string[]; actorRowsRemoved: number; to: string } {
  if (!/^gh:\d+$/.test(id)) throw new Error('只接受 gh:<数字 id>')
  if (!salt) throw new Error('需要 REDACT_SALT')
  const p = paths(root)
  const to = redactedId(id, salt)
  let replaced = 0
  const files: string[] = []
  for (const file of listFiles(p.assertions, (n) => n.endsWith('.jsonl'))) {
    const lines = readFileSync(file, 'utf8').split('\n')
    let changed = false
    const out = lines.map((line) => {
      if (!line.trim()) return line
      const a = JSON.parse(line) as EvidenceAnnotation
      if (a.by?.id !== id) return line
      replaced++
      changed = true
      return JSON.stringify({ ...a, by: { ...a.by, id: to } })
    })
    if (changed) { writeFileSync(file, out.join('\n'), 'utf8'); files.push(file) }
  }
  // 标准答案里的标注人同样换掉（同一个新 id）
  for (const file of listFiles(join(root, 'data', 'gold'), (n) => n.endsWith('.jsonl'))) {
    const lines = readFileSync(file, 'utf8').split('\n')
    let changed = false
    const out = lines.map((line) => {
      if (!line.trim()) return line
      const g = JSON.parse(line) as { by?: unknown }
      if (g.by !== id) return line
      changed = true
      return JSON.stringify({ ...g, by: to })
    })
    if (changed) { writeFileSync(file, out.join('\n'), 'utf8'); files.push(file) }
  }
  const actors = readJsonl<ActorRow>(p.actors).rows.map((r) => r.value)
  const kept = actors.filter((a) => a.id !== id)
  const actorRowsRemoved = actors.length - kept.length
  if (actorRowsRemoved > 0) writeJsonl(p.actors, kept)
  appendFileSync(p.redactions, `- ${now.toISOString().slice(0, 10)}：${replaced} 条断言、${actorRowsRemoved} 行登录名快照\n`, 'utf8')
  return { replaced, files, actorRowsRemoved, to }
}

const USAGE = `用法：pnpm redact gh:<数字 id> [--root <目录>]      （要先设环境变量 REDACT_SALT，如 REDACT_SALT=<盐> pnpm redact gh:123）
  抹名：账本里这个账号换成加盐哈希的代号（同一个人仍是同一个代号，裁决不变），删掉它的登录名快照，
  标准答案里它标的行同样换掉，并在 data/REDACTIONS.md 记一行日期与条数（不记登录名）。
  公开 issue 与 git 历史里的登录名抹不掉。
  读的环境变量：REDACT_SALT（必须有，不进仓；同一个盐才能让同一个人得到同一个代号）
  --help  只打印这段用法，什么都不做`

export async function main(argv: string[] = process.argv.slice(2), env: NodeJS.ProcessEnv = process.env): Promise<number> {
  if (showHelp(argv, USAGE)) return 0
  const id = argv.find((a) => a.startsWith('gh:'))
  if (!id || !/^gh:\d+$/.test(id)) { console.error(`账号要写成 gh:<数字 id>。\n${USAGE}`); return 2 }
  if (!env.REDACT_SALT) { console.error(`没有设环境变量 REDACT_SALT（抹名用的盐），什么都没改。\n${USAGE}`); return 2 }
  const root = argValue(argv, '--root') ? resolve(argValue(argv, '--root')!) : REPO_ROOT
  const r = redact(id, env.REDACT_SALT ?? '', root)
  console.log(`已抹名：${r.replaced} 条断言 → ${r.to}；actors 删 ${r.actorRowsRemoved} 行；改了 ${r.files.length} 个文件。公开 issue 与 git 历史里的登录名抹不掉。`)
  return 0
}

runMain(import.meta.url, main)
