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
4. **（可选）抄一行数字**：从原文抄效果的数字和出处。别人再「盲抄」一遍——不看你的答案，自己抄——两人一致，数字才算数。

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

参数在 [`config/smt.config.json`](config/smt.config.json)，随导出下发；算例见共享 Wiki 的 [标签模型](https://github.com/sairaisaika/scholar-meta-visulization/blob/main/docs/wiki/Tagging-model.md) 与 [社区标注平台](https://github.com/sairaisaika/scholar-meta-visulization/blob/main/docs/wiki/Community-annotation.md)。

</details>

## 页面上还有什么

- **做同一件事的研究**：把标签分成「研究的谁 / 用了什么 / 和什么比 / 量了什么」，找出在做同一件事的论文。只帮你找，不把数字合起来。
- **候选数字**：模型从摘要里读出来的数，**没人核对过**，默认藏着。想用，先自己从原文盲抄一遍；比对之后，填进表单的是你抄的数，不是模型的。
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

1. **公开文件是不是由账本算出来的。** 克隆本仓，检出导出清单里的 `source_commit`，运行 `pnpm install && pnpm export`，把 `export/v1/` 与发布的文件逐个比对（生成时间除外）。每周的 `replay` 工作流就做这件事，不一致会开 issue。
2. **账本有没有被偷偷改。** `ledger.json` 列出每个断言文件的字节数、行数与 sha256；每天的 Release 存档也写着当天的总摘要。早一天的每个文件，都应当是晚一天同名文件的开头部分。每次推送都核这一条（`pnpm check --append-only <提交>`），唯一例外是 `data/REDACTIONS.md` 里记着的抹名。
3. **结论是不是按写明的规则算的。** 规则参数在 `manifest.json` 的 `policy` 里；算结论的函数在引擎里（`resolveAnnotations`、`assessQuorum`），可以拿同一份断言自己跑。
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
scripts/                            intake · import · tag · abstracts · export · evaluate · sample · replay · check · redact
spec/                               行为场景（先写场景、再写测试、再写实现；见 spec/README.md）
site/                               标注页（浏览器里直接用引擎）；site/test 是它的浏览器测试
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
pnpm bulk --dry-run                           # 检查 imports/ 里的包（不写）
pnpm tag && pnpm tag --check                  # 出词表打标签器的包；核对能逐字节重算
pnpm evaluate                                 # 模型建议对社区结论 / 标准答案
pnpm site:test                                # 出文件 + 构建页面 + 浏览器测试（不连网）
```

---

## English

**A place where everyone tags research papers together. Anyone can join, anyone can check.**

Paste a DOI, link or title to see what people currently say a paper is. Then press ✓ / ✗ / ? on each tag (agree / disagree with a reason / unsure), add a tag, or copy a row of numbers from the paper with where you found it. Someone else copies the numbers again "blind" (without looking at yours); they only count when the two agree.

You submit with a GitHub account. A bot checks, records and decides by written rules (editors by rank; everyone else by a share-of-support rule that needs at least two people; machines never vote), then publishes an open file (CC0) that any site running the [scholar-meta](https://github.com/sairaisaika/scholar-meta-visulization) engine can load with `refreshCommunityExport` / `mergeCommunityRecords`.

The page also finds studies of the same thing, and shows candidate numbers a model read from abstracts: hidden by default, never checked, never pooled; you copy them yourself from the paper before they can enter the form.

Code is MIT; annotations and bibliographic snapshots are CC0 1.0 (see LICENSE-DATA for scope).
