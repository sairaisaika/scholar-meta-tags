/**
 * 投票按钮（✓ / ✗ / ？）与异议理由框：改的是草稿里这个对象的立场，不管它画在哪一节。
 * 结果行那一排按钮不在这里（没有 ✓，属性与重画也不同），在 status.ts。
 */
import { button, h, input } from '../../dom.js'
import type { Vote } from '../../draft.js'
import type { WorkContext } from './context.js'

// 同一个对象（如 `tag:methylphenidate`）可能在两处各有一组投票按钮（右侧「这篇现在被说成什么」与分组区）：点一处，两处一起重画
export function voteGroup(ctx: WorkContext, subject: string, label: string = subject): HTMLElement {
  const { t, draft, voteDraws, reasonBoxes, update } = ctx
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
