// 本地预览：把构建好的页面（site/dist，连同里面的 export/v1）在本机开起来。只听 127.0.0.1，只读这个目录，不出网。
// 页面从 file:// 直接打开时读不了导出（浏览器不让），所以要经一个本机的静态服务来看。
// 用法：pnpm site:serve [--port <端口>] [--dir <目录>]
import { createServer } from 'node:http'
import { existsSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { dirname, extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const argv = process.argv.slice(2)
if (argv.includes('--help') || argv.includes('-h')) {
  console.log(`用法：pnpm site:serve [--port <端口>] [--dir <目录>]
  在本机把构建好的标注页开起来看（先 pnpm export && pnpm site:build）。只听 127.0.0.1，只读那个目录，不出网；Ctrl+C 停。
  --port <端口>  缺省 4173；写 0 由系统挑一个空闲的
  --dir <目录>   缺省 site/dist
  --help         只打印这段用法，什么都不做
  不读环境变量。`)
  process.exit(0)
}
const valueOf = (flag) => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : undefined }
const usage = (msg) => { console.error(`${msg}\n用法：pnpm site:serve [--port <端口>] [--dir <目录>]（--help 看说明）`); process.exit(2) }
for (const flag of ['--port', '--dir']) if (argv.includes(flag) && (valueOf(flag) === undefined || valueOf(flag).startsWith('--'))) usage(`${flag} 后面要写值`)
const port = valueOf('--port') === undefined ? 4173 : Number(valueOf('--port'))
if (!Number.isInteger(port) || port < 0 || port > 65535) usage(`--port 要是 0 到 65535 的整数，收到的是「${valueOf('--port')}」`)
const root = resolve(valueOf('--dir') ?? join(dirname(fileURLToPath(import.meta.url)), 'dist'))
if (!existsSync(join(root, 'index.html'))) {
  console.error(`${root} 里没有 index.html：页面还没构建。先运行 pnpm export && pnpm site:build（没有导出也能构建，页面会是空书架）。`)
  process.exit(2)
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.jsonl': 'application/x-ndjson; charset=utf-8' }
const server = createServer(async (req, res) => {
  const deny = (code, text) => { res.writeHead(code, { 'content-type': 'text/plain; charset=utf-8' }); res.end(text) }
  if (req.method !== 'GET' && req.method !== 'HEAD') return deny(405, 'method not allowed')
  let path
  try { path = decodeURIComponent((req.url ?? '/').split('?')[0]) } catch { return deny(400, 'bad request') }
  let file = resolve(root, `.${path.startsWith('/') ? path : `/${path}`}`)
  // 只读构建目录：解析后的路径跑到目录外面的一律不给
  if (file !== root && !file.startsWith(root + sep)) return deny(403, 'forbidden')
  try {
    if ((await stat(file)).isDirectory()) file = join(file, 'index.html')
    const body = await readFile(file)
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' })
    res.end(req.method === 'HEAD' ? undefined : body)
  } catch { deny(404, 'not found') }
})
server.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE' ? `端口 ${port} 已被占用：换一个（--port <端口>），或写 --port 0 让系统挑。` : `起不来：${e.message}`)
  process.exit(1)
})
server.listen(port, '127.0.0.1', () => {
  const where = `http://127.0.0.1:${server.address().port}/`
  console.log(`标注页（本机预览，只读 ${root}）：${where}`)
  console.log(existsSync(join(root, 'export', 'v1', 'manifest.json')) ? '带着 export/v1 的数据。Ctrl+C 停。' : '这个目录里没有 export/v1：页面会是空书架（先 pnpm export 再 pnpm site:build 就有数据）。Ctrl+C 停。')
})
