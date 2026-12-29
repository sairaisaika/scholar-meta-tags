/**
 * 导出的体积预算：平均每篇、单个文件、总量超过警告线只提醒，照常发布（新数据到来时体积自然会涨，不该让页面停更）；
 * 总量超过上限才算问题，拦下发布。各条线在 `config/smt.config.json` 的 `export.budget`。改代码造成的变胖另由固定夹具的测试拦。
 */
import { existsSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { listFiles } from './store.js'
import type { SmtConfig } from './store.js'
import type { Problem } from './check-rules.js'

export type ExportBudget = NonNullable<SmtConfig['export']['budget']>
export interface SizeReport { warnings: string[]; problems: Problem[]; parts: Array<{ name: string; bytes: number }> }

const KB = 1024
const MB = 1024 * KB
export const inMb = (bytes: number): string => `${(bytes / MB).toFixed(1)} MB`

/** 量一份导出。`works` ＝ 清单里的作品数；`parts` 按体积从大到小，一项是导出目录下的一个文件或一个子目录 */
export function checkExportSize(dir: string, works: number, budget: ExportBudget, sizeOf: (file: string) => number = (f) => statSync(f).size): SizeReport {
  const out: SizeReport = { warnings: [], problems: [], parts: [] }
  if (!existsSync(dir)) return out
  const files = listFiles(dir).map((f) => ({ name: relative(dir, f).split('\\').join('/'), bytes: sizeOf(f) }))
  const total = files.reduce((sum, f) => sum + f.bytes, 0)
  out.parts = readdirSync(dir)
    .map((name) => ({ name, bytes: files.filter((f) => f.name === name || f.name.startsWith(`${name}/`)).reduce((sum, f) => sum + f.bytes, 0) }))
    .sort((a, b) => b.bytes - a.bytes || (a.name < b.name ? -1 : 1))
  if (works >= budget.avg_min_works && total / works > budget.warn_avg_kb * KB) {
    out.warnings.push(`平均每篇 ${(total / works / KB).toFixed(1)} KB，超过 ${budget.warn_avg_kb} KB（${works} 篇）`)
  }
  for (const f of files) if (f.bytes > budget.warn_file_mb * MB) out.warnings.push(`${f.name} 有 ${inMb(f.bytes)}，超过单个文件的 ${budget.warn_file_mb} MB`)
  if (total > budget.fail_total_mb * MB) {
    out.problems.push({ where: 'export', what: `total size ${inMb(total)} exceeds the limit ${budget.fail_total_mb} MB`, rule: 'export.size' })
  } else if (total > budget.warn_total_mb * MB) out.warnings.push(`总量 ${inMb(total)}，超过 ${budget.warn_total_mb} MB（超过 ${budget.fail_total_mb} MB 就不发布了）`)
  return out
}
