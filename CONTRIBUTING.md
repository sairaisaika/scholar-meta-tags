# 贡献规则 / Contributing

规则与形状都来自引擎 [scholar-meta](https://github.com/sairaisaika/scholar-meta-visulization)；设计与计划在它的共享 Wiki 里（入口见 [AGENTS.md](AGENTS.md)）。

## 三种贡献，三条路

| 你想做什么 | 怎么做 | 计不计票 |
|---|---|---|
| 给一篇论文打标签、说它是什么研究、抄一行数字、认可或不认可别人的 | 用[标注页面](https://sairaisaika.github.io/scholar-meta-tags/)生成 issue 提交 | 计，按你的 GitHub 账号 |
| 提交一个模型给一批论文打的标签 | 开 PR，在 `imports/` 加贡献包（格式见 [imports/README.md](imports/README.md)） | 不计，目前只作质量评估的对象 |
| 改词表、裁决参数、脚本或页面 | 开 PR | — |

不要手改 `data/assertions/`：账本只追加，旧行被改或被删会被 `check` 工作流拦下（它跑的是 `pnpm check --append-only <基准提交>`；单跑 `pnpm check` 不查只追加）。改主意就再提交一条。

## 提交之前

```bash
pnpm install
pnpm typecheck && pnpm test && pnpm check
pnpm check --append-only origin/main            # 只追加：旧行不许改、不许删（不带这个参数不查；只写 --append-only 不给基准是用法错误）
pnpm export && pnpm check --export export/v1
pnpm bulk --dry-run   # 动了 imports/ 时：验包（坏条目逐条列出；包里有邮箱也在这里拦）
pnpm tag --check      # 改了词表、置信门槛或引擎版本时：打标签器的包要能逐字节重算，否则先 pnpm tag
pnpm site:test        # 改了页面时
pnpm site:build && pnpm site:serve   # 想在本机看页面时（打印本机地址；没有导出就先 pnpm export）
```

命令带 `--help` 只打印用法（参数与环境变量），不做事；`pnpm site:test` 这样连着跑几步的也一样，一步都不跑。例外只有 `pnpm test`、`pnpm test:scale`、`pnpm typecheck`：它们把参数原样交给测试器与编译器。

## 先写行为，再写测试，再写实现

平台承诺的行为写成场景，放在 [`spec/`](spec/README.md)（中文 Gherkin，一个场景一个编号）。改行为时：

1. 在对应的 `.feature` 里加场景，标 `@计划`；
2. 写一个带 `// @spec <编号>` 标记、会失败的测试（想先占位就用 `test.todo`）；
3. 实现到测试通过；
4. 把场景改成 `@已实现`，跑 `pnpm spec` 更新追溯表。在跑的测试与状态要在同一次提交里改。

追溯闸（`scripts/check-spec.mjs`，与引擎仓是同一份；`pnpm check:spec`，`pnpm test` 里也有一条测试跑它）查每个已实现的场景都有测试指着、测试指着的场景都存在。
它不在 `pnpm check` 里：那是数据管线每次运行都要过的结构闸，规格对不上不该让导出停下来。
它不查测试是否真的验了场景——评审时对照着读。只重构、不改行为的改动不动场景。

## 边界

- 不重写引擎已有的归一、裁决、校验与导出形状；引擎缺东西就先改引擎。
- 不存摘要、原文段落、邮箱；账号只存 `gh:<数字 id>` 与登录名快照。
- 不写任何接了引擎的站点的名字、域名或内部细节。
- 提交用 GitHub 提供的 noreply 邮箱，避免把个人邮箱留在公开历史里。
- 本地开发目录是仓根的 `local/`（实验、草稿、给自己看的笔记）：整个目录不进仓；代理的记忆文档（`memory/`、`MEMORY.md`、`.claude/`）与私有项目文档（仓根的 `PROJECT*.md`、`PRODUCT*.md`、`ROADMAP*.md`、`NOTES*.md`、任何 `*.local.md`）也不进仓。`pnpm check` 开头的 `scripts/check-local-files.sh` 查已跟踪与已暂存的路径。

---

Three ways in: annotate through the page (counts, by GitHub account); submit a model's tags as a contribution package under `imports/`
by pull request (never counts); or change vocabularies, policy, scripts or the page by pull request. Never hand-edit `data/assertions/`:
the ledger is append-only and the `check` workflow rejects rewritten or removed lines.
Behaviour is specified first: scenarios live in `spec/*.feature`, each referenced by a test through a `// @spec <ID>` marker; `pnpm test` verifies the two stay in step (`pnpm check:spec` runs the gate alone).
