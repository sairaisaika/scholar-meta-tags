# 贡献规则 / Contributing

规则与形状都来自引擎 [scholar-meta](https://github.com/sairaisaika/scholar-meta-visulization)；设计与计划在它的共享 Wiki 里（入口见[工程入口](https://github.com/sairaisaika/scholar-meta-visulization/blob/main/docs/wiki/Engineering-entry.md)与[现状](https://github.com/sairaisaika/scholar-meta-visulization/blob/main/docs/wiki/Project-status.md)；平台改了，那边的页一起改）。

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
pnpm site:test        # 改了页面时（只想重跑浏览器检查里的一段：node site/test/e2e.mjs --only "<段名>"，段名用 --list 看）
node site/test/dom-shape.mjs   # 改了页面时再跑这一条：页面结构快照（要先 pnpm site:build）
pnpm site:build && pnpm site:serve   # 想在本机看页面时（打印本机地址；没有导出就先 pnpm export）
```

命令带 `--help` 只打印用法（参数与环境变量），不做事；`pnpm site:test` 这样连着跑几步的也一样，一步都不跑。例外只有 `pnpm test`、`pnpm test:scale`、`pnpm typecheck`：它们把参数原样交给测试器与编译器。

## 特征测试与快照：重构时不许变的东西

有几样东西重构时一个字节都不该变：导出的文件、贡献包与打标签器的版本号、入库写进账本的每一行与回给 issue 的话、结构闸报出来的问题清单、页面的结构与文案。它们由特征测试钉着——这些测试不对应规格场景（不带 `@spec`），只回答「和上次一样吗」：

打标签器的定义单独放在 `scripts/lib/tagger.ts`（冻结文件）：那里任何输出字节变了，都要在同一个提交里重新出贡献包；哪些参数进版本号的哈希、哪些不进，写在它的文件头里。

贡献包入库的规则单独放在 `scripts/lib/import-core.ts`（自己不读写文件）：验形、与账本里当前的回答比、生成要写的记录、备注那一串的拼与读都在那里，格式已经写进只追加的账本，改一处就会让同一个包再入库时写出不一样的行。`scripts/import.ts` 只管包从哪里读、写到哪、补名片、打印；要接一种新的包来源，在命令那边把它读成「名字加内容」交给规则库。备注的读法另有登记在册的一处：结构闸读回导出时（`scripts/lib/check-export.ts`）对着账本另数一遍、自己写的那份，出现几次钉在 `scripts/repo-hygiene.test.ts` 的 `SINGLE_DEFINITIONS` 里——改备注的格式时两处一起改。

导出分三个文件：每个文件里放什么在 `scripts/lib/export-core.ts`（`buildExport` 只管先后，每一步是一个有名字的函数），同议题旁路文件怎么算、怎么编码在 `scripts/lib/export-neighbors.ts`，读仓库、写出、自检在 `scripts/lib/export-run.ts`。导出目录里有哪些文件登记在 `export-run.ts` 的导出文件清单（`EXPORT_FILES`）里：一行写明路径、怎么写出（带不带缩进、末尾换行都在这一行）、重放时怎么比（不写就是逐字节比）。要加一个导出文件，就在清单里加一行——写出与重放比对都照它走，不用再去别处登记；测试核对导出目录与清单一一对应。对象键的书写顺序、排序用的比较函数、分片路径都是输出的一部分，改它们就是改导出的字节（`scripts/export-bytes.test.ts` 的快照会红）。结构闸读回导出时认哪些文件是它自己另写的一份（`scripts/lib/check-export.ts` 的 `EXPORT_RULES`），加了导出文件要它核对的话那里也要加。

结构闸的规则分四个文件，命令 `scripts/check.ts` 只管取参数、依次跑、打印：词表在 `scripts/lib/check-vocab.ts`，数据文件在 `scripts/lib/check-data.ts`，导出读回在 `scripts/lib/check-export.ts`，只追加在 `scripts/lib/check-append-only.ts`。数据文件与导出读回的规则登记在表里（`DATA_RULES`、`EXPORT_RULES`），每条有编号；报出的问题带着编号（`rule`），打印时不印。要加一条规则，就在表里登记一行，并在 `scripts/check-rules.test.ts` 里写它怎么坏一处——那里核对表里每条规则都有一例。问题清单的先后是外层按文件、内层按登记顺序，挪动表里的一行就是改清单（`scripts/check-problems.test.ts` 的快照会红）。

入库（issue 那一条）分两个文件。规则在 `scripts/lib/intake-core.ts`（自己不读写文件）：每种断言怎么校验是一个小函数，按种类登记在 `ITEM_BUILDERS` 里，它收哪些操作登记在 `OPS` 里——两张表的键都是引擎的断言种类，引擎多了一种而这里没登记，类型检查不过；拒收的句子也在这里（`REJECT_TEXT`，每个拒绝码都要有）。流程在 `scripts/intake.ts`：`runIntake` 只有四步——读状态、排队、处理一条（`processIssue`，回一个带标签的结果，九种出口各一个标签）、按结果收尾。收尾分两半：对 issue 说什么、打什么标签、关不关在 `announce`；撤不撤回这条刚收下的断言、后面的还处不处理、记成处理过还是跳过登记在 `EXIT_RULES`。**撤回的只有搁置与延后两种**，是照现状登记的（推送失败不撤），不要顺手统一；入库时刻的递增时钟整次运行只有一个（`openState` 里那个 `now`）。改这两处中的任何一处都会改写进账本的行或回给 issue 的话（`scripts/intake-exits.test.ts` 的快照会红）。

读摘要的任务登记在 `scripts/lib/abstract-runs.ts` 的任务表（`ABSTRACT_TASKS`）里：一行写明模型 id、要不要词表清单、选哪些作品、回答装成什么（贡献包还是候选数字文件，两种去处写法不同，用标签分开）、抽查怎么打分；提示词是 `prompts/abstract-<任务名>.txt`。流程 `scripts/abstracts.ts` 只照表走，不按任务名分支——要加一种任务，就加一行、放一份提示词。

入库与页面都要守的数（不认可的理由最少几个字、评议能表哪几种态）只定义在 `scripts/lib/shared-rules.ts`，两边都从那里引；这个文件会打进浏览器包，所以不许引入任何东西。

| 测试 | 钉什么 | 快照 |
|---|---|---|
| `scripts/export-bytes.test.ts` | 冻结夹具仓在固定时刻的导出：每个文件的字节数与 sha256 | `scripts/export-bytes.snap.json` |
| `scripts/tag-bytes.test.ts` | 打标签器的版本号、包文件名、包文件的字节 | `scripts/tag-bytes.snap.json` |
| `scripts/import-bytes.test.ts` | 贡献包入库写出的每一行（编号、时刻、note）；八种整包拒绝 | `scripts/import-bytes.snap.json` |
| `scripts/intake-exits.test.ts` | 入库流程九个出口：账本、评论全文、标签、关闭、git 命令；拒收词条与回执全文 | `scripts/intake-exits.snap.json` |
| `scripts/evaluate-output.test.ts` | `pnpm evaluate` 在冻结夹具仓与空仓上打印的每一行，中英各一份 | `scripts/evaluate-output.snap.json` |
| `scripts/check-problems.test.ts` | 结构闸与导出检查在每条规则各坏一处时的问题清单（位置、文字、先后） | `scripts/check-problems.snap.json` |
| `scripts/site-text.test.ts` | 页面文案中英两份的规范化哈希 | `scripts/site-text.snap.json` |
| `site/test/dom-shape.mjs` | 作品页、标签页、入口页、规则页的 DOM 结构（不含文字） | `site/test/dom-shape.snap.json` |
| `site/test/e2e.mjs` | 浏览器检查的名字清单（哪一段跑哪几条）：少跑一条、多出一条都算不过 | `site/test/e2e.checks.json` |

夹具是冻结的（`scripts/lib/test-fixtures.ts` 里的 `makeFrozenRepo` 与 `buildFrozenLedger`）：规则参数与词表写死在测试里，不读真实仓的 `config/` 与 `vocab/`，所以账本每天在长、词表在改都不会让快照变。会让快照变的只有三件事：改了代码的行为、改了夹具、升了引擎（清单里的契约版本与引擎算的内容随之变）。

表里最后一行（浏览器检查的名字清单）是例外：有几段读的是真实导出（段名以 `real export` 开头的那些，以及用真实导出找对象的几段），其中带 `if` 的检查要数据里有可测的对象才跑到。真实导出的数据变了，某一条不再跑到或重新跑到，名字清单就会红（「少了一条」或「多了一条」）——红的不一定是改了测试的那次提交，可能是数据变了之后下一个无关的改动。确认是数据的缘故之后带 `--update-checks` 重写清单；重新跑到的那条若登记在 `scripts/site-test.test.ts` 的 `SKIPPED_FOR_LACK_OF_DATA` 里，一并从那里删掉。

`buildFrozenLedger` 的输入故意不按导出的次序摆（别名倒着写、后提交的出处字典序在前、维护者登录名逆序、两篇落在同一个分片而键小的后写）：导出里每一处排序都要靠它自己排出来，删掉哪一处，`export-bytes` 就红。往夹具里加东西时别顺手排好。

快照红了：先看差在哪。不是有意改行为，就是改坏了，改回去。有意的，前七个带 `SMT_UPDATE_SNAPSHOTS=1` 重跑那一个测试文件（`SMT_UPDATE_SNAPSHOTS=1 node --import tsx --test scripts/<名字>.test.ts`），页面结构那个带 `--update`，浏览器检查的名字清单带 `--update-checks`（整套都跑、全部通过才重写）；快照的差异与代码改动放在同一次提交里，提交说明写清行为变了什么。带 `SMT_UPDATE_SNAPSHOTS=1` 时，跑到的名字写成新值，没跑到的原样留着；整份都跑了且全部通过，才把没人用的名字去掉——所以带 `--test-name-pattern` 只重拍其中一条不会删掉别的。平时比对，快照里多出来、没有测试在用的名字会让那个测试文件失败（测试删了或改了名，就整份重拍一次）。`site/test/dom-shape.mjs` 发现 `site/dist` 比页面源码旧会直接退出 2，不拿旧产物比；`pnpm site:test` 在浏览器检查之后接着跑它。真实仓数据的逐字节对比不进仓（数据每天在长）：重构某一步前后各导出一次真实仓、给同样的时刻与提交号（`scripts/lib/export-run.ts` 的 `runExport({ out, now, sourceCommit })`；命令行没有这两个参数），两个目录自己比。

## 结构只许变好

`scripts/repo-hygiene.test.ts` 后半把四样东西以现状为上限登记在豁免表里：超过 80 行的函数、命令文件之间的引入、超过 160 列的行、页面对脚本侧的引入（另钉两条零：`scripts/lib/` 不引命令文件；页面源码里动态引入的来源必须是写死的字符串）。命令文件之间的引入已经清零，表是空的：几条命令都要用的东西放 `scripts/lib/`。同一条规则只定义一处的（模型 id 的形状、名片快照的拼法在 `scripts/lib/store.ts`，不认可的理由最少几个字、评议的表态清单在 `scripts/lib/shared-rules.ts`）另登记在 `SINGLE_DEFINITIONS` 里，别处再写一遍测试就红。规矩是**单项与合计都只减不增**：

- 多出一项、哪个数变大，测试红；哪一项已经达标或变小了却没改表，测试也红。
- **搬家不算新增**：文件改名、移动，或把一个文件、一个函数拆开时，表里的条目可以换键、可以拆成几条，只要合计（`LONG_FUNCTIONS_TOTAL`、`WIDE_LINES_TOTAL`）不涨。合计只许改小；提交里合计没动，评审就知道新出现的键是搬来的。
- 函数行数是按括号配对数的，不经过编译器。它认得与认不出的写法列在那个文件「结构只许变好」一节的头注里；用了认不出的写法，闸不会响，评审要自己看。

作品页一节一个文件：`site/src/pages/work.ts` 只做拼装，各节在 `site/src/pages/work/` 下。每一节导出的函数第一个参数是上下文（`context.ts` 的 `WorkContext`，字段只读），要用的草稿、词典、重算都从它拿；节与节互不引入，也不回头引拼装文件。要加一节：写一个新文件，在拼装处加一行。要往表单的「加标签」里放东西的，另收页面传进来的表单把手（`FormHandle`）。几节共用的零件（上下文、草稿的存取、投票按钮、复录的数字格子）登记在 `scripts/repo-hygiene.test.ts` 的 `WORK_SHARED` 里，加一个就登记一个。

浏览器测试（`site/test/e2e.mjs`）也有三条规矩，由 `scripts/site-test.test.ts` 查（它不起浏览器：跑法、台面与等待工具用假的段、假的浏览器与假的页面测，找元素与固定等待读源码；查不到的写在它的文件头里）：

- 分成具名的段，每段自己开页面、自己走到起点（一段一个新的浏览器上下文，草稿不串）。一段中途出错只红这一段，结尾列出失败的段名；`--only "<段名>"` 单跑一段，`--list` 列出段名。页面只经台面开（`s.page` / `s.faultPage`，自己另开的上下文用 `s.pageIn`），记下的脚本错误带着出处的段名。夹具、服务器、跑法在 `site/test/harness.mjs`。
- 找元素按属性与结构，不按界面文字、不按占位符（改一句文案不该打断测试）。页面上没有自己属性的元素，选择器集中放在 `harness.mjs` 的 `SEL` 表里；核对页面上显示的文字不受这条管。
- 等页面用 `open` / `settled`（没有在途的请求、没有「还在取」的占位）或等具体的元素，不用固定的毫秒数。没经台面开的页面拿去等会直接抛错。留着的固定等待（`sleep`、`waitForTimeout`、直接调用的 `setTimeout`）登记在 `scripts/site-test.test.ts` 的 `FIXED_WAITS` 里，每处写明原因，只许减。

## 加一样东西改哪里

| 要加 | 改哪里 | 漏了什么会红 |
|---|---|---|
| 公开导出里的一个文件 | `EXPORT_FILES` 加一行（`scripts/lib/export-run.ts`） | `scripts/export.test.ts` 拿输出目录与这张表比 |
| 一条查仓库数据的规则 | `DATA_RULES` 加一条（`scripts/lib/check-data.ts`），并在 `scripts/check-rules.test.ts` 加一个会违反它的例子 | 测试要求每条登记的规则都有反例 |
| 一条查导出的规则 | `EXPORT_RULES` 加一条（`scripts/lib/check-export.ts`），反例同上 | 同上 |
| 一种断言 | 先改引擎；再在 `scripts/lib/intake-core.ts` 的 `ITEM_BUILDERS` 加构造、`OPS` 加操作 | `pnpm typecheck` |
| 一种读摘要的任务 | `TASKS` 加一行（`scripts/lib/abstract-runs.ts`），`prompts/` 加提示词 | `scripts/abstracts.test.ts` |
| 作品页的一节 | `site/src/pages/work/` 加一个文件，在 `site/src/pages/work.ts` 拼进去 | `scripts/repo-hygiene.test.ts` 与 `site/test/` 的页面结构快照 |
| 页面上的一句话 | `site/src/i18n/` 里那一节的文件，中英文一起写 | `pnpm typecheck`、`scripts/repo-hygiene.test.ts`、`scripts/site-text.test.ts` |

导出体积的上限不在规则表里，在 `scripts/lib/check-size.ts`。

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
- `imports/` 放每个模型现在的答案，历史在账本里。改了 `vocab/tags.json`、`model_min_confidence`、单篇标签上限或钉的引擎版本，要在同一次提交里跑 `pnpm tag`：`pnpm tag --check` 要求出的包与重算逐字节相同。
- 机器人的推送不会触发别的工作流：要拦住写入的检查，得放在写入的那个工作流里（`import`、`intake`），不能只放在 `check`。
- 本仓只有数据、Actions 与静态页面，没有服务进程，也没有给接入方的接口；接入方经引擎读公开导出。
- 不写任何接了引擎的站点的名字、域名或内部细节。
- 提交用 GitHub 提供的 noreply 邮箱，避免把个人邮箱留在公开历史里。
- 本地开发目录是仓根的 `local/`（实验、草稿、给自己看的笔记）：整个目录不进仓；本机记忆（`memory/`、`MEMORY.md`）与私有项目文档（仓根的 `PROJECT*.md`、`PRODUCT*.md`、`ROADMAP*.md`、`NOTES*.md`、任何 `*.local.md`）也不进仓。`pnpm check` 开头的 `scripts/check-local-files.sh` 查已跟踪与已暂存的路径；仓根的说明文件与点开头的目录只收它列出来的几样。

---

Three ways in: annotate through the page (counts, by GitHub account); submit a model's tags as a contribution package under `imports/`
by pull request (never counts); or change vocabularies, policy, scripts or the page by pull request. Never hand-edit `data/assertions/`:
the ledger is append-only and the `check` workflow rejects rewritten or removed lines.
Behaviour is specified first: scenarios live in `spec/*.feature`, each referenced by a test through a `// @spec <ID>` marker; `pnpm test` verifies the two stay in step (`pnpm check:spec` runs the gate alone).
