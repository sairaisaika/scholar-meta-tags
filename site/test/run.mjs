// pnpm site:test 的入口：先出公开文件、再构建页面、再跑浏览器检查（e2e.mjs）、最后比页面结构快照（dom-shape.mjs），四步连着跑，前一步失败就停。
// 带 --help / -h 时只打印用法，一步都不跑（原先是三条命令用 && 串起来，--help 只落到最后一条上，前两条照跑）。
// 其余参数原样交给 e2e.mjs；dom-shape.mjs 不收参数（要重写快照，单独跑它并带 --update）。
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const USAGE = `用法：pnpm site:test [--shots <目录>]
  页面的浏览器检查，全程离线。依次做四件事，前一件失败就停：
    1. pnpm export       从账本重算公开文件，写到 export/v1（整个覆盖）
    2. pnpm site:build   构建页面到 site/dist（连同 export/v1）
    3. 用无界面浏览器打开构建好的页面，逐条核对（site/test/e2e.mjs；有一条不过退出码 1）
    4. 同一份构建好的页面配上冻结夹具的导出，比页面结构快照（site/test/dom-shape.mjs；不同退出码 1）
  只想跑第 3 步（已经导出并构建过）：node site/test/e2e.mjs（它分成若干段，--list 列出段名，--only <段名> 只跑一段）
  只想跑第 4 步：node site/test/dom-shape.mjs（结构是有意改的，带 --update 重写快照）
  --shots <目录>  把几张截图存到这个目录
  --only <段名>   浏览器检查只跑点名的那一段（可写多次）；导出、构建与结构快照照跑
  --help          只打印这段用法，什么都不做
  读的环境变量：PW_CHROMIUM（浏览器可执行文件的路径；不设就用 playwright 自带的）`

const argv = process.argv.slice(2)
if (argv.includes('--help') || argv.includes('-h')) {
  console.log(USAGE)
  process.exit(0)
}
const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const step = (cmd, args) => {
  const r = spawnSync(cmd, args, { cwd: repo, stdio: 'inherit', shell: process.platform === 'win32' })
  if (r.error) { console.error(`起不来：${cmd} ${args.join(' ')}（${r.error.message}）`); process.exit(1) }
  if (r.status !== 0) process.exit(r.status ?? 1)
}
step('pnpm', ['-s', 'export'])
step('pnpm', ['-s', 'site:build'])
step(process.execPath, [join(repo, 'site', 'test', 'e2e.mjs'), ...argv])
step(process.execPath, [join(repo, 'site', 'test', 'dom-shape.mjs')])
