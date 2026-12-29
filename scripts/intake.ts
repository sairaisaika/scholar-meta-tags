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
  COMMAND_FORM_ID, DEFERRED_TEXT, FORM_ID, HOLD_TEXT, NO_PAYLOAD_TEXT, RETRY_ALREADY_TEXT, RETRY_DONE_MARK, RETRY_TEXT,
  parseCommand, parseIssueBody, pendingRetries, renderReceipt, retryCommandsText, submissionWorkKey, tierFor, validateCommand, validateSubmission,
} from './lib/intake-core.js'
import type { Actor, IntakeContext, IntakeResult, Submission } from './lib/intake-core.js'
import {
  REPO_ROOT, appendAssertions, appendWork, cardSnapshot, findWork, loadActors, loadAssertions, loadBlocklist, loadConfig, loadRoles, loadVocab, loadWorks, monthFile, paths, policyOf, rememberActor,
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

const has = (issue: GhIssue, label: string) => issue.labels.some((l) => l.name === label)

/**
 * 待处理的一条 issue；`commandsOnly` ＝ 已经处理过正文、这次只看评论命令。
 * `only` ＝ 只看这几条评论（触发这次运行的那条、上次没写成要重做的那几条）；null ⇒ 全部评论
 */
interface QueueEntry { issue: GhIssue; commandsOnly: boolean; only: ReadonlySet<number> | null }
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
  | { exit: 'nothing_new' }
  | { exit: 'deferred'; accepted: EvidenceAnnotation[] }
  | { exit: 'retry'; comments: number[] }
  | { exit: 'done'; author: Actor; workId: string; results: Voice[]; accepted: EvidenceAnnotation[]; duplicates: number; heldCommenters: string[] }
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
    const outcome = await processIssue(state, entry)
    const rule = EXIT_RULES[outcome.exit]
    await announce(state, entry, outcome)
    if (rule.rollback && 'accepted' in outcome) removeAll(state.all, outcome.accepted)
    if (rule.record === 'processed') state.run.processed.push(entry.issue.number)
    else state.run.skipped.push({ issue: entry.issue.number, reason: outcome.exit === 'no_payload' ? outcome.code : outcome.exit })
    if (rule.stop) { await recordRest(state, queue.slice(i + 1)); break }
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
  const say = async (n: number, body: string) => { if (deps.dry) log(`[dry] comment #${n}:\n${body}`); else await gh.comment(n, body) }
  const label = async (n: number, add: string[], remove: string[]) => {
    if (deps.dry) { log(`[dry] labels #${n}: +${add.join(',')} -${remove.join(',')}`); return }
    if (add.length > 0) await gh.addLabels(n, add)
    for (const l of remove) await gh.removeLabel(n, l)
  }
  return { deps, root, log, now, gh, config, policy, blocklist, vocab, works, actors, all, run, resolveActor, say, label }
}

/**
 * 排队。待处理：open + annotation − ingested − rejected；外加触发这次运行的那条（可能已关闭：只处理触发的那条评论）；
 * 外加带 `retry` 标签、正文已经处理过的（多半已关闭）：只重做没写成的那几条命令。重做的排在最前——它们说得最早，
 * 排到后面会盖过同一个人后来在别处改的主意。
 */
async function buildQueue({ gh, deps, log }: IntakeState): Promise<QueueEntry[]> {
  const open = (await gh.listIssues({ labels: LABELS.annotation, state: 'open' })).filter((i) => !has(i, LABELS.ingested) && !has(i, LABELS.rejected))
  const isOpen = (n: number) => open.some((i) => i.number === n)
  const redo: QueueEntry[] = []
  for (const issue of await gh.listIssues({ labels: LABELS.retry, state: 'all' })) {
    if (isOpen(issue.number) || !has(issue, LABELS.annotation)) continue
    const only = new Set(pendingRetries(await gh.listComments(issue.number)))
    if (only.size === 0) { log(`#${issue.number} 带着 ${LABELS.retry} 标签，但没有要重做的评论记录：跳过`); continue }
    if (issue.number === deps.triggerIssue && deps.triggerComment) only.add(deps.triggerComment)
    redo.push({ issue, commandsOnly: true, only })
  }
  const queue: QueueEntry[] = [...redo, ...open.map((issue) => ({ issue, commandsOnly: false, only: null }))]
  if (deps.triggerIssue && !queue.some((e) => e.issue.number === deps.triggerIssue)) {
    const t = await gh.getIssue(deps.triggerIssue)
    const only = deps.triggerComment ? new Set([deps.triggerComment]) : null
    if (t && has(t, LABELS.annotation) && !t.pull_request) queue.push({ issue: t, commandsOnly: true, only })
  }
  return queue
}

/** 这次运行因推送失败停下时，还没轮到的：正文没处理过的下一轮本来就会再排；只看评论的不会，要把那几条命令记下来 */
async function recordRest(s: IntakeState, rest: readonly QueueEntry[]): Promise<void> {
  for (const entry of rest) {
    if (!entry.commandsOnly || !entry.only) continue
    const comments = (await s.gh.listComments(entry.issue.number))
      .filter((c) => entry.only!.has(c.id) && c.user.type.toLowerCase() !== 'bot' && parseCommand(c.body)).map((c) => c.id)
    if (comments.length === 0) continue
    await announce(s, entry, { exit: 'retry', comments })
    s.run.skipped.push({ issue: entry.issue.number, reason: 'retry' })
  }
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
  const { approved, heldCommenters, commands } = await readCommands(s, entry, { submission, workId, results, context })
  for (const r of results) for (const a of r.result.accepted) if (!s.all.includes(a)) s.all.push(a)
  const accepted: EvidenceAnnotation[] = results.flatMap((r) => r.result.accepted)

  // ③ 账号太新：搁置等 /approve
  if (body?.held && !approved) return { exit: 'held', accepted }

  const rejectedCount = results.reduce((sum, r) => sum + r.result.rejected.length, 0)
  const duplicates = results.reduce((sum, r) => sum + r.result.duplicates, 0)
  if (commandsOnly && accepted.length === 0 && rejectedCount === 0) return { exit: 'nothing_new' }

  // ④ 名片
  const snapshot = await snapshotFor(s, workId, accepted, t0)
  if (snapshot === 'unreachable') return { exit: 'deferred', accepted }

  // ⑤ 写入 + 提交推送
  if (!(await writeAndPush(s, n, { results, accepted, snapshot, t0 }))) return { exit: 'retry', comments: commands }
  return { exit: 'done', author, workId, results, accepted, duplicates, heldCommenters }
}

/** ② 评论命令（`only` 不为空时只看那几条，免得每次运行重复回评）。收下的往 `results` 与 `s.all` 里加；`commands` ＝ 看过的命令是哪几条评论 */
async function readCommands(
  s: IntakeState, { issue, only }: QueueEntry, input: { submission: Submission; workId: string; results: Voice[]; context: ContextOf },
): Promise<{ approved: boolean; heldCommenters: string[]; commands: number[] }> {
  const { submission, workId, results, context } = input
  const n = issue.number
  const comments = await s.gh.listComments(n)
  let approved = false
  const heldCommenters: string[] = []
  const commands: number[] = []
  for (const c of comments as GhComment[]) {
    if (only && !only.has(c.id)) continue
    const cmd = parseCommand(c.body)
    if (!cmd) continue
    const commenter = await s.resolveActor(c.user.login)
    if (!commenter || commenter.type.toLowerCase() === 'bot') continue
    if (cmd.cmd === 'approve') { if (commenter.tier === 'maintainer') approved = true; continue }
    if ((cmd.cmd === 'accept' || cmd.cmd === 'reject' || cmd.cmd === 'bind') && commenter.tier === 'contributor') continue
    commands.push(c.id)
    const r = validateCommand(cmd, { submission, workId, comment: c }, commenter, context({ issue: n, comment: c.id, form: COMMAND_FORM_ID }, s.now(), workId))
    if (r.held) { heldCommenters.push(commenter.login); continue }
    results.push({ actor: commenter, result: r })
    // 同一次运行里后面的命令要能看到前面的
    s.all.push(...r.accepted)
  }
  return { approved, heldCommenters, commands }
}

/** ④ 名片：没有快照的作品问一次 OpenAlex；问不成 ⇒ `'unreachable'`（外部源失败 ≠ 论文不存在）；用不着补 ⇒ null */
async function snapshotFor(s: IntakeState, workId: string, accepted: readonly EvidenceAnnotation[], t0: Date): Promise<WorkSnapshot | null | 'unreachable'> {
  if (accepted.length > 0 && !findWork(s.works, workId)) {
    const ref = parseWorkRef(workId)!
    const card = await s.deps.openalex.fetchCard(ref)
    if (card.kind === 'error') return 'unreachable'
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
  const redone = entry.commandsOnly && has(entry.issue, LABELS.retry) && o.exit !== 'retry' && o.exit !== 'deferred'
  await reply(s, entry, o, redone)
  if (redone) await s.label(entry.issue.number, [], [LABELS.retry])
}

/** 回评、标签、关闭：每种出口一支，少写一种类型检查不过。`redone` ＝ 上次没写成的命令这次做完了，回话里要记一笔 */
async function reply(s: IntakeState, entry: QueueEntry, o: IssueOutcome, redone: boolean): Promise<void> {
  const { issue, commandsOnly } = entry
  const { deps, gh, say, label, config } = s
  const n = issue.number
  switch (o.exit) {
    case 'author_not_found': case 'work_unresolved': return
    case 'nothing_new':
      if (redone) await say(n, `${RETRY_ALREADY_TEXT}\n\n${RETRY_DONE_MARK}`)
      return
    case 'no_payload':
      if (!commandsOnly) { await say(n, NO_PAYLOAD_TEXT); await label(n, [LABELS.rejected], []); if (!deps.dry) await gh.close(n, 'not_planned') }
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
      if (!has(issue, LABELS.deferred)) { await say(n, DEFERRED_TEXT); await label(n, [LABELS.deferred], []) }
      return
    case 'retry':
      if (commandsOnly) return announceCommandRetry(s, issue, o.comments)
      if (!has(issue, LABELS.retry)) { await say(n, RETRY_TEXT); await label(n, [LABELS.retry], []) }
      return
    case 'done': return announceDone(s, entry, o, redone)
  }
}

/** 已处理过的 issue 上命令没写成：把要重做的评论编号写进回话、标 retry，下一轮照着重做；都记过了就不再说一遍 */
async function announceCommandRetry({ gh, say, label }: IntakeState, issue: GhIssue, comments: readonly number[]): Promise<void> {
  const n = issue.number
  const recorded = pendingRetries(await gh.listComments(n))
  if (comments.some((c) => !recorded.includes(c))) await say(n, retryCommandsText([...new Set([...recorded, ...comments])]))
  if (!has(issue, LABELS.retry)) await label(n, [LABELS.retry], [])
}

/** ⑥ 回执 + 标签 + 关闭 */
async function announceDone(s: IntakeState, { issue, commandsOnly }: QueueEntry, o: Extract<IssueOutcome, { exit: 'done' }>, redone: boolean): Promise<void> {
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
  if (redone) receipt += `\n\n${RETRY_DONE_MARK}`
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
