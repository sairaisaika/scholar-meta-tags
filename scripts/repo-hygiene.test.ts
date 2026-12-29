/**
 * 仓库洁净（spec/hygiene.feature）：根目录不堆文件、目录表说全、没有占位文件、文案与导出都有人用、
 * Node 版本只有一个说法、规矩文件不链到仓外、文档不断链。
 * 再加结构棘轮（文件后半）：超长函数、命令互引、页面引脚本侧、超宽的行，以现状为上限，只许变好。
 * 作品页各节互不引入、只收上下文，也在这里查。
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
import { pathToFileURL } from 'node:url'
import { flatten } from '../site/src/i18n/section.js'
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
 * 正则字面量按前一个有效字符判断（前面是运算符、括号、逗号之类或 `return` 等关键字时，`/` 开的是正则），内容一律抹掉；
 * 前面是右括号时看这对括号是不是 `if` / `while` / `for` / `with` 的条件——是的话后面的 `/` 也是正则（`if (a) /x/.test(a)`），否则当除号。
 * 认不出的：右花括号后面另起一句就写的正则（`}\n/x/.test(a)`）当成除号，里面的括号会被数进去。
 */
function stripSource(text: string, blankStrings: boolean): string {
  let out = ''
  let i = 0
  const n = text.length
  // 模板里 `${` 之后要回到代码状态；栈里记每层模板插值开始时的花括号深度
  const templateDepths: number[] = []
  let braces = 0
  // 每个还没关上的圆括号是不是控制语句的条件；最近关上的那一个是不是
  const controlParens: boolean[] = []
  let closedControl = false
  const tail = (): string => { let e = out.length; while (e > 0 && /\s/.test(out[e - 1]!)) e -= 1; return out.slice(Math.max(0, e - 12), e) }
  const regexMayStart = (): boolean => {
    const before = tail()
    if (before === '') return true
    if (before.endsWith(')')) return closedControl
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
    if (c === '(') controlParens.push(/(?<![\w$.])(?:if|while|for|with)$/.test(tail()))
    if (c === ')') closedControl = controlParens.pop() ?? false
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

/** 文案文件住在这里，一节一个 */
const TEXT_DIR = 'site/src/i18n/'
/** 一节文案的问题：缺一种语言的、多出别的东西的，点名文件与键 */
const textProblems = (file: string, section: Readonly<Record<string, unknown>>): string[] => Object.entries(section)
  .filter(([, words]) => {
    const w = (words ?? {}) as Record<string, unknown>
    return Object.keys(w).join() !== 'zh,en' || typeof w.zh !== 'string' || typeof w.en !== 'string' || w.zh === '' || w.en === ''
  })
  .map(([key]) => `${file} 的 ${key} 要先中文、后英文各写一份`)

// @spec SMT-HYGIENE-025
test('文案按节分文件，中英上下挨着：只写了一种语言的点名文件；两节里重名就抛错', async () => {
  const files = FILES.filter((f) => f.startsWith(TEXT_DIR) && f !== `${TEXT_DIR}section.ts`)
  const keys: string[] = []
  for (const file of files) {
    const sections = Object.values(await import(pathToFileURL(join(REPO_ROOT, file)).href) as Record<string, Record<string, unknown>>)
    assert.equal(sections.length, 1, `${file} 要正好放一节`)
    assert.deepEqual(textProblems(file, sections[0]!), [])
    keys.push(...Object.keys(sections[0]!))
  }
  // 每一节都接进了词典，词典里也没有别处来的
  assert.deepEqual(keys.sort(), Object.keys(TEXT.zh).sort())
  const words = { zh: '甲', en: 'a' }
  assert.deepEqual(textProblems('x.ts', { good: words, half: { zh: '甲' }, blank: { zh: '甲', en: '' }, turned: { en: 'a', zh: '甲' } }),
    ['half', 'blank', 'turned'].map((key) => `x.ts 的 ${key} 要先中文、后英文各写一份`))
  assert.deepEqual(flatten({ one: { a: words }, two: { b: words } }, 'en'), { a: 'a', b: 'a' })
  assert.throws(() => flatten({ one: { a: words }, two: { a: words } }, 'zh'), /重名：a（two /)
})

// @spec SMT-HYGIENE-004
test('文案键：每个都在词典变量上被页面直接用到，或按前缀成组用到；两种语言的键相同', () => {
  const keys = Object.keys(TEXT.zh)
  assert.deepEqual(Object.keys(TEXT.en).sort(), [...keys].sort())
  const isPage = (f: string): boolean => f.startsWith('site/src/') && f !== 'site/src/i18n.ts' && !f.startsWith(TEXT_DIR)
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
  'scripts/lib/check-append-only.ts#isRedactionOf': '只追加闸内部判据的是非版，测试用它逐条验「什么算抹名」',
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
// 四样东西以现状为上限登记在下面的豁免表里：超长函数、命令互引、超宽的行、页面引脚本侧。单项与合计都只减不增——
// 多出一项、哪个数变大，测试红；哪一项已经达标或变小了却没改表，测试也红（否则腾出来的余量会被悄悄用掉）。
// 搬家不算新增：文件改名、移动，或把一个文件、一个函数拆开时，表里的条目可以换键、可以拆成几条，只要合计
// （`LONG_FUNCTIONS_TOTAL`、`WIDE_LINES_TOTAL`）不涨；合计只许改小。评审看到合计没动，就知道新出现的键是搬来的，不是新写的。
// 函数是照去掉注释与字符串之后的源码按括号配对数的，不经过编译器（仓里的 TypeScript 没有可调用的解析接口），所以：
//   · 行数从函数头（名字或参数表的左括号）所在行数到函数体收尾的那一行，含内层函数；
//   · 认得的写法：`function 名字(…) {`、方法 `名字(…) {`（名字是 `[…]` 或字符串的也认）、箭头函数；带返回类型的也认，
//     返回类型可以是函数类型（`(): () => void {`）、类型谓词（`x is {…}`）、条件类型，可以跨行，左花括号可以另起一行；
//   · 箭头函数的函数体是表达式时（`=> [ … ]`、`=> h(…)`、`=> a\n  .b()`），行数是估的：到表达式结束为止
//     （同层的逗号、分号、多出来的右括号，或一个上一行已写完、下一行也不是接着写的换行）；
//   · 箭头函数的名字取它被赋给的变量或属性；直接当参数传的没有名字，记成「外层函数名 里的匿名函数」（没有外层的记成「(匿名)」）；
//     名字是字符串的方法记成「(字符串名)」；同一个文件里同名的超长函数不止一个时，按行数从长到短记成 `名字`、`名字@2`……
//   · 会多报的：类型里写的函数类型（`type F = (x) => void`、参数的类型）会被当成函数，通常只有一两行；
//     泛型参数与返回类型里的不算。
//   · 会漏报的（已知，数不出来）：
//       - 表达式体的箭头函数里，换行处上一行以标识符或右括号结尾、下一行以 `in`、`instanceof`、`as`、`satisfies` 这类词接着写的，
//         在那个换行处就算结束，行数会少算；
//       - 正则字面量跟在右花括号后面另起一句（`}\n/[{]/.test(a)`）时括号配对会乱，所在的函数可能数错或数不出来；
//       - `for await (…)` 的条件后面直接跟正则同理；
//       - 用 `new Function(…)`、`eval` 拼出来的函数。
//     这份数法用编译器的语法树对过一遍（41 个正式源码文件、1046 个带函数体的函数，起止行逐个相同），但那只说明现有写法都认得。

/** 一个函数最多多少行 */
const MAX_FUNCTION_LINES = 80
/** 一行最多多少列（按字符数算，一个汉字算一列） */
const MAX_COLUMNS = 160
/** 页面与脚本两侧都要用的常量放这里：页面可以普通引入它，它自己不许引入任何东西 */
const SHARED_RULES = 'scripts/lib/shared-rules.ts'

/**
 * 超过上限而有意留着的函数：`文件#函数名` → 行数与为什么不拆。只剩这两个；别的一律不许超——要加一条就得写出原因，合计也会红。
 */
const KEPT_LONG_FUNCTIONS: Record<string, { lines: number; why: string }> = {
  'scripts/lib/github.ts#createGitHub': { lines: 90, why: '外部端口的工厂：一个闭包里共用令牌、重试与翻页，每个接口都只有几行，拆开要把这些状态逐个传来传去' },
  'scripts/lib/openalex.ts#createOpenAlex': { lines: 85, why: '外部端口的工厂：一个闭包里共用密钥、重试与「没问成」的判法，拆开同样要逐个传' },
}
const LONG_FUNCTIONS: Record<string, number> = Object.fromEntries(Object.entries(KEPT_LONG_FUNCTIONS).map(([key, x]) => [key, x.lines]))

/** 超长函数的合计上限：个数与行数之和。只许改小。 */
const LONG_FUNCTIONS_TOTAL = { count: 2, lines: 175 }

/** 命令文件之间的引入：`引入方 → 被引方`。已经清零，钉为零：几个命令都要用的东西放 scripts/lib/。 */
const COMMAND_IMPORTS: string[] = []

/**
 * 只许定义一处的规则：认它的写法、它住在哪个文件、在那里出现几次。在带注释的原文里找（正则字面量去注释时会被抹掉），
 * 所以注释里也不要把这些写法原样抄一遍。别的文件里出现一次、或住处多出一次，都失败。
 */
const SINGLE_DEFINITIONS: Array<{ rule: string; pattern: RegExp; home: string; times: number; recount?: { file: string; times: number } }> = [
  { rule: '模型 id 的形状', pattern: /\[a-z0-9\]\[a-z0-9\._-\]\{0,63\}/g, home: 'scripts/lib/store.ts', times: 1 },
  // 两次：入库的拼法（cardSnapshot）与冷启动书架的拼法（snapshotOf，摘要置空、作品键从名片里取），并排放着、各留各的名字
  { rule: '名片快照里其他键的拼法', pattern: /\.pmid \? `pmid:\$\{/g, home: 'scripts/lib/store.ts', times: 2 },
  // 贡献包备注的格式住在入库规则库。结构闸的导出读回（lib/check-export.ts）对着账本把「当前生效的建议数」另数一遍，自己又写了一份读法：
  // 这是有名字的第二处（独立核对），次数钉死——格式要改，两处一起改；它改不改成从规则库引，留给维护者定。
  { rule: '备注里回答指纹的读法', pattern: /answer=\(\[0-9a-f\]\{12\}\)/g, home: 'scripts/lib/import-core.ts', times: 1, recount: { file: 'scripts/lib/check-export.ts', times: 1 } },
  { rule: '贡献包断言的来源标记', pattern: /'import\/1'/g, home: 'scripts/lib/import-core.ts', times: 1, recount: { file: 'scripts/lib/check-export.ts', times: 2 } },
  // 入库端与页面都要守这个数：定义只在共享常量文件里；别处拿理由的长度去比一个写死的数，也算又定义了一遍
  { rule: '异议理由最短字数', pattern: /MIN_DISPUTE_REASON\s*=\s*\d+|reason(?:\.trim\(\))?\.length\s*<=?\s*\d+/g, home: SHARED_RULES, times: 1 },
  { rule: '评议的表态清单', pattern: /'endorse',\s*'dispute',\s*'unsure'|'endorse'\s*\|\s*'dispute'\s*\|\s*'unsure'/g, home: SHARED_RULES, times: 1 },
]

/** 行宽上有意留着的：冻结文件（改一个字节就要重出全部贡献包）与文案文件（一句话一行，折开了没法对着读、也没法搜）。照样只许改小。 */
const KEPT_WIDE_LINES: Record<string, { lines: number; why: string }> = {
  'scripts/lib/tagger.ts': { lines: 5, why: '冻结文件' },
  'site/src/i18n/about.ts': { lines: 5, why: '文案' },
  'site/src/i18n/entry.ts': { lines: 1, why: '文案' },
  'site/src/i18n/export-state.ts': { lines: 8, why: '文案' },
  'site/src/i18n/facet-values.ts': { lines: 1, why: '文案' },
  'site/src/i18n/pdf.ts': { lines: 1, why: '文案' },
  'site/src/i18n/questions.ts': { lines: 1, why: '文案' },
  'site/src/i18n/re-extract.ts': { lines: 1, why: '文案' },
  'site/src/i18n/submit.ts': { lines: 1, why: '文案' },
  'site/src/i18n/tag-page.ts': { lines: 1, why: '文案' },
  'site/src/i18n/work.ts': { lines: 9, why: '文案' },
}
/** 其余文件里超过宽度上限的行数：欠账，只许删、只许改小；搬家时可以换键或拆开，合计不许涨。 */
const WIDE_LINES: Record<string, number> = {
  ...Object.fromEntries(Object.entries(KEPT_WIDE_LINES).map(([file, x]) => [file, x.lines])),
  'scripts/abstracts.ts': 10,
  'scripts/check-spec.mjs': 3,
  'scripts/evaluate.ts': 17,
  'scripts/export.ts': 1,
  'scripts/import.ts': 1,
  'scripts/intake.ts': 3,
  'scripts/lib/abstract-runs.ts': 21,
  'scripts/lib/candidates.ts': 3,
  'scripts/lib/check-append-only.ts': 6,
  'scripts/lib/check-data.ts': 7,
  'scripts/lib/check-export.ts': 8,
  'scripts/lib/check-vocab.ts': 1,
  'scripts/lib/export-core.ts': 16,
  'scripts/lib/export-neighbors.ts': 7,
  'scripts/lib/export-run.ts': 4,
  'scripts/lib/import-core.ts': 5,
  'scripts/lib/github.ts': 1,
  'scripts/lib/intake-core.ts': 23,
  'scripts/lib/openalex.ts': 2,
  'scripts/lib/quality-core.ts': 13,
  'scripts/lib/store.ts': 2,
  'scripts/redact.ts': 1,
  'scripts/replay.ts': 5,
  'scripts/sample.ts': 2,
  'scripts/tag.ts': 7,
  'site/build.ts': 1,
  'site/serve.mjs': 2,
  'site/src/candidates.ts': 3,
  'site/src/data.ts': 4,
  'site/src/dom.ts': 3,
  'site/src/draft.ts': 17,
  'site/src/fetching.ts': 1,
  'site/src/neighbors.ts': 3,
  'site/src/pages/about.ts': 3,
  'site/src/pages/home.ts': 5,
  'site/src/pages/tag.ts': 1,
  'site/src/pages/work/candidates.ts': 8,
  'site/src/pages/work/card.ts': 1,
  'site/src/pages/work/context.ts': 2,
  'site/src/pages/work/derived.ts': 3,
  'site/src/pages/work/effect-fields.ts': 3,
  'site/src/pages/work/form.ts': 9,
  'site/src/pages/work/frames.ts': 5,
  'site/src/pages/work/model.ts': 1,
  'site/src/pages/work/status.ts': 13,
  'site/src/side-file.ts': 1,
}

/** 超宽行的合计上限。只许改小。 */
const WIDE_LINES_TOTAL = 292

interface FunctionSpan { name: string; line: number; lines: number }

const ANONYMOUS = '(匿名)'
const STRING_NAMED = '(字符串名)'
const NOT_A_FUNCTION = new Set(['if', 'for', 'while', 'switch', 'catch', 'with', 'await'])
/** 类型里这些词后面的 `{` 开的是对象类型，不是函数体 */
const TYPE_WORD_BEFORE_BRACE = /(?<![\w$.])(?:is|extends|keyof|readonly|infer|asserts)$/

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
  /** 箭头后面的函数体从哪里开始（后面什么都没有就是 -1） */
  const bodyAfterArrow = (i: number): number => { const b = next(i); return b < n ? b : -1 }

  /**
   * 表达式体的箭头函数到哪里为止（估的）：成对的括号整个跳过，走到同层的逗号、分号、多出来的右括号，
   * 或者一个「上一行没写完、下一行也不是接着写」的换行为止。回最后一个属于表达式的字符的位置。
   */
  const expressionEnd = (from: number): number => {
    let last = from
    for (let k = from; k < n; k += 1) {
      const c = code[k]!
      if (c === '(' || c === '[' || c === '{') { if (match[k]! < 0) return last; k = match[k]!; last = k; continue }
      if (c === ')' || c === ']' || c === '}' || c === ',' || c === ';') return last
      if (c === '`') {
        // 模板：字面文字已经抹掉，只剩换行与 `${…}`，整个跳过
        for (k += 1; k < n && code[k] !== '`'; k += 1) if (code[k] === '$' && code[k + 1] === '{' && match[k + 1]! > 0) k = match[k + 1]!
        last = Math.min(k, n - 1)
        continue
      }
      if (c === '\n') {
        const p = prev(k - 1)
        const q = next(k + 1)
        if (!'=>+-*/%&|^?:<,(.!~'.includes(code[p] ?? ';') && !'.?:|&+-*/%=<>^'.includes(code[q] ?? ';')) return last
        continue
      }
      if (!/\s/.test(c)) last = k
    }
    return last
  }

  /** 类型所在的区间（泛型参数、返回类型）：里面写的函数类型不算函数 */
  const typeRegions: Array<[number, number]> = []

  /**
   * 从返回类型的冒号后面往前走，找到函数体；走到不像类型的地方就停。
   * 返回类型里可以有函数类型（`(): () => void {`）：遇到最外层的 `=>` 先记下，接着往后找真正的函数体；
   * 找不到，才把记下的那个 `=>` 当成箭头函数自己的箭头（`(x): T => …`）。两样都像时，`arrowBody` 一并带回，由调用方按函数头定。
   */
  const afterReturnType = (from: number): { body: number; arrow: boolean; arrowBody?: number; typeEnd: number } | null => {
    let angle = 0
    let arrowAt = -1
    const asArrow = (): { body: number; arrow: boolean; typeEnd: number } | null => {
      const body = arrowAt < 0 ? -1 : bodyAfterArrow(arrowAt)
      return body < 0 ? null : { body, arrow: true, typeEnd: arrowAt }
    }
    for (let k = from; k < n; k += 1) {
      const c = code[k]!
      if (c === '(' || c === '[') { if (match[k]! < 0) return asArrow(); k = match[k]!; continue }
      if (c === '{') {
        const p = prev(k - 1)
        const typeLiteral = ':|&<,=(?'.includes(code[p]!) || (code[p] === '>' && code[p - 1] === '=') || TYPE_WORD_BEFORE_BRACE.test(code.slice(Math.max(0, p - 12), p + 1))
        if (!typeLiteral && angle === 0) {
          const arrow = asArrow()
          return { body: k, arrow: false, typeEnd: k, ...(arrow ? { arrowBody: arrow.body } : {}) }
        }
        if (match[k]! < 0) return asArrow()
        k = match[k]!
        continue
      }
      if (c === '<') { angle += 1; continue }
      if (c === '>') {
        if (code[k - 1] !== '=') { angle -= 1; continue }
        if (angle === 0 && arrowAt < 0) arrowAt = k + 1
        continue
      }
      if (c === ';' || c === ')' || c === ']' || c === '}') return asArrow()
      if (angle === 0 && (c === ',' || (c === '=' && code[k + 1] !== '>'))) return asArrow()
      if (c === '\n' && angle === 0) {
        const p = prev(k - 1)
        const q = next(k + 1)
        // 下一行以 `{` 开头：左花括号另起一行的写法
        if (!'|&:<,?'.includes(code[p]!) && !'|&={?:'.includes(code[q] ?? ' ')) return asArrow()
      }
    }
    return asArrow()
  }

  /** 箭头函数或匿名 function 被赋给了谁 */
  const assignedName = (end: number): string => {
    const before = code.slice(Math.max(0, end - 240), end)
    const m = /([A-Za-z_$][\w$]*)\s*(?::[^=;,(){}]*)?=\s*(?:async\s+)?(?:<[^()]*>\s*)?$/.exec(before)
      ?? /([A-Za-z_$][\w$]*)\s*:\s*(?:async\s+)?(?:<[^()]*>\s*)?$/.exec(before)
    return m ? m[1]! : ANONYMOUS
  }

  const found = new Map<number, FunctionSpan & { start: number; end: number }>()
  /** `block`：函数体是 `{…}`（到配对的右花括号为止）；否则是表达式体（估到表达式结束） */
  const add = (body: number, name: string, start: number, block: boolean): void => {
    if (found.has(body) || (block && match[body]! < 0)) return
    const end = block ? match[body]! : expressionEnd(body)
    found.set(body, { name, line: lineAt[start]!, lines: lineAt[end]! - lineAt[start]! + 1, start, end })
  }
  const addArrow = (body: number, name: string, start: number): void => add(body, name, start, code[body] === '{')
  for (let i = 0; i < n; i += 1) {
    if (code[i] !== '(' || match[i]! < 0) continue
    const after = next(match[i]! + 1)
    let hit: { body: number; arrow: boolean; arrowBody?: number; typeEnd?: number } | null = null
    if (code[after] === '{') hit = { body: after, arrow: false }
    else if (code.startsWith('=>', after)) { const body = bodyAfterArrow(after + 2); hit = body < 0 ? null : { body, arrow: true } }
    else if (code[after] === ':') hit = afterReturnType(after + 1)
    if (hit === null) continue
    // 左括号前面的词：先跳过泛型参数（里面的 `=>` 不是尖括号）
    let j = prev(i - 1)
    let generic: [number, number] | null = null
    if (j >= 0 && code[j] === '>' && code[j - 1] !== '=') {
      const close = j
      for (let depth = 0; j >= 0; j -= 1) {
        if (code[j] === '>' && code[j - 1] !== '=') depth += 1
        else if (code[j] === '<') { depth -= 1; if (depth === 0) break }
      }
      if (j >= 0) generic = [j, close]
      j = prev(j - 1)
    }
    let w = j + 1
    while (w > 0 && /[\w$]/.test(code[w - 1]!)) w -= 1
    const word = code.slice(w, j + 1)
    // 名字不是一个词的方法：`[Symbol.iterator]() {`、`'my-method'() {`（字符串已被抹成一对引号）
    let name = word
    let start = w
    if (word === '' && j >= 0 && code[j] === ']' && match[j]! >= 0) { start = match[j]!; name = code.slice(start, j + 1).replace(/\s+/g, '') }
    else if (word === '' && j >= 1 && (code[j] === '\'' || code[j] === '"') && code[j - 1] === code[j]) { start = j - 1; name = STRING_NAMED }
    const headless = name === '' || NOT_A_FUNCTION.has(name)
    // 返回类型里有 `=>`、函数头又不像函数声明或方法：那个 `=>` 是箭头函数自己的
    if (!hit.arrow && headless && hit.arrowBody !== undefined) hit = { body: hit.arrowBody, arrow: true }
    if (hit.typeEnd !== undefined) typeRegions.push([after + 1, hit.typeEnd])
    if (hit.arrow) { addArrow(hit.body, assignedName(word === 'async' ? w : i), i); continue }
    if (headless) continue
    if (generic) typeRegions.push(generic)
    add(hit.body, name === 'function' ? assignedName(w) : name, start, true)
  }
  // 只有一个参数、没加括号的箭头函数
  for (const m of code.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)\s*=>/g)) {
    const body = bodyAfterArrow(m.index + m[0].length)
    if (body >= 0) addArrow(body, assignedName(code.slice(0, m.index).replace(/async\s+$/, '').length), m.index)
  }
  const inType = (at: number): boolean => typeRegions.some(([from, to]) => at >= from && at < to)
  const all = [...found.values()].filter((f) => !inType(f.start)).sort((a, b) => a.start - b.start)
  // 没名字的：借最里面那个有名字的外层函数来叫
  return all.map(({ name, line, lines, start, end }) => {
    if (name !== ANONYMOUS) return { name, line, lines }
    const outer = all.filter((o) => o.name !== ANONYMOUS && o.start < start && o.end > end).pop()
    return { name: outer ? `${outer.name} 里的匿名函数` : ANONYMOUS, line, lines }
  })
}

type Sources = ReadonlyMap<string, string>

/**
 * 每个文件里超过上限的函数：`文件#函数名` → 行数。同一个文件里同名的超长函数不止一个时，按行数从长到短编号：
 * 最长的是 `文件#函数名`，其次 `文件#函数名@2`、`@3`……——新写的超长函数不能躲在已登记的同名函数后面。
 */
function longFunctions(sources: Sources, limit: number): Map<string, number> {
  const long = new Map<string, number>()
  for (const [file, text] of sources) {
    const byName = new Map<string, number[]>()
    for (const span of functionSpans(stripSource(text, true))) {
      if (span.lines > limit) byName.set(span.name, [...(byName.get(span.name) ?? []), span.lines])
    }
    for (const [name, sizes] of byName) {
      sizes.sort((a, b) => b - a).forEach((lines, at) => long.set(`${file}#${name}${at === 0 ? '' : `@${at + 1}`}`, lines))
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

/** 豁免表的合计对照合计上限：涨了报「超了」（搬家只许换键，不许净增）；降了没改上限报「过期」 */
function totalProblems(total: number, cap: number, what: string): string[] {
  if (total > cap) return [`${what}合计 ${total}，超过合计上限 ${cap}：豁免表只许换键或拆开（搬家），不许净增`]
  if (total < cap) return [`豁免表过期：${what}合计已经降到 ${total}，把合计上限从 ${cap} 改成 ${total}`]
  return []
}
const sum = (table: Readonly<Record<string, number>>): number => Object.values(table).reduce((a, b) => a + b, 0)
/** 报「不在豁免表里」时附上的话：搬家怎么改表 */
const MOVE_HINT = '\n（是搬家——文件改名、移动、拆开——就把豁免表里原来的键换成新的，合计不许涨；不是搬家，就改到上限以内）'
/** 三个合计（超长函数的个数、行数，超宽的行数）对照各自的上限 */
const totalsProblems = (): string[] => [
  ...totalProblems(Object.keys(LONG_FUNCTIONS).length, LONG_FUNCTIONS_TOTAL.count, '超长函数的个数'),
  ...totalProblems(sum(LONG_FUNCTIONS), LONG_FUNCTIONS_TOTAL.lines, '超长函数的行数'),
  ...totalProblems(sum(WIDE_LINES), WIDE_LINES_TOTAL, '超宽的行数'),
]

interface ImportEdge { from: string; source: string; target: string; typeOnly: boolean }

/**
 * 一批文件里的每一处引入（静态 import、转出、动态 import、require）；target 是相对仓根的位置，`.js` 对回 `.ts`。
 * 动态引入的来源写在单引号、双引号或不带 `${…}` 的反引号里的都认；带插值的、用变量的读不出指向哪里（页面源码里不许有，见 pageBoundaryProblems）。
 */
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
    for (const m of code.matchAll(/(?<![\w$.])(?:import|require)\s*\(\s*(['"`])((?:(?!\$\{)[^'"`\n])+)\1\s*\)/g)) edges.push({ from, source: m[2]!, target: resolve(from, m[2]!), typeOnly: false })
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

/** 库引命令：scripts/lib/ 里的文件引入了 scripts/ 顶层的命令文件（命令借它转一手就绕过了上面那条）。现状是零，钉为零 */
function libCommandImports(sources: Sources): string[] {
  const pairs = importEdges(sources).filter((e) => e.from.startsWith('scripts/lib/') && isCommand(e.target)).map((e) => `${e.from} → ${e.target}`)
  return [...new Set(pairs)].sort()
}

/** 只许定义一处的规则在一批文件里的现状：不在住处的、住处次数不对的，都报出来；登记了「另数一遍」的那个文件按登记的次数算，多了少了都报 */
function singleDefinitionProblems(sources: Sources, rules: typeof SINGLE_DEFINITIONS): string[] {
  const problems: string[] = []
  for (const { rule, pattern, home, times, recount } of rules) {
    for (const [file, text] of sources) {
      const n = (text.match(pattern) ?? []).length
      if (file === home) { if (n !== times) problems.push(`「${rule}」在 ${home} 里应当出现 ${times} 次，现在 ${n} 次`) }
      else if (file === recount?.file) { if (n !== recount.times) problems.push(`「${rule}」在另数一遍的 ${file} 里登记的是 ${recount.times} 次，现在 ${n} 次（改成从 ${home} 引入了就把这一项登记删掉）`) }
      else if (n > 0) problems.push(`「${rule}」只许定义在 ${home}，${file} 里又写了 ${n} 次（改成从那里引入）`)
    }
    if (!sources.has(home)) problems.push(`「${rule}」的住处 ${home} 不在了`)
    if (recount && !sources.has(recount.file)) problems.push(`「${rule}」登记的另数一遍的 ${recount.file} 不在了`)
  }
  return problems
}

/** 现状对照「只许删」的清单 */
function shrinkOnly(actual: readonly string[], allowed: readonly string[], what: string): string[] {
  return [
    ...actual.filter((id) => !allowed.includes(id)).map((id) => `${what}：${id}，又不在豁免表里`),
    ...allowed.filter((id) => !actual.includes(id)).map((id) => `豁免表过期：${id} 已经达标，请删掉这一项`),
  ]
}

/** 页面源码对脚本侧只许引类型（共享常量文件除外）；共享常量文件自己零引入；页面源码里动态引入的来源必须是写死的字符串 */
function pageBoundaryProblems(sources: Sources): string[] {
  const problems: string[] = []
  for (const [file, text] of sources) {
    if (!file.startsWith('site/src/')) continue
    // 字符串抹掉之后，写死的来源只剩一对引号；别的（变量、带插值的模板）读不出指向哪里，查不了就不许写
    const opaque = [...stripSource(text, true).matchAll(/(?<![\w$.])(?:import|require)\s*\(\s*(?!(?:''|""|``)\s*\))/g)].length
    if (opaque > 0) problems.push(`页面源码 ${file} 里有 ${opaque} 处动态引入的来源不是写死的字符串，查不出它引了什么`)
  }
  for (const e of importEdges(sources)) {
    if (e.from === SHARED_RULES) problems.push(`共享常量文件 ${SHARED_RULES} 不许引入任何东西，它引了 ${e.source}`)
    else if (e.from.startsWith('site/src/') && e.target.startsWith('scripts/') && e.target !== SHARED_RULES && !e.typeOnly) {
      problems.push(`页面源码 ${e.from} 以普通 import 引入了脚本侧的 ${e.target}（只许 import type，或引 ${SHARED_RULES}）`)
    }
  }
  return problems
}

/** 作品页：拼装在 `WORK_PAGE`，一节一个文件放在 `WORK_SECTIONS` 下；几节共用的零件登记在 `WORK_SHARED`，各节只许引这几个 */
const WORK_PAGE = 'site/src/pages/work.ts'
const WORK_SECTIONS = 'site/src/pages/work/'
const WORK_SHARED = ['context.ts', 'saved.ts', 'votes.ts', 'effect-fields.ts'].map((name) => WORK_SECTIONS + name)

/** 作品页各节的边界：节与节互不引入（只引类型也不行），不回头引拼装文件与别的页面；别处不越过拼装文件引某一节；每节导出的函数先收上下文；上下文的字段只读 */
function workSectionProblems(sources: Sources): string[] {
  const problems: string[] = []
  for (const e of importEdges(sources)) {
    const inside = e.from.startsWith(WORK_SECTIONS)
    if (inside && e.target.startsWith('site/src/pages/') && !WORK_SHARED.includes(e.target)) problems.push(`作品页的一节 ${e.from} 引入了 ${e.target}（各节只许引共用的零件，别的从上下文拿）`)
    if (!inside && e.from !== WORK_PAGE && e.target.startsWith(WORK_SECTIONS)) problems.push(`${e.from} 越过 ${WORK_PAGE} 引入了 ${e.target}`)
  }
  for (const [file, text] of sources) {
    if (!file.startsWith(WORK_SECTIONS)) continue
    const code = stripSource(text, true)
    if (!WORK_SHARED.includes(file)) {
      for (const m of code.matchAll(/^export (?:async )?(?:function|const) (\w+)[^\n]*/gm)) {
        if (!/^export function \w+\(ctx: Work(?:Data|Context)[,)]/.test(m[0])) problems.push(`作品页的一节 ${file} 导出的 ${m[1]} 第一个参数不是上下文`)
      }
    }
    for (const m of code.matchAll(/^export interface (Work\w+)[^\n]*\{\n([\s\S]*?)^\}/gm)) {
      for (const line of m[2]!.split('\n')) if (/^ {2}\S/.test(line) && !/^ {2}readonly /.test(line)) problems.push(`${file} 的 ${m[1]} 有不是只读的字段：${line.trim()}`)
    }
  }
  return problems
}

// @spec SMT-HYGIENE-009
test('超长函数：超过上限又不在豁免表里的，或比登记的还长的，点名报出来', () => {
  const problems = ratchet(longFunctions(SOURCE, MAX_FUNCTION_LINES), LONG_FUNCTIONS, '函数', '行').filter((p) => !p.startsWith('豁免表过期'))
  assert.deepEqual(problems, [], problems.join('\n') + MOVE_HINT)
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
  // 合计：表里净增一项（不是搬家）就超过合计上限
  assert.deepEqual(totalsProblems().filter((p) => !p.startsWith('豁免表过期')), [])
  assert.deepEqual(totalProblems(13, 12, '超长函数的个数'), ['超长函数的个数合计 13，超过合计上限 12：豁免表只许换键或拆开（搬家），不许净增'])
})

/** 函数头的各种写法（`{` 结尾的接函数体；`=>` 结尾的接表达式）与它该叫的名字 */
const HEADS: ReadonlyArray<readonly [head: string, name: string, bodyKind?: 'expression' | 'brace-on-next-line']> = [
  ['function plain(a: number): void {', 'plain'],
  ['function returnsFn(cb: () => void): () => void {', 'returnsFn'],
  ['function returnsFnOfObject(cb: () => void): (x: number) => { a: number } {', 'returnsFnOfObject'],
  ['function isRow(x: unknown): x is { a: number } {', 'isRow'],
  ['function assertsRow(x: unknown): asserts x is { a: number } {', 'assertsRow'],
  ['function conditional<T>(a: T): T extends string ? { s: 1 } : { n: 1 } {', 'conditional'],
  ['function genericFn<T extends (e: Event) => void>(h: T): void {', 'genericFn'],
  ['const holder1 = { [Symbol.iterator]() {', '[Symbol.iterator]'],
  ['const holder2 = { \'my-method\'(): void {', STRING_NAMED],
  ['class Holder3 { async *gen(): AsyncGenerator<number> {', 'gen'],
  ['function braceBelow(a: number): void', 'braceBelow', 'brace-on-next-line'],
  ['function braceBelowBare(a: number)', 'braceBelowBare', 'brace-on-next-line'],
  [`function wideReturn(a: number): { ${Array.from({ length: 80 }, (_, i) => `field${i}: number`).join('; ')} } {`, 'wideReturn'],
  ['function tallReturn(a: number): Promise<\n  | { ok: true }\n  | { ok: false }\n> {', 'tallReturn'],
  ['const arrowBlock = (x: number): number => {', 'arrowBlock'],
  ['const arrowReturnsFn = (x: number): (() => void) => {', 'arrowReturnsFn'],
  ['const arrowList = (x: number): unknown =>', 'arrowList', 'expression'],
  ['const arrowBare = (x: number) =>', 'arrowBare', 'expression'],
  ['const arrowOne = x =>', 'arrowOne', 'expression'],
  ['const holder4 = { render: async (x: number) =>', 'render', 'expression'],
]

/** 把一个函数头接上 `lines` 行的函数体，回源码与这个函数该有的行数 */
function withBody(head: string, kind: 'expression' | 'brace-on-next-line' | undefined, lines: number): { text: string; lines: number } {
  const headLines = head.split('\n').length
  const closers = head.startsWith('const holder') ? ' }' : head.startsWith('class ') ? ' }' : ''
  if (kind === 'expression') return { text: `${head} [\n${'  x,\n'.repeat(lines)}]${closers}\n`, lines: headLines + lines + 1 }
  if (kind === 'brace-on-next-line') return { text: `${head}\n{\n${'  void 0\n'.repeat(lines)}}\n`, lines: headLines + lines + 2 }
  return { text: `${head}\n${'  void 0\n'.repeat(lines)}}${closers}\n`, lines: headLines + lines + 1 }
}

// @spec SMT-HYGIENE-009
test('超长函数的数法：返回函数类型的、类型谓词、条件类型、泛型里带箭头的、名字不是一个词的方法、花括号另起一行的、表达式体的箭头函数都数得出', () => {
  for (const [head, name, kind] of HEADS) {
    // 短的：名字与行数都对；长的：报成超长
    const short = withBody(head, kind, 3)
    assert.deepEqual(functionSpans(stripSource(short.text, true)).filter((f) => f.name === name).map((f) => f.lines), [short.lines], `数错了：${head}`)
    const long = withBody(head, kind, 100)
    assert.deepEqual([...longFunctions(new Map([['a.ts', long.text]]), MAX_FUNCTION_LINES)], [[`a.ts#${name}`, long.lines]], `没报出来：${head}`)
    // 前后各夹一个普通函数：三个都在，互不相扰
    const around = `function before(): void {\n  void 0\n}\n${long.text}function after(): void {\n  void 0\n}\n`
    assert.deepEqual(functionSpans(stripSource(around, true)).filter((f) => ['before', name, 'after'].includes(f.name)).map((f) => `${f.name}:${f.lines}`), ['before:3', `${name}:${long.lines}`, 'after:3'], `夹在中间时数错了：${head}`)
  }
  // 表达式体：链式调用换行接着写的算到最后一行；后面另起一句的不算进来
  const chained = ['const pick = (xs: number[]) => xs', '  .map((x) => x + 1)', '  .filter(Boolean)', 'const other = 1', 'const cond = (a: boolean) => a', '  ? 1', '  : 2', 'const tpl = (a: string) => `', '${a}', '`', 'void [other]'].join('\n')
  assert.deepEqual(functionSpans(stripSource(chained, true)).map((f) => `${f.name}:${f.lines}`), ['pick:3', 'pick 里的匿名函数:1', 'cond:3', 'tpl:3'])
  // 类型里的函数类型：泛型参数与返回类型里的不算函数
  const typed = ['function wrap<T extends (e: Event) => void>(h: T): (e: Event) => void {', '  return h', '}'].join('\n')
  assert.deepEqual(functionSpans(stripSource(typed, true)).map((f) => `${f.name}:${f.lines}`), ['wrap:3'])
  // 条件后面直接跟正则（里面有括号）：不打乱括号配对，后面的函数照样数得出
  const regex = `function withRegex(a: string): boolean {\n  if (a) /[{(]/.test(a)\n  while (a) /[}]/.exec(a)\n${'  void 0\n'.repeat(100)}  return (a.length) / 2 > 1\n}\nfunction next(): void {\n}\n`
  assert.deepEqual(functionSpans(stripSource(regex, true)).map((f) => `${f.name}:${f.lines}`), ['withRegex:105', 'next:2'])
  // 同名的超长函数：各记各的，按行数从长到短编号——新写的躲不到已登记的后面
  const twin = (lines: number): string => `const holder${lines} = { render(): void {\n${'  void 0\n'.repeat(lines - 2)}} }\n`
  const twins = longFunctions(new Map([['a.ts', twin(102) + twin(202) + twin(90) + twin(50)]]), MAX_FUNCTION_LINES)
  assert.deepEqual([...twins], [['a.ts#render', 202], ['a.ts#render@2', 102], ['a.ts#render@3', 90]])
  assert.deepEqual(ratchet(twins, { 'a.ts#render': 202 }, '函数', '行'), ['函数 a.ts#render@2 超过上限（现在 102 行），又不在豁免表里', '函数 a.ts#render@3 超过上限（现在 90 行），又不在豁免表里'])
  // 真实源码里：与已登记的函数同名的、表达式体的、返回函数类型的超长函数，各加一个都要红
  const extraOf = (file: string, text: string): string[] => ratchet(longFunctions(new Map([...SOURCE, [file, SOURCE.get(file)! + text]]), MAX_FUNCTION_LINES), LONG_FUNCTIONS, '函数', '行').filter((p) => !p.startsWith('豁免表过期'))
  const page = 'scripts/lib/github.ts'
  assert.ok(SOURCE.has(page) && `${page}#createGitHub` in LONG_FUNCTIONS, '这几条反例要借一个登记过的函数名')
  assert.deepEqual(extraOf(page, `\nconst other = { createGitHub(): void {\n${'  void 0\n'.repeat(84)}} }\n`), [`函数 ${page}#createGitHub@2 超过上限（现在 86 行），又不在豁免表里`])
  assert.deepEqual(extraOf(page, `\nconst bigSection = (x: number): unknown => [\n${'  x,\n'.repeat(300)}]\n`), [`函数 ${page}#bigSection 超过上限（现在 302 行），又不在豁免表里`])
  assert.deepEqual(extraOf(page, `\nfunction makeHandler(x: number): () => void {\n${'  void x\n'.repeat(100)}  return () => {}\n}\n`), [`函数 ${page}#makeHandler 超过上限（现在 103 行），又不在豁免表里`])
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
  // 动态引入：单引号、双引号、不带插值的反引号都认
  const dynamic = (text: string): string[] => commandImports(new Map([['scripts/extra.ts', text], ['scripts/export.ts', '']]))
  for (const quote of ['\'', '"', '`']) assert.deepEqual(dynamic(`void (await import(${quote}./export.js${quote}))\n`), ['scripts/extra.ts → scripts/export.ts'], `没认出用 ${quote} 写的动态引入`)
  assert.deepEqual(dynamic('const r = require(`./export.js`)\n'), ['scripts/extra.ts → scripts/export.ts'])
  // 库引命令：命令借 lib/ 里的文件转一手同样不行，现状是零，钉为零
  assert.ok([...SOURCE.keys()].some((f) => f.startsWith('scripts/lib/')), '没找到库文件，检查落空了')
  assert.deepEqual(libCommandImports(SOURCE), [], `scripts/lib/ 里的文件不许引入命令文件：${libCommandImports(SOURCE).join('、')}`)
  assert.deepEqual(libCommandImports(new Map([
    ['scripts/export.ts', ''], ['scripts/redact.ts', 'import { runExport } from \'./lib/relay.js\'\nvoid runExport\n'],
    ['scripts/lib/relay.ts', 'export { runExport } from \'../export.js\'\nimport type { X } from \'../redact.js\'\nimport { REPO_ROOT } from \'./store.js\'\nvoid (await import(`../export.js`))\n'],
  ])), ['scripts/lib/relay.ts → scripts/export.ts', 'scripts/lib/relay.ts → scripts/redact.ts'])
})

// @spec SMT-HYGIENE-014
test('同一条规则只定义一处：模型 id 的形状、名片快照的拼法只住在仓库层，别处从那里引入', () => {
  assert.deepEqual(singleDefinitionProblems(SOURCE, SINGLE_DEFINITIONS), [])
  // 假如别的文件又写了一遍，或住处多写了一遍：失败并点出规则与文件
  const again = '\nconst MODEL = /^[a-z0-9][a-z0-9._-]{0,63}$/\n'
  assert.deepEqual(singleDefinitionProblems(new Map([...SOURCE, ['scripts/extra.ts', again]]), SINGLE_DEFINITIONS), [
    '「模型 id 的形状」只许定义在 scripts/lib/store.ts，scripts/extra.ts 里又写了 1 次（改成从那里引入）',
  ])
  assert.deepEqual(singleDefinitionProblems(new Map([...SOURCE, ['scripts/lib/store.ts', SOURCE.get('scripts/lib/store.ts')! + again]]), SINGLE_DEFINITIONS), [
    '「模型 id 的形状」在 scripts/lib/store.ts 里应当出现 1 次，现在 2 次',
  ])
  const alias = '\nconst other = (c: { pmid: string | null }) => (c.pmid ? `pmid:${c.pmid}` : null)\n'
  assert.deepEqual(singleDefinitionProblems(new Map([...SOURCE, ['scripts/intake.ts', SOURCE.get('scripts/intake.ts')! + alias]]), SINGLE_DEFINITIONS), [
    '「名片快照里其他键的拼法」只许定义在 scripts/lib/store.ts，scripts/intake.ts 里又写了 1 次（改成从那里引入）',
  ])
  // 登记了「另数一遍」的那一处：次数对得上不报；多写一次、别的文件再写一遍、那个文件没了，都报
  const reread = '\nconst again = (note: string) => /answer=([0-9a-f]{12})/.exec(note)\n'
  assert.deepEqual(singleDefinitionProblems(new Map([...SOURCE, ['scripts/lib/check-export.ts', SOURCE.get('scripts/lib/check-export.ts')! + reread]]), SINGLE_DEFINITIONS), [
    '「备注里回答指纹的读法」在另数一遍的 scripts/lib/check-export.ts 里登记的是 1 次，现在 2 次（改成从 scripts/lib/import-core.ts 引入了就把这一项登记删掉）',
  ])
  assert.deepEqual(singleDefinitionProblems(new Map([...SOURCE, ['scripts/lib/export-core.ts', SOURCE.get('scripts/lib/export-core.ts')! + reread]]), SINGLE_DEFINITIONS), [
    '「备注里回答指纹的读法」只许定义在 scripts/lib/import-core.ts，scripts/lib/export-core.ts 里又写了 1 次（改成从那里引入）',
  ])
  const form = '\nconst isImport = (a: { source: { form: string } }) => a.source.form === \'import/1\'\n'
  assert.deepEqual(singleDefinitionProblems(new Map([...SOURCE, ['scripts/export.ts', SOURCE.get('scripts/export.ts')! + form]]), SINGLE_DEFINITIONS), [
    '「贡献包断言的来源标记」只许定义在 scripts/lib/import-core.ts，scripts/export.ts 里又写了 1 次（改成从那里引入）',
  ])
  assert.deepEqual(singleDefinitionProblems(new Map([['a.ts', 'x']]), [{ rule: 'x', pattern: /x/g, home: 'a.ts', times: 1, recount: { file: 'b.ts', times: 1 } }]), ['「x」登记的另数一遍的 b.ts 不在了'])
  // 住处整个没了：检查不能悄悄落空
  assert.deepEqual(singleDefinitionProblems(new Map(), [{ rule: 'x', pattern: /x/g, home: 'a.ts', times: 1 }]), ['「x」的住处 a.ts 不在了'])
  // 形状不同的另一条规则（候选数字文件的模型 id 更窄）不算同一条
  assert.equal(singleDefinitionProblems(new Map([['scripts/lib/store.ts', SOURCE.get('scripts/lib/store.ts')!], ['scripts/lib/x.ts', 'const M = /^[a-z][a-z0-9-]{1,40}$/\n']]), SINGLE_DEFINITIONS.filter((r) => r.home === 'scripts/lib/store.ts')).length, 0)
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
  assert.match(page('const m = await import(`../../../scripts/lib/store.js`)\n')[0]!, /以普通 import 引入了脚本侧的 scripts\/lib\/store\.ts/)
  // 动态引入的来源不是写死的字符串（变量、带插值的模板）：查不出引了什么，同样失败
  assert.match(page('const m = await import(`../../../scripts/lib/${name}.js`)\n')[0]!, /site\/src\/pages\/x\.ts 里有 1 处动态引入的来源不是写死的字符串/)
  assert.equal(page('const m = await import(where)\n').length, 1)
  assert.deepEqual(page('const m = await import(\'../dom.js\')\nconst k = await import(`../dom.js`)\nconst meta = import.meta.url\n'), [])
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

// @spec SMT-HYGIENE-024
test('作品页一节一个文件：节与节互不引入，只收上下文；加一节只碰新文件与拼装那一行', () => {
  assert.deepEqual(workSectionProblems(SOURCE), [])
  // 检查没有落空：共用零件都在，拼装文件引着每一节，每一节都只有拼装文件在引
  for (const file of WORK_SHARED) assert.ok(SOURCE.has(file), `登记的共用零件 ${file} 不在了`)
  const sections = [...SOURCE.keys()].filter((f) => f.startsWith(WORK_SECTIONS) && !WORK_SHARED.includes(f)).sort()
  assert.ok(sections.length > 0, `${WORK_SECTIONS} 下一节都没找到`)
  // 现有的七节都要在；多出来的不管——加一节不用回来改这份测试
  const present = ['candidates.ts', 'card.ts', 'derived.ts', 'form.ts', 'frames.ts', 'model.ts', 'status.ts'].map((name) => WORK_SECTIONS + name)
  assert.deepEqual(present.filter((f) => !sections.includes(f)), [])
  const assembled = new Set(importEdges(SOURCE).filter((e) => e.from === WORK_PAGE).map((e) => e.target))
  assert.deepEqual(sections.filter((f) => !assembled.has(f)), [])
  assert.match(SOURCE.get(`${WORK_SECTIONS}context.ts`)!, /^export interface WorkContext extends WorkData \{$/m)
  // 加一节：新文件只引上下文，拼装处加一行，别的文件一个字不动——不报
  const section = (imports: string, head: string): string => `${imports}\nexport function extraSection(${head}): HTMLElement {\n  return ctx.app.t\n}\n`
  const withSection = (text: string): string[] => workSectionProblems(new Map([
    ...SOURCE, [WORK_PAGE, `import { extraSection } from './work/extra.js'\n${SOURCE.get(WORK_PAGE)!}`], [`${WORK_SECTIONS}extra.ts`, text],
  ]))
  assert.deepEqual(withSection(section('import type { WorkContext } from \'./context.js\'\nimport { h } from \'../../dom.js\'', 'ctx: WorkContext')), [])
  // 引了另一节（只引类型也算）、回头引拼装文件、引别的页面：各报一条
  for (const target of ['./card.js', '../work.js', '../home.js']) {
    const problems = withSection(section(`import type { x } from '${target}'`, 'ctx: WorkContext'))
    assert.deepEqual(problems, [`作品页的一节 ${WORK_SECTIONS}extra.ts 引入了 ${normalize(join(WORK_SECTIONS, target)).split(sep).join('/').replace(/\.js$/, '.ts')}（各节只许引共用的零件，别的从上下文拿）`])
  }
  assert.deepEqual(withSection(section('', 'app: App')), [`作品页的一节 ${WORK_SECTIONS}extra.ts 导出的 extraSection 第一个参数不是上下文`])
  // 别的页面越过拼装文件引一节、上下文多了能改的字段：都报
  assert.deepEqual(workSectionProblems(new Map([...SOURCE, ['site/src/pages/x.ts', 'import { cardSection } from \'./work/card.js\'\n']])), [`site/src/pages/x.ts 越过 ${WORK_PAGE} 引入了 ${WORK_SECTIONS}card.ts`])
  assert.deepEqual(workSectionProblems(new Map([[`${WORK_SECTIONS}context.ts`, 'export interface WorkData {\n  readonly a: string\n  b: string\n}\n']])), [`${WORK_SECTIONS}context.ts 的 WorkData 有不是只读的字段：b: string`])
})

// @spec SMT-HYGIENE-013
test('超宽的行：每个文件只减不增，没登记的文件里不许有', () => {
  const problems = ratchet(wideLines(SOURCE, MAX_COLUMNS), WIDE_LINES, '文件', '行超宽').filter((p) => !p.startsWith('豁免表过期'))
  assert.deepEqual(problems, [], problems.join('\n') + MOVE_HINT)
  // 按字符数算：161 个汉字算超宽，160 个不算
  assert.deepEqual([...wideLines(new Map([['a.ts', `${'字'.repeat(MAX_COLUMNS)}\n${'字'.repeat(MAX_COLUMNS + 1)}\n`]]), MAX_COLUMNS)], [['a.ts', 1]])
  // 假如没登记的文件里出现超宽的行：失败并点出文件
  const extra = ratchet(wideLines(new Map([...SOURCE, ['scripts/lib/extra.ts', `// ${'x'.repeat(MAX_COLUMNS)}\n`]]), MAX_COLUMNS), WIDE_LINES, '文件', '行超宽').filter((p) => !p.startsWith('豁免表过期'))
  assert.deepEqual(extra, ['文件 scripts/lib/extra.ts 超过上限（现在 1 行超宽），又不在豁免表里'])
  assert.match(ratchet(new Map([['a.ts', 4]]), { 'a.ts': 3 }, '文件', '行超宽')[0]!, /a\.ts 比登记的还多/)
  // 合计：文件搬家时表里换键不算新增（合计不变）；净增一行就超过合计上限
  assert.equal(sum(WIDE_LINES) <= WIDE_LINES_TOTAL, true, totalsProblems().join('\n'))
  const moved = Object.fromEntries(Object.entries(WIDE_LINES).map(([file, count]) => [file === 'site/src/side-file.ts' ? 'site/src/side/file.ts' : file, count]))
  assert.deepEqual(totalProblems(sum(moved), WIDE_LINES_TOTAL, '超宽的行数'), [])
  assert.deepEqual(totalProblems(sum({ ...WIDE_LINES, 'scripts/lib/extra.ts': 1 }), WIDE_LINES_TOTAL, '超宽的行数'), [`超宽的行数合计 ${WIDE_LINES_TOTAL + 1}，超过合计上限 ${WIDE_LINES_TOTAL}：豁免表只许换键或拆开（搬家），不许净增`])
})

// @spec SMT-HYGIENE-012
test('结构豁免表：已经达标的条目要删，变小了的要把数改小', () => {
  const stale = [
    ...ratchet(longFunctions(SOURCE, MAX_FUNCTION_LINES), LONG_FUNCTIONS, '函数', '行'),
    ...shrinkOnly(commandImports(SOURCE), COMMAND_IMPORTS, '命令引了命令'),
    ...ratchet(wideLines(SOURCE, MAX_COLUMNS), WIDE_LINES, '文件', '行超宽'),
    ...totalsProblems(),
  ].filter((p) => p.startsWith('豁免表过期'))
  assert.deepEqual(stale, [], stale.join('\n'))
  // 有意留着的都写了原因
  for (const [key, x] of Object.entries({ ...KEPT_LONG_FUNCTIONS, ...KEPT_WIDE_LINES })) assert.ok(x.why.length > 0 && x.lines > 0, key)
  assert.deepEqual(totalProblems(327, 328, '超宽的行数'), ['豁免表过期：超宽的行数合计已经降到 327，把合计上限从 328 改成 327'])
  // 假如一项已经达标却还留着、另一项变小了没改数：都点出来
  assert.deepEqual(ratchet(new Map([['a.ts#f', 85]]), { 'a.ts#f': 90, 'a.ts#g': 120 }, '函数', '行'), [
    '豁免表过期：a.ts#f 已经变小，把登记的数从 90 改成 85',
    '豁免表过期：a.ts#g 已经达标，请删掉这一项',
  ])
  assert.deepEqual(shrinkOnly([], ['scripts/a.ts → scripts/b.ts'], '命令引了命令'), ['豁免表过期：scripts/a.ts → scripts/b.ts 已经达标，请删掉这一项'])
})
