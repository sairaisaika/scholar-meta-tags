/**
 * 一节文案：键 → 中文与英文。一节一个文件，两种语言上下挨着，改一句时两份都在眼前；各节在 `../i18n.ts` 里合成一本词典。
 * 占位符用 `{name}`，由 `fmt` 填。
 */
export type Section = Record<string, { zh: string; en: string }>

/** 把各节合成一种语言的平铺词典。两节里有同名的键就抛错：后一节会悄悄盖掉前一节 */
export function flatten(sections: Record<string, Section>, locale: 'zh' | 'en'): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [name, section] of Object.entries(sections)) {
    for (const [key, words] of Object.entries(section)) {
      if (Object.hasOwn(out, key)) throw new Error(`文案键重名：${key}（${name} 里的与前面某一节的同名）`)
      out[key] = words[locale]
    }
  }
  return out
}
