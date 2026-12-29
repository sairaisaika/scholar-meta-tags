/** 导出是多少个整小时以前生成的；时刻认不出回 null。生成时刻比读者的钟还晚（钟不准）算 0 */
export function exportAgeHours(generatedAt: string, now: number = Date.now()): number | null {
  const at = Date.parse(generatedAt)
  return Number.isNaN(at) ? null : Math.max(0, Math.floor((now - at) / 3_600_000))
}
