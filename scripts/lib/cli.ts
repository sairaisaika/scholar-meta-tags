/**
 * 命令入口共用的两件小事：取参数、「被直接运行才执行」。
 *
 * 这个文件不引任何命令的文件（尤其不引 export.ts），免得每个命令的加载链都拖上别的命令。
 */
import { pathToFileURL } from 'node:url'

/** 取 `--name 值` 里的值；没有这个参数回 undefined */
export function argValue(argv: readonly string[], name: string): string | undefined {
  const i = argv.indexOf(name)
  return i >= 0 ? argv[i + 1] : undefined
}

/**
 * 入口文件末尾写 `runMain(import.meta.url, main)`：这个文件被直接运行时才执行 main 并设退出码，
 * 被别的文件 import（测试直接调 main）时什么都不做。
 *
 * 第一个参数必须由调用方传自己的 `import.meta.url`——比的是入口文件自己的地址，
 * 在这里用本文件的地址会永远对不上，命令就静默不执行。
 */
export function runMain(importMetaUrl: string, main: () => Promise<number>): void {
  if (!process.argv[1] || importMetaUrl !== pathToFileURL(process.argv[1]).href) return
  main().then((code) => { process.exitCode = code }, (e) => { console.error(e); process.exitCode = 1 })
}
