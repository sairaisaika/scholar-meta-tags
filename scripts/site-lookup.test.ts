// 首页输入框的两处补丁（site/src/work-ref.ts）：出版社链接里 DOI 后面的页面尾巴、按标题在本站找。纯函数，不起浏览器。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { findByTitle, resolveTypedRef, titleKey } from '../site/src/work-ref.js'

const none = () => false
const only = (...keys: string[]) => (k: string) => keys.includes(k)

// @spec SMT-SITE-020
test('出版社链接：DOI 后面的页面尾巴不算进 DOI，去掉了什么如实交回', () => {
  // 本站有去尾后的那一篇：认它
  assert.deepEqual(resolveTypedRef('https://www.example-publisher.org/cdsr/doi/10.1002/14651858.CD009885.pub3/full', only('doi:10.1002/14651858.cd009885.pub3')),
    { ref: { kind: 'doi', value: '10.1002/14651858.cd009885.pub3' }, dropped: '/full' })
  // 本站没有：网址 + 常见的页面名，照样去
  for (const [raw, value, dropped] of [
    ['https://x.example/doi/10.1002/abc/epdf?download=1#top', '10.1002/abc', '/epdf'],
    ['https://x.example/article/10.1007/s00787-020-01501-5/figures/1', '10.1007/s00787-020-01501-5', '/figures/1'],
    ['https://x.example/doi/10.1002/abc/full/html', '10.1002/abc', '/full/html'],
    ['http://x.example/10.1093/ije/dyab123/abstract', '10.1093/ije/dyab123', '/abstract'],
  ] as const) assert.deepEqual(resolveTypedRef(raw, none), { ref: { kind: 'doi', value }, dropped }, raw)
  // 尾巴的写法不分大小写（引擎已把 DOI 转成小写）
  assert.equal(resolveTypedRef('https://x.example/doi/10.1002/ABC/FULL', none)?.ref.value, '10.1002/abc')
  // 链接末尾多一个斜杠、DOI 后面直接粘着 .pdf：同样去掉，去了什么如实交回
  for (const [raw, value, dropped] of [
    ['https://x.example/doi/10.1111/jcpp.99999/full/', '10.1111/jcpp.99999', '/full/'],
    ['https://x.example/doi/10.1111/jcpp.99999/', '10.1111/jcpp.99999', '/'],
    ['https://x.example/articles/10.1038/s41586-099-1234-5.pdf', '10.1038/s41586-099-1234-5', '.pdf'],
    ['https://x.example/articles/10.1038/s41586-099-1234-5.PDF?download=true', '10.1038/s41586-099-1234-5', '.pdf'],
    ['https://x.example/doi/10.1002/abc/pdf/', '10.1002/abc', '/pdf/'],
  ] as const) assert.deepEqual(resolveTypedRef(raw, none), { ref: { kind: 'doi', value }, dropped }, raw)
  // 本站有去尾后的那一篇时也一样
  assert.deepEqual(resolveTypedRef('https://x.example/doi/10.1111/jcpp.99999/full/', only('doi:10.1111/jcpp.99999')), { ref: { kind: 'doi', value: '10.1111/jcpp.99999' }, dropped: '/full/' })
  assert.deepEqual(resolveTypedRef('https://x.example/a/10.1038/s41586-099-1234-5.pdf', only('doi:10.1038/s41586-099-1234-5')), { ref: { kind: 'doi', value: '10.1038/s41586-099-1234-5' }, dropped: '.pdf' })
})

// @spec SMT-SITE-020
test('DOI 自己的斜杠不当尾巴：直接贴的 DOI、doi.org 链接、不认识的尾巴，都原样', () => {
  assert.deepEqual(resolveTypedRef('10.1093/ije/dyab123', none), { ref: { kind: 'doi', value: '10.1093/ije/dyab123' }, dropped: null })
  // 直接贴的 DOI 末尾恰好像页面名：本站没有去尾后的那一篇，就不动它
  assert.deepEqual(resolveTypedRef('10.9999/journal/full', none), { ref: { kind: 'doi', value: '10.9999/journal/full' }, dropped: null })
  assert.deepEqual(resolveTypedRef('https://doi.org/10.9999/journal/full', none), { ref: { kind: 'doi', value: '10.9999/journal/full' }, dropped: null })
  // 网址里不认识的尾巴：不猜
  assert.deepEqual(resolveTypedRef('https://x.example/doi/10.9999/journal/part.7', none), { ref: { kind: 'doi', value: '10.9999/journal/part.7' }, dropped: null })
  // 带着尾巴的那个键本站就有：它是真的 DOI，不去
  assert.deepEqual(resolveTypedRef('https://x.example/doi/10.9999/a/full', only('doi:10.9999/a/full', 'doi:10.9999/a')), { ref: { kind: 'doi', value: '10.9999/a/full' }, dropped: null })
  // 直接贴的 DOI、doi.org 链接结尾的 .pdf 不动（本站没有去掉之后的那一篇）；带 .pdf 的那个键本站就有时也不动
  assert.deepEqual(resolveTypedRef('10.9999/journal.pdf', none), { ref: { kind: 'doi', value: '10.9999/journal.pdf' }, dropped: null })
  assert.deepEqual(resolveTypedRef('https://doi.org/10.9999/journal.pdf', none), { ref: { kind: 'doi', value: '10.9999/journal.pdf' }, dropped: null })
  assert.deepEqual(resolveTypedRef('https://x.example/10.9999/journal.pdf', only('doi:10.9999/journal.pdf', 'doi:10.9999/journal')), { ref: { kind: 'doi', value: '10.9999/journal.pdf' }, dropped: null })
  // 去尾不会去到只剩前缀
  assert.deepEqual(resolveTypedRef('https://x.example/10.9999/full', none), { ref: { kind: 'doi', value: '10.9999/full' }, dropped: null })
  // 不是 DOI 的输入不受影响
  assert.equal(resolveTypedRef('W2741809807', none)?.ref.kind, 'openalex')
  assert.equal(resolveTypedRef('A randomised trial of something', none)?.ref.kind, 'title')
  assert.equal(resolveTypedRef('   ', none), null)
})

// @spec SMT-SITE-027
test('按标题在本站找：不分大小写与标点；整题相同的在前；太短的输入只认整题相同', () => {
  const works = [
    { work_id: 'doi:10.1/a', card: { title: 'Methylphenidate for children and adolescents with attention deficit hyperactivity disorder (ADHD)' } },
    { work_id: 'doi:10.1/b', card: { title: 'Sleep' } },
    { work_id: 'doi:10.1/c', card: { title: 'Sleep and methylphenidate for children: a review' } },
    { work_id: 'doi:10.1/d', card: null },
    { work_id: 'doi:10.1/e', card: { title: null } },
  ]
  const ids = (raw: string) => findByTitle(works, raw).map((w) => w.work_id)
  assert.deepEqual(ids('methylphenidate for children and adolescents with attention deficit hyperactivity disorder ADHD'), ['doi:10.1/a'])
  assert.deepEqual(ids('Methylphenidate for Children'), ['doi:10.1/a', 'doi:10.1/c'])
  // 「sleep」太短：不带出所有标题里有 sleep 的，只认标题就是它的那一篇
  assert.deepEqual(ids('sleep'), ['doi:10.1/b'])
  assert.deepEqual(ids('something this site does not have at all'), [])
  assert.deepEqual(ids('  …  '), [])
  assert.equal(findByTitle(works, 'methylphenidate for children', 1).length, 1)
  assert.equal(titleKey('Ｓｌｅｅｐ—and  “ADHD”'), 'sleep and adhd')
})
