/**
 * 结构闸（退出码非零即失败，打印清单）：
 *   · 词表：概念 id 唯一、`broader` 无环且深度 ≤ 3、被引概念存在、`deprecated` 必带 `replaced_by`、`facets.design.values` 与引擎 `EVIDENCE_STUDY_DESIGNS` 完全相同；
 *   · JSONL 每行可解析且是对象；断言的 `by.id` 形如 `gh:\d+`、`redacted:<12 hex>` 或模型 id；同一个断言编号在账本里只出现一次；
 *     作品键（断言、标准答案、模型参考标注、名片）是引擎归一后的写法：`doi:<小写 DOI>`、`openalex:W<数字>`、`pmid:<数字>`；
 *     `data/actors.jsonl` 每行的账号是 `gh:<数字>`、带登录名；
 *   · 不存邮箱（正则 `[\w.+-]+@[\w-]+\.[\w.]+` 扫 data/ vocab/ config/ imports/ 与导出）；文件 < 50 MB；名片 `abstract === null`；
 *   · `--export <dir>`：用引擎 `readCommunityExport` 读回并要求 issues 为空，另核对每个分片的 sha256 与字节数；
 *     模型建议旁路文件（`suggestions.json` 与各片）的哈希、条数，并与账本里的模型标签断言对账。
 *   · 受控词表 `vocab/tags.json`：键已归一、显示名归一后等于键、同一个写法不指向两个标签。
 *   · 模型参考标注 `data/model-reference/*.jsonl`：`by` 必须是 `model:<id>`、标签必须在受控词表里（人标的进 `data/gold/`，那里的 `by` 必须是 `gh:<数字>`——两边互不混入）。
 *   · 标准答案 `data/gold/*.jsonl`：作品键、标签数组（每个都能归一）、可选的研究设计（引擎词表内）、`by` 是账号 id；
 *     体积对照 `config/smt.config.json` 的 `export.budget`：过了警告线只提醒，总量过了上限才失败（`lib/check-size.ts`）。
 *   · `--append-only <git 引用>`：只追加闸——那个提交里的每个断言文件，现在的内容必须以它为字节前缀、文件不能消失。
 *     唯一例外是抹名：同一范围内 `data/REDACTIONS.md` 有新增内容时，允许某行只把 `by.id` 从 `gh:<数字>` 换成 `redacted:<12 hex>`；
 *     换掉的旧行数不能超过新增记录里写的条数（每行「N 条断言」，加起来），记录读不出条数也判失败。
 *     引用解析不了：全 0（新分支）⇒ 如实说没比；否则判失败（基准不在历史里，多半是被强推过）。
 * 这个文件只是命令入口：取参数、依次跑数据文件、导出读回、只追加三道闸，打印问题清单（只印位置与文字）。规则不在这里——
 *   四道闸各一个文件：`lib/check-vocab.ts`（词表）、`lib/check-data.ts`（数据文件，规则登记在表里，词表那道也从这里跑）、
 *   `lib/check-export.ts`（导出读回）、`lib/check-append-only.ts`（只追加）；问题的形状与规则编号在 `lib/check-rules.ts`。
 * 用法：`pnpm check [--export export/v1] [--append-only <ref>] [--root <dir>]`（`--help` 打印用法；`--append-only` 不带值是用法错误，退出码 2）
 */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { REPO_ROOT, loadConfig } from './lib/store.js'
import { argValue, argValueStrict, runMain, showHelp } from './lib/cli.js'
import { checkRepo } from './lib/check-data.js'
import { checkExport } from './lib/check-export.js'
import { checkAppendOnly } from './lib/check-append-only.js'
import { checkExportSize, inMb } from './lib/check-size.js'
import type { Problem } from './lib/check-rules.js'

const USAGE = `用法：pnpm check [--append-only <git 引用>] [--export <导出目录>] [--root <目录>]
  结构闸：词表、账本、名片、标准答案、贡献包目录里有没有不成形的行、邮箱、过大的文件。只读。有问题退出码 1。
  --append-only <git 引用>  再查只追加：那个提交里的每个断言文件，现在必须原样还在开头（唯一例外是 data/REDACTIONS.md 里记着的抹名）。
                            不带这个参数就不查只追加——提交前写 pnpm check --append-only origin/main
  --export <导出目录>       再查一份导出：清单与分片的字节数、校验码、行数对得上，用引擎读回零问题，旁路文件与账本对得上。
                            体积过了警告线只提醒，总量过了上限才算问题（各条线在 config/smt.config.json 的 export.budget）。
                            清单里的规则参数与统计数有没有被改，这里不查——那要 pnpm replay --against <导出目录>
  贡献包的内容这里不验（只扫邮箱与大小）——验包用 pnpm bulk --dry-run
  --help  只打印这段用法，什么都不做`

/** 导出的体积对照预算：过了警告线就列出各部分多大（不拦发布），过了上限回问题。清单读不出来时不量——那由导出读回那道闸报 */
function exportSize(root: string, dir: string): Problem[] {
  const { budget } = loadConfig(root).export
  let works: unknown
  try { works = (JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as { counts?: { works?: unknown } } | null)?.counts?.works } catch { return [] }
  if (!budget) return []
  const { warnings, problems, parts } = checkExportSize(dir, typeof works === 'number' ? works : 0, budget)
  for (const w of warnings) console.log(process.env.GITHUB_ACTIONS ? `::warning title=导出体积::${w}` : `⚠️ 导出体积：${w}`)
  if (warnings.length + problems.length > 0) console.log(`  各部分：${parts.map((p) => `${p.name} ${inMb(p.bytes)}`).join(' · ')}`)
  return problems
}

export async function main(argv: string[] = process.argv.slice(2)): Promise<number> {
  if (showHelp(argv, USAGE)) return 0
  const root = argValue(argv, '--root') ? resolve(argValue(argv, '--root')!) : REPO_ROOT
  const problems = checkRepo(root)
  const exportDir = argValue(argv, '--export')
  if (exportDir) problems.push(...checkExport(resolve(root, exportDir), root), ...exportSize(root, resolve(root, exportDir)))
  const base = argValueStrict(argv, '--append-only')
  if (base === null) { console.error(`--append-only 后面要写基准（一个 git 引用，比如 origin/main）；没给基准，这次什么都没查。\n${USAGE}`); return 2 }
  let appendNote = ''
  if (base !== undefined) {
    const r = checkAppendOnly(root, base)
    problems.push(...r.problems)
    appendNote = r.compared ? `；只追加：与 ${base.slice(0, 12)} 比过 ${r.files} 个断言文件` : r.problems.length === 0 ? '；只追加：没有基准可比（这次没比，不是通过）' : ''
  }
  if (problems.length > 0) {
    console.error(`❌ ${problems.length} 个问题：`)
    for (const p of problems) console.error(`  - ${p.where}: ${p.what}`)
    return 1
  }
  console.log(`✅ 结构闸通过${exportDir ? `（含导出 ${exportDir} 读回零问题）` : ''}${appendNote}`)
  return 0
}

runMain(import.meta.url, main)
