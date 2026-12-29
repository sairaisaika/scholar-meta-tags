/** 文案：首页入口：从本地 PDF 找 DOI */
import type { Section } from './section.js'

export const pdf = {
  pdfButton: { zh: '从本地 PDF 找 DOI', en: 'Find the DOI in a local PDF' },
  pdfNote: {
    zh: '文件不离开你的浏览器：只在本地读前两页的文字找 DOI；找不到就取最长的一行当标题去搜候选。不会上传。',
    en: 'The file never leaves your browser: only the text of the first two pages is read locally to find a DOI; if none is found, the longest line is used as a title for the candidate search. Nothing is uploaded.',
  },
  pdfReading: { zh: '正在读 PDF…', en: 'Reading the PDF…' },
  pdfFoundDoi: { zh: '在 PDF 里找到 DOI：{doi}', en: 'DOI found in the PDF: {doi}' },
  pdfNoDoi: {
    zh: '前两页里没找到 DOI；取了这一行当标题：「{line}」',
    en: 'No DOI in the first two pages; using this line as the title: “{line}”',
  },
  pdfError: {
    zh: '读不了这个 PDF（可能是扫描件或已加密）。',
    en: 'Could not read this PDF (scanned or encrypted?).',
  },
} satisfies Section
