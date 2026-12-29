/**
 * 入库 Action：扫全部待处理 issue（标签 `annotation`、open、没有 `ingested` / `rejected`）与触发它的那条评论，
 * 鉴权（仓库权限 → 层级）→ 校验（`lib/intake-core.ts`，纯函数）→ 名片（没有快照的作品问一次 OpenAlex）→ 追加 JSONL
 * → git 提交推送（失败退避重试，仍失败标 `retry`）→ 回评（裁决表）→ 标签与关闭。输出 `changed=true|false` 到 `$GITHUB_OUTPUT`。
 * 环境：`GH_TOKEN`、`GH_REPO`（owner/repo）、`OPENALEX_API_KEY`（可选）、`TRIGGER_ISSUE` / `TRIGGER_COMMENT`（事件给的）。
 * 本地试跑：`pnpm intake --dry`（不提交不推、不回评，只打印）。
 * 这个文件管流程：读状态 → 排队 → 处理一条（`processIssue`，回一个带标签的结果）→ 按结果收尾（`announce` 与 `EXIT_RULES`）。
 * 不管规则：一条提交收不收、拒收说什么，都在 `lib/intake-core.ts`。
 */
import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseWorkRef, resolveAnnotations } from 'scholar-meta'
import type { EvidenceAnnotation } from 'scholar-meta'
import { createGitHub } from './lib/github.js'
import type { GhComment, GhIssue, GitHub } from './lib/github.js'
import { createOpenAlex } from './lib/openalex.js'
import type { OpenAlex } from './lib/openalex.js'
import { commitAndPush, realGit } from './lib/git.js'
import type { GitRunner } from './lib/git.js'
import {
  COMMAND_DEFERRED_TEXT, COMMAND_FORM_ID, DEFERRED_TEXT, FORM_ID, HOLD_TEXT, NO_PAYLOAD_TEXT,
  RETRY_ALREADY_TEXT, RETRY_IMPOSSIBLE_TEXT, RETRY_TEXT, notRedoneText,
  parseCommand, parseIssueBody, readRetries, renderReceipt, retryCommandsText, retryDoneMark, submissionWorkKey, tierFor, validateCommand, validateSubmission,
} from './lib/intake-core.js'
import type { Actor, IntakeContext, IntakeResult, Submission } from './lib/intake-core.js'
import {
  REPO_ROOT, appendAssertions, appendWork, canonical, cardSnapshot, findWork, loadActors, loadAssertions, loadBlocklist, loadConfig, loadRoles,
  loadVocab, loadWorks, maskEmails, monthFile, paths, policyOf, rememberActor, sha256,
} from './lib/store.js'
import type { WorkSnapshot } from './lib/store.js'
import { runMain, showHelp } from './lib/cli.js'

export const LABELS = { annotation: 'annotation', ingested: 'ingested', rejected: 'rejected', held: 'held', deferred: 'deferred', retry: 'retry' } as const

export interface IntakeDeps {
  root?: string
  github: GitHub
  openalex: OpenAlex
  /** null ⇒ 不提交不推 */
  git: GitRunner | null
  now?: () => Date
  triggerIssue?: number | null
  triggerComment?: number | null
  /** 只打印，不回评、不改标签、不写文件 */
  dry?: boolean
  log?: (s: string) => void
  sleep?: (ms: number) => Promise<void>
}

export interface IntakeRun { changed: boolean; processed: number[]; skipped: Array<{ issue: number; reason: string }> }

const message = (e: unknown) => (e instanceof Error ? e.message : String(e))
const has = (issue: GhIssue, label: string) => issue.labels.some((l) => l.name === label)

/**
 * 待处理的一条 issue；`commandsOnly` ＝ 已经处理过正文、这次只看评论命令。
 * `only` ＝ 只看这几条评论（触发这次运行的那条、上次没写成要重做的那几条），值是没写成时表单的指纹（第一次看的为 null）；null ⇒ 全部评论。
 * `last` ＝ 这条 issue 这次运行里的最后一回（重做的命令按说出来的先后排，一条 issue 可能分成几回）
 */
interface QueueEntry { issue: GhIssue; commandsOnly: boolean; only: ReadonlyMap<number, string | null> | null; last: boolean }
/** 一个人在这条 issue 上的一次提交（正文或一条评论命令）与它的校验结果 */
interface Voice { actor: Actor; result: IntakeResult }

/**
 * 一次运行里只读一次、各条 issue 共用的东西。`all`（账本加上本次运行已收下的断言）、`works`、`actors`、`run` 随处理往里加；
 * `now` 是整次运行唯一的那个递增时钟。
 */
interface IntakeState {
  deps: IntakeDeps
  root: string
  log: (s: string) => void
  now: () => Date
  gh: GitHub
  config: ReturnType<typeof loadConfig>
  policy: ReturnType<typeof policyOf>
  blocklist: ReturnType<typeof loadBlocklist>
  vocab: ReturnType<typeof loadVocab>
  works: ReturnType<typeof loadWorks>
  actors: ReturnType<typeof loadActors>
  all: EvidenceAnnotation[]
  run: IntakeRun
  /** 这次运行里有命令没写成的已处理 issue：它们的 retry 标签留着 */
  unfinished: Set<number>
  /** 这次运行里名片没问成的作品：同一轮不再问，免得先说的没写成、后说的写成了，下一轮重做时先后颠倒 */
  unreachable: Set<string>
  resolveActor: (login: string) => Promise<Actor | null>
  say: (n: number, body: string) => Promise<void>
  label: (n: number, add: string[], remove: string[]) => Promise<void>
}

/**
 * 处理一条 issue 的结果，九种出口各一个标签。带着收尾要用的东西；`accepted` 是这条 issue 这次收下、已经放进 `all` 的断言。
 * 怎么收尾不在这里定：回评、标签、关闭见 `announce`，撤不撤回、停不停、记成处理过还是跳过见 `EXIT_RULES`。
 */
type IssueOutcome =
  | { exit: 'author_not_found' }
  | { exit: 'no_payload'; code: 'no_payload' | 'bad_json' }
  | { exit: 'work_unresolved' }
  | { exit: 'work_rejected'; author: Actor; body: IntakeResult }
  | { exit: 'held'; accepted: EvidenceAnnotation[] }
  | { exit: 'nothing_new'; duplicates: number; notRedone: string[] }
  | { exit: 'deferred'; accepted: EvidenceAnnotation[]; comments: number[] }
  | { exit: 'retry'; comments: number[] }
  | {
    exit: 'done'; author: Actor; workId: string; results: Voice[]; accepted: EvidenceAnnotation[];
    duplicates: number; heldCommenters: string[]; notRedone: string[]
  }
type Exit = IssueOutcome['exit']

/** 一种出口收尾时的三件事。`rollback` 只有带着 `accepted` 的出口才写得成 true */
type ExitRule<K extends Exit> = {
  /** 把这条 issue 这次收下的断言从本次运行的内存里撤掉（后面的 issue 评不到它） */
  rollback: Extract<IssueOutcome, { exit: K }> extends { accepted: EvidenceAnnotation[] } ? boolean : false
  /** 后面的 issue 不再处理 */
  stop: boolean
  /** 记进运行结果的哪一栏 */
  record: 'processed' | 'skipped'
}

/**
 * 九种出口各自怎么收尾，照现状登记：撤回的只有搁置与延后两种——别的出口（包括推送失败）都不撤，不要统一成都撤；
 * 停下的只有推送失败（推不上去，后面的也推不上去）。推送失败不撤，前提是每次运行都在全新检出上跑、一失败就停：
 * 写在工作区里的那几行随这次运行一起丢掉，下一次从远端的账本重新算，断言编号由内容算出，不会重复。加一种出口而不在这里登记，类型检查不过。
 */
export const EXIT_RULES: { [K in Exit]: ExitRule<K> } = {
  author_not_found: { rollback: false, stop: false, record: 'skipped' },
  no_payload: { rollback: false, stop: false, record: 'skipped' },
  work_unresolved: { rollback: false, stop: false, record: 'skipped' },
  work_rejected: { rollback: false, stop: false, record: 'processed' },
  held: { rollback: true, stop: false, record: 'skipped' },
  nothing_new: { rollback: false, stop: false, record: 'skipped' },
  deferred: { rollback: true, stop: false, record: 'skipped' },
  retry: { rollback: false, stop: true, record: 'skipped' },
  done: { rollback: false, stop: false, record: 'processed' },
}

export async function runIntake(deps: IntakeDeps): Promise<IntakeRun> {
  const state = openState(deps)
  const queue = await buildQueue(state)
  for (const [i, entry] of queue.entries()) {
    let outcome: IssueOutcome
    try {
      outcome = await processIssue(state, entry)
      if (!EXIT_RULES[outcome.exit].stop) await announce(state, entry, outcome)
    } catch (e) {
      // 意外报错（多半是 GitHub 断了一下）：运行照样变红，但这一条与后面还没轮到的命令先记下来，不然下一轮不会再看它们
      return announceStopped(state, queue.slice(i), [`#${entry.issue.number}: ${message(e)}`])
    }
    const rule = EXIT_RULES[outcome.exit]
    if (rule.rollback && 'accepted' in outcome) removeAll(state.all, outcome.accepted)
    if (rule.record === 'processed') state.run.processed.push(entry.issue.number)
    else state.run.skipped.push({ issue: entry.issue.number, reason: outcome.exit === 'no_payload' ? outcome.code : outcome.exit })
    if (rule.stop) { await announceStopped(state, queue.slice(i + 1), [], { entry, outcome }); break }
  }
  return state.run
}

/** 读状态：配置、词表、名片、账本各读一次；备好递增时钟与对 issue 说话、打标签的两个动作（试运行时只打印） */
function openState(deps: IntakeDeps): IntakeState {
  const root = deps.root ?? REPO_ROOT
  const log = deps.log ?? ((s: string) => console.log(s))
  const clock = deps.now ?? (() => new Date())
  // 入库时刻严格递增：处理顺序 ＝ `at` 顺序（同一人先后两条立场才分得出先后）
  let lastAt = 0
  const now = () => { const t = Math.max(clock().getTime(), lastAt + 1); lastAt = t; return new Date(t) }
  const gh = deps.github
  const config = loadConfig(root)
  const policy = policyOf(config)
  const roles = loadRoles(root)
  const blocklist = loadBlocklist(root)
  const vocab = loadVocab(root)
  const works = loadWorks(root)
  const actors = loadActors(root)
  const { assertions: all, bad } = loadAssertions(root)
  if (bad.length > 0) throw new Error(`断言文件有坏行：${bad.map((b) => `${b.file}:${b.line}`).join(', ')}`)
  const run: IntakeRun = { changed: false, processed: [], skipped: [] }

  const actorCache = new Map<string, Actor | null>()
  const resolveActor = async (login: string): Promise<Actor | null> => {
    if (actorCache.has(login)) return actorCache.get(login)!
    const user = await gh.getUser(login)
    if (!user) { actorCache.set(login, null); return null }
    const id = `gh:${user.id}`
    const permission = user.type.toLowerCase() === 'bot' ? 'none' : await gh.getPermission(login)
    const actor: Actor = { id, login: user.login, tier: tierFor(permission, roles, id), type: user.type, created_at: user.created_at }
    actorCache.set(login, actor)
    return actor
  }
  // 回执是公开的，里面会引命令原文与条目：邮箱一律遮掉
  const say = async (n: number, text: string) => {
    const body = maskEmails(text)
    if (deps.dry) log(`[dry] comment #${n}:\n${body}`)
    else await gh.comment(n, body)
  }
  const label = async (n: number, add: string[], remove: string[]) => {
    if (deps.dry) { log(`[dry] labels #${n}: +${add.join(',')} -${remove.join(',')}`); return }
    if (add.length > 0) await gh.addLabels(n, add)
    for (const l of remove) await gh.removeLabel(n, l)
  }
  const marks = { unfinished: new Set<number>(), unreachable: new Set<string>() }
  return { deps, root, log, now, gh, config, policy, blocklist, vocab, works, actors, all, run, ...marks, resolveActor, say, label }
}

/**
 * 排队。待处理：open + annotation − ingested − rejected；外加触发这次运行的那条（评论触发的只看这一条评论；还没处理就关掉的，跑还没写进账本的命令；
 * 已处理过的 issue 改了正文或标签不排——旧命令说的是当时的条目，照新正文再跑一遍会评到别的东西上）；
 * 外加带 `retry` 标签、正文已经处理过的（多半已关闭）：只重做没写成的那几条命令。重做的排在最前——它们说得最早，
 * 排到后面会盖过同一个人后来在别处改的主意。
 */
async function buildQueue(s: IntakeState): Promise<QueueEntry[]> {
  const { gh, deps, log } = s
  const open = (await gh.listIssues({ labels: LABELS.annotation, state: 'open' })).filter((i) => !has(i, LABELS.ingested) && !has(i, LABELS.rejected))
  const isOpen = (n: number) => open.some((i) => i.number === n)
  const redo: Array<{ issue: GhIssue; comment: number; form: string | null }> = []
  for (const issue of await gh.listIssues({ labels: LABELS.retry, state: 'all' })) {
    if (isOpen(issue.number) || !has(issue, LABELS.annotation)) continue
    // 读不到这条 issue 的评论：记录还在，下一轮再做，不挡别的
    const comments = await insist(s, () => gh.listComments(issue.number)).catch((e: unknown) => { log(`#${issue.number} 的评论没读到：${message(e)}`); return null })
    if (!comments) continue
    const { pending, recorded } = readRetries(comments)
    if (pending.size === 0) {
      log(`#${issue.number} 带着 ${LABELS.retry} 标签，但没有要重做的评论记录：跳过`)
      if (recorded) await dropRetry(s, issue.number) // 都有结论了，只是上次没摘掉标签
      continue
    }
    for (const [comment, form] of pending) redo.push({ issue, comment, form })
    const fresh = issue.number === deps.triggerIssue ? deps.triggerComment : null
    if (fresh && !pending.has(fresh)) redo.push({ issue, comment: fresh, form: null })
  }
  const queue: QueueEntry[] = [...redoEntries(redo), ...open.map((issue) => ({ issue, commandsOnly: false, only: null, last: true }))]
  if (deps.triggerIssue && !queue.some((e) => e.issue.number === deps.triggerIssue)) {
    const t = await gh.getIssue(deps.triggerIssue)
    const done = !!t && (has(t, LABELS.ingested) || has(t, LABELS.rejected))
    if (t && has(t, LABELS.annotation) && !t.pull_request && (deps.triggerComment || !done)) {
      const ids = deps.triggerComment ? [deps.triggerComment]
        : (await insist(s, () => gh.listComments(t.number))).map((c) => c.id).filter((id) => !isWritten(s, t.number, id))
      if (ids.length > 0) queue.push({ issue: t, commandsOnly: true, only: new Map(ids.map((id) => [id, null])), last: true })
    }
  }
  return queue
}

/** 这条评论的命令已经写进账本了：不再照现在的正文跑一遍（正文可能改过次序，「第 N 条」指的已经不是当时那一条） */
const isWritten = (s: IntakeState, issue: number, comment: number): boolean =>
  s.all.some((a) => a.source.issue === issue && a.source.comment === comment)

/**
 * 要重做的命令按评论编号（＝说出来的先后）排：同一个人在两条 issue 上先后说的话，重做之后先后不变。
 * 同一条 issue 上挨着的并成一次；一条 issue 分成几次时，最后那次才算这条 issue 做完（`last`）。
 */
function redoEntries(redo: ReadonlyArray<{ issue: GhIssue; comment: number; form: string | null }>): QueueEntry[] {
  const out: Array<QueueEntry & { only: Map<number, string | null> }> = []
  for (const { issue, comment, form } of [...redo].sort((x, y) => x.comment - y.comment)) {
    const prev = out[out.length - 1]
    if (prev?.issue.number === issue.number) { prev.only.set(comment, form); continue }
    for (const e of out) if (e.issue.number === issue.number) e.last = false
    out.push({ issue, commandsOnly: true, only: new Map([[comment, form]]), last: true })
  }
  return out
}

/**
 * 运行提前停下时的收尾：先说没写成的那一条（`stopped`），再管还没轮到的——正文没处理过的下一轮本来就会再排；
 * 只看评论的不会，要把那几条命令记下来。一条没说成不挡后面的；`failures` 里有东西就在最后报错（这次运行变红）。
 */
async function announceStopped(
  s: IntakeState, rest: readonly QueueEntry[], failures: string[], stopped?: { entry: QueueEntry; outcome: IssueOutcome },
): Promise<IntakeRun> {
  const attempt = async (n: number, run: () => Promise<void>) => {
    try { await run() } catch (e) { failures.push(`#${n}: ${message(e)}`) }
  }
  if (stopped) await attempt(stopped.entry.issue.number, () => announce(s, stopped.entry, stopped.outcome))
  for (const later of rest) {
    const { issue, commandsOnly, only } = later
    if (!commandsOnly || !only) continue
    await attempt(issue.number, async () => {
      const isCommand = (c: GhComment) => c.user.type.toLowerCase() !== 'bot' && !['approve', undefined].includes(parseCommand(c.body)?.cmd)
      const comments = (await insist(s, () => s.gh.listComments(issue.number))).filter((c) => only.has(c.id) && isCommand(c)).map((c) => c.id)
      if (comments.length === 0) return
      await announce(s, later, { exit: 'retry', comments })
      s.run.skipped.push({ issue: issue.number, reason: 'retry' })
    })
  }
  if (failures.length > 0) throw new Error(`运行提前停下，有的 issue 没处理完：${failures.join('；')}`)
  return s.run
}

/** 表单的指纹：重做「第 N 条」的命令之前，看表单还是不是当时那一份 */
function formPrint(issue: GhIssue): string {
  const parsed = parseIssueBody(issue.body)
  return parsed.ok ? sha256(canonical(parsed.raw)).slice(0, 12) : '0'.repeat(12)
}

type ContextOf = (source: { issue: number; comment?: number | null; form: string }, at: Date, work_id?: string | null) => IntakeContext

/** 处理一条：校验正文与评论命令、补名片、写入并推送。对 issue 一句话都不说——那是收尾的事；收下的断言已经放进 `s.all`。 */
async function processIssue(s: IntakeState, entry: QueueEntry): Promise<IssueOutcome> {
  const { issue, commandsOnly } = entry
  const n = issue.number
  const t0 = s.now()
  const author = await s.resolveActor(issue.user.login)
  if (!author) return { exit: 'author_not_found' }
  const parsed = parseIssueBody(issue.body)
  if (!parsed.ok) return { exit: 'no_payload', code: parsed.code }
  const submission = parsed.raw as Submission
  const context: ContextOf = (source, at, work_id) =>
    ({ config: s.config, facets: s.vocab.facets, existing: s.all, now: at, source, ...(work_id ? { work_id } : {}) })

  // ① 表单正文
  const results: Voice[] = []
  let body: IntakeResult | null = null
  if (!commandsOnly) {
    body = validateSubmission(submission, author, context({ issue: n, form: FORM_ID }, t0))
    results.push({ actor: author, result: body })
    s.all.push(...body.accepted) // 评论命令要能评到正文刚提出的对象
  }
  const workId = body?.work_id ?? submissionWorkKey(submission)
  if (!workId) return body ? { exit: 'work_rejected', author, body } : { exit: 'work_unresolved' }

  // ② 评论命令
  const { approved, heldCommenters, commands, notRedone } = await readCommands(s, entry, { submission, workId, results, context })
  for (const r of results) for (const a of r.result.accepted) if (!s.all.includes(a)) s.all.push(a)
  const accepted: EvidenceAnnotation[] = results.flatMap((r) => r.result.accepted)

  // ③ 账号太新：搁置等 /approve
  if (body?.held && !approved) return { exit: 'held', accepted }

  const rejectedCount = results.reduce((sum, r) => sum + r.result.rejected.length, 0)
  const duplicates = results.reduce((sum, r) => sum + r.result.duplicates, 0)
  if (commandsOnly && accepted.length === 0 && rejectedCount === 0) return { exit: 'nothing_new', duplicates, notRedone }

  // ④ 名片
  const snapshot = await snapshotFor(s, workId, accepted, t0)
  if (snapshot === 'unreachable') return { exit: 'deferred', accepted, comments: commands }

  // ⑤ 写入 + 提交推送
  if (!(await writeAndPush(s, n, { results, accepted, snapshot, t0 }))) return { exit: 'retry', comments: commands }
  return { exit: 'done', author, workId, results, accepted, duplicates, heldCommenters, notRedone }
}

/** ② 评论命令（`only` 不为空时只看那几条，免得每次运行重复回评）。收下的往 `results` 与 `s.all` 里加；`commands` ＝ 看过的命令是哪几条评论 */
async function readCommands(
  s: IntakeState, { issue, only }: QueueEntry, input: { submission: Submission; workId: string; results: Voice[]; context: ContextOf },
): Promise<{ approved: boolean; heldCommenters: string[]; commands: number[]; notRedone: string[] }> {
  const { submission, workId, results, context } = input
  const n = issue.number
  const comments = await s.gh.listComments(n)
  // 记过要重做的命令带着当时表单的指纹；issue 重新打开、整条重跑时也要认
  const recorded = readRetries(comments).pending
  let approved = false
  const heldCommenters: string[] = []
  const commands: number[] = []
  // 要重做而重做不了的，各记一行原因：上次说过会重试，不能悄悄没了下文
  const skipped = new Map<number, 'gone' | 'held' | 'tier'>()
  for (const [id, form] of only ?? []) if (form !== null) skipped.set(id, 'gone')
  for (const c of comments as GhComment[]) {
    if (only && !only.has(c.id)) continue
    const recordedForm = only?.get(c.id) ?? recorded.get(c.id) ?? null
    if (recordedForm === null && isWritten(s, n, c.id)) continue
    const cmd = parseCommand(c.body)
    if (!cmd) continue
    const commenter = await s.resolveActor(c.user.login)
    if (!commenter || commenter.type.toLowerCase() === 'bot') continue
    if (cmd.cmd === 'approve') { if (commenter.tier === 'maintainer') approved = true; continue }
    if ((cmd.cmd === 'accept' || cmd.cmd === 'reject' || cmd.cmd === 'bind') && commenter.tier === 'contributor') {
      if (skipped.has(c.id)) skipped.set(c.id, 'tier')
      continue
    }
    const formChanged = recordedForm !== null && recordedForm !== formPrint(issue)
    const ctx = context({ issue: n, comment: c.id, form: COMMAND_FORM_ID }, s.now(), workId)
    const r = validateCommand(cmd, { submission, workId, comment: c, formChanged }, commenter, ctx)
    if (r.held) {
      heldCommenters.push(commenter.login)
      if (skipped.has(c.id)) skipped.set(c.id, 'held')
      continue
    }
    skipped.delete(c.id)
    commands.push(c.id)
    results.push({ actor: commenter, result: r })
    // 同一次运行里后面的命令要能看到前面的
    s.all.push(...r.accepted)
  }
  return { approved, heldCommenters, commands, notRedone: [...skipped].map(([id, why]) => notRedoneText(id, why)) }
}

/** ④ 名片：没有快照的作品问一次 OpenAlex；问不成 ⇒ `'unreachable'`（外部源失败 ≠ 论文不存在）；用不着补 ⇒ null */
async function snapshotFor(s: IntakeState, workId: string, accepted: readonly EvidenceAnnotation[], t0: Date): Promise<WorkSnapshot | null | 'unreachable'> {
  if (accepted.length > 0 && !findWork(s.works, workId)) {
    const ref = parseWorkRef(workId)!
    if (s.unreachable.has(workId)) return 'unreachable'
    const card = await s.deps.openalex.fetchCard(ref)
    if (card.kind === 'error') { s.unreachable.add(workId); return 'unreachable' }
    const c = card.kind === 'found' ? card.card : null
    return cardSnapshot(workId, c, t0.toISOString())
  }
  return null
}

/** ⑤ 写入 + 提交推送。推不上去回 false（已经写进文件的不撤）；试运行只打印 */
async function writeAndPush(
  s: IntakeState, n: number, w: { results: Voice[]; accepted: EvidenceAnnotation[]; snapshot: WorkSnapshot | null; t0: Date },
): Promise<boolean> {
  const { deps, root, log, works, actors, run } = s
  const { results, accepted, snapshot, t0 } = w
  const p = paths(root)
  const touched: string[] = []
  if (accepted.length > 0 && !deps.dry) {
    const file = appendAssertions(accepted, t0, root)
    if (file) touched.push(file)
    if (snapshot) { touched.push(appendWork(snapshot, root)); works.set(snapshot.work_id, snapshot) }
    for (const r of results) if (rememberActor(actors, r.actor.id, r.actor.login, t0.toISOString(), root)) touched.push(p.actors)
    if (deps.git) {
      try {
        const r = await commitAndPush({ git: deps.git, paths: [...new Set(touched)], message: `ingest: issue #${n}`, ...(deps.sleep ? { sleep: deps.sleep } : {}) })
        if (r.pushed) run.changed = true
      } catch (e) {
        log(`push failed for #${n}: ${e instanceof Error ? e.message : String(e)}`)
        return false
      }
    } else {
      run.changed = true
    }
  } else if (accepted.length > 0) {
    log(`[dry] would append ${accepted.length} assertions for #${n}`)
    run.changed = true
  }
  return true
}

/** 按结果收尾里对 issue 说与做的那一半。重做的那一条有了结论（不是又没写成、也不是名片没问成）就摘掉 retry，不然每一轮都会再排进来 */
async function announce(s: IntakeState, entry: QueueEntry, o: IssueOutcome): Promise<void> {
  const n = entry.issue.number
  const unfinished = o.exit === 'retry' || o.exit === 'deferred'
  if (entry.commandsOnly && unfinished) s.unfinished.add(n)
  const redone = entry.commandsOnly && has(entry.issue, LABELS.retry) && !unfinished ? [...(entry.only?.keys() ?? [])] : []
  await reply(s, entry, o, redone)
  if (redone.length > 0 && entry.last && !s.unfinished.has(n)) await dropRetry(s, n)
}

/** 摘掉 retry。没摘成只记一笔：该说的都说了，下一轮看到「都有结论了」会再摘 */
async function dropRetry({ label, log }: IntakeState, n: number): Promise<void> {
  try { await label(n, [], [LABELS.retry]) } catch (e) { log(`#${n} 的 ${LABELS.retry} 标签没摘掉：${message(e)}`) }
}

/** 回评、标签、关闭：每种出口一支，少写一种类型检查不过。`redone` ＝ 这次有了结论的重做命令（评论编号），回话里逐条销掉 */
async function reply(s: IntakeState, entry: QueueEntry, o: IssueOutcome, redone: readonly number[]): Promise<void> {
  const { issue, commandsOnly } = entry
  const { deps, gh, say, label, config } = s
  const n = issue.number
  switch (o.exit) {
    case 'author_not_found': case 'work_unresolved':
      if (redone.length > 0) await say(n, `${RETRY_IMPOSSIBLE_TEXT}\n\n${retryDoneMark(redone)}`)
      return
    case 'nothing_new':
      if (redone.length > 0) {
        const why = [...(o.duplicates > 0 ? [RETRY_ALREADY_TEXT] : []), ...o.notRedone].join('\n')
        await say(n, `${why}\n\n${retryDoneMark(redone)}`)
      }
      return
    case 'no_payload':
      if (!commandsOnly) { await say(n, NO_PAYLOAD_TEXT); await label(n, [LABELS.rejected], []); if (!deps.dry) await gh.close(n, 'not_planned') }
      else if (redone.length > 0) await say(n, `${RETRY_IMPOSSIBLE_TEXT}\n\n${retryDoneMark(redone)}`)
      return
    case 'work_rejected':
      await say(n, renderReceipt({ result: o.body, decisions: [], actorLogin: o.author.login }))
      await label(n, [LABELS.rejected], [LABELS.held, LABELS.deferred, LABELS.retry])
      if (!deps.dry) await gh.close(n, 'not_planned')
      return
    case 'held':
      if (!has(issue, LABELS.held)) { await say(n, HOLD_TEXT(config.abuse.min_account_age_days)); await label(n, [LABELS.held], []) }
      return
    case 'deferred':
      if (commandsOnly) return announceCommandRetry(s, issue, o.comments, COMMAND_DEFERRED_TEXT)
      if (!has(issue, LABELS.deferred)) { await say(n, DEFERRED_TEXT); await label(n, [LABELS.deferred], []) }
      return
    case 'retry':
      if (commandsOnly) return announceCommandRetry(s, issue, o.comments)
      if (!has(issue, LABELS.retry)) { await say(n, RETRY_TEXT); await label(n, [LABELS.retry], []) }
      return
    case 'done': return announceDone(s, entry, o, redone)
  }
}

/** 对 GitHub 的一次读写，失败了隔两秒再试，一共三次 */
async function insist<T>({ deps }: IntakeState, run: () => Promise<T>): Promise<T> {
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((done) => { setTimeout(done, ms) }))
  for (let left = 2; ; left--) try { return await run() } catch (e) { if (left === 0) throw e; await sleep(2000) }
}

/**
 * 已处理过的 issue 上命令没写成（推送失败，或名片没问成）：把要重做的评论编号写进回话、标 retry，下一轮照着重做；
 * 都记过了就不再说一遍。这两步丢了命令就找不回来，所以各试三次。
 */
async function announceCommandRetry(s: IntakeState, issue: GhIssue, comments: readonly number[], why?: string): Promise<void> {
  const { gh, say, label } = s
  const n = issue.number
  const { pending } = readRetries(await insist(s, () => gh.listComments(n)))
  const fresh = comments.filter((c) => !pending.has(c))
  if (!has(issue, LABELS.retry)) await insist(s, () => label(n, [LABELS.retry], []))
  if (fresh.length > 0) await insist(s, () => say(n, retryCommandsText(fresh, formPrint(issue), why)))
}

/** ⑥ 回执 + 标签 + 关闭 */
async function announceDone(
  s: IntakeState, { issue, commandsOnly }: QueueEntry, o: Extract<IssueOutcome, { exit: 'done' }>, redone: readonly number[],
): Promise<void> {
  const { deps, gh, say, label, all, policy, blocklist } = s
  const { author, workId, results, accepted, duplicates, heldCommenters } = o
  const n = issue.number
  const decisions = resolveAnnotations(all.filter((a) => a.work_id === workId), policy, { blocklist })
  const merged: IntakeResult = {
    work_id: workId, held: false, duplicates,
    accepted, rejected: results.flatMap((r) => r.result.rejected), ignored: results.flatMap((r) => r.result.ignored),
  }
  let receipt = renderReceipt({ result: merged, decisions, actorLogin: [...new Set(results.map((r) => r.actor.login))].join(' @') || author.login })
  if (heldCommenters.length > 0) receipt += `\n\n账号太新、这次没计入的评论者 / Commenters held (account too new)：${heldCommenters.map((l) => `@${l}`).join(' ')}`
  if (o.notRedone.length > 0) receipt += `\n\n**没有重做的命令 / Not redone**\n${o.notRedone.join('\n')}`
  if (redone.length > 0) receipt += `\n\n${retryDoneMark(redone)}`
  await say(n, receipt)
  if (!commandsOnly) {
    const ok = accepted.length > 0 || duplicates > 0
    await label(n, [ok ? LABELS.ingested : LABELS.rejected], [LABELS.held, LABELS.deferred, LABELS.retry].filter((l) => has(issue, l)))
    if (!deps.dry) await gh.close(n, ok ? 'completed' : 'not_planned')
  }
}

const removeAll = (all: EvidenceAnnotation[], items: readonly EvidenceAnnotation[]) => { for (const a of items) { const i = all.indexOf(a); if (i >= 0) all.splice(i, 1) } }

const USAGE = `用法：pnpm intake [--dry]
  扫待处理的标注 issue：鉴权、校验、补名片、追加到账本、提交推送、回评、打标签并关闭。要出网（GitHub 与外部索引）。
  --dry   只打印，不提交不推送、不回评
  读的环境变量：GH_TOKEN、GH_REPO（owner/repo，两个都必须有）、OPENALEX_API_KEY（可选）、TRIGGER_ISSUE / TRIGGER_COMMENT（工作流给的）
  --help  只打印这段用法，什么都不做`

export async function main(argv: string[] = process.argv.slice(2), env: NodeJS.ProcessEnv = process.env): Promise<number> {
  if (showHelp(argv, USAGE)) return 0
  const dry = argv.includes('--dry')
  const token = env.GH_TOKEN ?? env.GITHUB_TOKEN
  const repo = env.GH_REPO ?? env.GITHUB_REPOSITORY
  if (!token || !repo) { console.error('需要 GH_TOKEN 与 GH_REPO（owner/repo）'); return 2 }
  const run = await runIntake({
    github: createGitHub({ token, repo }),
    openalex: createOpenAlex({ apiKey: env.OPENALEX_API_KEY, log: (m, d) => console.error(m, d) }),
    git: dry ? null : realGit(REPO_ROOT),
    triggerIssue: env.TRIGGER_ISSUE ? Number(env.TRIGGER_ISSUE) : null,
    triggerComment: env.TRIGGER_COMMENT ? Number(env.TRIGGER_COMMENT) : null,
    dry,
  })
  console.log(`processed: ${run.processed.join(', ') || '—'}；skipped: ${run.skipped.map((s) => `#${s.issue}(${s.reason})`).join(', ') || '—'}；changed=${run.changed}`)
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `changed=${run.changed ? 'true' : 'false'}\n`)
  return 0
}

runMain(import.meta.url, main)
