# scholar-meta-tags（SMT）

**大家一起给论文贴标签的地方。谁都能来，谁都能查。**

**[打开标注页 →](https://sairaisaika.github.io/scholar-meta-tags/)**

## 它是干什么的

一篇论文，到底在研究谁？用了什么方法？结果偏向哪边？
一个人说了不算。这里让很多人一起说，再按写清楚的规则算出结论。

你可以：

1. **找一篇论文**：贴一个 DOI、链接或标题。
2. **看看大家现在怎么说它**：有哪些标签、是什么研究。
3. **说你的看法**：对每个标签点 ✓（同意）/ ✗（不同意，写理由）/ ？（不确定），或者加一个新标签。
4. **（可选）抄一行数字**：从原文抄效果的数字和出处。别人再「盲抄」一遍——不看你的答案，自己抄——两人一致，数字才算数。页面上别人抄的数字默认藏着，只写是哪个结局、和什么比、什么时点、在原文哪里；点「显示原值」能看，但之后你对这一行的复录会如实记成「看过」（仍算一票，不算独立复录）。

你用 GitHub 账号提交（账号要满 7 天，提交太频繁会被限速）。提交之后，机器人会检查、记账、算结论，再把结果发成一份公开文件（CC0，谁都能用）。

## 结论怎么算

- **很多人投票，看支持的比例。** 不是「多一票就赢」，而是要比较有把握地超过一半，而且至少 2 个不同的人。
- **编辑和维护者**按层级说了算；同一层意见不一样，就标「有争议」。
- **机器（模型）只能给建议，永远不算票。** 页面上写着「不计票」。
- **数字要两个人分别抄、对得上**（或编辑核过）才算数；没写出处的数字不算。

<details>
<summary><b>展开：精确的规则</b></summary>

| 谁 | 怎么算 |
|---|---|
| 仓库 write / maintain / admin（编辑、维护者） | 按层级：一致即生效，分歧即争议；维护者压过编辑 |
| 其他所有 GitHub 账号（贡献者） | 按**支持比例**：Wilson 区间（两侧 80%）整体高于 0.5 ⇒ 认可，整体低于 ⇒ 否决，跨门槛且两边都有人 ⇒ 争议，其余待定；至少 2 个独立账号；反对不足 2 人只算「挑战」 |
| 模型（打标签器、读摘要的模型、外部索引的主题与关键词） | 只是建议，永不计票 |
| 数字 | 整行原子：认可必须整行盲复录，容差内一致才算一票；要有第二个人独立一致（或编辑层）才计入；没写出处最多到待定 |

几处容易想当然的地方（现在就是这样算的）：

- **研究设计两种取值票数相同。** 显示的是按取值的字母顺序排在前面的那个（`cohort` 排在 `rct` 前），与谁先提出无关；两种取值各有几票都列出来。各 1 票时是待定，另一方记为 1 个挑战者；各 2 票时是有争议。哪种都不算已成立。
- **没有任何人支持的标签或数字。** 提出者自己撤回了，或者只是模型的建议、只有一个人表示不认可——一个反对者不入票，所以裁决仍是「待定」，支持者是 0。这样的裁决照旧留在那篇作品上，但不进任务板的「被挑战」「等人复录」「久未解决」，也不计入清单的待定数；标签页与首页的标签入口同样不算它。
- **盲复录的容差**是相对 0.5% 或绝对 0.005，取较宽的那个（原值 0.5 时是 0.005，原值 2 时是 0.01）。差得明显比它小算一致，明显比它大算不一致。**恰好等于容差的不作保证**：小数在计算机里有舍入，原值 1、复录 1.005 算一致，原值 0.25、复录 0.255 却算不一致。抄数时不要指望卡在线上的那一位。
- **复录对不上，这一行直接标成有争议**，哪怕对不上的只有一个人、而且这一行原本已经两个人一致。这是「反对不足 2 人只算挑战」的例外：不带复录的普通「不认可」仍然只算挑战，不改变结论。争议的行等编辑层来定。

参数在 [`config/smt.config.json`](config/smt.config.json)，随导出下发；算例见共享 Wiki 的 [标签模型](https://github.com/sairaisaika/scholar-meta-visulization/blob/main/docs/wiki/Tagging-model.md) 与 [社区标注平台](https://github.com/sairaisaika/scholar-meta-visulization/blob/main/docs/wiki/Community-annotation.md)。

</details>

## 页面上还有什么

- **做同一件事的研究**：把标签分成「研究的谁 / 用了什么 / 和什么比 / 量了什么」，找出在做同一件事的论文。只帮你找，不把数字合起来。
- **候选数字**：模型从摘要里读出来的数，**没人核对过**，默认藏着。想用，先自己从原文盲抄一遍；比对之后，填进表单的是你抄的数，不是模型的。
- **按标签找作品**：标签页只算有人提出过的标签（已成立、有争议、待定）。模型的建议不计票，不算在内——模型给某一篇建议了什么，在那一篇的页面上看。地址 `#/t/<标签>` 里的标签不分大小写。
- **候选森林图**：同一组里、同一个结局的候选数字画成一张图。只画每篇自己的点和范围，**不画「合起来」的菱形**。

## 别的网站怎么用这些数据

不用和我们对接。定时把公开文件拉回去，交给 [scholar-meta](https://github.com/sairaisaika/scholar-meta-visulization) 引擎就行：

```ts
import { refreshCommunityExport, mergeCommunityRecords } from 'scholar-meta'
// 定时（服务端）：拉坏了就原样保留上一份
const r = await refreshCommunityExport({ base: 'https://sairaisaika.github.io/scholar-meta-tags/export/v1', get: serverFetch, sha256, previous })
// 画一张图时
const { community, external } = mergeCommunityRecords(r.snapshot, { tags, external: externalRecords, settings })
```

细节见引擎 [接入指南](https://github.com/sairaisaika/scholar-meta-visulization/blob/main/docs/integration.md) 第 9 节。

公开文件有人提交时马上更新；兜底的定时任务不准点，实测每天约 4 次。接的网站按「几小时内更新」来设计。

<details>
<summary><b>展开：怎么自己查我们有没有作弊</b></summary>

这个仓的数据谁都能重算一遍：

1. **公开文件是不是由账本算出来的。** 克隆本仓，检出导出清单里的 `source_commit`，运行 `pnpm install && pnpm export`，把 `export/v1/` 与发布的文件逐个比对（生成时间除外）。每周的 `replay` 工作流就做这件事，不一致会开 issue。本机也能跑：`pnpm replay --pages <已发布导出的网址>`，或拿一份下载好的导出 `pnpm replay --against <目录>`。不指定拿什么比时它只重放、并明说这次没比——不会说「一致」。
2. **账本有没有被偷偷改。** `ledger.json` 列出每个断言文件的字节数、行数与 sha256；每天的 Release 存档也写着当天的总摘要。早一天的每个文件，都应当是晚一天同名文件的开头部分。每次推送都核这一条（`pnpm check --append-only <提交>`），唯一例外是 `data/REDACTIONS.md` 里记着的抹名。
3. **结论是不是按写明的规则算的。** 规则参数在 `manifest.json` 的 `policy` 里（清单里的参数与统计数有没有被改过，由上面第 1 条的重放比出来；`pnpm check --export` 只核清单与分片对不对得上，不管这两样）；算结论的函数在引擎里（`resolveAnnotations`、`assessQuorum`），可以拿同一份断言自己跑。
4. **模型建议准不准。** `quality.json` 里：各模型的建议对**社区投票的结论**有多一致（有人投票就有数；投票的人看得到模型建议，所以认可率可能偏高）；有标准答案时，各模型的建议和社区的结论都对标准答案算精确率、召回率（`consensus` 一节）；另有对另一个模型的参考标注的一致程度（那不是准确率）。
5. **模型标签是不是照词表打出来的。** `imports/` 里本仓打标签器（`smt-vocabulary`）的包，必须能从仓里的名片、词表和配置逐字节重算出来：`pnpm tag --check`。

</details>

<details>
<summary><b>展开：模型的建议怎么进来</b></summary>

- **词表打标签器**：`tag` 工作流（手动触发）按 `config/seeds.json` 的主题从 OpenAlex 取名片（不存摘要），在标题、关键词、主题词里找 `vocab/tags.json` 的词，出一个包，自检后开 PR。合并后 `import` 工作流先检查、再写成**模型层**的记录（只追加），然后重新导出。
- **读摘要的模型**（会话在本地跑）：
  ```bash
  pnpm abstracts prepare roles          # 或 design / effects：选还没读过的论文，临时取摘要
  # 照运行目录里的 READ-ME.md 派模型读，再派一个更强的模型抽查
  pnpm abstracts audit  local/abstract-runs/<目录>
  pnpm abstracts build  local/abstract-runs/<目录>   # 出包，删掉摘要
  ```
  `smt-abstract-design` 判研究类型；`smt-abstract-roles` 判每篇的干预、对照（写成「vs X」）、研究对象和主要结局；`smt-abstract-effects` 读候选数字。摘要只临时放在本地、出包时删掉，包里只存词表里的名字、数字和摘要的指纹（sha256）。提示词在 `prompts/`。
- 分组时，角色模型读过的论文，干预、对照和研究对象只用它的（按关键词猜的角色常错；它没给研究对象时照旧用别的来源）；结局两边都要。
- `imports/` 里的包是每个模型**现在**的回答，账本记着历史：重新出包、再入库，变了的那些篇整组重写，旧的记录留着不动。

</details>

<details>
<summary><b>展开：仓库里都放着什么</b></summary>

```
data/assertions/<yyyy>/<mm>.jsonl   真源：每条意见一行，只追加；一片满了（2 MB）接着写 <mm>-002.jsonl
data/works/<hh>.jsonl               论文名片（摘要永远是空的）
data/model-candidates/*.json        候选数字（模型从摘要读出、未经核对）
data/gold/*.jsonl                   维护者标的标准答案（见 data/gold/README.md）
data/model-reference/*.jsonl        模型参考标注——不是人标的（见 data/model-reference/README.md）
data/actors.jsonl                   账号的数字 id 对应最近一次见到的登录名（最新一行生效）
data/sample.json                    打样书架：sample 工作流生成的种子主题与各主题下的论文
data/REDACTIONS.md                  抹名记录：按日期记条数，不记登录名
imports/*.json                      模型的建议包（见 imports/README.md）
prompts/                            读摘要的模型用的提示词
vocab/                              词表：分面、概念（上下位）、标签与别名、编辑的绑定
config/                             规则参数、角色、黑名单、冷启动种子
scripts/                            intake · import · tag · abstracts · export · evaluate · sample · replay · check · redact（一个文件一条命令，互不引入）
scripts/lib/                        几条命令都要用的：仓库读写、打标签器的定义（冻结，改了要重出包）、导出（每个文件里放什么、同议题旁路文件、写出与导出文件清单各一个文件）、入库规则（issue 一份、贡献包一份）、入库与页面共用的常量、读摘要的任务表与装包、结构闸的规则（词表、数据文件、导出读回、只追加各一个文件，规则登记在表里、各有编号）、外部端口
spec/                               行为场景（先写场景、再写测试、再写实现；见 spec/README.md）
site/                               标注页（浏览器里直接用引擎）；site/src/pages 一页一个文件，作品页的各节在 site/src/pages/work；site/src/i18n 是页面文案，一节一个文件、中英上下挨着；site/test 是它的浏览器测试（e2e.mjs 分段核对页面，harness.mjs 是夹具与跑法）
.github/workflows/                  intake · import · tag · export · sample · replay · check
```

公开文件（`export/v1/`）**不放在 main 分支**：随网页一起发布，每天另存一份 Release 存档（`data-<日期>`）。
里面有清单（`manifest.json`）、论文分片（`works/`）、词表、绑定、证据框（`frames.json`）、任务板（`queues.json`），另有几份旁路文件：`ledger.json`、`quality.json`、`suggestions*`（模型建议）、`neighbors*`（同议题）、`candidates.json`（候选数字）——旁路文件不在引擎的契约里，接入的网站用引擎读时不读它们。

</details>

## 许可与隐私

- 代码：MIT（[LICENSE](LICENSE)）。标注和论文名片：CC0 1.0（[LICENSE-DATA](LICENSE-DATA)，范围见文件）。
- 不存摘要，不存邮箱。只存 GitHub 账号的数字 id 和登录名。
- 公开 issue 和 git 历史里的登录名抹不掉，页面上写明了。

## 开发

```bash
pnpm install
pnpm typecheck && pnpm test && pnpm check      # 类型 · 单元测试 · 结构检查
pnpm check --append-only origin/main          # 只追加：旧记录不许改、不许删
pnpm export && pnpm check --export export/v1  # 出公开文件，并用引擎读回
pnpm bulk --dry-run                           # 检查 imports/ 里的包（不写）：坏条目逐条列出，包里有邮箱也在这里拦
pnpm tag && pnpm tag --check                  # 出词表打标签器的包；核对能逐字节重算
pnpm replay --against export/v1               # 从账本重算一遍，与这份导出逐文件比（不写 --against 就只重放、不比）
pnpm evaluate                                 # 模型建议对社区结论 / 标准答案
pnpm site:test                                # 出文件 + 构建页面 + 浏览器测试 + 页面结构快照（不连网）
```

**在本机看页面**（先出公开文件、构建，再起一个只听本机的静态服务）：

```bash
pnpm export && pnpm site:build && pnpm site:serve   # 打印 http://127.0.0.1:4173/ ，浏览器打开它；Ctrl+C 停
```

直接双击 `site/dist/index.html` 不行：浏览器不让从 `file://` 打开的页面读旁边的数据文件，只会看到空书架。`pnpm site:dev` 只是改了源码就重新构建，不起服务，可以和 `pnpm site:serve` 各开一个终端同时用（改完刷新页面；改了账本要重跑 `pnpm export && pnpm site:build`）。

命令都认 `--help`（或 `-h`）：只打印用法——有哪些参数、读哪些环境变量——然后退出，不写文件、不出网。`pnpm site:test`（先导出、再构建、再跑浏览器检查与页面结构快照）与 `pnpm site:live`（看线上页面）也一样，带上它一步都不跑。
只有三条例外：`pnpm test`、`pnpm test:scale`、`pnpm typecheck` 把参数原样交给测试器与编译器，带 `--help` 得到的是那两个工具自己的行为（前两条会照常跑测试），不是这里的用法。

<details>
<summary><b>展开：命令、参数与环境变量</b></summary>

| 命令 | 做什么 | 参数 | 读的环境变量 |
|---|---|---|---|
| `pnpm check` | 结构闸，只读 | `--append-only <git 引用>`（再查只追加；不带值是用法错误，退出码 2）、`--export <目录>`（再查一份导出） | — |
| `pnpm bulk` | 把 `imports/` 里的包写成模型层的记录 | `--dry-run`（只验不写）、`--cards <n>`（补名片，要出网）、`--all`（逐条问题全印） | `OPENALEX_API_KEY`（可选） |
| `pnpm tag` | 出本仓打标签器的包 | `--check`（只核对，不写）、`--harvest <n>`（先取名片，要出网）、`--min-works <n>` | `OPENALEX_API_KEY`（可选） |
| `pnpm export` | 从账本重算公开文件 | `--out <目录>`（缺省 `export/v1`）、`--maintainers a,b` | `SMT_MAINTAINERS`、`GITHUB_REPOSITORY`（都可选） |
| `pnpm replay` | 重算一遍，与一份已有的导出比 | `--against <目录>`、`--pages <网址>`、`--no-issue` | `GH_REPO`（推出已发布的地址）、`GH_TOKEN`（不一致时开 issue） |
| `pnpm evaluate` | 模型建议对社区结论、对标准答案，只读 | `--lang zh\|en` | — |
| `pnpm redact gh:<数字 id>` | 应本人要求抹名 | — | `REDACT_SALT`（必须有；没设就说明缺盐、什么都不改，退出码 2） |
| `pnpm intake` | 处理标注 issue（工作流用） | `--dry`（只打印） | `GH_TOKEN`、`GH_REPO`（必须有），`OPENALEX_API_KEY`、`TRIGGER_ISSUE`、`TRIGGER_COMMENT` |
| `pnpm sample` | 冷启动书架，要出网 | — | `OPENALEX_API_KEY`（可选） |
| `pnpm abstracts` | 读摘要的流程（本机） | `prepare <design\|roles\|effects>`、`audit <目录>`、`build <目录>`、`discard <目录>` | — |
| `pnpm site:serve` | 在本机把构建好的页面开起来看；只听 127.0.0.1，只读构建目录，不出网 | `--port <端口>`（缺省 4173；`0` 由系统挑）、`--dir <目录>`（缺省 `site/dist`） | — |
| `pnpm site:test` | 先 `pnpm export`、再 `pnpm site:build`、再跑页面的浏览器检查（离线）、最后比页面结构快照；只跑后两步用 `node site/test/e2e.mjs`、`node site/test/dom-shape.mjs`（后者发现 `site/dist` 比源码旧会退出 2，要先重新构建） | `--shots <目录>`（存截图）；`--only <段名>`（只跑浏览器检查里点名的那一段，可写多次；段名用 `node site/test/e2e.mjs --list` 看） | `PW_CHROMIUM`（浏览器的路径，可选） |
| `pnpm site:live <站点根地址>` | 用浏览器看已发布的页面读到的是不是线上那份导出，只读 | 站点根地址（不写就由 `GH_REPO` 推出）、`--age`（只打印那份导出距今多久） | `GH_REPO`、`PW_CHROMIUM`（都可选） |

上面的命令大多还认 `--root <目录>`（拿另一个目录当仓根，测试用）。

`pnpm replay` 拿什么比：`--against` 指定的本地目录，否则 `--pages` 指定的网址，否则由 `GH_REPO` 推出的已发布地址。三样都没有（本机默认就是这样）时它只重放、明说这次没比。本地的 `export/v1` 不会被自动拿来比。`--against` 后面没写目录，或写的目录里没有 `manifest.json`（路径敲错、还没导出），是用法错误：说明看的是哪个路径，退出码 2，不重放；线上已发布的那份拉不到则仍是「这次没比」、退出码 0。

账本的一行（`data/assertions/<yyyy>/<mm>.jsonl`，一行一个 JSON 对象，形状是引擎的 `EvidenceAnnotation`）：

```json
{"id":"a_83f009f613bdf49947f0","at":"2026-11-24T02:36:18.151Z","work_id":"doi:10.1002/14651858.cd009885.pub3","kind":"tag","op":"add","subject":"tag:adhd","by":{"kind":"person","id":"gh:46681074","tier":"maintainer"},"payload":{"kind":"tag","tag":"ADHD"},"source":{"issue":12,"comment":null,"form":"annotate/1"},"note":null,"supersedes":null}
```

- `id`：`a_` 加 20 位十六进制，同一个编号在账本里只出现一次；`at`：写入时刻。
- `work_id`：作品键，只有三种，而且是归一后的写法——`doi:<小写 DOI>`、`openalex:W<数字>`、`pmid:<不带前导零的数字>`。值写歪的（如 `pmid:abc`、`doi:not-a-doi`）结构闸不收；issue 入库用同一条规则，结构闸不认的键（如编号为 0 的 `pmid:0`）入库时就按「作品认不出」拒收，不会先写进账本再被结构闸报。
- `kind` / `op` / `subject` / `payload`：说的是什么（标签、研究设计、一行数字、对别人的认可或不认可）。
- `by`：谁说的。人是 `gh:<数字 id>`（抹名后是 `redacted:<12 位十六进制>`）；模型是模型 id，带 `model_version`，层级固定是 `model`（永不计票）。
- `source`：从哪进来的（哪条 issue、哪个表单；贡献包是 `import/1`）。

这些行由 `intake` 与 `bulk` 写，不要手写；完整的字段说明在引擎的类型声明与共享 Wiki 里。

</details>

---

## English

**A place where everyone tags research papers together. Anyone can join, anyone can check.**

Paste a DOI, link or title to see what people currently say a paper is. Then press ✓ / ✗ / ? on each tag (agree / disagree with a reason / unsure), add a tag, or copy a row of numbers from the paper with where you found it. Someone else copies the numbers again "blind" (without looking at yours); they only count when the two agree.

You submit with a GitHub account. A bot checks, records and decides by written rules (editors by rank; everyone else by a share-of-support rule that needs at least two people; machines never vote), then publishes an open file (CC0) that any site running the [scholar-meta](https://github.com/sairaisaika/scholar-meta-visulization) engine can load with `refreshCommunityExport` / `mergeCommunityRecords`.

The page also finds studies of the same thing, and shows candidate numbers a model read from abstracts: hidden by default, never checked, never pooled; you copy them yourself from the paper before they can enter the form.

Code is MIT; annotations and bibliographic snapshots are CC0 1.0 (see LICENSE-DATA for scope).
