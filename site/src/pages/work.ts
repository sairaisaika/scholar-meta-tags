/**
 * 作品页 `#/w/<work_key>`：左名片（presentWorkCard）、右「这篇现在被说成什么」（presentCommunityWork）、
 * 模型建议区（灰底、不预选：账本里的模型建议标明「不计票」，另列外部源的分类）、三个问题一屏 + 折叠数字卡 + 折叠人群 / 场景分面、实时验形（intakeOutcomeRows）、
 * 预览（describeLadderGap / previewFrameChange）、提交（预填 issue）、盲复录（matchReExtraction）。
 * 表单只建一次；派生面板（检查 / 预览 / 提交）按输入实时重算。草稿按作品键留在内存里，切语言不丢；同时存在这个标签页的 sessionStorage 里，刷新页面也不丢（关掉标签页就没了，不发给任何人）。
 */
import {
  DEFAULT_COMMUNITY_POLICY, EVIDENCE_DIRECTIONS, EVIDENCE_EFFECT_METRICS, TAG_MAX_LENGTH, buildSynthesisTable, describeLadderGap, matchReExtraction, normalizeTag,
  pickEvidenceView, presentCommunityWork, presentFrameChange, presentFrameNeighborhood, presentIntakeIssues, presentLadderGap, presentWorkCard, previewFrameChange, resolveConcepts,
  summarizeFrames, workRefOfKey,
  type CommunityDecisionView, type EvidenceCommunityWork, type EvidenceDirection, type EvidenceEffectMetric, type EvidenceIntakeIssueCode,
  type EvidenceRecord, type EvidenceWorkCard, type EvidenceWorkRef, type SynthesisContext,
} from 'scholar-meta'
import { type App, exportGap, openalex, routeWork } from '../app.js'
import { inflateNeighborRow, loadNeighbors } from '../neighbors.js'
import { type Candidate, type ForestRow, candidateEffect, candidateForest, loadCandidates } from '../candidates.js'
import { config, findWork, loadSuggestions, policyFile, scopeByTags, tagKeysOf, tagKeysOfRecord, vocab, vocabConcepts } from '../data.js'
import { hasSupporter } from '../tag-ref.js'
import { button, field, h, input, radios, select, set, textarea } from '../dom.js'
import {
  ROW_KINDS, buildItems, effectOf, emptyDraft, emptyReExtract, formIssues, issueLink, kindForMetric, nextRowId, previewRow, reviveDraft, reviveReExtract, summaryOf,
  type Draft, type Item, type ReExtractDraft, type Vote,
} from '../draft.js'
import { fmt } from '../i18n.js'
import { rememberCard } from './home.js'

const drafts = new Map<string, Draft>()
type CandDraft = ReExtractDraft & { open: boolean; filled: boolean; compares: number }
const emptyCand = (): CandDraft => ({ ...emptyReExtract(), open: false, filled: false, compares: 0 })
/** 比对超过这么多次就等于在猜模型的数：记为看过 */
const COMPARE_LIMIT = 3
const candDrafts = new Map<string, Record<number, CandDraft>>()
const triedOpenAlex = new Set<string>()
/** 「再取一次」重画整页时，把已经敲进「加标签」输入框、还没加入的文字带到新画的那一页（作品键 → 文字；用一次就清） */
const carriedTagText = new Map<string, string>()

// ── 草稿存在这个标签页里（sessionStorage）：刷新不丢；隐私模式下存不了就只留在内存里 ──
const storeKey = (workId: string) => `smt-draft:${workId}`
function readSaved(workId: string): { draft: Draft; cands: Record<number, CandDraft> } {
  let raw: unknown = null
  try { raw = JSON.parse(window.sessionStorage.getItem(storeKey(workId)) ?? 'null') } catch { /* 读不了或不是 JSON：当没存过 */ }
  const o = raw && typeof raw === 'object' ? raw as { draft?: unknown; cands?: unknown } : {}
  const cands: Record<number, CandDraft> = {}
  for (const [i, v] of Object.entries(o.cands && typeof o.cands === 'object' ? o.cands as Record<string, unknown> : {})) {
    const c = v as Partial<CandDraft> | null
    if (!c || typeof c !== 'object' || !/^\d+$/.test(i)) continue
    const compares = typeof c.compares === 'number' && Number.isFinite(c.compares) ? c.compares : 0
    // 比对结果与「已填进表单」不留：刷新之后要再比一次
    cands[Number(i)] = { ...reviveReExtract(c), result: null, open: c.open === true, filled: false, compares }
  }
  return { draft: reviveDraft(o.draft), cands }
}
function writeSaved(workId: string, draft: Draft, cands: Record<number, CandDraft>): void {
  try { window.sessionStorage.setItem(storeKey(workId), JSON.stringify({ draft, cands })) } catch { /* 存不了：草稿仍在内存里 */ }
}

/** 每个 issue 最多几条断言（config/smt.config.json 的 abuse.max_assertions_per_issue，规则页上列着同一个数）；读不到就不拦 */
const maxItemsPerIssue = (): number | null => {
  const n = (policyFile as { abuse?: { max_assertions_per_issue?: unknown } }).abuse?.max_assertions_per_issue
  return typeof n === 'number' && Number.isInteger(n) && n > 0 ? n : null
}

export function workPage(app: App, key: string): HTMLElement {
  const { t, m, locale } = app
  const ref = workRefOfKey(key)
  if (!ref) return h('div', { class: 'page work' }, [h('p', { class: 'warn' }, [t.workNotFound]), h('p', {}, [h('a', { href: '#/' }, [t.backHome])])])
  const workRef: EvidenceWorkRef = ref
  const work = findWork(app.data, key)
  const workId = work?.work_id ?? key
  const card: EvidenceWorkCard | null = work?.card ?? app.cards.get(key) ?? null
  const cardSource = work?.card ? t.cardFromExport : card ? t.cardFromOpenAlex : null
  const saved = drafts.has(workId) && candDrafts.has(workId) ? null : readSaved(workId)
  const draft = drafts.get(workId) ?? saved?.draft ?? emptyDraft()
  drafts.set(workId, draft)
  const concepts = app.data?.concepts ?? vocabConcepts()
  const tolerance = app.data?.exp.manifest.policy.row.tolerance ?? DEFAULT_COMMUNITY_POLICY.row.tolerance
  // 导出里没有这一篇，而导出还没到、没取到或不全：不能说成「没有」
  const gap = work ? null : exportGap(app)
  const gapNote = () => (gap === null ? null : h('p', { class: gap === 'loading' ? 'muted' : 'warn', 'data-export-gap': gap }, [gap === 'loading' ? t.loading : gap === 'failed' ? t.workExportFailed : t.workMaybeMissing]))
  const rowId = nextRowId(work)
  const po = { locale }
  const tr = t as unknown as Record<string, string>
  /** 把草稿与候选的盲复录状态写进这个标签页的存储（每次改动之后） */
  const save = () => writeSaved(workId, draft, candDrafts.get(workId) ?? {})
  /**
   * 旁路文件没取到时的「再取一次」：重画这一页（没取成的不留缓存，重画就会重取），留在原来的位置；草稿在内存里，不丢，
   * 敲了一半还没加入的标签也带过去。重画换掉了整页，键盘焦点放到重取的那一节的标题上，不让它掉回页面开头。
   */
  const retrySide = (section: 'frames' | 'candidates' | 'model') => button(t.exportRetry, () => {
    const y = window.scrollY
    if (newTagBox.value) carriedTagText.set(workId, newTagBox.value)
    app.rerender()
    window.scrollTo(0, y)
    const head = document.querySelector<HTMLElement>(`.page.work section.card.${section} > h3`)
    if (head) { head.tabIndex = -1; head.focus({ preventScroll: true }) }
  }, { class: 'vote', 'data-action': 'retry-side' })
  /** 比对出的差异字段：用界面语言写，不显示内部键名 */
  const DIFF_LABEL: Record<string, string> = { direction: t.direction, metric: t.metric, higher_is_better: t.hib, value: t.value, ci_low: t.ciLow, ci_high: t.ciHigh, n: t.n, p_value: t.p, effect: t.diffEffect }
  const diffText = (diffs: readonly string[]) => diffs.map((d) => DIFF_LABEL[d] ?? d).join(t.listSeparator)

  // ── 派生面板 ───────────────────────────────────────────────────────────────
  const issuesBox = h('div', { class: 'card issues', 'aria-live': 'polite' })
  const previewBox = h('div', { class: 'card preview', 'aria-live': 'polite' })
  const submitBox = h('div', { class: 'card submit' })

  function update() {
    const preview = previewRow(draft, workId, card, rowId, concepts)
    const issues = formIssues(draft, tr)
    // 这一篇不在取到的导出里、导出又没取全：已有哪些结果行不知道，`rowId` 只是按「一行都没有」算的，新抄的一行可能撞号——先不让提交
    if (gap !== null && (draft.outcome.trim() || draft.direction || (draft.numbers && effectOf(draft.effect)))) {
      issues.push({ field: 'row', text: gap === 'loading' ? t.rowNeedsExportLoading : t.rowNeedsExport })
    }
    // 引擎验形的问题：词典里有的走 presentIntakeIssues，其余三个是 intakeOutcomeRows 自己的码
    const engineCodes = preview?.codes ?? []
    const known = engineCodes.filter((c): c is EvidenceIntakeIssueCode => c in m.intake)
    const engineTexts = [
      ...presentIntakeIssues(known.map((code) => ({ code, field: `row:${rowId}`, action: 'flagged' as const })), po).map((i) => i.text),
      ...engineCodes.filter((c) => !(c in m.intake)).map((c) => tr[`issue_${c}`] ?? c),
    ]
    const conflict = preview?.derivedDirection && draft.direction && draft.direction !== preview.derivedDirection
      ? fmt(t.directionConflict, { derived: m.direction[preview.derivedDirection] }) : null
    // 引擎验形有任何问题的行，入库时整行被拒（scripts/lib/intake-core.ts 的 checkRow）：引擎的句子有的写「已忽略」，
    // 那是引擎自己的处理；在这个平台上是整行不收——明说，并先拦住，不让人提交了才知道
    const rowRejected = engineTexts.length > 0
    const items = buildItems(draft, rowId, tr)
    const max = maxItemsPerIssue()
    if (max !== null && items.length > max) issues.push({ field: 'limit', text: fmt(t.tooManyItems, { n: items.length, max }) })
    const all = [...issues.map((i) => i.text), ...engineTexts, ...(rowRejected ? [t.rowRejected] : []), ...(conflict ? [conflict] : [])]
    issuesBox.replaceChildren(
      h('h3', {}, [t.issuesTitle]),
      all.length === 0 ? h('p', { class: 'ok' }, [t.noIssues]) : h('ul', { class: 'issue-list' }, all.map((x) => h('li', {}, [x]))),
    )
    renderPreview(preview?.record ?? null, preview?.context ?? null, preview?.conceptIds ?? {})
    renderSubmit(items, issues.length > 0 || rowRejected)
    save()
  }

  function renderPreview(record: EvidenceRecord | null, context: SynthesisContext | null, conceptIds: Partial<Record<string, string>>) {
    const scopeKeys = [...tagKeysOf(work), ...draft.newTags.map((x) => normalizeTag(x)).filter((x): x is string => !!x)]
    const scope = app.data ? scopeByTags(app.data, scopeKeys) : { records: [] as EvidenceRecord[], contexts: [] as SynthesisContext[], scoped: false }
    const current = pickEvidenceView(scope.records)
    const gap = presentLadderGap(describeLadderGap(scope.records, record), { usable: current.usable, total: current.total }, po)
    const scopeText = scope.scoped ? fmt(t.ladderScopeTag, { tags: scopeKeys.join(', '), n: scope.records.length }) : fmt(t.ladderScopeAll, { n: scope.records.length })
    const frames: Node[] = []
    if (record && context) {
      const meta = { concepts, locale, tagsOf: (id: string) => (id === record.id ? scopeKeys : app.data ? tagKeysOfRecord(app.data, id) : []) }
      const before = summarizeFrames(buildSynthesisTable(scope.records, scope.contexts), meta)
      const after = summarizeFrames(buildSynthesisTable([...scope.records, record], [...scope.contexts, context]), meta)
      const changes = presentFrameChange(previewFrameChange(before, after), po).filter((c) => c.changed.length > 0)
      frames.push(changes.length === 0 ? h('p', { class: 'muted' }, [t.framesUnchanged]) : h('ul', { class: 'frames' }, changes.map((c) => h('li', {}, [c.text]))))
      const labels = Object.values(conceptIds).map((id) => { const c = concepts.find((x) => x.id === id); return c ? (c.label[locale] ?? c.label.en ?? id) : id })
      if (labels.length) frames.push(h('p', { class: 'muted' }, [fmt(t.conceptResolved, { list: labels.join(', ') })]))
    } else frames.push(h('p', { class: 'muted' }, [t.framesNone]))
    set(previewBox, [
      h('h3', {}, [t.previewTitle]),
      h('p', { class: 'pending-first' }, [h('strong', {}, [t.pendingFirst]), ' ', m.text.community_pending_hint]),
      h('p', {}, [gap.current_text]),
      gap.with_draft_text ? h('p', {}, [gap.with_draft_text]) : null,
      h('p', {}, [gap.next_text]),
      gap.pooling_text ? h('p', {}, [gap.pooling_text]) : null,
      h('small', { class: 'muted' }, [scopeText]),
      h('h4', {}, [t.framesTitle]),
      ...frames,
      h('p', { class: 'hint' }, [t.synthesisNote]),
    ])
  }

  function renderSubmit(items: Item[], blocked: boolean) {
    if (items.length === 0) { submitBox.replaceChildren(h('h3', {}, [t.submitTitle]), h('p', { class: 'muted' }, [t.submitEmpty])); return }
    const payload = { form: 'annotate/1' as const, work_id: workId, items }
    const summary = summaryOf(items, {
      design: (v) => m.studyDesign[v as keyof typeof m.studyDesign] ?? v,
      direction: (v) => m.direction[v as EvidenceDirection] ?? v,
      metric: (v) => m.metric[v as EvidenceEffectMetric] ?? v,
    })
    const link = issueLink(payload, card?.title ?? workId, summary)
    const status = h('p', { class: 'status', 'aria-live': 'polite' })
    const go = button(t.submitButton, async () => {
      if (link.tooLong) {
        try { await navigator.clipboard.writeText(link.json); status.textContent = t.copyFallback } catch { status.textContent = t.copyFailed }
      }
      window.open(link.url, '_blank', 'noopener')
    }, { class: 'primary', disabled: blocked })
    submitBox.replaceChildren(
      h('h3', {}, [t.submitTitle, ' ', h('small', { class: 'muted' }, [fmt(t.submitCount, { n: items.length })])]),
      h('p', {}, [go]),
      h('small', { class: 'hint' }, [t.submitNote]),
      status,
      h('details', {}, [h('summary', {}, [t.summaryLabel]), h('p', {}, [summary])]),
      h('details', {}, [h('summary', {}, [t.payloadLabel]), h('textarea', { readonly: true, rows: 8, class: 'json' }, [JSON.stringify(payload, null, 2)])]),
    )
  }

  // ── 投票（✓ / ✗ / ？）────────────────────────────────────────────────────────
  // 同一个对象（如 `tag:methylphenidate`）可能在两处各有一组投票按钮（右侧「这篇现在被说成什么」与分组区）：点一处，两处一起重画
  const voteDraws = new Map<string, Set<() => void>>()
  const reasonBoxes = new Map<string, Set<HTMLInputElement>>()
  function voteGroup(subject: string, label: string = subject): HTMLElement {
    const box = h('span', { class: 'votes', role: 'group', 'aria-label': label })
    const redrawAll = () => { reasonBoxes.delete(subject); for (const d of voteDraws.get(subject) ?? []) d() }
    const draw = () => {
      const cur: Vote | undefined = draft.votes[subject]
      const mk = (op: Vote['op'], text: string) => button(text, () => {
        if (cur?.op === op) delete draft.votes[subject]
        else draft.votes[subject] = { op, reason: cur?.reason ?? '' }
        redrawAll(); update()
        // 重画换掉了按钮：把键盘焦点放回这一组里同一个选项
        ;(box.querySelector(`button[data-op="${op}"]`) as HTMLButtonElement | null)?.focus()
      }, { class: 'vote', 'data-op': op, 'aria-pressed': cur?.op === op ? 'true' : 'false' })
      box.replaceChildren(mk('endorse', t.voteEndorse), mk('dispute', t.voteDispute), mk('unsure', t.voteUnsure))
      if (cur?.op === 'dispute') {
        // 同一个对象在两处各有一个理由框：一处输入，另一处同步显示，草稿里只有一份
        const reason = input(cur.reason, (v) => {
          cur.reason = v
          for (const other of reasonBoxes.get(subject) ?? []) if (other !== reason && other.value !== v) other.value = v
          update()
        }, { placeholder: t.disputeReason, 'aria-label': `${t.disputeReason}: ${label}`, class: 'reason' }) as HTMLInputElement
        reasonBoxes.set(subject, new Set([...(reasonBoxes.get(subject) ?? []), reason]))
        box.append(reason)
      }
    }
    voteDraws.set(subject, new Set([...(voteDraws.get(subject) ?? []), draw]))
    draw()
    return box
  }

  // ── 名片 ─────────────────────────────────────────────────────────────────
  function cardSection(): HTMLElement {
    const head = h('h3', {}, [t.cardTitle, cardSource ? h('small', { class: 'muted' }, [' · ', cardSource]) : null])
    if (!card) {
      const status = h('p', { class: 'status', 'aria-live': 'polite' })
      const ask = button(t.askOpenAlex, async () => {
        ask.disabled = true
        status.textContent = t.openAlexSearching
        const r = await openalex().fetchWorkCard(workRef)
        triedOpenAlex.add(key)
        if (r.kind === 'found') { rememberCard(app, key, r.card); app.rerender(); return }
        ask.disabled = false
        status.textContent = r.kind === 'error' ? t.openAlexError : t.openAlexNotFound
      }, { class: 'primary' })
      return h('section', { class: 'card bib' }, [
        head, h('p', {}, [h('strong', {}, [t.cardNone]), ' ', h('code', {}, [workId])]), gapNote(), h('p', { class: 'hint' }, [t.cardNoneHint]),
        h('p', {}, [ask]), h('small', { class: 'hint privacy' }, [t.openAlexPrivacy]), status,
      ])
    }
    const v = presentWorkCard(card, po)
    return h('section', { class: 'card bib' }, [
      head,
      h('h2', { class: 'title' }, [v.title]),
      h('p', {}, [v.meta]),
      // 引擎 0.6.0 的 venue_with_type 模板占位符与 presentWorkCard 传的键不一致（{name} / venue）：这里兜底填上刊名
      v.venue ? h('p', { class: 'muted' }, [v.venue.replace('{name}', card.venue?.name ?? '')]) : null,
      v.type_text ? h('p', {}, [v.type_text, ' ', h('small', { class: 'muted' }, [v.type_hint])]) : null,
      v.cited_text ? h('p', { class: 'muted' }, [v.cited_text]) : null,
      v.retracted_text ? h('p', { class: 'warn' }, [v.retracted_text]) : null,
      h('p', { class: 'muted' }, [h('code', {}, [workId]), card.doi ? h('a', { href: `https://doi.org/${card.doi}`, rel: 'noopener' }, [' doi.org']) : null, v.oa_url ? h('a', { href: v.oa_url, rel: 'noopener' }, [' OA']) : null]),
      v.abstract ? h('details', {}, [h('summary', {}, [t.abstractTitle]), h('p', { class: 'abstract' }, [v.abstract])]) : null,
    ])
  }

  // ── 这篇现在被说成什么 ─────────────────────────────────────────────────────────
  const stateChip = (state: string, text: string) => h('span', { class: `chip ${state}` }, [text, ' ', h('small', { class: 'state' }, [`· ${(m.communityState as Record<string, string>)[state] ?? (m.workTagState as Record<string, string>)[state] ?? state}`])])
  const decisionLine = (d: CommunityDecisionView) => h('small', { class: 'muted block' }, [[d.text, d.quorum_text, d.verification_text, d.re_extractions_text, ...d.issues_text, d.reasons_text].filter(Boolean).join(' · ')])

  function statusSection(): HTMLElement {
    if (!work) return h('section', { class: 'card status-card' }, [h('h3', {}, [t.statusTitle]), gapNote() ?? h('p', { class: 'muted' }, [t.statusNone])])
    const cw = presentCommunityWork(work, po)
    const tagRows = cw.tags.map((x) => h('li', {}, [stateChip(x.state, x.label), h('small', { class: 'muted block' }, [[x.text, x.support_text, x.quorum_text].filter(Boolean).join(' · ')]), voteGroup(`tag:${x.tag_key}`)]))
    // 待定的结果行不在这里写值（盲复录：原值缺省不显示）
    const pendingRows = cw.pending.map((d) => h('li', {}, [stateChip(d.state, d.subject.startsWith('row:') ? d.subject : d.value ?? d.subject), h('small', { class: 'muted block' }, [`${d.kind_text} · ${d.subject}`]), decisionLine(d), voteGroup(d.subject)]))
    const facetRows = cw.facets.map((f) => h('li', {}, [stateChip(f.decision.state, f.text), f.locators.length ? h('small', { class: 'muted block' }, [f.locators.join(' · ')]) : null, decisionLine(f.decision), voteGroup(`facet:${f.facet}`)]))
    const rowRows = cw.rows.map((r) => rowItem(work, r))
    const empty = tagRows.length + pendingRows.length + facetRows.length + rowRows.length === 0
    return h('section', { class: 'card status-card' }, [
      h('h3', {}, [t.statusTitle]),
      empty ? h('p', { class: 'muted' }, [t.statusNone]) : null,
      tagRows.length ? h('h4', {}, [t.tagsTitle]) : null, tagRows.length ? h('ul', { class: 'said' }, tagRows) : null,
      facetRows.length ? h('h4', {}, [t.facetsTitle]) : null, facetRows.length ? h('ul', { class: 'said' }, facetRows) : null,
      rowRows.length ? h('h4', {}, [t.rowsTitle]) : null, rowRows.length ? h('ul', { class: 'said' }, rowRows) : null,
      pendingRows.length ? h('h4', {}, [t.pendingTitle]) : null, pendingRows.length ? h('ul', { class: 'said' }, pendingRows) : null,
      cw.unsure > 0 ? h('p', { class: 'muted' }, [fmt(t.unsureCount, { n: cw.unsure })]) : null,
    ])
  }

  /**
   * 一条结果行：裁决 + 「复录」（认可数字必须盲复录，所以这里不给裸的 ✓）。
   * 原值（数字与方向）缺省不显示——复录表单就在这一行下面，露着就不是盲的了。只写结局、比较、时点与出处，够人回原文找到这一行。
   * 「显示原值」在这一行上和复录面板里各有一个，是同一个开关：点开过就记进 `draft.rowsSeen`，之后对这一行的复录一律 peeked。
   */
  function rowItem(w: EvidenceCommunityWork, r: { row_id: string; text: string; decision: CommunityDecisionView }): HTMLElement {
    const original = w.rows.find((x) => x.row_id === r.row_id)!
    const panel = h('div', { class: 'reextract' })
    const ctx = original.input.context
    const face = h('span', { class: 'row-face' })
    const toggleShown = (from: 'row' | 'panel') => {
      if (draft.rowsShown[r.row_id]) delete draft.rowsShown[r.row_id]
      else { draft.rowsShown[r.row_id] = true; draft.rowsSeen[r.row_id] = true }
      drawFace(); drawPanel(); update()
      // 重画换掉了按钮：把键盘焦点放回刚按的那一个（再按一次就能藏回去）
      ;((from === 'row' ? face : panel).querySelector(`button[data-action="${from === 'row' ? 'show-row' : 'show-row-panel'}"]`) as HTMLButtonElement | null)?.focus()
    }
    const drawFace = () => {
      const shown = draft.rowsShown[r.row_id] === true
      set(face, [
        stateChip(r.decision.state, shown ? `${r.row_id} · ${r.text}` : fmt(t.rowBare, { row: r.row_id, outcome: ctx.outcome, comparison: ctx.comparison, timepoint: ctx.timepoint, locator: ctx.locator })),
        shown ? null : h('small', { class: 'row-hidden', 'data-shown': 'false' }, [' ', t.rowValuesHidden]), ' ',
        button(shown ? t.hideOriginal : t.showOriginal, () => toggleShown('row'), { class: 'vote', 'data-action': 'show-row', 'aria-pressed': shown ? 'true' : 'false' }),
      ])
    }
    const drawPanel = () => {
      const re = draft.reExtract[r.row_id]
      if (!re) { panel.replaceChildren(); return }
      const metricOpts = [{ value: '', label: t.metricUnset }, ...EVIDENCE_EFFECT_METRICS.map((x) => ({ value: x, label: m.metric[x] }))]
      const resultBox = h('div', { class: 'reextract-result', 'aria-live': 'polite' })
      const drawResult = () => set(resultBox, [re.result ? h('p', { class: re.result.match ? 'ok' : 'warn' }, [re.result.match ? t.matchOk : fmt(t.matchDiff, { fields: diffText(re.result.diffs) })]) : null])
      // 改了任何一格：之前的比对结果作废，只清掉结果那一小块（不重画整个面板——重画会换掉输入框，键盘敲到一半焦点就丢了），
      // 再重算要提交的内容并存草稿（比对一致之后又改了数，那条认可不能还留在要提交的内容里）
      const edited = () => { re.result = null; drawResult(); update() }
      const numField = (k: 'value' | 'ci_low' | 'ci_high' | 'n' | 'p_value', label: string) => field(label, input(re[k], (v) => { re[k] = v; edited() }, { inputmode: 'decimal', 'data-field': k }))
      const compare = button(t.compare, () => {
        re.result = matchReExtraction({ effect: original.input.effect, direction: original.input.direction }, { effect: effectOf(re), direction: re.direction || null }, tolerance)
        drawResult(); update()
      }, { class: 'primary' })
      const shown = draft.rowsShown[r.row_id] === true
      const peek = button(shown ? t.hideOriginal : t.showOriginal, () => toggleShown('panel'), { 'data-action': 'show-row-panel', 'aria-pressed': shown ? 'true' : 'false' })
      const cancel = button(t.cancel, () => { delete draft.reExtract[r.row_id]; drawPanel(); update() })
      drawResult()
      set(panel, [
        h('h4', {}, [fmt(t.reExtractTitle, { row: r.row_id })]),
        h('p', { class: 'hint' }, [t.reExtractHint]),
        shown ? h('p', { class: 'original' }, [r.text]) : null,
        re.peeked || draft.rowsSeen[r.row_id] ? h('p', { class: 'warn' }, [t.peeked]) : null,
        h('div', { class: 'grid3' }, [
          field(t.metric, select(metricOpts, re.metric, (v) => { re.metric = v as EvidenceEffectMetric | ''; edited() })),
          numField('value', t.value), numField('ci_low', t.ciLow), numField('ci_high', t.ciHigh), numField('n', t.n), numField('p_value', t.p),
          field(t.hib, select([{ value: '', label: t.hibUnset }, { value: 'true', label: t.hibTrue }, { value: 'false', label: t.hibFalse }], re.higher_is_better, (v) => { re.higher_is_better = v as 'true' | 'false' | ''; edited() })),
          field(t.direction, select([{ value: '', label: '—' }, ...EVIDENCE_DIRECTIONS.map((d) => ({ value: d, label: m.direction[d] }))], re.direction, (v) => { re.direction = v as EvidenceDirection | ''; edited() })),
        ]),
        h('p', { class: 'row' }, [compare, peek, cancel]),
        resultBox,
      ])
    }
    // 打开复录也存一次草稿：填了数还没比对就刷新，面板与填的数都还在
    const start = button(t.reExtract, () => { if (!draft.reExtract[r.row_id]) draft.reExtract[r.row_id] = emptyReExtract(); drawPanel(); update() }, { class: 'vote' })
    const votes = h('span', { class: 'votes', role: 'group' })
    const drawVotes = () => {
      const cur = draft.votes[`row:${r.row_id}`]
      const mk = (op: 'dispute' | 'unsure', label: string) => button(label, () => {
        if (cur?.op === op) delete draft.votes[`row:${r.row_id}`]
        else draft.votes[`row:${r.row_id}`] = { op, reason: cur?.reason ?? '' }
        drawVotes(); update()
      }, { class: 'vote', 'aria-pressed': cur?.op === op ? 'true' : 'false' })
      votes.replaceChildren(start, mk('dispute', t.voteDispute), mk('unsure', t.voteUnsure))
      if (cur?.op === 'dispute') votes.append(input(cur.reason, (v) => { cur.reason = v; update() }, { placeholder: t.disputeReason, 'aria-label': t.disputeReason, class: 'reason' }))
    }
    drawVotes()
    drawFace()
    drawPanel()
    return h('li', {}, [face, decisionLine(r.decision), votes, panel])
  }

  // ── 研究框架与同议题（引擎算的；只圈研究、不合并数字）────────────────────────
  function studyFramesSection(): HTMLElement {
    // 读屏只播报状态行，不把整节读一遍
    const status = h('p', { class: 'muted', 'aria-live': 'polite' }, ['…'])
    const body = h('div', { class: 'frames-body' }, [])
    void Promise.all([loadNeighbors(config.exportPath, workId), loadSuggestions(config.exportPath, workId)]).then(([state, sugg]) => {
      // 打标签器的建议在账本里有对应条目，可以直接投票；名片关键词带来的建议账本里没有，只能由你提成标签
      const inLedger = new Set([
        ...(sugg.status === 'ok' ? sugg.models.flatMap((mo) => mo.tags.map((x) => normalizeTag(x.tag_key) ?? x.tag_key)) : []),
        // 这篇上任何状态的标签（成立、不成立、争议、待定）都已有人或模型提出过，可以直接评议
        ...(work?.tags ?? []).map((x) => normalizeTag(x.tag_key) ?? x.tag_key),
        ...(work?.pending ?? []).map((d) => d.subject).filter((s) => s.startsWith('tag:')).map((s) => s.slice(4)),
      ])
      const suggestionsFailed = sugg.status === 'failed'
      if (state.status === 'failed') { status.className = 'warn'; set(status, [t.studyFramesFailed, ' ', retrySide('frames')]); return }
      if (!state.row) { status.textContent = t.studyFramesNone; return }
      status.textContent = ''
      const concepts = app.data && app.data.concepts.length > 0 ? app.data.concepts : vocabConcepts()
      const v = presentFrameNeighborhood(inflateNeighborRow(state.row, concepts), { locale })
      const chip = (c: { label: string; source: 'community' | 'model'; source_text: string }) => {
        const key = normalizeTag(c.label) ?? ''
        const face = h('span', { class: c.source === 'model' ? 'chip frame-model' : 'chip present', title: c.source_text }, [c.label])
        // 社区确认的、账本里已有的：认可 / 不认可 / 不确定（与右侧同一份草稿，两处联动）
        if (c.source === 'community' || inLedger.has(key)) return h('span', { class: 'frame-chip', 'data-key': key, 'data-action': 'vote' }, [face, voteGroup(`tag:${key}`, c.label)])
        // 建议没取到：分不清哪些在账本里，先不给操作，免得把对已有建议的认可误做成新的提出
        if (suggestionsFailed) return h('span', { class: 'frame-chip', 'data-key': key, 'data-action': 'none' }, [face])
        // 只来自名片关键词的：只能由你提成标签（再点一次拿掉）
        const btn = button(t.studyFramesPropose, () => proposeTag(c.label), { class: 'vote', title: t.studyFramesAddTitle, 'aria-label': `${t.studyFramesAddTitle}: ${c.label}` })
        const sync = () => btn.setAttribute('aria-pressed', draft.newTags.some((x) => normalizeTag(x) === key) ? 'true' : 'false')
        proposeDraws.add(sync); sync()
        return h('span', { class: 'frame-chip', 'data-key': key, 'data-action': 'propose' }, [face, btn])
      }
      const groups = v.groups.map((g) => h('div', { class: 'frame-group', 'data-slot': g.slot }, [h('h4', {}, [g.title]), g.chips.length ? h('p', { class: 'chips' }, g.chips.map(chip)) : h('p', { class: 'muted' }, ['—'])]))
      const rings = v.rings.filter((r) => r.items.length > 0).map((r) => h('div', { class: 'frame-ring', 'data-ring': r.ring }, [
        h('h4', {}, [r.label]), h('p', { class: 'hint' }, [r.help]),
        h('ul', {}, r.items.map((i) => h('li', {}, [
          h('a', { href: routeWork(i.work_id) }, [i.title ?? i.work_id]), ' ', h('small', { class: 'muted' }, [`${i.year ?? '—'} · ${i.primary_text}`]),
          h('br', {}), h('small', { class: 'hint' }, [[...i.slot_texts, ...(i.unknown_text ? [i.unknown_text] : [])].join(' · ')]),
        ]))),
      ]))
      // 全零的行列不画：相近圈里只标了干预、没标结局的研究会带进空行
      const rowsKept = v.map.interventions.map((_, i) => i).filter((i) => v.map.cells[i]!.some((n) => n > 0))
      const colsKept = v.map.outcomes.map((_, j) => j).filter((j) => v.map.cells.some((row) => (row[j] ?? 0) > 0))
      const map = v.map.empty_text || rowsKept.length === 0 ? h('p', { class: 'muted' }, [v.map.empty_text ?? t.studyFramesMapEmpty]) : h('div', { class: 'scroll frame-map-box', tabindex: 0, role: 'region', 'aria-label': v.map.title }, [h('table', { class: 'frame-map' }, [
        // 表宽过屏幕时在自己的框里横向滚动，不把整页撑开
        h('caption', {}, [v.map.title]),
        h('tr', {}, [h('th', {}, ['']), ...colsKept.map((j) => h('th', { scope: 'col' }, [v.map.outcomes[j]!]))]),
        ...rowsKept.map((i) => h('tr', {}, [h('th', { scope: 'row' }, [v.map.interventions[i]!]), ...colsKept.map((j) => h('td', {}, [v.map.cells[i]![j] ? String(v.map.cells[i]![j]) : '']))])),
      ])])
      body.replaceChildren(
        ...(suggestionsFailed ? [h('p', { class: 'warn' }, [t.studyFramesSuggestionsFailed, ' ', retrySide('frames')])] : []),
        h('div', { class: 'frame-groups' }, groups),
        ...(v.other.length ? [h('p', { class: 'hint' }, [t.studyFramesOther]), h('p', { class: 'chips' }, v.other.map(chip))] : []),
        h('p', {}, [v.design_text]),
        ...v.caveat_texts.map((c) => h('p', { class: 'warn small' }, [c])),
        h('h4', {}, [t.studyFramesSame]), h('p', {}, [v.counts_text]),
        ...(rings.length ? rings : [h('p', { class: 'muted' }, [t.studyFramesNoNeighbors])]),
        ...(v.truncated_text ? [h('p', { class: 'muted' }, [v.truncated_text])] : []),
        map, h('p', {}, [v.queue_text]), h('p', { class: 'hint' }, [v.note_text]),
      )
    })
    return h('section', { class: 'card frames' }, [h('h3', {}, [t.studyFramesTitle]), h('p', { class: 'hint' }, [t.studyFramesHint]), status, body])
  }

  // ── 候选数字（模型从摘要读出、未经核对；永不进结果行、永不汇总）────────────────────
  /** 每条候选的盲复录草稿与「看过数字」标记（按作品键 + 序号，切语言不丢；不放进 draft.reExtract——那里的每一条都会变成对结果行的提交） */
  const cands = candDrafts.get(workId) ?? saved?.cands ?? {}
  candDrafts.set(workId, cands)
  function candidatesSection(): HTMLElement {
    const status = h('p', { class: 'muted', 'aria-live': 'polite' }, ['…'])
    const body = h('div', { class: 'cand-body' }, [])
    const metricName = (x: EvidenceEffectMetric) => m.metric[x] ?? x
    const nums = (c: Candidate) => {
      const f = (v: number | null) => (v === null ? t.candNoValue : String(v))
      return [`${f(c.value)}${c.ci_low !== null ? ` [${f(c.ci_low)}, ${f(c.ci_high)}]` : ''}`, c.n !== null ? `n = ${c.n}` : null, c.p_value !== null ? `p = ${c.p_value}` : null].filter(Boolean).join(' · ')
    }
    void Promise.all([loadCandidates(config.exportPath), loadNeighbors(config.exportPath, workId)]).then(([cs, nb]) => {
      if (cs.status === 'failed') { status.className = 'warn'; set(status, [t.candFailed, ' ', retrySide('candidates')]); return }
      const mine = cs.works.get(workId) ?? []
      status.textContent = mine.length === 0 ? t.candNone : ''
      const redraws: Array<() => void> = []
      const items = mine.map((c, i) => {
        const li = h('li', { class: 'cand', 'data-cand': String(i) })
        const draw = () => {
          const re = cands[i]
          const head = fmt(t.candLine, { outcome: c.outcome ?? '—', comparison: c.comparison ?? '—', timepoint: c.timepoint ?? '—', metric: metricName(c.metric) })
          const shown = re?.showing ?? false
          const peek = button(shown ? t.candHide : t.candShow, () => {
            const r = cands[i] ??= emptyCand()
            r.showing = !r.showing; if (r.showing) r.peeked = true
            draw()
          }, { class: 'vote', 'data-action': 'peek' })
          const start = button(t.candReExtract, () => { cands[i] ??= emptyCand(); cands[i]!.open = true; draw() }, { class: 'vote', 'data-action': 'reextract' })
          const panel = re?.open ? blindPanel(c, i, draw) : null
          set(li, [
            h('span', { class: 'chip frame-model' }, [head]), ' ',
            h('small', { class: 'cand-nums', 'data-shown': shown ? 'true' : 'false' }, [shown ? nums(c) : t.candHidden]),
            h('small', { class: 'muted block' }, [fmt(t.candModel, { id: c.model, version: c.version })]),
            re?.peeked ? h('small', { class: 'warn block' }, [t.candPeekedNote]) : null,
            h('span', { class: 'votes' }, [start, peek]),
            panel,
          ])
          save()
        }
        draw()
        redraws.push(draw)
        return li
      })
      // 候选森林图：本篇与它的核心邻居里，同一个结局概念、同一个度量、至少两项研究
      const forests: HTMLElement[] = []
      const shownWorks = new Set<string>([workId])
      if (nb.status === 'ok' && nb.row) {
        const concepts = app.data && app.data.concepts.length > 0 ? app.data.concepts : vocabConcepts()
        const hood = inflateNeighborRow(nb.row, concepts)
        const members = [{ id: workId, title: card?.title ?? workId, here: true }, ...hood.neighbors.filter((x) => x.ring === 'core').map((x) => ({ id: x.work_id, title: x.title ?? x.work_id, here: false }))]
        const groups = new Map<string, { outcome: string; metric: EvidenceEffectMetric; rows: ForestRow[]; ids: string[] }>()
        for (const mem of members) {
          const seen = new Set<string>()
          for (const c of cs.works.get(mem.id) ?? []) {
            if (!c.outcome_id) continue
            const k = `${c.outcome_id}\u0000${c.metric}`
            if (seen.has(k)) continue
            seen.add(k)
            const label = concepts.find((x) => x.id === c.outcome_id)
            const g = groups.get(k) ?? { outcome: label ? (label.label[locale] ?? label.label.en ?? c.outcome_id) : c.outcome_id, metric: c.metric, rows: [], ids: [] }
            g.ids.push(mem.id)
            g.rows.push({ label: mem.title, sub: [c.comparison, c.timepoint].filter(Boolean).join(' · '), value: c.value, lo: c.ci_low, hi: c.ci_high, n: c.n, here: mem.here, href: routeWork(mem.id) })
            groups.set(k, g)
          }
        }
        for (const g of groups.values()) if (g.rows.length >= 2) {
          for (const id of g.ids) shownWorks.add(id)
          const title = fmt(t.candForestTitle, { outcome: g.outcome, metric: metricName(g.metric) })
          forests.push(h('div', { class: 'cand-forest-block', 'data-studies': String(g.rows.length) }, [
            h('h5', {}, [title]), candidateForest(g.rows, g.metric, title),
            g.metric === 'md' ? h('p', { class: 'hint' }, [t.candForestMd]) : null,
          ]))
        }
      }
      const forestBox = h('details', { class: 'cand-forests' }, [
        h('summary', {}, [t.candForestToggle]),
        h('p', { class: 'hint' }, [t.candForestHint]),
        ...(forests.length ? forests : [h('p', { class: 'muted' }, [t.candForestNone])]),
      ])
      // 打开森林图就看到了数字：本篇的候选都记为看过
      forestBox.addEventListener('toggle', () => {
        if (!forestBox.open) return
        // 森林图画出了本篇与同组邻居的数：这些作品的候选都记为看过（到邻居页再盲复录时同样提示）
        for (const id of shownWorks) {
          const store = candDrafts.get(id) ?? {}
          candDrafts.set(id, store)
          ;(cs.works.get(id) ?? []).forEach((_, j) => { (store[j] ??= emptyCand()).peeked = true })
          // 邻居的「看过」也存下：到它的页面、或刷新之后同样算数
          if (id !== workId) writeSaved(id, drafts.get(id) ?? readSaved(id).draft, store)
        }
        for (const d of redraws) d()
      })
      body.replaceChildren(...(items.length ? [h('ul', { class: 'said cands' }, items)] : []), ...(mine.length || forests.length ? [forestBox] : []))
    })
    return h('section', { class: 'card candidates' }, [h('h3', {}, [t.candTitle]), h('p', { class: 'hint' }, [t.candHint]), status, body])
  }

  /**
   * 候选的盲复录：你自己抄，比对只说哪些字段不同；比对后把你抄的（不是模型的）填进表单。
   * 看过数字（「看数字」、打开候选森林图、或比对超过 {COMPARE_LIMIT} 次——那等于在猜）之后不再给「填进表单」：盲复录不再是盲的。
   */
  function blindPanel(c: Candidate, i: number, redraw: () => void): HTMLElement {
    const re = cands[i]!
    const metricOpts = [{ value: '', label: t.metricUnset }, ...EVIDENCE_EFFECT_METRICS.map((x) => ({ value: x, label: m.metric[x] }))]
    // 改了任何一格：之前的比对结果作废，结果与「填进表单」一起拿掉（不重画整块，免得输入框丢焦点）
    const resultBox = h('div', { class: 'cand-result' })
    const edited = () => { re.result = null; re.filled = false; resultBox.replaceChildren() }
    const numField = (k: 'value' | 'ci_low' | 'ci_high' | 'n' | 'p_value', label: string) => field(label, input(re[k], (v) => { re[k] = v; edited() }, { inputmode: 'decimal', 'data-field': k }))
    const out = h('div', { class: 'reextract' })
    const compare = button(t.compare, () => {
      re.result = matchReExtraction({ effect: candidateEffect(c), direction: c.direction }, { effect: effectOf(re), direction: re.direction || null }, tolerance)
      re.compares++
      if (re.compares > COMPARE_LIMIT) re.peeked = true
      redraw()
    }, { class: 'primary', 'data-action': 'compare' })
    const fill = button(t.candFill, () => {
      // 结局、对照、时间点取这条候选的（模型读的文字，提交前请核对）；没有的清空，不留上一次填的
      draft.outcome = c.outcome ?? ''
      if (re.direction) draft.direction = re.direction
      draft.numbers = true
      draft.effect = { ...draft.effect, metric: re.metric, value: re.value, ci_low: re.ci_low, ci_high: re.ci_high, n: re.n, p_value: re.p_value, higher_is_better: re.higher_is_better }
      draft.context.comparison = c.comparison ? c.comparison.replace(/^vs\.?\s+/i, '') : ''
      draft.context.timepoint = c.timepoint ?? ''
      // 行的数据类型跟度量走（与表单里选度量时一样）
      const k = kindForMetric(re.metric)
      if (k) draft.context.kind = k
      re.filled = true
      app.rerender()
    }, { 'data-action': 'fill' })
    // 取消只清掉输入；「看过数字」的标记留着
    const cancel = button(t.cancel, () => { cands[i] = { ...emptyCand(), peeked: re.peeked }; redraw() })
    if (re.result) set(resultBox, [
      h('p', { class: re.result.match ? 'ok' : 'warn', 'data-result': re.result.match ? 'match' : 'diff' }, [re.result.match ? t.candMatchOk : fmt(t.candMatchDiff, { fields: diffText(re.result.diffs) })]),
      re.peeked ? h('p', { class: 'warn' }, [t.candNoFill]) : h('p', {}, [fill]),
      re.filled ? h('p', { class: 'ok' }, [t.candFilled]) : null,
    ])
    set(out, [
      h('h4', {}, [fmt(t.candReExtractTitle, { outcome: c.outcome ?? '—' })]),
      h('p', { class: 'hint' }, [t.candReExtractHint]),
      h('div', { class: 'grid3' }, [
        field(t.metric, select(metricOpts, re.metric, (v) => { re.metric = v as EvidenceEffectMetric | ''; edited() })),
        numField('value', t.value), numField('ci_low', t.ciLow), numField('ci_high', t.ciHigh), numField('n', t.n), numField('p_value', t.p),
        field(t.hib, select([{ value: '', label: t.hibUnset }, { value: 'true', label: t.hibTrue }, { value: 'false', label: t.hibFalse }], re.higher_is_better, (v) => { re.higher_is_better = v as 'true' | 'false' | ''; edited() })),
        field(t.direction, select([{ value: '', label: '—' }, ...EVIDENCE_DIRECTIONS.map((d) => ({ value: d, label: m.direction[d] }))], re.direction, (v) => { re.direction = v as EvidenceDirection | ''; edited() })),
      ]),
      h('p', { class: 'row' }, [compare, cancel]),
      resultBox,
    ])
    return out
  }

  // ── 模型建议（灰底、不预选）──────────────────────────────────────────────────
  let newTagBox: HTMLInputElement
  /** 由分组区调用：把一个标签当成你提出的放进表单，再点一次拿掉（表单建好之后才有） */
  let proposeTag: (raw: string) => void = () => {}
  /** 分组区「认可并提出」按钮的重画：表单里的新标签变了就跟着变 */
  const proposeDraws = new Set<() => void>()
  function modelSection(): HTMLElement {
    const items = card ? [...card.topics.map((x) => x.display_name), ...card.keywords, ...card.mesh] : []
    const seen = new Set<string>()
    const chips = items.filter((x) => { const k = normalizeTag(x); if (!k || seen.has(k)) return false; seen.add(k); return true })
      .map((x) => button(x, () => { newTagBox.value = x; newTagBox.dispatchEvent(new Event('input')); newTagBox.focus() }, { class: 'chip model' }))
    // 账本里的模型建议（导出的旁路文件）：异步取这一篇所在的那一片；标明「不计票」，点一下只填输入框
    const ledger = h('div', { class: 'ledger-suggestions', 'aria-live': 'polite' }, [h('p', { class: 'muted' }, ['…'])])
    void loadSuggestions(config.exportPath, workId).then((state) => {
      if (state.status === 'failed') { ledger.replaceChildren(h('p', { class: 'warn' }, [t.modelLedgerFailed, ' ', retrySide('model')])); return }
      const models = state.models
      if (models.length === 0) { ledger.replaceChildren(h('p', { class: 'muted' }, [t.modelLedgerNone])); return }
      ledger.replaceChildren(...models.flatMap((mo) => [
        h('p', { class: 'hint model-line' }, [fmt(t.modelLedgerLine, { id: mo.id, version: mo.version ? fmt(t.modelLedgerVersion, { v: mo.version }) : '', n: mo.tags.length })]),
        h('p', { class: 'chips' }, mo.tags.map((x) => {
          const b = button(x.label, () => { newTagBox.value = x.label; newTagBox.dispatchEvent(new Event('input')); newTagBox.focus() }, { class: 'chip model', 'data-model': mo.id })
          if (x.confidence !== null) b.append(' ', h('small', { class: 'state' }, [`${Math.round(x.confidence * 100)}%`]))
          return b
        })),
      ]))
    })
    return h('section', { class: 'card model' }, [
      h('h3', {}, [t.modelTitle]),
      h('h4', {}, [t.modelLedgerTitle]), h('p', { class: 'hint' }, [t.modelLedgerHint]), ledger,
      h('h4', {}, [t.modelExternalTitle]), h('p', { class: 'hint' }, [t.modelHint]),
      chips.length ? h('p', { class: 'chips' }, chips) : h('p', { class: 'muted' }, [t.modelNone]),
    ])
  }

  // ── 三个问题 ───────────────────────────────────────────────────────────────
  function formSection(): HTMLElement {
    // Q1 标签
    const tagList = h('ul', { class: 'newtags' })
    const tagLive = h('small', { class: 'hint block', 'aria-live': 'polite' })
    const facetWords = new Set(Object.values(vocab.facets).flatMap((f) => f.values).map((v) => normalizeTag(v)).filter(Boolean))
    const drawTags = () => {
      tagList.replaceChildren(...draft.newTags.map((raw, i) => h('li', {}, [
        h('span', { class: 'chip new' }, [raw, ' ', h('small', { class: 'state' }, [`· ${normalizeTag(raw) ?? '?'}`])]),
        button(t.remove, () => { draft.newTags.splice(i, 1); drawTags(); update() }, { class: 'vote' }),
      ])))
      for (const d of proposeDraws) d()
    }
    const live = (raw: string) => {
      const key = normalizeTag(raw)
      if (!raw.trim()) { tagLive.replaceChildren(); return }
      // 归一不出键有两种原因，分开说：太长，或去掉符号之后什么都不剩
      if (!key) { tagLive.textContent = raw.trim().length > TAG_MAX_LENGTH ? fmt(t.tagTooLong, { max: TAG_MAX_LENGTH }) : t.tagInvalid; return }
      const n = app.data?.tags.get(key)?.works.size ?? 0
      const parts = [fmt(t.normalisedAs, { key }), n > 0 ? fmt(t.sameKeyCount, { n }) : t.sameKeyNone]
      // 这篇已经带着这个标签（任何状态，含待定）：说出来，免得不知情地再加一条
      const mine = work?.tags.find((x) => (normalizeTag(x.tag_key) ?? x.tag_key) === key)
      const minePending = !mine && (work?.pending ?? []).some((d) => d.subject === `tag:${key}` && hasSupporter(d))
      if (mine || minePending) parts.push(fmt(t.tagAlreadyOnWork, { state: mine ? m.workTagState[mine.state] : m.communityState.pending }))
      const words = key.split(' ').filter((w) => facetWords.has(w) || facetWords.has(w.replace(/-/g, '_')))
      if (facetWords.has(key) || facetWords.has(key.replace(/ /g, '_'))) parts.push(fmt(t.facetWord, { word: raw.trim() }))
      else if (words.length) parts.push(fmt(t.facetWord, { word: words[0]! }))
      tagLive.textContent = parts.join(' · ')
    }
    // 「再取一次」之前敲了一半的标签：接着放回输入框，下面的提示也跟着写出来
    const carried = carriedTagText.get(workId) ?? ''
    carriedTagText.delete(workId)
    const tagBox = input(carried, live, { placeholder: t.newTagPlaceholder, 'aria-label': t.newTag, 'data-focus': 'newtag' })
    newTagBox = tagBox
    if (carried) live(carried)
    const add = () => {
      const raw = tagBox.value.trim()
      const key = normalizeTag(raw)
      if (!key) return
      if (!draft.newTags.some((x) => normalizeTag(x) === key)) draft.newTags.push(raw)
      tagBox.value = ''; live(''); drawTags(); update()
    }
    proposeTag = (raw: string) => {
      const key = normalizeTag(raw)
      if (!key) return
      const at = draft.newTags.findIndex((x) => normalizeTag(x) === key)
      if (at >= 0) draft.newTags.splice(at, 1)
      else draft.newTags.push(raw.trim())
      drawTags(); update()
    }
    tagBox.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add() } })
    drawTags()
    const q1 = h('fieldset', { class: 'q' }, [
      h('legend', {}, [t.q1]), h('p', { class: 'hint' }, [t.q1Hint]),
      tagList,
      h('div', { class: 'row' }, [tagBox, button(t.addTag, add)]),
      tagLive,
    ])

    // Q2 研究设计（不预选）+ 出处
    const designValues = vocab.facets.design?.values ?? []
    const locatorBox = h('div', { class: 'locator' })
    const drawLocator = () => locatorBox.replaceChildren(...(draft.design ? [
      field(t.designLocator, input(draft.designLocator, (v) => { draft.designLocator = v; update() }, { placeholder: t.locatorPlaceholder, required: true })),
      button(t.voteClear, () => { draft.design = null; draft.designLocator = ''; drawDesign(); drawLocator(); update() }, { class: 'vote' }),
    ] : []))
    const designBox = h('div', {})
    const drawDesign = () => designBox.replaceChildren(radios('design', designValues.map((v) => ({
      value: v, label: m.studyDesign[v as keyof typeof m.studyDesign] ?? v, hint: m.studyDesignMeaning[v as keyof typeof m.studyDesignMeaning] ?? null,
    })), draft.design, (v) => { draft.design = v; drawLocator(); update() }))
    drawDesign(); drawLocator()
    const otherFacets = Object.entries(vocab.facets).filter(([k]) => k !== 'design').map(([k, f]) => field(
      f.label[locale] ?? f.label.en ?? k,
      // 选项用界面语言写（页面词典里的 `fv_<值>`）；词表新加的值还没有译名时，退回值本身
      select([{ value: '', label: t.facetUnset }, ...f.values.map((v) => ({ value: v, label: tr[`fv_${v}`] ?? v.replace(/_/g, ' ') }))], draft.facets[k] ?? '', (v) => { draft.facets[k] = v || null; update() }),
    ))
    const q2 = h('fieldset', { class: 'q' }, [
      h('legend', {}, [t.q2]), h('p', { class: 'hint' }, [t.q2Hint]),
      designBox, locatorBox,
      h('details', { class: 'more' }, [h('summary', {}, [t.moreFacets]), h('div', { class: 'grid3' }, otherFacets)]),
    ])

    // Q3 主结局偏向哪边 + 数字卡
    const hibHint = h('small', { class: 'hint block' })
    const drawHibHint = () => {
      const ids = resolveConcepts({ outcome: draft.outcome }, concepts)
      const c = ids.outcome ? concepts.find((x) => x.id === ids.outcome) : null
      const def = c?.default_higher_is_better
      hibHint.textContent = def === true || def === false ? fmt(t.hibDefault, { v: def ? t.hibTrue : t.hibFalse }) : ''
      if (c?.default_kind && !draft.context.kind) { draft.context.kind = c.default_kind; kindSel.value = c.default_kind }
    }
    const outcomeBox = input(draft.outcome, (v) => { draft.outcome = v; drawHibHint(); update() }, { placeholder: t.outcomePlaceholder, required: true, 'data-focus': 'outcome' })
    const directionBox = radios('direction', EVIDENCE_DIRECTIONS.map((d) => ({ value: d, label: m.direction[d] })), draft.direction || null, (v) => { draft.direction = v as EvidenceDirection; update() })
    const locator = input(draft.locator, (v) => { draft.locator = v; update() }, { placeholder: t.locatorPlaceholder })
    const quote = textarea(draft.quote, (v) => { draft.quote = v.slice(0, 300); update() }, { maxlength: 300, rows: 2 })

    const metricSel = select([{ value: '', label: t.metricUnset }, ...EVIDENCE_EFFECT_METRICS.map((x) => ({ value: x, label: m.metric[x] }))], draft.effect.metric, (v) => {
      draft.effect.metric = v as EvidenceEffectMetric | ''
      const k = kindForMetric(draft.effect.metric)
      if (k) { draft.context.kind = k; kindSel.value = k }
      update()
    })
    const kindSel = select([{ value: '', label: '—' }, ...ROW_KINDS.map((k) => ({ value: k, label: k }))], draft.context.kind, (v) => { draft.context.kind = v as typeof draft.context.kind; update() })
    const numField = (k: 'value' | 'ci_low' | 'ci_high' | 'n' | 'p_value', label: string) => field(label, input(draft.effect[k], (v) => { draft.effect[k] = v; update() }, { inputmode: 'decimal' }))
    const ctxField = (k: 'comparison' | 'population' | 'timepoint' | 'unit' | 'analysis', label: string, placeholder?: string) =>
      field(label, input(draft.context[k], (v) => { draft.context[k] = v; update() }, { placeholder: placeholder ?? null }))
    const numbers = h('details', { class: 'more numbers', open: draft.numbers }, [
      h('summary', {}, [t.numbersToggle]),
      h('p', { class: 'hint' }, [t.numbersHint]),
      h('div', { class: 'grid3' }, [
        field(t.metric, metricSel), numField('value', t.value), numField('ci_low', t.ciLow), numField('ci_high', t.ciHigh), numField('n', t.n), numField('p_value', t.p),
      ]),
      field(t.hib, radios('hib', [{ value: 'true', label: t.hibTrue }, { value: 'false', label: t.hibFalse }], draft.effect.higher_is_better || null, (v) => { draft.effect.higher_is_better = v as 'true' | 'false'; update() })),
      hibHint,
      field(t.hibReason, input(draft.effect.hibReason, (v) => { draft.effect.hibReason = v; update() })),
      h('div', { class: 'grid3' }, [
        ctxField('comparison', t.comparison, t.comparisonPlaceholder), ctxField('population', t.population, t.populationPlaceholder), ctxField('timepoint', t.timepoint, t.timepointPlaceholder),
        ctxField('unit', t.unit), ctxField('analysis', t.analysis), field(t.kind, kindSel),
      ]),
    ])
    numbers.addEventListener('toggle', () => { draft.numbers = numbers.open; update() })
    drawHibHint()
    const q3 = h('fieldset', { class: 'q' }, [
      h('legend', {}, [t.q3]), h('p', { class: 'hint' }, [t.q3Hint]),
      field(t.outcome, outcomeBox),
      field(t.direction, directionBox),
      field(t.rowLocator, locator),
      field(t.quote, quote),
      numbers,
    ])
    return h('section', { class: 'card form' }, [h('h3', {}, [t.qTitle]), q1, q2, q3])
  }

  const page = h('div', { class: 'page work' }, [
    h('header', { class: 'page-head' }, [h('p', { class: 'muted' }, [h('a', { href: '#/' }, [t.backHome])])]),
    h('div', { class: 'two' }, [cardSection(), statusSection()]),
    studyFramesSection(),
    candidatesSection(),
    modelSection(),
    formSection(),
    h('div', { class: 'two' }, [issuesBox, previewBox]),
    submitBox,
  ])
  update()
  return page
}
