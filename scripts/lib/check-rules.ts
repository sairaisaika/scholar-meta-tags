/**
 * 结构闸报出来的「问题」长什么样，以及规则编号怎么盖上去。
 * 这个文件只管这两样；规则本身分在四道闸里：词表（check-vocab.ts）、数据文件（check-data.ts）、只追加（check-append-only.ts）、
 * 导出读回（check-export.ts）。命令 `scripts/check.ts` 打印问题时只印位置与文字，不印编号——编号是给测试与读代码的人用的。
 */

/** 一个问题：在哪、是什么；`rule` 是报出它的那条规则的编号（经规则表分发出来的都有） */
export interface Problem { where: string; what: string; rule?: string }

/** 给一条规则报出的问题盖上编号；里层已经盖过更细编号的不动 */
export const named = (rule: string, problems: readonly Problem[]): Problem[] => problems.map((p) => (p.rule === undefined ? { ...p, rule } : p))

/** 报错里印一个值：没写的直说没写，不印程序里的空值 */
export const shown = (v: unknown): string => (v === undefined || v === null ? '(no value given)' : String(v))
