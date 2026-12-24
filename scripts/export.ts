/**
 * 导出：读全部断言与名片 → `buildExport` → 写 `export/v1/*`（含旁路文件 `ledger.json`、`quality.json`、`suggestions.json` 与 `suggestions/`）
 * → 用引擎 `readCommunityExport` 读回自检（issues 非空即失败）。
 * 用法：`pnpm export [--out export/v1] [--maintainers a,b] [--root <dir>]`
 * 维护者登录名：`--maintainers`，否则环境变量 `SMT_MAINTAINERS`（逗号分隔），否则 `config/roles.json` 里 maintainer 的登录名（经 actors.jsonl 反查）。
 * 派生导出不提交回 main（export/ 已 gitignore）。
 */
import { resolve } from 'node:path'
import { runExport } from './lib/export-run.js'
import { argValue, runMain, showHelp } from './lib/cli.js'

const USAGE = `用法：pnpm export [--out export/v1] [--maintainers a,b] [--root <目录>]
  从账本与名片重算公开文件，写到 --out（缺省 export/v1，整个目录换成新的），再用引擎读回自检；有问题退出码 1。
  --maintainers  维护者的登录名，逗号分隔；不给就读环境变量 SMT_MAINTAINERS，再不然按 config/roles.json 反查
  读的环境变量：SMT_MAINTAINERS（可选）、GITHUB_REPOSITORY（可选，写进清单的仓库地址）
  --help  只打印这段用法，什么都不做`

export async function main(argv: string[] = process.argv.slice(2)): Promise<number> {
  if (showHelp(argv, USAGE)) return 0
  const maint = argValue(argv, '--maintainers')
  const { files, outDir, issues } = runExport({
    ...(argValue(argv, '--root') ? { root: resolve(argValue(argv, '--root')!) } : {}),
    ...(argValue(argv, '--out') ? { out: argValue(argv, '--out')! } : {}),
    ...(maint ? { maintainers: maint.split(',').map((s) => s.trim()).filter(Boolean) } : {}),
  })
  const c = files.manifest.counts
  console.log(`导出到 ${outDir}：${c.works} 篇作品 · ${c.assertions} 条断言 · ${c.contributors} 位贡献者 · accepted ${c.accepted} · pending ${c.pending} · disputed ${c.disputed} · ${c.frames} 个 frame · ${files.manifest.shards.length} 个分片`)
  if (issues.length > 0) {
    console.error(`读回自检有 ${issues.length} 个问题：`)
    for (const i of issues) console.error(`  - ${i.code} @ ${i.path}`)
    return 1
  }
  console.log('读回自检：零问题')
  return 0
}

runMain(import.meta.url, main)
