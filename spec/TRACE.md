# 规格追溯表

由 `node scripts/check-spec.mjs --write` 生成，不要手改。每个场景对到哪些测试文件；「计划」是已定要做、还没有实现的行为。

场景 152 个：已实现 152，计划 0。

## 读摘要：让模型判角色、找数字（`spec/abstract.feature`）

| 编号 | 场景 | 状态 | 测试 |
|---|---|---|---|
| SMT-ABSTRACT-001 | 完整一轮之后，摘要被删掉，只留回执 | 已实现 | `scripts/abstracts.test.ts` |
| SMT-ABSTRACT-002 | 抽查的样本可以复现 | 已实现 | `scripts/abstracts.test.ts` |
| SMT-ABSTRACT-003 | 角色回答只收词表里有的名字 | 已实现 | `scripts/abstracts.test.ts` |
| SMT-ABSTRACT-004 | 数字必须在摘要里原样出现，算出来的不收 | 已实现 | `scripts/abstracts.test.ts` |
| SMT-ABSTRACT-005 | 候选数字自相矛盾的都报出来 | 已实现 | `scripts/candidates.test.ts` |
| SMT-ABSTRACT-006 | 候选文件里的坏条目报出来，合法的照收 | 已实现 | `scripts/candidates.test.ts` ×2 |
| SMT-ABSTRACT-007 | 出包的去处还没有时先建好再删摘要，建不成就停下 | 已实现 | `scripts/abstracts.test.ts` |

## 命令行：先能问用法，缺东西就明说（`spec/cli.feature`）

| 编号 | 场景 | 状态 | 测试 |
|---|---|---|---|
| SMT-CLI-001 | 命令带上求助参数，只打印用法，什么都不做 | 已实现 | `scripts/cli.test.ts` ×3 |
| SMT-CLI-002 | 只追加闸没给基准、抹名没给盐，都说清缺什么，不装作检查过 | 已实现 | `scripts/cli.test.ts` |
| SMT-CLI-003 | 重放时指定的本地导出目录不对，按用法错误退出，不说成「已发布的拉不到」 | 已实现 | `scripts/replay.test.ts` |

## 导出：宿主读的那一份（`spec/export.feature`）

| 编号 | 场景 | 状态 | 测试 |
|---|---|---|---|
| SMT-EXPORT-001 | 一条数据都没有时，导出照样合法 | 已实现 | `scripts/export.test.ts` |
| SMT-EXPORT-002 | 从一条标注到宿主读回，结论一致 | 已实现 | `scripts/export.test.ts` |
| SMT-EXPORT-003 | 被拉黑的账号留档不计；待定的标签单独列出 | 已实现 | `scripts/export.test.ts` |
| SMT-EXPORT-004 | 导出的清单与分片对不上，闸失败 | 已实现 | `scripts/check.test.ts` ×2 |
| SMT-EXPORT-005 | 成千篇作品、上万条断言，导出读回零问题，而且真的找了邻居 | 已实现 | `scripts/baseline.test.ts` |
| SMT-EXPORT-007 | 编辑审核并判过独立性的五行同格数字，导出的合成表里这一格可以汇总 | 已实现 | `scripts/synthesis.test.ts` |
| SMT-EXPORT-008 | 少一行、有一行没审核、或有一篇没判独立性，这一格都不可以汇总 | 已实现 | `scripts/synthesis.test.ts` ×2 |
| SMT-EXPORT-006 | 任何人拿账本重算一遍，都能得到与已发布导出相同的内容 | 已实现 | `scripts/replay.test.ts` |
| SMT-EXPORT-009 | 没有可以比对的已发布导出时，重放如实说这次没比 | 已实现 | `scripts/replay.test.ts` |
| SMT-EXPORT-010 | 清单里的规则参数或统计数被改过，拿账本重算时被报出来 | 已实现 | `scripts/replay.test.ts` |
| SMT-EXPORT-011 | 研究设计两种取值票数相同时，显示哪个值与谁先提无关，并且不算已成立 | 已实现 | `scripts/rules-edge.test.ts` |
| SMT-EXPORT-012 | 没有任何人支持的标签或结果行，不进维护者的队列，也不计入待定数 | 已实现 | `scripts/rules-edge.test.ts` |
| SMT-EXPORT-013 | 盲复录的数字明显在容差内算一致，明显超出算不一致；恰好落在线上的不作保证 | 已实现 | `scripts/rules-edge.test.ts` |
| SMT-EXPORT-014 | 清单坏了只报清单，配套文件缺了点名报 | 已实现 | `scripts/check-rules.test.ts` |
| SMT-EXPORT-015 | 一次推送只导出一次；贡献包没过，别的改动照样上线 | 已实现 | `scripts/push-scope.test.ts` ×2 |
| SMT-EXPORT-016 | 导出变大时先警告，大到上限才不发布 | 已实现 | `scripts/check-size.test.ts` ×2 |
| SMT-EXPORT-017 | 改代码让同议题的邻居行变胖，测试先红 | 已实现 | `scripts/neighbors.test.ts` |

## 仓库洁净：东西找得到、没有没人用的、说法只有一个（`spec/hygiene.feature`）

| 编号 | 场景 | 状态 | 测试 |
|---|---|---|---|
| SMT-HYGIENE-001 | 根目录不堆文件 | 已实现 | `scripts/repo-hygiene.test.ts` |
| SMT-HYGIENE-002 | 目录表说全了 | 已实现 | `scripts/repo-hygiene.test.ts` |
| SMT-HYGIENE-003 | 没有占位文件 | 已实现 | `scripts/repo-hygiene.test.ts` |
| SMT-HYGIENE-004 | 页面的每条文案都在用 | 已实现 | `scripts/repo-hygiene.test.ts` |
| SMT-HYGIENE-005 | 没有只给测试用的导出 | 已实现 | `scripts/repo-hygiene.test.ts` |
| SMT-HYGIENE-006 | Node 版本只有一个说法 | 已实现 | `scripts/repo-hygiene.test.ts` |
| SMT-HYGIENE-007 | 规矩文件里没有指向仓库外面的相对链接 | 已实现 | `scripts/repo-hygiene.test.ts` |
| SMT-HYGIENE-008 | 文档不断链 | 已实现 | `scripts/repo-hygiene.test.ts` |
| SMT-HYGIENE-009 | 没有新的超长函数 | 已实现 | `scripts/repo-hygiene.test.ts` ×2 |
| SMT-HYGIENE-010 | 命令之间不互相引入 | 已实现 | `scripts/repo-hygiene.test.ts` |
| SMT-HYGIENE-011 | 页面不把脚本侧的代码带进浏览器 | 已实现 | `scripts/repo-hygiene.test.ts` |
| SMT-HYGIENE-012 | 结构豁免表不留过期条目 | 已实现 | `scripts/repo-hygiene.test.ts` |
| SMT-HYGIENE-025 | 改一句页面文案，中英文在同一个文件里上下挨着 | 已实现 | `scripts/repo-hygiene.test.ts` |
| SMT-HYGIENE-013 | 超宽的行只减不增 | 已实现 | `scripts/repo-hygiene.test.ts` |
| SMT-HYGIENE-014 | 同一条规则只定义一处 | 已实现 | `scripts/intake-structure.test.ts`、`scripts/repo-hygiene.test.ts` |
| SMT-HYGIENE-015 | 贡献包入库的规则与读写分开，换一种来源不用改规则 | 已实现 | `scripts/import-core.test.ts` ×3 |
| SMT-HYGIENE-018 | 导出目录里的文件与导出文件清单一一对应 | 已实现 | `scripts/export.test.ts` |
| SMT-HYGIENE-019 | 加一个导出文件只在清单里加一行 | 已实现 | `scripts/export.test.ts` |
| SMT-HYGIENE-020 | 给结构闸加一条规则就是登记一行，报出的问题带着规则的编号 | 已实现 | `scripts/check-rules.test.ts` ×5 |
| SMT-HYGIENE-021 | 每种断言怎么校验登记在一张表里，少登记一种过不了类型检查 | 已实现 | `scripts/intake-structure.test.ts` |
| SMT-HYGIENE-022 | 加一种读摘要的任务只在任务表里加一行 | 已实现 | `scripts/abstracts.test.ts` ×2 |
| SMT-HYGIENE-023 | 入库的每种出口怎么收尾登记在一张表里 | 已实现 | `scripts/intake-structure.test.ts` |
| SMT-HYGIENE-024 | 给作品页加一节，不需要读其它节的代码 | 已实现 | `scripts/repo-hygiene.test.ts` |
| SMT-HYGIENE-016 | 浏览器测试的一段失败，不拖垮别的段 | 已实现 | `scripts/site-test.test.ts` ×4 |
| SMT-HYGIENE-017 | 浏览器测试不按界面文字找元素 | 已实现 | `scripts/site-test.test.ts` ×5 |

## 贡献包：模型的标签成批入库（`spec/import.feature`）

| 编号 | 场景 | 状态 | 测试 |
|---|---|---|---|
| SMT-IMPORT-001 | 包本身不成形就整包拒绝；个别条目不合规逐条报、其余照收 | 已实现 | `scripts/baseline.test.ts` |
| SMT-IMPORT-002 | 同一个模型的两个包回答同一篇，后一个整包拒绝 | 已实现 | `scripts/tag.test.ts` |
| SMT-IMPORT-004 | 不合规的条目逐条说出是哪一条、为什么；没收下的标签也点名 | 已实现 | `scripts/import.test.ts` ×3 |
| SMT-IMPORT-005 | 整包拒绝时说清是哪里不对 | 已实现 | `scripts/import.test.ts` ×2 |
| SMT-IMPORT-006 | 贡献包目录里扩展名不对的文件不会被悄悄跳过 | 已实现 | `scripts/import.test.ts` |
| SMT-IMPORT-007 | 包里有邮箱，试运行就拦下 | 已实现 | `scripts/import.test.ts` |
| SMT-IMPORT-008 | 作品键的值不成形的条目不收 | 已实现 | `scripts/import.test.ts` |
| SMT-IMPORT-009 | 包里写的契约版本只作说明，入库时不核对 | 已实现 | `scripts/import.test.ts` |
| SMT-IMPORT-003 | 每篇论文只算这个模型最后写进来的那一组回答 | 已实现 | `scripts/import.test.ts`、`scripts/tag.test.ts` |

## 收标注：从一条 issue 到账本里的断言（`spec/intake.feature`）

| 编号 | 场景 | 状态 | 测试 |
|---|---|---|---|
| SMT-INTAKE-001 | 正文里没有数据块或数据块坏了，分别说明 | 已实现 | `scripts/intake.test.ts` |
| SMT-INTAKE-002 | 评论里的命令被识别，别的话被忽略 | 已实现 | `scripts/intake.test.ts` |
| SMT-INTAKE-003 | 层级来自仓库权限，名单只能往上升 | 已实现 | `scripts/intake.test.ts` |
| SMT-INTAKE-004 | 只有编辑及以上能做绑定、独立性判断与偏倚评估 | 已实现 | `scripts/intake.test.ts` |
| SMT-INTAKE-005 | 标签被归一；认不出的作品键、机器人账号、坏形状被拒 | 已实现 | `scripts/intake.test.ts` |
| SMT-INTAKE-013 | 入库收下的作品键，结构闸一定认 | 已实现 | `scripts/intake.test.ts` |
| SMT-INTAKE-006 | 贡献者不能自己给结果行盖「已审」「已核独立」的章 | 已实现 | `scripts/intake.test.ts` ×2 |
| SMT-INTAKE-007 | 不能认可自己；不认可要写理由；贡献者认可结果行要带自己抄的数字 | 已实现 | `scripts/intake.test.ts` ×2 |
| SMT-INTAKE-008 | 对模型建议可以直接表态；只来自名片关键词的标签要由人提出 | 已实现 | `scripts/intake.test.ts` |
| SMT-INTAKE-009 | 账号太新先放着；超过每日、每条 issue、每篇的上限不收；同一条不重收 | 已实现 | `scripts/intake.test.ts` |
| SMT-INTAKE-010 | 整条流程：校验、取名片、追加、推送、回执、关闭 | 已实现 | `scripts/intake.test.ts` |
| SMT-INTAKE-011 | 外部索引没问成就先推迟、什么都不写；查无此文照收 | 已实现 | `scripts/intake.test.ts` ×2 |
| SMT-INTAKE-012 | 回执写明收了什么、拒了什么、剥掉了什么，中英文都有 | 已实现 | `scripts/intake.test.ts` ×2 |
| SMT-INTAKE-014 | 编辑评的那一条没写对象，对象从内容得出 | 已实现 | `scripts/intake-commands.test.ts` |
| SMT-INTAKE-015 | 命令指到不存在的条目，回执写明原命令与原因 | 已实现 | `scripts/intake-commands.test.ts` ×2 |
| SMT-INTAKE-016 | 合并的回执里，井号加数字只指表单第几条 | 已实现 | `scripts/intake-commands.test.ts` |
| SMT-INTAKE-017 | 已关闭的 issue 上的命令没写成，下一轮重做那几条 | 已实现 | `scripts/intake-commands.test.ts` ×7 |
| SMT-INTAKE-018 | 前面的一条推送失败、没轮到处理的命令也记下来重做 | 已实现 | `scripts/intake-commands.test.ts` ×3 |
| SMT-INTAKE-019 | 分面条目没写取值，回执直说 | 已实现 | `scripts/intake-commands.test.ts` |
| SMT-INTAKE-020 | 已关闭的 issue 上的命令，名片没问成也不丢 | 已实现 | `scripts/intake-commands.test.ts` ×2 |
| SMT-INTAKE-021 | 改了已处理过的 issue 正文，旧命令不重跑 | 已实现 | `scripts/intake-commands.test.ts` |

## 账本：只追加、可分片、可核对（`spec/ledger.feature`）

| 编号 | 场景 | 状态 | 测试 |
|---|---|---|---|
| SMT-LEDGER-001 | 改动或删除已有的行，闸失败 | 已实现 | `scripts/baseline.test.ts` ×2 |
| SMT-LEDGER-002 | 账本摘要稳定，改一个字节就变 | 已实现 | `scripts/baseline.test.ts` |
| SMT-LEDGER-003 | 单个文件超过上限就开下一片，读的时候与分片无关 | 已实现 | `scripts/baseline.test.ts` |
| SMT-LEDGER-004 | 断言目录里名字不合规的文件被指出 | 已实现 | `scripts/baseline.test.ts` |
| SMT-LEDGER-005 | 模型的断言必须写明模型版本 | 已实现 | `scripts/check.test.ts` |
| SMT-LEDGER-006 | 仓库里现有的全部数据通过结构闸 | 已实现 | `scripts/check.test.ts` |
| SMT-LEDGER-008 | 作品键的值不成形，结构闸指出 | 已实现 | `scripts/check.test.ts` |
| SMT-LEDGER-009 | 账本里同一条断言出现两次、登录名快照里的账号不成形，结构闸指出 | 已实现 | `scripts/check.test.ts` |
| SMT-LEDGER-007 | 抹名把账号换成不可逆的代号，留下记录，裁决结果不变 | 已实现 | `scripts/baseline.test.ts`、`scripts/redact.test.ts` |
| SMT-LEDGER-010 | 搭着一次声明夹带另一个没声明的抹名，只追加闸失败 | 已实现 | `scripts/baseline.test.ts` |

## 同议题邻居与模型建议的旁路文件（`spec/neighbor.feature`）

| 编号 | 场景 | 状态 | 测试 |
|---|---|---|---|
| SMT-NEIGHBOR-001 | 旁路文件里的邻居，就是引擎直接算出来的结果 | 已实现 | `scripts/neighbors.test.ts` ×2 |
| SMT-NEIGHBOR-002 | 旁路文件被改、多一片、缺索引、有坏行，都报 | 已实现 | `scripts/neighbors.test.ts` |
| SMT-NEIGHBOR-003 | 名片上外部索引的词按角色限定使用 | 已实现 | `scripts/neighbors.test.ts` |
| SMT-NEIGHBOR-004 | 读过摘要的模型给了答案，就以它的为准 | 已实现 | `scripts/neighbors.test.ts` |
| SMT-NEIGHBOR-005 | 模型建议的旁路文件与账本对得上，对不上就报 | 已实现 | `scripts/tag.test.ts` |

## 不存不该存的东西（`spec/privacy.feature`）

| 编号 | 场景 | 状态 | 测试 |
|---|---|---|---|
| SMT-PRIVACY-001 | 数据里出现邮箱或带摘要的名片，结构闸失败 | 已实现 | `scripts/check.test.ts` |
| SMT-PRIVACY-002 | 向外部索引取名片时就不取摘要 | 已实现 | `scripts/sample.test.ts` |
| SMT-PRIVACY-003 | 打样时名片的摘要被置空，模型断言带版本、落在永不计票的层 | 已实现 | `scripts/sample.test.ts` |
| SMT-PRIVACY-004 | 外部索引不通时，打样如实说离线，一个文件都不改；重跑不重复写 | 已实现 | `scripts/sample.test.ts` ×2 |
| SMT-PRIVACY-005 | 第二个主题没问成时，第一个主题的文件也不改，退出码非零 | 已实现 | `scripts/sample.test.ts` |
| SMT-PRIVACY-006 | 页面上填的原文引文只留在 issue 里，不进账本 | 已实现 | `scripts/intake-structure.test.ts` |
| SMT-PRIVACY-007 | 标注里带着邮箱的条目，写进账本之前就不收 | 已实现 | `scripts/intake-commands.test.ts` ×3 |

## 质量度量：如实说现在知道多少（`spec/quality.feature`）

| 编号 | 场景 | 状态 | 测试 |
|---|---|---|---|
| SMT-QUALITY-001 | 没有标准答案时结果是「没有」，不是零分 | 已实现 | `scripts/baseline.test.ts` |
| SMT-QUALITY-002 | 还没有裁决的作品，不算进「社区已有裁决的作品」 | 已实现 | `scripts/tag.test.ts` |
| SMT-QUALITY-003 | 模型对社区：只比裁决过的，未决与争议只计数 | 已实现 | `scripts/tag.test.ts` |
| SMT-QUALITY-006 | 「按标签平均」只平均标准答案里出现过的标签，输出里明说 | 已实现 | `scripts/rules-edge.test.ts` |
| SMT-QUALITY-004 | 模型参考标注分开存、分开评，输出写明不是人标的 | 已实现 | `scripts/tag.test.ts` |
| SMT-QUALITY-005 | 两个账号总是互相认可，会被标出来 | 已实现 | `scripts/replay.test.ts` ×2 |
| SMT-QUALITY-007 | 英文的评估输出用英文标点 | 已实现 | `scripts/evaluate-output.test.ts` |

## 标注页面（`spec/site.feature`）

| 编号 | 场景 | 状态 | 测试 |
|---|---|---|---|
| SMT-SITE-001 | 研究设计不预选，选了就要写原文位置 | 已实现 | `site/test/e2e.mjs` ×2 |
| SMT-SITE-002 | 提交前告诉标注者：你这一条先是「待定」 | 已实现 | `site/test/e2e.mjs` |
| SMT-SITE-003 | 切换语言不丢草稿 | 已实现 | `site/test/e2e.mjs` ×3 |
| SMT-SITE-021 | 入库时会被整行拒掉的结果行，提交前就拦住，不说成「已忽略」了事 | 已实现 | `site/test/e2e.mjs` ×2 |
| SMT-SITE-022 | 缺原文位置时，提示说清缺的是哪一栏 | 已实现 | `site/test/e2e.mjs` ×2 |
| SMT-SITE-024 | 一次要提交的断言超过每个 issue 的上限时，提交前就拦住 | 已实现 | `site/test/e2e.mjs` |
| SMT-SITE-028 | 几处文字：界面语言、已有的标签、太长的标签 | 已实现 | `site/test/e2e.mjs` ×4 |
| SMT-SITE-004 | 模型建议单独展示，并标明不计票 | 已实现 | `site/test/e2e.mjs` ×3 |
| SMT-SITE-005 | 对同一个标签的表态始终只算一票 | 已实现 | `site/test/e2e.mjs` ×3 |
| SMT-SITE-006 | 复录时原值缺省不显示；看没看过原值都如实记下 | 已实现 | `site/test/e2e.mjs` ×3 |
| SMT-SITE-007 | 候选数字缺省不显示；比对时只说一致，或只指出哪几项不同 | 已实现 | `site/test/e2e.mjs` ×3 |
| SMT-SITE-008 | 候选森林图每项研究一行，没有汇总菱形 | 已实现 | `site/test/e2e.mjs` ×2 |
| SMT-SITE-018 | 结果行的原值在这一页任何地方缺省都不显示；在哪里看过都记「看过」 | 已实现 | `site/test/e2e.mjs` ×4 |
| SMT-SITE-030 | 只用键盘也能复录：逐字输入不丢焦点，按过的按钮焦点还在 | 已实现 | `site/test/e2e.mjs` ×4 |
| SMT-SITE-031 | 复录比对之后再改数字，要提交的内容跟着变；刷新不丢复录里填的数 | 已实现 | `site/test/e2e.mjs` ×3 |
| SMT-SITE-009 | 旁路文件没取到时，页面说「没取到」，不说「没有」 | 已实现 | `scripts/side-file.test.ts` ×2、`site/test/e2e.mjs` ×2 |
| SMT-SITE-012 | 一部分作品数据没取到时，页面说明数据不全，并指出是哪一部分 | 已实现 | `site/test/e2e.mjs` ×7 |
| SMT-SITE-013 | 数据还在加载时查一篇作品，页面说「加载中」，加载完自己给出结论 | 已实现 | `site/test/e2e.mjs` ×2 |
| SMT-SITE-014 | 请求一直没有回应时，过了时限页面说「没取到」，并可以重试 | 已实现 | `scripts/site-fetch.test.ts` ×2、`site/test/e2e.mjs` ×3 |
| SMT-SITE-015 | 一部分作品数据取回来的不是数据，或篇数与清单对不上时，同样说明数据不全 | 已实现 | `site/test/e2e.mjs` ×3 |
| SMT-SITE-016 | 加载中查过一篇之后改了输入或离开了首页，加载完不替标注者接着查 | 已实现 | `site/test/e2e.mjs` ×2 |
| SMT-SITE-017 | 不知道一篇作品已有哪些结果行时，不让提交新抄的结果行 | 已实现 | `site/test/e2e.mjs` ×3 |
| SMT-SITE-019 | 索引里列着、服务器上却没有的旁路分片，同样算没取到 | 已实现 | `scripts/side-file.test.ts`、`site/test/e2e.mjs` |
| SMT-SITE-026 | 旁路文件没取到时可以就地再取一次；重取与刷新都不丢草稿 | 已实现 | `site/test/e2e.mjs` ×4 |
| SMT-SITE-010 | 研究框架页写明：圈研究，不把数字合起来 | 已实现 | `site/test/e2e.mjs` ×3 |
| SMT-SITE-011 | 还没有发布导出时，页面是空书架，不报错 | 已实现 | `site/test/e2e.mjs` ×2 |
| SMT-SITE-032 | 页面该有的文件缺了，浏览器检查会报出是哪一个 | 已实现 | `scripts/site-test.test.ts` |
| SMT-SITE-033 | 规则页的单侧说明与现行的裁决参数一致 | 已实现 | `scripts/site-text.test.ts` |
| SMT-SITE-034 | 首页写明导出距今多久，太久没更新就标出来 | 已实现 | `scripts/export-age.test.ts`、`site/test/e2e.mjs` |
| SMT-SITE-020 | 出版社链接里跟在 DOI 后面的页面尾巴不算进 DOI | 已实现 | `scripts/site-lookup.test.ts` ×2、`site/test/e2e.mjs` ×3 |
| SMT-SITE-027 | 贴标题时先在本站已有的作品里找；要发给外部索引的是什么写清楚 | 已实现 | `scripts/site-lookup.test.ts`、`site/test/e2e.mjs` ×2 |
| SMT-SITE-029 | 按标签找作品只算社区说过的标签；地址里的标签不分大小写 | 已实现 | `scripts/rules-edge.test.ts`、`site/test/e2e.mjs` ×3 |
| SMT-SITE-023 | 手机宽度下页面不被横向撑开 | 已实现 | `site/test/e2e.mjs` ×2 |
| SMT-SITE-025 | 一条命令在本机把构建好的页面开起来 | 已实现 | `scripts/cli.test.ts`、`site/test/e2e.mjs` ×3 |

## 规格追溯闸（`spec/spec.feature`）

| 编号 | 场景 | 状态 | 测试 |
|---|---|---|---|
| SMT-SPEC-001 | 本仓自己的规格通过追溯闸 | 已实现 | `scripts/spec.test.ts` |
| SMT-SPEC-002 | 标着已实现却没有测试引用，失败 | 已实现 | `scripts/spec.test.ts` |
| SMT-SPEC-003 | 追溯表缺失或过期，失败；重新生成后通过 | 已实现 | `scripts/spec.test.ts` |

## 受控词表与词表打标签（`spec/tag.feature`）

| 编号 | 场景 | 状态 | 测试 |
|---|---|---|---|
| SMT-TAG-001 | 仓里的词表没有问题；没归一的键、对不上的显示名、一个写法指向两个标签都报 | 已实现 | `scripts/tag.test.ts` |
| SMT-TAG-002 | 概念的上下位关系不成环、往上不超过三层、不跨分面 | 已实现 | `scripts/check.test.ts` ×2 |
| SMT-TAG-003 | 按年份往回取，取不全就如实说没取完 | 已实现 | `scripts/tag.test.ts` |
| SMT-TAG-004 | 取名片、出包、入库、导出，重跑一遍结果不变 | 已实现 | `scripts/tag.test.ts` |

## 还没挂到任何场景的测试文件

这些文件里的测试照常在跑，只是还没有对应的场景（7 个）——补场景时从这里挑：

- `scripts/check-problems.test.ts`
- `scripts/export-bytes.test.ts`
- `scripts/import-bytes.test.ts`
- `scripts/intake-exits.test.ts`
- `scripts/snapshot.test.ts`
- `scripts/store-rules.test.ts`
- `scripts/tag-bytes.test.ts`
