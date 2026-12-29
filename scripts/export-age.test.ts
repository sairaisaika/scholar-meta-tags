/** 导出距今多久：页面怎么算；页面与线上检查用的是同一个上限 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { exportAgeHours } from '../site/src/export-age.js'
import { STALE_EXPORT_HOURS } from './lib/shared-rules.js'
import { REPO_ROOT } from './lib/store.js'

// @spec SMT-SITE-034
test('导出距今几个整小时：往下取整；钟比生成时刻早算 0；时刻认不出回 null。线上检查用同一个上限', () => {
  const at = '2026-03-01T00:00:00.000Z'
  const after = (hours: number): number | null => exportAgeHours(at, Date.parse(at) + hours * 3_600_000)
  assert.deepEqual([after(0), after(0.99), after(1), after(47.99), after(48), after(-5)], [0, 0, 1, 47, 48, 0])
  assert.equal(exportAgeHours('not a time'), null)
  const live = readFileSync(join(REPO_ROOT, 'site', 'test', 'live.mjs'), 'utf8')
  assert.equal(Number(/^const STALE_EXPORT_HOURS = (\d+)$/m.exec(live)?.[1]), STALE_EXPORT_HOURS)
})
