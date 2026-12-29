#!/usr/bin/env bash
# 一次推送动了哪边：`imports=true` ＝ 动了贡献包，`export=true` ＝ 动了公开导出要看的路径。结果按 `名字=值` 逐行打印，工作流接进 GITHUB_OUTPUT。
# 两个工作流都问它，才不会为同一次推送各导出一次：动了 imports/ 的归 import 工作流导出，其余归 export 工作流。
# 比不出来时两项都是 unknown，两个工作流都导出——多导一次没关系，漏导会让页面停更。两种情形算比不出来：
#   · 新分支、强推之后推送前的提交取不到（两个工作流各取各的，可能一个取到一个没取到）；
#   · 动了 300 个文件以上：GitHub 判断触发路径只看前 300 个，import 工作流可能根本没被触发。
# 用法：bash scripts/push-scope.sh <推送前的提交> <推送后的提交>
set -euo pipefail
before="${1:-}"; after="${2:-HEAD}"
# 要与 .github/workflows/export.yml 的触发路径相同（测试核对）
export_paths=(vocab config site scripts data package.json pnpm-lock.yaml)
# 浅克隆里没有推送前的提交：只取这一个
if [ -n "$before" ] && ! git cat-file -e "$before^{commit}" 2>/dev/null; then git fetch -q --depth=1 origin "$before" 2>/dev/null || true; fi
unknown() { echo "这次推送动了哪边说不准（$1）：导出照常跑" >&2; echo "imports=unknown"; echo "export=unknown"; exit 0; }
if [ -z "$before" ] || ! git cat-file -e "$before^{commit}" 2>/dev/null; then unknown "找不到推送前的提交"; fi
all="$(git diff --name-only --no-renames "$before" "$after")" || unknown "比不了"
if [ "$(printf '%s' "$all" | grep -c '')" -ge 300 ]; then unknown "文件太多"; fi
imports="$(git diff --name-only --no-renames "$before" "$after" -- imports)" || unknown "比不了"
exported="$(git diff --name-only --no-renames "$before" "$after" -- "${export_paths[@]}")" || unknown "比不了"
echo "imports=$([ -n "$imports" ] && echo true || echo false)"
echo "export=$([ -n "$exported" ] && echo true || echo false)"
