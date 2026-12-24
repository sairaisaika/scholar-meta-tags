/**
 * 给页面结构快照（dom-shape.mjs）出一份固定的导出：冻结夹具仓的账本（scripts/lib/test-fixtures.ts）在固定时刻导出到指定目录。
 * 用法：node --import tsx site/test/frozen-export.ts <输出目录>；标准输出印一行 JSON（要打开的那几篇的作品键）。
 */
import { resolve } from 'node:path'
import { FROZEN_DAY, FROZEN_T0, FROZEN_WORKS, buildFrozenLedger } from '../../scripts/lib/test-fixtures.js'
import { runExport } from '../../scripts/lib/export-run.js'

const out = process.argv[2]
if (!out) { console.error('用法：node --import tsx site/test/frozen-export.ts <输出目录>'); process.exit(2) }
const root = await buildFrozenLedger()
delete process.env.SMT_MAINTAINERS
delete process.env.GITHUB_REPOSITORY
const { issues } = runExport({ root, out: resolve(out), now: new Date(FROZEN_T0 + 40 * FROZEN_DAY), sourceCommit: '0123456789abcdef0123456789abcdef01234567', repository: 'https://example.org/frozen' })
if (issues.length > 0) { console.error(`冻结夹具的导出读回有问题：${JSON.stringify(issues)}`); process.exit(1) }
console.log(JSON.stringify(FROZEN_WORKS))
