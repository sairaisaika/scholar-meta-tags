/**
 * 仓库洁净（spec/hygiene.feature）：根目录不堆文件、目录表说全、没有占位文件、文案与导出都有人用、
 * Node 版本只有一个说法、规矩文件不链到仓外、文档不断链。
 * 文件清单取自 git（已跟踪的，加上没被忽略的新文件），只算工作区里此刻还在的——也就是「这次提交之后仓里有什么」。
 * 不查的：链接里 `#` 后面的锚点；在线地址指向的页面是否存在（要连网）；样式表里的类名。
 * 「有人用」是照源码的字面判的（先去掉注释与字符串），不做类型分析，所以还有几处看不出来，评审要留意：
 *   · 文案：只认词典变量（`t`、`tr`、`app.t`、`TEXT[…]`）上的访问；页面里别的也叫 `t` 的局部变量上同名的属性会被当成用到。
 *   · 文案：按前缀成组用的（`t[`kind_${…}`]`），只核对有这个前缀的写法在，不逐条核对每个后缀是否真有取值。
 *   · 导出：本文件里除声明外还出现过同名的标识符就算自己在用，同名的属性、局部变量也会算进去。
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, normalize, sep } from 'node:path'
import { test } from 'node:test'
import { TEXT } from '../site/src/i18n.js'
import { REPO_ROOT } from './lib/store.js'

const read = (file: string): string => readFileSync(join(REPO_ROOT, file), 'utf8')

/** 这次提交之后仓里会有的文件（相对仓根，用 `/` 分隔） */
const FILES: string[] = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  .split('\0')
  .filter((f) => f !== '' && existsSync(join(REPO_ROOT, f)))

const topLevel = (f: string): string => f.split('/')[0]!
const ROOT_FILES = FILES.filter((f) => !f.includes('/'))
const TOP_DIRS = [...new Set(FILES.filter((f) => f.includes('/')).map(topLevel))].sort()

// @spec SMT-HYGIENE-001
test('根目录：文件不超过 14 个，文件加目录不超过 23 项', () => {
  assert.ok(ROOT_FILES.length <= 14, `根目录有 ${ROOT_FILES.length} 个文件（上限 14）：${ROOT_FILES.join('、')}`)
  const entries = ROOT_FILES.length + TOP_DIRS.length
  assert.ok(entries <= 23, `根目录有 ${entries} 项（上限 23）：多出来的先想想能不能放进已有的目录`)
})

/** README「仓库里都放着什么」那张表：每行开头的位置 */
function layoutTable(): string[] {
  const readme = read('README.md')
  const at = readme.indexOf('仓库里都放着什么')
  assert.ok(at >= 0, 'README 里找不到「仓库里都放着什么」')
  const block = /```\n([\s\S]*?)\n```/.exec(readme.slice(at))
  assert.ok(block, '「仓库里都放着什么」下面找不到那张表')
  return block[1]!.split('\n').map((line) => line.trim().split(/\s+/)[0]!).filter((entry) => entry !== '')
}

// @spec SMT-HYGIENE-002
test('目录表：每个顶层目录、data/ 下每个一级条目都有一行；表里写的位置都存在', () => {
  const table = layoutTable()
  const covers = (path: string): boolean => table.some((entry) => entry === path || entry.startsWith(`${path}/`))
  const missing: string[] = TOP_DIRS.filter((dir) => !covers(dir)).map((dir) => `${dir}/`)
  const inData = [...new Set(FILES.filter((f) => f.startsWith('data/')).map((f) => f.split('/').slice(0, 2).join('/')))].sort()
  missing.push(...inData.filter((path) => !covers(path)))
  assert.deepEqual(missing, [], `README 的目录表漏了：${missing.join('、')}`)
  // 反过来：表里的位置去掉 <占位> 与通配之后，仓里要真有
  const gone = table.filter((entry) => {
    const fixed = entry.replace(/[<*].*$/, '').replace(/\/$/, '')
    return !FILES.some((f) => f === fixed || f.startsWith(`${fixed}/`) || (/[<*]/.test(entry) && f.startsWith(fixed)))
  })
  assert.deepEqual(gone, [], `README 的目录表里写着、仓里已经没有：${gone.join('、')}`)
})

// @spec SMT-HYGIENE-003
test('已有实际文件的目录里没有 .gitkeep', () => {
  const stale = FILES.filter((f) => f.split('/').pop() === '.gitkeep')
    .filter((keep) => FILES.some((f) => f !== keep && (dirname(f) === dirname(keep) || dirname(f).startsWith(`${dirname(keep)}/`))))
  assert.deepEqual(stale, [], `这些占位文件所在的目录已经有实际文件，可以删：${stale.join('、')}`)
})

// ── 没人用的东西 ─────────────────────────────────────────────────────────────────

const isTestCode = (f: string): boolean => f.endsWith('.test.ts') || f === 'scripts/lib/test-fixtures.ts' || f.startsWith('site/test/')
/** 正式代码：脚本与页面的源码，不含测试与构建产物 */
const PRODUCTION = FILES.filter((f) => /^(scripts|site)\/.*\.(ts|mjs)$/.test(f) && !f.startsWith('site/dist/') && !isTestCode(f))
const SOURCE = new Map(PRODUCTION.map((f) => [f, read(f)]))

/**
 * 去掉注释；`blankStrings` 时再把字符串与模板里的字面文字抹掉（引号与 `${…}` 里的代码留着）。
 * 这样「名字出现过」只算代码里的，注释里提一句、字符串里写一遍都不算。
 * 正则字面量按前一个有效字符判断（前面是运算符、括号、逗号之类或 `return` 等关键字时，`/` 开的是正则），内容一律抹掉。
 */
function stripSource(text: string, blankStrings: boolean): string {
  let out = ''
  let i = 0
  const n = text.length
  // 模板里 `${` 之后要回到代码状态；栈里记每层模板插值开始时的花括号深度
  const templateDepths: number[] = []
  let braces = 0
  const regexMayStart = (): boolean => {
    const before = out.trimEnd()
    if (before === '') return true
    if (/[(,=:[!&|?{};+\-*%<>~^]$/.test(before)) return true
    return /(?<![\w$.])(?:return|typeof|case|in|of|do|else|void|delete|throw|new|yield|await)$/.test(before)
  }
  const readTemplate = (): void => {
    // 进来时 text[i] 是模板正文的第一个字符
    while (i < n) {
      const c = text[i]!
      if (c === '\\') { if (!blankStrings) out += text.slice(i, i + 2); i += 2; continue }
      if (c === '`') { out += c; i += 1; return }
      if (c === '$' && text[i + 1] === '{') { out += '${'; i += 2; templateDepths.push(braces); braces += 1; return }
      if (!blankStrings || c === '\n') out += c
      i += 1
    }
  }
  while (i < n) {
    const c = text[i]!
    const next = text[i + 1]
    if (c === '/' && next === '/') { while (i < n && text[i] !== '\n') i += 1; continue }
    if (c === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2)
      const stop = end < 0 ? n : end + 2
      out += text.slice(i, stop).replace(/[^\n]/g, '')
      i = stop
      continue
    }
    if (c === '\'' || c === '"') {
      let j = i + 1
      while (j < n && text[j] !== c && text[j] !== '\n') j += text[j] === '\\' ? 2 : 1
      out += blankStrings ? c + c : text.slice(i, j + 1)
      i = j + 1
      continue
    }
    if (c === '`') { out += c; i += 1; readTemplate(); continue }
    if (c === '/' && regexMayStart()) {
      let j = i + 1
      let inClass = false
      while (j < n && text[j] !== '\n' && (inClass || text[j] !== '/')) {
        if (text[j] === '\\') { j += 2; continue }
        if (text[j] === '[') inClass = true
        else if (text[j] === ']') inClass = false
        j += 1
      }
      out += '/ /'
      i = j + 1
      continue
    }
    if (c === '{') braces += 1
    if (c === '}') {
      braces -= 1
      if (templateDepths.length > 0 && templateDepths[templateDepths.length - 1] === braces) {
        templateDepths.pop()
        out += c
        i += 1
        readTemplate()
        continue
      }
    }
    out += c
    i += 1
  }
  return out
}

/** 只剩代码：注释、字符串与模板的字面文字都去掉 */
const CODE = new Map([...SOURCE].map(([f, text]) => [f, stripSource(text, true)]))
/** 去掉注释、留着字符串：读 import 的来源、模板开头的前缀要用 */
const UNCOMMENTED = new Map([...SOURCE].map(([f, text]) => [f, stripSource(text, false)]))

/** 页面里拿着词典的写法：`t`、`tr`（同一份词典换了个类型）、`app.t`、`TEXT[…]` / `TEXT.zh` */
const TEXT_HOLDER = '(?:(?<![\\w$.])(?:t|tr)|(?<![\\w$])app\\.t|(?<![\\w$.])TEXT(?:\\[[^\\]]*\\]|\\.\\w+))'

// @spec SMT-HYGIENE-004
test('文案键：每个都在词典变量上被页面直接用到，或按前缀成组用到；两种语言的键相同', () => {
  const keys = Object.keys(TEXT.zh)
  assert.deepEqual(Object.keys(TEXT.en).sort(), [...keys].sort())
  const isPage = (f: string): boolean => f.startsWith('site/src/') && f !== 'site/src/i18n.ts'
  const code = [...CODE].filter(([f]) => isPage(f)).map(([, text]) => text).join('\n')
  const withStrings = [...UNCOMMENTED].filter(([f]) => isPage(f)).map(([, text]) => text).join('\n')
  // 成组用：t[`kind_${…}`] 这样的写法，前缀是 `kind_`。同前缀的键不逐个核对（后缀的取值要做类型分析才知道）
  const prefixes = [...withStrings.matchAll(new RegExp(`${TEXT_HOLDER}\\[\`([A-Za-z_]\\w*)\\$\\{`, 'g'))].map((m) => m[1]!)
  const direct = (key: string): boolean => new RegExp(`${TEXT_HOLDER}\\.${key}(?![\\w$])`).test(code)
    || new RegExp(`${TEXT_HOLDER}\\[(['"])${key}\\1\\]`).test(withStrings)
  const unused = keys.filter((key) => !direct(key) && !prefixes.some((prefix) => key.startsWith(prefix)))
  assert.deepEqual(unused, [], `这些文案没有页面在用：${unused.join('、')}`)
})

/**
 * 只被测试用到、但有意留着的导出。每条写明原因；正式代码用上了或导出删掉了，这里也要跟着删（下面会查）。
 */
const TEST_ONLY_EXPORTS: Record<string, string> = {
  'scripts/lib/store.ts#loadRecentAssertions': '现无生产调用方；整个函数删不删等维护者定，在那之前留着并由基本盘测试守着',
  'scripts/check.ts#isRedactionOf': '只追加闸内部判据的是非版，测试用它逐条验「什么算抹名」',
}

/** `{ a, type b, c as d }` 里的每一项：本地名与对外名 */
function specifiers(list: string): Array<{ local: string; exported: string }> {
  return list.split(',').map((part) => part.trim().replace(/^type\s+/, '')).filter((part) => part !== '').map((part) => {
    const [local, exported] = part.split(/\s+as\s+/)
    return { local: local!, exported: exported ?? local! }
  })
}

/** 相对路径的 import 来源指到哪个正式源码文件（不是仓里的正式源码就回 null） */
function resolveImport(from: string, source: string): string | null {
  if (!source.startsWith('.')) return null
  const base = normalize(join(dirname(from), source)).split(sep).join('/')
  const candidates = [base, base.replace(/\.js$/, '.ts'), base.replace(/\.mjs$/, '.mts'), `${base}.ts`, `${base}/index.ts`]
  return candidates.find((c) => SOURCE.has(c)) ?? null
}

/** 每个正式文件从别的正式文件按名字引了什么：`目标文件#名字`；整个引进来（`import * as`）的记成 `目标文件#*` */
function importedNames(): Set<string> {
  const seen = new Set<string>()
  for (const [file, text] of UNCOMMENTED) {
    for (const m of text.matchAll(/(?<![\w$.])(?:import|export)\s+(?:type\s+)?(?:([A-Za-z_$][\w$]*)\s*,\s*)?(?:\{([^}]*)\}|\*(?:\s+as\s+[A-Za-z_$][\w$]*)?)\s*from\s*(['"])([^'"\n]+)\3/g)) {
      const target = resolveImport(file, m[4]!)
      if (target === null || target === file) continue
      if (m[1] !== undefined) seen.add(`${target}#default`)
      if (m[2] === undefined) seen.add(`${target}#*`)
      else for (const { local } of specifiers(m[2])) seen.add(`${target}#${local}`)
    }
    for (const m of text.matchAll(/(?<![\w$.])import\s*\(\s*(['"])([^'"\n]+)\1\s*\)/g)) {
      const target = resolveImport(file, m[2]!)
      if (target !== null && target !== file) seen.add(`${target}#*`)
    }
  }
  return seen
}

// @spec SMT-HYGIENE-005
test('导出：每个都有正式代码在用（只被测试用到的不算），豁免表不留过期条目', () => {
  const imported = importedNames()
  const count = (text: string, name: string): number => (text.match(new RegExp(`(?<![\\w$])${name.replace(/\$/g, '\\$')}(?![\\w$])`, 'g')) ?? []).length
  const unread: string[] = []
  for (const [file, code] of CODE) {
    const usedElsewhere = (name: string): boolean => imported.has(`${file}#${name}`) || imported.has(`${file}#*`)
    // 声明时就导出的：别的正式文件从这里引它，或本文件里除了声明还用到它
    for (const m of code.matchAll(/^export\s+(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(?:function\*?|const|let|var|class|type|interface|enum)\s+([A-Za-z_$][\w$]*)/gm)) {
      const name = m[1]!
      if (!usedElsewhere(name) && count(code, name) <= 1) unread.push(`${file}#${name}`)
    }
    // 写在 `export { … }` 里转出去的：名字在本文件里必然出现，所以只认「别的正式文件从这里引它」
    for (const m of code.matchAll(/^export\s+(?:type\s+)?\{([^}]*)\}/gm)) {
      for (const { exported } of specifiers(m[1]!)) if (!usedElsewhere(exported)) unread.push(`${file}#${exported}`)
    }
  }
  const exempt = Object.keys(TEST_ONLY_EXPORTS)
  const unexpected = unread.filter((id) => !exempt.includes(id))
  assert.deepEqual(unexpected, [], `这些导出没有正式代码在用（删掉，或去掉 export，或登记豁免并写原因）：${unexpected.join('、')}`)
  const outdated = exempt.filter((id) => !unread.includes(id))
  assert.deepEqual(outdated, [], `豁免表里这些条目已经用不着了，请删掉：${outdated.join('、')}`)
})

// ── 说法只有一个，链接都通 ───────────────────────────────────────────────────────

// @spec SMT-HYGIENE-006
test('Node 版本：.nvmrc、package.json 的 engines、每个工作流的主版本一致', () => {
  const major = /^v?(\d+)/.exec(read('.nvmrc').trim())?.[1]
  assert.ok(major, '.nvmrc 里读不出主版本')
  const engines = (JSON.parse(read('package.json')) as { engines?: { node?: string } }).engines?.node
  assert.equal(engines, `>=${major}`, `package.json 的 engines.node 应该是 >=${major}`)
  const workflows = FILES.filter((f) => /^\.github\/workflows\/.*\.ya?ml$/.test(f))
  assert.ok(workflows.length > 0)
  for (const file of workflows) {
    const text = read(file)
    if (!text.includes('actions/setup-node')) continue
    const pinned = [...text.matchAll(/^\s*node-version:\s*['"]?v?(\d+)/gm)].map((m) => m[1]!)
    assert.deepEqual(pinned.filter((v) => v !== major), [], `${file} 写死的 Node 版本与 .nvmrc 不同`)
    assert.ok(pinned.length > 0 || /node-version-file:\s*['"]?\.nvmrc/.test(text), `${file} 装 Node 时没有说用哪个版本`)
  }
})

/** 一份 md 里的相对链接（代码块与行内代码不算；在线地址、邮件、页内锚点不算） */
function relativeLinks(file: string): Array<{ href: string; target: string }> {
  const text = read(file).replace(/^(```|~~~)[\s\S]*?^\1/gm, '').replace(/`[^`\n]*`/g, '')
  const hrefs = [
    ...[...text.matchAll(/\]\(\s*<?([^)\s>]+)>?(?:\s+["'][^)]*)?\)/g)].map((m) => m[1]!),
    ...[...text.matchAll(/^\s*\[[^\]]+\]:\s+<?(\S+?)>?(?:\s|$)/gm)].map((m) => m[1]!),
  ]
  return hrefs.filter((href) => !/^([a-z][a-z0-9+.-]*:|#|\/\/)/i.test(href)).map((href) => {
    const path = decodeURIComponent(href.split('#')[0]!.split('?')[0]!)
    return { href, target: path.startsWith('/') ? normalize(path.slice(1)) : normalize(join(dirname(file), path)) }
  })
}

const outside = (target: string): boolean => target === '..' || target.startsWith(`..${sep}`)

// @spec SMT-HYGIENE-007
test('规矩文件（AGENTS / CLAUDE / CONTRIBUTING）里没有指到仓外的相对链接', () => {
  const rules = ['AGENTS.md', 'CLAUDE.md', 'CONTRIBUTING.md'].filter((f) => FILES.includes(f))
  assert.ok(rules.length > 0)
  const bad = rules.flatMap((file) => relativeLinks(file).filter((l) => outside(l.target)).map((l) => `${file} → ${l.href}`))
  assert.deepEqual(bad, [], `这些链接在 GitHub 上是坏的，改成完整的在线地址：${bad.join('、')}`)
})

// @spec SMT-HYGIENE-008
test('全仓 md 的相对链接都指向存在的文件', () => {
  const docs = FILES.filter((f) => f.endsWith('.md'))
  assert.ok(docs.length > 0)
  const broken = docs.flatMap((file) => relativeLinks(file)
    .filter((l) => outside(l.target) || !existsSync(join(REPO_ROOT, l.target)))
    .map((l) => `${file} → ${l.href}`))
  assert.deepEqual(broken, [], `断链：${broken.join('、')}`)
})
