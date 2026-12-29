/** 文案：首页入口：贴一篇论文、向外部索引查询、搜候选 */
import type { Section } from './section.js'

export const entry = {
  inputLabel: {
    zh: '贴一篇论文：DOI、doi.org 链接、OpenAlex 编号（W…）、PubMed 编号、出版社链接，或者标题',
    en: 'Paste a paper: DOI, doi.org link, OpenAlex id (W…), PubMed id, publisher link, or a title',
  },
  inputPlaceholder: {
    zh: '10.1000/xyz123 · https://doi.org/… · W2741809807 · 标题…',
    en: '10.1000/xyz123 · https://doi.org/… · W2741809807 · a title…',
  },
  go: { zh: '查这篇', en: 'Look it up' },
  recognisedAs: { zh: '认成：{kind} {value}', en: 'Recognised as {kind} {value}' },
  kind_doi: { zh: 'DOI', en: 'DOI' },
  kind_openalex: { zh: 'OpenAlex', en: 'OpenAlex' },
  kind_pmid: { zh: 'PubMed', en: 'PubMed' },
  kind_url: { zh: '链接', en: 'link' },
  kind_title: { zh: '标题', en: 'title' },
  notRecognised: {
    zh: '没认出来：请贴 DOI、链接、编号，或至少 4 个字符的标题。',
    en: 'Not recognised: paste a DOI, link, id, or a title of at least 4 characters.',
  },
  foundInExport: { zh: '导出里已有这篇的名片。', en: 'This work already has a card in the export.' },
  openWork: { zh: '打开作品页', en: 'Open the work page' },
  notInExport: {
    zh: '本站导出里还没有这篇的名片。',
    en: 'The export on this site has no card for this work yet.',
  },
  askOpenAlex: { zh: '向 OpenAlex 查询', en: 'Ask OpenAlex' },
  openAlexPrivacy: {
    zh: '点这个按钮会把这个编号（以及你的 IP 地址）直接发给 OpenAlex（api.openalex.org）；不点就不会有任何外部请求。',
    en: 'This button sends the identifier (and your IP address) directly to OpenAlex (api.openalex.org); nothing leaves the page unless you click it.',
  },
  openAlexSearching: { zh: '正在问 OpenAlex…', en: 'Asking OpenAlex…' },
  openAlexError: {
    zh: '这次没问成（网络 / 超时 / 被限流）——不等于没有这篇。可以稍后再试，或不带名片直接标注。',
    en: 'The request failed (network / timeout / rate limit) — this does not mean the work does not exist. Try later, or annotate without a card.',
  },
  openAlexNotFound: {
    zh: 'OpenAlex 里没有这篇。可以不带名片直接标注（作品键照样成立）。',
    en: 'OpenAlex has no record of this work. You can still annotate it without a card (the work key stands).',
  },
  annotateWithoutCard: { zh: '不带名片直接标注', en: 'Annotate without a card' },
  urlHint: {
    zh: '这个链接里没嵌编号：可以用 OpenAlex 搜候选（会把链接发给 OpenAlex），或改贴 DOI。',
    en: 'No identifier in this link: search OpenAlex for candidates (the link is sent to OpenAlex), or paste the DOI instead.',
  },
  titleHint: {
    zh: '当作标题去搜候选（会把这段文字发给 OpenAlex）。',
    en: 'Treated as a title: search candidates (the text is sent to OpenAlex).',
  },
  openAlexSearchPrivacy: {
    zh: '点这个按钮会把你贴的这段文字（以及你的 IP 地址）直接发给 OpenAlex（api.openalex.org）；不点就不会有任何外部请求。',
    en: 'This button sends the text you pasted (and your IP address) directly to OpenAlex (api.openalex.org); nothing leaves the page unless you click it.',
  },
  localTitleHits: {
    zh: '本站已有标题相符的作品（不用出网）：',
    en: 'Works already on this site whose title matches (no request leaves the page):',
  },
  localTitleLoading: {
    zh: '本站的导出还在加载：加载完会先在本站已有的作品里按标题找一遍。',
    en: 'The export is still loading: once it is here, the works already on this site are searched by title first.',
  },
  doiTailDropped: {
    zh: '链接里跟在 DOI 后面的「{tail}」是出版社页面的路径，不算进 DOI，已去掉。如果它确实是 DOI 的一部分，请直接贴 DOI。',
    en: 'The “{tail}” after the DOI in this link is a publisher page path, not part of the DOI, and was dropped. If it really belongs to the DOI, paste the DOI itself.',
  },
  searchCandidates: { zh: '向 OpenAlex 搜候选', en: 'Search OpenAlex for candidates' },
  candidatesTitle: { zh: '候选', en: 'Candidates' },
  candidatesNone: {
    zh: '没搜到。换个写法试试，或贴 DOI。',
    en: 'Nothing found. Try another wording, or paste the DOI.',
  },
  candidatesError: {
    zh: '这次没问成——不等于没有。',
    en: 'The request failed — this does not mean there is nothing.',
  },
  pickCandidate: { zh: '就是这篇', en: 'This one' },
} satisfies Section
