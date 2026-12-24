/**
 * 首页输入框的两处补丁，都只在页面这一层做，不改引擎的归一：
 *
 * 1. 出版社链接里跟在 DOI 后面的页面路径（`…/10.1002/xxx.pub3/full`）。引擎的 `parseWorkRef` 会把它并进 DOI，
 *    于是本站已有的作品被说成「还没有」。DOI 自己也可以带斜杠，所以只在两种情形下去尾：
 *    - 去掉尾巴之后的 DOI 本站已有，而带着尾巴的没有（有据可依）；
 *    - 输入是一条不在 doi.org 上的网址，尾巴是出版社常用的页面名（全文、摘要、PDF、图表……）、
 *      链接末尾多出来的斜杠、或直接粘在 DOI 后面的 `.pdf`。
 *    直接贴的 DOI（不是网址）除非本站查得到去尾后的那一篇，否则原样不动。去了什么都告诉用户。
 * 2. 贴标题时先在本站已有的作品里按标题找（不出网）。
 */
import { parseWorkRef, workKeyOf, type EvidenceWorkRef } from 'scholar-meta'

/** 出版社页面常见的尾巴（跟在 DOI 后面的路径段），可以连着出现（`/full/html`） */
const PAGE_TAIL = /(?:\/(?:full|abstract|abs|pdf|epdf|pdfdirect|fulltext|full-text|html|summary|references|metrics|figures\/\d+|tables\/\d+))+$/

/** 直接粘在 DOI 后面的文件扩展名（出版社的 PDF 链接） */
const PDF_SUFFIX = /\.pdf$/i
/** 去尾之后还得是一个完整的 DOI：斜杠两边都有东西 */
const isWholeDoi = (value: string): boolean => value.indexOf('/') > 0 && value.indexOf('/') < value.length - 1

export interface TypedRef {
  ref: EvidenceWorkRef
  /** 从 DOI 末尾去掉的那一段（`/full`、`/full/`、`.pdf`……原样）；没去就是 null */
  dropped: string | null
}

/**
 * @param raw 用户贴的内容
 * @param has 本站导出里有没有这个作品键（导出还没到时一律回 false 即可：到了之后页面会再查一遍）
 */
export function resolveTypedRef(raw: string, has: (key: string) => boolean): TypedRef | null {
  const ref = parseWorkRef(raw)
  if (!ref) return null
  if (ref.kind !== 'doi') return { ref, dropped: null }
  const whole = workKeyOf(ref)
  if (whole && has(whole)) return { ref, dropped: null }
  const cutTo = (value: string): TypedRef => ({ ref: { kind: 'doi', value }, dropped: ref.value.slice(value.length) })
  const known = (value: string): boolean => { const key = workKeyOf({ kind: 'doi', value }); return !!key && has(key) }
  // 一段一段去尾，去到只剩「前缀/后缀」为止：去尾后的那一篇本站有，就认它（结尾的 .pdf 也试着去一次）
  let value = ref.value
  for (;;) {
    const noPdf = value.replace(PDF_SUFFIX, '')
    if (noPdf !== value && isWholeDoi(noPdf) && known(noPdf)) return cutTo(noPdf)
    const cut = value.lastIndexOf('/')
    if (cut <= value.indexOf('/')) break
    value = value.slice(0, cut)
    if (known(value)) return cutTo(value)
  }
  // 本站都没有：只有出版社的网址（不是 doi.org）才去——常见的页面名、末尾多出来的斜杠、粘在后面的 .pdf，可以连着出现
  if (/^\s*https?:\/\//i.test(raw) && !/^\s*https?:\/\/(?:dx\.)?doi\.org\//i.test(raw)) {
    let rest = ref.value
    for (;;) {
      const next = rest.replace(/\/+$/, '').replace(PDF_SUFFIX, '').replace(PAGE_TAIL, '')
      if (next === rest) break
      rest = next
    }
    if (rest !== ref.value && isWholeDoi(rest)) return cutTo(rest)
  }
  return { ref, dropped: null }
}

/** 标题比对用：小写、全半角归一、标点与空白都当一个空格 */
export const titleKey = (s: string): string => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/** 少于这么多个字符的输入不拿去做「包含」比对（太短会带出一大片），只认整题相同 */
const MIN_PARTIAL = 12

/** 本站已有的作品里标题相符的：整题相同的在前，其次是标题包含输入的；最多 `limit` 篇 */
export function findByTitle<W extends { work_id: string; card: { title: string | null } | null }>(works: readonly W[], raw: string, limit = 5): W[] {
  const q = titleKey(raw)
  if (!q) return []
  const exact: W[] = []
  const partial: W[] = []
  for (const w of works) {
    const t = w.card?.title ? titleKey(w.card.title) : ''
    if (!t) continue
    if (t === q) exact.push(w)
    else if (q.length >= MIN_PARTIAL && t.includes(q)) partial.push(w)
  }
  return [...exact, ...partial].slice(0, limit)
}
