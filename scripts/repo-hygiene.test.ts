/**
 * 仓库洁净（spec/hygiene.feature）：根目录不堆文件、目录表说全、没有占位文件、文案与导出都有人用、
 * Node 版本只有一个说法、规矩文件不链到仓外、文档不断链。
 * 再加结构棘轮（文件后半）：超长函数、命令互引、页面引脚本侧、超宽的行，以现状为上限，只许变好。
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

// ── 结构只许变好（棘轮）─────────────────────────────────────────────────────────
//
// 四样东西以现状为上限登记在下面的豁免表里：超长函数、命令互引、超宽的行、页面引脚本侧。表只许变短、数只许变小——
// 多出一项、哪个数变大，测试红；哪一项已经达标或变小了却没改表，测试也红（否则腾出来的余量会被悄悄用掉）。
// 函数是照去掉注释与字符串之后的源码按括号配对数的，不经过编译器（仓里的 TypeScript 没有可调用的解析接口），所以：
//   · 行数从函数头（名字或参数表的左括号）所在行数到函数体收尾的那一行，含内层函数；
//   · 认得的写法：`function 名字(…) {`、方法 `名字(…) {`、箭头函数（函数体是 `{…}` 或 `(…)` 的），带返回类型的也认；
//   · 箭头函数的名字取它被赋给的变量或属性；直接当参数传的没有名字，记成「外层函数名 里的匿名函数」（没有外层的记成「(匿名)」）；
//   · 认不出的：函数体是不带括号的表达式的箭头函数；类型里写的「返回对象类型的函数类型」会被当成函数（只会多报，不会漏报）。

/** 一个函数最多多少行 */
const MAX_FUNCTION_LINES = 80
/** 一行最多多少列（按字符数算，一个汉字算一列） */
const MAX_COLUMNS = 160
/** 页面与脚本两侧都要用的常量放这里：页面可以普通引入它，它自己不许引入任何东西 */
const SHARED_RULES = 'scripts/lib/shared-rules.ts'

/** 超过上限的函数：`文件#函数名` → 登记时的行数。只许删、只许改小。 */
const LONG_FUNCTIONS: Record<string, number> = {
  'scripts/evaluate.ts#main': 90,
  'scripts/import.ts#runImport': 190,
  'scripts/intake.ts#runIntake': 174,
  'scripts/lib/export-core.ts#buildExport': 157,
  'scripts/lib/github.ts#createGitHub': 90,
  'scripts/lib/intake-core.ts#buildItem': 88,
  'scripts/lib/openalex.ts#createOpenAlex': 85,
  'site/src/pages/home.ts#homePage': 88,
  'site/src/pages/work.ts#workPage': 695,
  'site/src/pages/work.ts#candidatesSection': 93,
  'site/src/pages/work.ts#candidatesSection 里的匿名函数': 83,
  'site/src/pages/work.ts#formSection': 131,
}

/** 命令文件之间的引入：`引入方 → 被引方`。只许删。 */
const COMMAND_IMPORTS: string[] = [
  'scripts/abstracts.ts → scripts/export.ts',
  'scripts/import.ts → scripts/tag.ts',
  'scripts/replay.ts → scripts/export.ts',
  'scripts/tag.ts → scripts/sample.ts',
]

/** 各文件里超过宽度上限的行数。只许删、只许改小。 */
const WIDE_LINES: Record<string, number> = {
  'scripts/abstracts.ts': 11,
  'scripts/check-spec.mjs': 3,
  'scripts/check.ts': 30,
  'scripts/evaluate.ts': 17,
  'scripts/export.ts': 5,
  'scripts/import.ts': 9,
  'scripts/intake.ts': 6,
  'scripts/lib/abstract-runs.ts': 21,
  'scripts/lib/candidates.ts': 3,
  'scripts/lib/export-core.ts': 24,
  'scripts/lib/github.ts': 1,
  'scripts/lib/intake-core.ts': 24,
  'scripts/lib/openalex.ts': 2,
  'scripts/lib/quality-core.ts': 13,
  'scripts/lib/store.ts': 2,
  'scripts/redact.ts': 1,
  'scripts/replay.ts': 5,
  'scripts/sample.ts': 2,
  'scripts/tag.ts': 12,
  'site/build.ts': 1,
  'site/serve.mjs': 2,
  'site/src/candidates.ts': 3,
  'site/src/data.ts': 4,
  'site/src/dom.ts': 3,
  'site/src/draft.ts': 17,
  'site/src/fetching.ts': 1,
  'site/src/i18n.ts': 40,
  'site/src/neighbors.ts': 3,
  'site/src/pages/about.ts': 3,
  'site/src/pages/home.ts': 5,
  'site/src/pages/tag.ts': 1,
  'site/src/pages/work.ts': 53,
  'site/src/side-file.ts': 1,
}

interface FunctionSpan { name: string; line: number; lines: number }

const ANONYMOUS = '(匿名)'
const NOT_A_FUNCTION = new Set(['if', 'for', 'while', 'switch', 'catch', 'with', 'await'])

/** 去掉注释与字符串之后的源码里的每个函数：名字、起始行、行数 */
function functionSpans(code: string): FunctionSpan[] {
  const n = code.length
  const match = new Int32Array(n).fill(-1)
  const lineAt = new Int32Array(n + 1)
  const open: number[] = []
  for (let i = 0, line = 1; i < n; i += 1) {
    const c = code[i]!
    lineAt[i] = line
    if (c === '\n') line += 1
    else if (c === '(' || c === '[' || c === '{') open.push(i)
    else if (c === ')' || c === ']' || c === '}') {
      const o = open.pop()
      if (o !== undefined) { match[o] = i; match[i] = o }
    }
  }
  const next = (i: number): number => { while (i < n && /\s/.test(code[i]!)) i += 1; return i }
  const prev = (i: number): number => { while (i >= 0 && /\s/.test(code[i]!)) i -= 1; return i }
  const bodyAfterArrow = (i: number): number => { const b = next(i); return code[b] === '{' || code[b] === '(' ? b : -1 }

  /** 从返回类型的冒号后面往前走，找到函数体；走到不像类型的地方就放弃 */
  const afterReturnType = (from: number): { body: number; arrow: boolean } | null => {
    let angle = 0
    for (let k = from; k < n && k - from < 600; k += 1) {
      const c = code[k]!
      if (c === '(' || c === '[') { if (match[k]! < 0) return null; k = match[k]!; continue }
      if (c === '{') {
        const p = prev(k - 1)
        const typeLiteral = ':|&<,=('.includes(code[p]!) || (code[p] === '>' && code[p - 1] === '=')
        if (!typeLiteral && angle === 0) return { body: k, arrow: false }
        if (match[k]! < 0) return null
        k = match[k]!
        continue
      }
      if (c === '<') { angle += 1; continue }
      if (c === '>') {
        if (code[k - 1] !== '=') { angle -= 1; continue }
        if (angle !== 0) continue
        const body = bodyAfterArrow(k + 1)
        return body < 0 ? null : { body, arrow: true }
      }
      if (c === ';' || c === ')' || c === ']' || c === '}') return null
      if (angle === 0 && (c === ',' || (c === '=' && code[k + 1] !== '>'))) return null
      if (c === '\n' && angle === 0) {
        const p = prev(k - 1)
        const q = next(k + 1)
        if (!'|&:<,'.includes(code[p]!) && !'|&='.includes(code[q] ?? ' ')) return null
      }
    }
    return null
  }

  /** 箭头函数或匿名 function 被赋给了谁 */
  const assignedName = (end: number): string => {
    const before = code.slice(Math.max(0, end - 240), end)
    const m = /([A-Za-z_$][\w$]*)\s*(?::[^=;,(){}]*)?=\s*(?:async\s+)?(?:<[^()]*>\s*)?$/.exec(before)
      ?? /([A-Za-z_$][\w$]*)\s*:\s*(?:async\s+)?(?:<[^()]*>\s*)?$/.exec(before)
    return m ? m[1]! : ANONYMOUS
  }

  const found = new Map<number, FunctionSpan & { start: number; end: number }>()
  const add = (body: number, name: string, start: number): void => {
    if (match[body]! < 0 || found.has(body)) return
    found.set(body, { name, line: lineAt[start]!, lines: lineAt[match[body]!]! - lineAt[start]! + 1, start, end: match[body]! })
  }
  for (let i = 0; i < n; i += 1) {
    if (code[i] !== '(' || match[i]! < 0) continue
    const after = next(match[i]! + 1)
    let hit: { body: number; arrow: boolean } | null = null
    if (code[after] === '{') hit = { body: after, arrow: false }
    else if (code.startsWith('=>', after)) { const body = bodyAfterArrow(after + 2); hit = body < 0 ? null : { body, arrow: true } }
    else if (code[after] === ':') hit = afterReturnType(after + 1)
    if (hit === null) continue
    // 左括号前面的词：先跳过泛型参数
    let j = prev(i - 1)
    if (j >= 0 && code[j] === '>' && code[j - 1] !== '=') {
      for (let depth = 0; j >= 0; j -= 1) {
        if (code[j] === '>') depth += 1
        else if (code[j] === '<') { depth -= 1; if (depth === 0) break }
      }
      j = prev(j - 1)
    }
    let w = j + 1
    while (w > 0 && /[\w$]/.test(code[w - 1]!)) w -= 1
    const word = code.slice(w, j + 1)
    if (hit.arrow) { add(hit.body, assignedName(word === 'async' ? w : i), i); continue }
    if (word === '' || NOT_A_FUNCTION.has(word)) continue
    add(hit.body, word === 'function' ? assignedName(w) : word, w)
  }
  // 只有一个参数、没加括号的箭头函数
  for (const m of code.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)\s*=>\s*(?=[{(])/g)) {
    add(m.index + m[0].length, assignedName(code.slice(0, m.index).replace(/async\s+$/, '').length), m.index)
  }
  const all = [...found.values()].sort((a, b) => a.start - b.start)
  // 没名字的：借最里面那个有名字的外层函数来叫
  return all.map(({ name, line, lines, start, end }) => {
    if (name !== ANONYMOUS) return { name, line, lines }
    const outer = all.filter((o) => o.name !== ANONYMOUS && o.start < start && o.end > end).pop()
    return { name: outer ? `${outer.name} 里的匿名函数` : ANONYMOUS, line, lines }
  })
}

type Sources = ReadonlyMap<string, string>

/** 每个文件里超过上限的函数：`文件#函数名` → 行数（同名的取最长的那个） */
function longFunctions(sources: Sources, limit: number): Map<string, number> {
  const long = new Map<string, number>()
  for (const [file, text] of sources) {
    for (const span of functionSpans(stripSource(text, true))) {
      const id = `${file}#${span.name}`
      if (span.lines > limit) long.set(id, Math.max(long.get(id) ?? 0, span.lines))
    }
  }
  return long
}

/** 每个文件里超过宽度上限的行数 */
function wideLines(sources: Sources, limit: number): Map<string, number> {
  const wide = new Map<string, number>()
  for (const [file, text] of sources) {
    const count = text.split('\n').filter((line) => [...line].length > limit).length
    if (count > 0) wide.set(file, count)
  }
  return wide
}

/**
 * 棘轮：现状对照登记的数。多出来的、变大的报「超了」；已经达标的、变小了没改数的报「过期」。
 * `what` 是一项的叫法（如「函数」），`unit` 是数的单位（如「行」）。
 */
function ratchet(actual: ReadonlyMap<string, number>, allowed: Readonly<Record<string, number>>, what: string, unit: string): string[] {
  const problems: string[] = []
  for (const [id, now] of actual) {
    const was = allowed[id]
    if (was === undefined) problems.push(`${what} ${id} 超过上限（现在 ${now} ${unit}），又不在豁免表里`)
    else if (now > was) problems.push(`${what} ${id} 比登记的还多（登记 ${was} ${unit}，现在 ${now} ${unit}）`)
    else if (now < was) problems.push(`豁免表过期：${id} 已经变小，把登记的数从 ${was} 改成 ${now}`)
  }
  for (const id of Object.keys(allowed)) if (!actual.has(id)) problems.push(`豁免表过期：${id} 已经达标，请删掉这一项`)
  return problems
}

interface ImportEdge { from: string; source: string; target: string; typeOnly: boolean }

/** 一批文件里的每一处引入（静态 import、转出、动态 import、require）；target 是相对仓根的位置，`.js` 对回 `.ts` */
function importEdges(sources: Sources): ImportEdge[] {
  const edges: ImportEdge[] = []
  const resolve = (from: string, source: string): string => {
    if (!source.startsWith('.')) return source
    const base = normalize(join(dirname(from), source)).split(sep).join('/')
    return [base, base.replace(/\.js$/, '.ts'), `${base}.ts`].find((c) => sources.has(c) || SOURCE.has(c)) ?? base.replace(/\.js$/, '.ts')
  }
  for (const [from, text] of sources) {
    const code = stripSource(text, false)
    const statics = /(?<![\w$.])(?:import\s*(type\s+(?!from\s*['"]))?(?:[^'"`;()=]*?[\s}]from\s*)?|export\s+(type\s+)?(?:\*|\{)[^'"`;()=]*?[\s}]from\s*)(['"])([^'"\n]+)\3/g
    for (const m of code.matchAll(statics)) edges.push({ from, source: m[4]!, target: resolve(from, m[4]!), typeOnly: (m[1] ?? m[2]) !== undefined })
    for (const m of code.matchAll(/(?<![\w$.])(?:import|require)\s*\(\s*(['"])([^'"\n]+)\1\s*\)/g)) edges.push({ from, source: m[2]!, target: resolve(from, m[2]!), typeOnly: false })
  }
  return edges
}

/** 命令文件：scripts/ 顶层的正式源码（lib/ 里的不是命令） */
const isCommand = (f: string): boolean => /^scripts\/[^/]+\.(ts|mjs)$/.test(f) && !isTestCode(f)

/** 命令引命令：`引入方 → 被引方`，一对只记一次 */
function commandImports(sources: Sources): string[] {
  const pairs = importEdges(sources).filter((e) => isCommand(e.from) && isCommand(e.target) && e.from !== e.target).map((e) => `${e.from} → ${e.target}`)
  return [...new Set(pairs)].sort()
}

/** 现状对照「只许删」的清单 */
function shrinkOnly(actual: readonly string[], allowed: readonly string[], what: string): string[] {
  return [
    ...actual.filter((id) => !allowed.includes(id)).map((id) => `${what}：${id}，又不在豁免表里`),
    ...allowed.filter((id) => !actual.includes(id)).map((id) => `豁免表过期：${id} 已经达标，请删掉这一项`),
  ]
}

/** 页面源码对脚本侧只许引类型（共享常量文件除外）；共享常量文件自己零引入 */
function pageBoundaryProblems(sources: Sources): string[] {
  const problems: string[] = []
  for (const e of importEdges(sources)) {
    if (e.from === SHARED_RULES) problems.push(`共享常量文件 ${SHARED_RULES} 不许引入任何东西，它引了 ${e.source}`)
    else if (e.from.startsWith('site/src/') && e.target.startsWith('scripts/') && e.target !== SHARED_RULES && !e.typeOnly) {
      problems.push(`页面源码 ${e.from} 以普通 import 引入了脚本侧的 ${e.target}（只许 import type，或引 ${SHARED_RULES}）`)
    }
  }
  return problems
}

// @spec SMT-HYGIENE-009
test('超长函数：超过上限又不在豁免表里的，或比登记的还长的，点名报出来', () => {
  const problems = ratchet(longFunctions(SOURCE, MAX_FUNCTION_LINES), LONG_FUNCTIONS, '函数', '行').filter((p) => !p.startsWith('豁免表过期'))
  assert.deepEqual(problems, [], problems.join('\n'))
  // 数法本身：各种写法都认得、名字取得对、控制语句的块不算函数
  const sample = [
    'export async function alpha<T>(a: T): Promise<{ ok: boolean }> {', '  if (a) {', '    for (const x of [1]) { void x }', '  }', '  return { ok: true }', '}',
    'const beta = (x: number): number => {', '  return x', '}',
    'const gamma = async (x: number) => ({', '  x,', '})',
    'class K {', '  delta(): void {', '    [1].forEach((n) => {', '      void n', '    })', '  }', '}',
    'const eps = { zeta: (s: string) => {', '  return s', '} }',
    'export const eta = one => {', '  return one', '}',
    'void [1].map((n) => {', '  return n', '})',
  ].join('\n')
  assert.deepEqual(functionSpans(stripSource(sample, true)).map((s) => `${s.name}:${s.lines}`),
    ['alpha:6', 'beta:3', 'gamma:3', 'delta:5', 'delta 里的匿名函数:3', 'zeta:3', 'eta:3', '(匿名):3'])
  // 假如多出一个超长函数：失败并点出名字；注释与字符串里的括号不算
  const long = `export function tooLong(): number {\n  // }\n  const s = '}'\n${'  void s\n'.repeat(MAX_FUNCTION_LINES)}  return 1\n}\n`
  const withExtra = new Map([...SOURCE, ['scripts/lib/extra.ts', long]])
  const extra = ratchet(longFunctions(withExtra, MAX_FUNCTION_LINES), LONG_FUNCTIONS, '函数', '行').filter((p) => !p.startsWith('豁免表过期'))
  assert.equal(extra.length, 1)
  assert.match(extra[0]!, /scripts\/lib\/extra\.ts#tooLong 超过上限（现在 85 行）/)
  // 正好到上限的不算，多一行就算
  const sized = (lines: number): Map<string, string> => new Map([['a.ts', `function f(): void {\n${'  void 0\n'.repeat(lines - 2)}}\n`]])
  assert.deepEqual([...longFunctions(sized(MAX_FUNCTION_LINES), MAX_FUNCTION_LINES)], [])
  assert.deepEqual([...longFunctions(sized(MAX_FUNCTION_LINES + 1), MAX_FUNCTION_LINES)], [['a.ts#f', MAX_FUNCTION_LINES + 1]])
  // 登记过的函数再变长一行：同样失败
  assert.match(ratchet(new Map([['a.ts#f', 91]]), { 'a.ts#f': 90 }, '函数', '行')[0]!, /a\.ts#f 比登记的还多/)
})

// @spec SMT-HYGIENE-010
test('命令互引：命令文件引入同层的另一个命令文件，不在豁免表里的报出来', () => {
  const problems = shrinkOnly(commandImports(SOURCE), COMMAND_IMPORTS, '命令引了命令').filter((p) => !p.startsWith('豁免表过期'))
  assert.deepEqual(problems, [], problems.join('\n'))
  // 假如多出一条：失败并点出谁引了谁；引 lib/ 的、测试引命令的不算
  const withExtra = new Map([
    ...SOURCE,
    ['scripts/extra.ts', 'import { main } from \'./check.js\'\nimport type { X } from \'./export.js\'\nimport { REPO_ROOT } from \'./lib/store.js\'\nvoid main\n'],
    ['scripts/extra.test.ts', 'import { main } from \'./check.js\'\n'],
  ])
  const extra = shrinkOnly(commandImports(new Map([...withExtra].filter(([f]) => !isTestCode(f)))), COMMAND_IMPORTS, '命令引了命令').filter((p) => !p.startsWith('豁免表过期'))
  assert.deepEqual(extra, [
    '命令引了命令：scripts/extra.ts → scripts/check.ts，又不在豁免表里',
    '命令引了命令：scripts/extra.ts → scripts/export.ts，又不在豁免表里',
  ])
})

// @spec SMT-HYGIENE-011
test('页面边界：页面对脚本侧只许 import type（共享常量文件除外），共享常量文件零引入', () => {
  assert.deepEqual(pageBoundaryProblems(SOURCE), [])
  assert.ok([...SOURCE.keys()].some((f) => f.startsWith('site/src/')), '没找到页面源码，检查落空了')
  const page = (text: string): string[] => pageBoundaryProblems(new Map([['site/src/pages/x.ts', text]]))
  // 普通引入、转出、动态引入脚本侧：都失败
  assert.match(page('import { REPO_ROOT } from \'../../../scripts/lib/store.js\'\n')[0]!, /site\/src\/pages\/x\.ts 以普通 import 引入了脚本侧的 scripts\/lib\/store\.ts/)
  assert.equal(page('import \'../../../scripts/lib/store.js\'\n').length, 1)
  assert.equal(page('export { REPO_ROOT } from \'../../../scripts/lib/store.js\'\n').length, 1)
  assert.equal(page('const m = await import(\'../../../scripts/lib/store.js\')\n').length, 1)
  // 只引类型、引共享常量文件、引页面自己的文件与外部包：不算；注释里写一句也不算
  assert.deepEqual(page([
    'import type { Row } from \'../../../scripts/lib/store.js\'',
    'export type { Row } from \'../../../scripts/lib/store.js\'',
    'import { LIMIT } from \'../../../scripts/lib/shared-rules.js\'',
    'import { el } from \'../dom.js\'',
    'import { something } from \'scholar-meta/client\'',
    '// import { REPO_ROOT } from \'../../../scripts/lib/store.js\'',
  ].join('\n')), [])
  // 共享常量文件里出现任何引入：失败
  const shared = pageBoundaryProblems(new Map([[SHARED_RULES, 'import type { Row } from \'./store.js\'\nexport const LIMIT = 3\n']]))
  assert.equal(shared.length, 1)
  assert.match(shared[0]!, /共享常量文件 .* 不许引入任何东西/)
  assert.deepEqual(pageBoundaryProblems(new Map([[SHARED_RULES, 'export const LIMIT = 3\nexport const FROM = \'from "x"\'\n']])), [])
})

// @spec SMT-HYGIENE-013
test('超宽的行：每个文件只减不增，没登记的文件里不许有', () => {
  const problems = ratchet(wideLines(SOURCE, MAX_COLUMNS), WIDE_LINES, '文件', '行超宽').filter((p) => !p.startsWith('豁免表过期'))
  assert.deepEqual(problems, [], problems.join('\n'))
  // 按字符数算：161 个汉字算超宽，160 个不算
  assert.deepEqual([...wideLines(new Map([['a.ts', `${'字'.repeat(MAX_COLUMNS)}\n${'字'.repeat(MAX_COLUMNS + 1)}\n`]]), MAX_COLUMNS)], [['a.ts', 1]])
  // 假如没登记的文件里出现超宽的行：失败并点出文件
  const extra = ratchet(wideLines(new Map([...SOURCE, ['scripts/lib/extra.ts', `// ${'x'.repeat(MAX_COLUMNS)}\n`]]), MAX_COLUMNS), WIDE_LINES, '文件', '行超宽').filter((p) => !p.startsWith('豁免表过期'))
  assert.deepEqual(extra, ['文件 scripts/lib/extra.ts 超过上限（现在 1 行超宽），又不在豁免表里'])
  assert.match(ratchet(new Map([['a.ts', 4]]), { 'a.ts': 3 }, '文件', '行超宽')[0]!, /a\.ts 比登记的还多/)
})

// @spec SMT-HYGIENE-012
test('结构豁免表：已经达标的条目要删，变小了的要把数改小', () => {
  const stale = [
    ...ratchet(longFunctions(SOURCE, MAX_FUNCTION_LINES), LONG_FUNCTIONS, '函数', '行'),
    ...shrinkOnly(commandImports(SOURCE), COMMAND_IMPORTS, '命令引了命令'),
    ...ratchet(wideLines(SOURCE, MAX_COLUMNS), WIDE_LINES, '文件', '行超宽'),
  ].filter((p) => p.startsWith('豁免表过期'))
  assert.deepEqual(stale, [], stale.join('\n'))
  // 假如一项已经达标却还留着、另一项变小了没改数：都点出来
  assert.deepEqual(ratchet(new Map([['a.ts#f', 85]]), { 'a.ts#f': 90, 'a.ts#g': 120 }, '函数', '行'), [
    '豁免表过期：a.ts#f 已经变小，把登记的数从 90 改成 85',
    '豁免表过期：a.ts#g 已经达标，请删掉这一项',
  ])
  assert.deepEqual(shrinkOnly([], ['scripts/a.ts → scripts/b.ts'], '命令引了命令'), ['豁免表过期：scripts/a.ts → scripts/b.ts 已经达标，请删掉这一项'])
})
