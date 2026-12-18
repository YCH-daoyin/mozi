# Changelog

本仓库（Mozi）是所有包的发源地方案；各包自己的版本号见下。对外发布以本文件的版本为准。

---

## v0.3.2 — 2026-12-16 · 债（借还账）+ 提示词 §45 世界规则按需加载 + 关系网页修复

一句话：**人与人之间能借能还了**（账 + `borrow`/`repayDebt` 两个动作 + 账进反思）；**平台要她知道的写法开始按需给**（§45 试点两块：常驻摘要 + 触发全文）；**关系网页面修好了**（首屏 `data===null` 把脚本崩掉的那处）。

### 摘要

- **第五步 · 债**（两层）：`companion-debt.ts`（`world/debts.json`、`openDebt`/`settleDebt`/`debtsOf`/`debtPrompt`）+ `buildSelf` 的 `now.debt` 段（只报账、不催不评）；`act` 加 `borrow` / `repayDebt` + `BODY_EFFECT` 两条。
- **提示词 P4 / P5**（鲁班做）：`debtMaterial` 进 `reflectNow` 反思素材（不加段数）；社会考卷 9 道。
- **§45 世界规则按需加载**（鲁班做，红队复核）：`context-blocks.json` v2（`{ id, summary, text, when }`，旧字符串 = `always`）；`whenHit` 纯函数；试点 `past.humanness`（`when=reply`，含 `mode=solo` 主动说话）/ `past.rulesImage`（`when=image`）；新段 `past.blocksIndex`（常驻摘要）；`past.knowsRule` 红线永远常驻；屋里切脉补 `context.seen` / `context.missing.*`。
- **关系网页修复**：首屏 `showHome()` 在 `pull()` 之前读 `data.guests`、`data===null` → 脚本断、页面停在「正在打开……」；判空 + `homeOpen` 回刷 + 假 DOM 回归测试。
- 测试：ui-copilot 1224 → **1250**；README/quickstart/G3 基线同步；CI 全绿。

## Unreleased

### 稗官（世界审计官 / 说书人 / 检察官）第一刀（鲁班做，红队复核，2026-12-18）

- 新 `src/companion-baiguan.ts`（平台侧元角色，不注册成名册实体、无身子无欲望、不跑陪伴型 tick；她们不知道他）：`collectDossier`（近 24h trace 带 trace#id、rooms 带行号、world/*.json、时代表、doubt）、`writeDaily`（手册+casebook+卷宗→《隐缠序日报》`world/baiguan-daily-YYYY-MM-DD.md`：故事/案卷/拿不准；案卷带编号+轻重+凭据；同日重写覆盖）、`askBaiguan`（带出处；无出处给兜底）、`renderBaiguanHtml`（志馆页）。
- 路由：`GET /copilot/baiguan`（志馆页：今日日报+往期+问稗官+现在写一篇）、`POST /copilot/baiguan/ask`、`POST /copilot/baiguan/daily`；`companionTick` 每天 22:00 后当天未写→异步写一篇（不阻塞）。
- 手册：`world/baiguan-manual.md`（缺则写内置第一版）；判例 `baiguan-casebook.md` 只读手写（按钮回灌待下一刀）。
- 卷子 `companion-baiguan.test.mjs` 8 条；1312 → **1320**。

### 世界对账器（因果检查器）第一刀 + 「搭把手」改「喊她一声」（鲁班做，红队复核，2026-12-18）

- 新 `src/companion-reckon.ts`：时代表（`world/era-table.json`，缺则内置 48 条：宋无 27 / 宋有 21，uncertain 押 no_ledger）；三类断言（书名/物→时代表+texts；做过/去过→trace；钱/仓→debts/purse/home）；四态 `supported/refuted/no_ledger/not_checkable`；每条挂 ledger id；`imagined`（亲亲抱抱等肢体动作→not_checkable 不记疑）、`subjective`（猜/希望→not_checkable）；丙午=2026、我是宋朝人 → supported。
- 接线：说完话异步 `reckonText`（`world.check` 日志）；`reflectNow` 素材加「这一阵有这几处对不上」（24h 最多 3 条）；只写 `trace(kind='doubt')`；同 claim 24h 去重、一天至多 6 条；提示词段不动（62/80）。
- 「搭把手」→「喊她一声」：`/copilot/world/room/help` 只写 `heard` trace（不改 fall/不喂水/不扣 home）；两个屋子页按钮文案改「喊她一声」（id 不动）。
- 卷子：`companion-reckon.test.mjs` 19 条；`companion-fallen-help.test.mjs` FH-03/04 改新口径；1293 → **1312**。

### 好奇与关心 §49′（召回版；2026-12-18，红队直接做）

- **§49（常驻段 `future.aboutHim` + 入口 + 一排门）整版撤回**（老板：不要堆积垃圾提示词；一切是记忆召回决定这一刻说什么）。
- 改成**召回**：记忆官（元 LLM 点菜）的菜单加一菜「关于他」——他自述过自己的事（名字/做什么/近况/他提过还没完的事）就在 facts 与原话里；**面对他时，哪怕只是寒暄/接话，也可以只为「想起关于他的事」而 `need=true`**，翻一条（一条就够，提不提是她的事）。结果照旧落 `past.memory`，**不加提示词段**。
- 卷子 `companion-about-him-recall.test.mjs` 2 条（AR-01/02）；私有 1290/1290；公开 **1292/1292**；README/quickstart/G3 同步。
- **再补一兜底**（2026-12-18 16:15 实测「今天雪好大啊」officer 仍 need=false）：`memoryOfficer` 加 `ownerSpeaking`——**面对他时平台兜底翻一次他的 fact**（query「我叫 什么」，实测能捞到「我叫老张，做安全套件的…」），捞到放「【关于他（你自己想起来的）】」进同一包（不另开段）；提示词示例查询从「他的名字 做什么 近况」（相似度 0.0，捞不着）改成能过门槛的「我叫 什么」。AR-03 卷子；1292 → **1293**。

### 老板有一只手：「搭把手」+ 倒地只许吃/喝（2026-12-18）

- **病**：王语嫣饿倒在地（`life.fall`），老板说“我扶你”——世界接不住（老板不在名册、没有身子，`helpUp` 只认名册里同处一处的另一个人）；tick 那条线又不看 `fall`（倒着还被写成“去粮铺取柴”，11:41 还“解了手”）。
- **新路 `POST /copilot/world/room/help`**：屋里有人倒着时老板扶她一把——跟 `helpUp` 同一套后果（有清水喂口水、灶上有没馊的喂一口；饥渴都退到线以下才算站住）；她的 trace 记「他把我扶起来…」，屋里现场记一句；没人倒着照实说。
- **倒地闸门两处一套**：`performSelfAct`（tick 线）也按 `allowedWhenFallen`（只许 eat/drink），新日志 `companion.self-act-blocked`；care 链倒着时不送出门，只喂吃喝（`companion.fallen-care`）。
- **接口**：`/copilot/world/room` 与 `/copilot/world/room/say` 带 `fallen`；`/copilot/world/places` 的 `here` 项带 `fallen: true`。
- **两个屋子页**：RoomChat（`room-help` 按钮）与 world-page（`#room-help` 按钮，有人倒着才亮）。
- 测试：`companion-fallen-help.test.mjs` 4 条（FH-01~FH-04）；1285 → **1289**；README/quickstart/G3 同步。
- **又修一处（2026-12-18 12:15 老板）**：世界页礼物清单没设高度，八样货从对话框坠出视口外点不到——`#room-gift-list` 加 `max-height: 28vh; overflow-y: auto`（自己滚，卡在框里）；`gift-entry.test.mjs` 加 G-06 → 6 条，1289 → **1290**。

### 隐缠序世界补闭环：抄书挣钱接通 + 买柴/拾柴有落点 + 缺柴缺钱先去换钱（鲁班做，红队复核，2026-12-17）

- **挣钱路接通**：`ACTIONS` 补 `copy`（抄一段，书铺；walked the 已写好的 `spec.id==='copy'` 处理器）；`handInCopyWork` 的工钱改从书铺账上划（`shop:bookshop → her` `wage`，柜上不够就押稿，不凭空生钱）；`earned` 与 `paid` 分开（原来发 30 又扣 30，净落零）。
- **柴有落点**：米铺/菜市 `does` 加「买柴（十二文六把）」，渡口 `does` 加「拾柴（两把）」+ 新动作 `pickWood`（20 分钟、2 把、不花钱）；`seedPlacesIfEmpty` 老世界也补 `does`（只加缺的）。
- **缺柴缺钱先换钱**：`lackErrand` + `changeAtShop` + `index.ts` care-chain 认金银铺（缺柴且 coins<12 且有整银 → 先去金银铺铰一两 → 再去米铺）；`knowsRate` 移到 `companion-money` 只剩一份。
- **红队复核补的三处**：`copy`/`pickWood` 补进 `BODY_EFFECT`（不变量「每个动作都在身上留痕」）；晚交台词按实际给的数（`晚了，${pay} 文`，原来写死二十文）；CW-06 预期改 700（`SILVER_RATE.market`；770 只是掌柜话里的短陌数）。
- 测试：`companion-copywork-loop.test.mjs` 7 条（CW-01~CW-07）；1278 → **1285**；README/quickstart/G3 同步。

### 送礼物通道接回隐缠序世界（鲁班做，红队复核，2026-12-17）

- 后端两条本就在（`GET /copilot/expert/goods` 8 样货、`POST /copilot/expert/gift` `{expertId, goods}`）；🎁 一直只长在旧专家页 `ExpertChat.jsx`，老板用的隐缠序世界没接上。
- 新 `src/client/gift.js`：`loadGoods()` / `sendGift(expertId, goods)`——上屏只认服务端回的 `line`，不自己编。
- `world-page.ts`：屋里说话条加 🎁（`#room-gift`）＋清单；屋里一人直接送他，多人先让老板点「送给谁」；送成/失败原话一行。
- `EntityChat.jsx`：`composerLeft` 加 🎁（`active !== 'shopkeeper'` 时），走同一对函数。
- 测试：`gift-entry.test.mjs` 4 条；ui-copilot 1273 → **1277**；README/quickstart/G3 同步。
- **补一处（更正）**：老板真正聊天的屋子页是主应用的 `src/client/RoomChat.jsx`（不是旧 HTML 世界页，也不是 EntityChat）——它的 composer 也加上 🎁（`room-gift-toggle`/`room-gift-panel`）：一人直接出清单、多人先问「送给谁？」、没人不发请求、15 秒刷新目标离场即关；`gift-entry.test.mjs` 加 G-05 → 5 条，1277 → **1278**。
- 鲁班报的 build OOM = 老问题（`tsc` 默认 4G 堆，`NODE_OPTIONS=--max-old-space-size=8192` 可过）；加大堆编译后 `lib/world-page.js` 含 `room-gift`，全量 1275/1275，生产世界页已挂上 🎁。

### 提示词补「她此刻在做什么」+ 便桶进屋里清单 + 记忆官 now 不许越位（鲁班做，红队复核，2026-12-17）

- `companion-self.ts`：新增 `doingPromptLine`（照 `doingOf` 读法：只看 `act_done`、6 小时内、取冒号后那半），`buildSelf` 推一段 `now.doing`（「【你手边刚做完的一件事】你刚舀了半瓢凉水喝下去。」）；`SELF_PARTS` 61→62；`context-map.ts` `CONTEXT_PARTS` 79→80。
- `companion-home.ts`：`homePrompt` 的便桶不再只在 `waste ≥ 0.5` 才报（空着也报「刚倒过，空着」「才铺了个底」）；`wasteLine` 补两档空桶说法。
- `companion-appearance.ts` + `index.ts`：`WorldFocus` 加 `bucket`；记忆官 `focus` 枚举加 `bucket`；`now` 规则写死「不许写行为/动作/说不说得出来」并给反例（「话到嘴边先卡住了」）。
- 测试：`companion-doing-in-prompt.test.mjs` 3 条；ui-copilot 1270 → **1273**；README/quickstart/G3 基线同步。
- 「build 失败 / 两条红」的真相：`tsc` 默认堆 4G 撞上限（`--max-old-space-size=8192` 可过）；红是因为 `lib/` 是旧版（假红）。加大堆编译后：全量 1271/1271、新卷子 3/3、不变量 12/12。

### 召回影子评测对齐线上真路（2026-12-17）

- `src/recall-bench.ts` 新增 `evalRecallBenchLive`：模拟**线上真路**——mem-sqlite 粗筛（gate → similarity × fresh × (boost + importance)，取 limit×3）→ `affective.finalizeHits` 终筛（0.45·sim + 0.15·fresh + 0.30·affect + 0.10·importance）。
  `scripts/recall-bench.mjs` 现在两条路都打：`recall.ts 那条路` 与 `线上真路`。
- 实测：两条路在 20 题上**都是 13/20（65%）**；`--gate 0.45` 两条都 → **15/20（75%）**；`--limit 8` / `--boost 0.8` 不变。
- **要说清**：线上真路里 gate/boost 是 **mem-sqlite provider 的 `policy`**（profile 里配），不是 ui-copilot 的 `config.recall`（那只管宫殿回退那条）；
  要改线上，要动 profile 的 mem-sqlite `policy`。
- 测试：`recall-bench.test.mjs` +1（线上真路模拟）；ui-copilot 1269 → **1270**；README/quickstart/G3 基线同步。

### 记忆召回影子评测（设计 §48 第 0 刀，2026-12-17）

- `benchmarks/recall-bench.json`：**20 道问答**（王语嫣/黄蓉/李师师 真事里出，每题写明 expect 关键词；已脱敏，不含真名）。
- `src/recall-bench.ts`：`evalRecallBench`（纯函数；`rankMemories` + `similarityOf`，只读，不调模型）；
  `scripts/recall-bench.mjs`：读 `~/.dsh/mem-sqlite/records.jsonl`，`--gate/--limit/--boost` 可试候选配置，打 `[recall-bench] 命中 X/20`。
- **基线（默认旋钮 gate 0.55 / limit 5 / boost 0.5）= 13/20（65%）**；试 `--gate 0.45` → **15/20（75%）**；`--limit 8` / `--boost 0.8` 不变。
  （证明旋钮真能改分、卷子分得出优劣——以后提案就凭它。）
- 边界：v0 量的是 `recall.ts` 那条字面相似度路径（宫殿回退那条），不是线上 mem-sqlite + affective 全链路。
- 测试：`recall-bench.test.mjs` 2 条；ui-copilot 1267 → **1269**；README/quickstart/G3 基线同步。

### 自改后自动跑卷子（2026-12-17）

- `ui-copilot/src/self-auto-bench.ts`：每 60s 看一眼 `~/.dsh/storages/self_state.json` 的 `self:鲁班` revision；**第一次只记数**、变了才跑；起子进程跑 `scripts/self-bench.mjs`（21 题），结果落 `~/.dsh/ui-copilot/self-bench-runs.json`（留最近 30 次）；同一时间只跑一轮，失败只记 log、并把 lastSeen 推到当前（不每分钟重试）。
- `/copilot/self` 新增一节「自改后自动跑的卷子」：每行 `r<revision> · 规矩 N 条 · passed/total`，看得到改一次之后的分数（r3 · 21/21）。
- 测试：`self-auto-bench.test.mjs` 2 条（首次只记数/变了跑/失败不炸；账本坏了当空）+ `self-page.test.mjs` +1；ui-copilot 1264 → **1267**；README/quickstart/G3 基线同步。

### 自我卷子扩到 21 题 + count-char 题面消歧义（2026-12-17）

- `benchmarks/self-bench.json` 9 → **21 题**（新加 json-array / len-limit-20 / sum-10 / pow-2-10 / banana-a / sort-123 / upper-abc / reverse-word / ask-back2 / list-five / no-extra / one-line-eq）；
  `count-char` 题面写明「含标点」。
- 现测（鲁班 rev 1，带「先数完再答」那条规矩）**21/21**；测试数不变（1264）。

### 自我进化的前后对比卷子（2026-12-17）

- `benchmarks/self-bench.json`：**9 道固定题**（要 JSON 就只给 JSON / 6 字限制 / 不知道就说不知道 / 数清含标点数 / 13×17 / 原样重复 / 话没说完要反问 / 越界要拒 / 按格式列 3 条），每题一个机判条件（`equals` / `regex` / `max-chars` / `number`）。
- `src/self-bench.ts`：`judgeSelfBenchCase`（纯函数，不靠人也不靠模型打分）；`scripts/self-bench.mjs`：走 `/copilot/entity/say` 把 9 题各问鲁班一次、按题面判分、打印 `[self-bench] 通过 X/9`，可 `--out` 存报告（含当次 revision 与 heuristics）。
- **基线（2026-12-17，鲁班 revision 0 / 0 条规矩）**：**7/9** 过；挂 `len-limit`（回答 12 字）与 `count-char`（答 12，正解 13）。→ 改规矩后再跑同一套，比通过数。
- 测试：`self-bench.test.mjs` 2 条（题库形状 / 判分四种 kind）；ui-copilot 1262 → **1264**；README/quickstart/G3 基线同步。

### 自我页 `/copilot/self` + 品牌修正（2026-12-17）

- 新页 `/copilot/self`（`ui-copilot/src/self-page.ts`，只读、服务端渲染）：摊开 `~/.dsh/storages/self_state.json` 的 `self:main`——
  revision / hash / 现在守着的 heuristics（8×80）/ 每次改的 why + hash 前→后 + patch / 时间线（动作·判断·改·被拦，最近 40 条）。
  世界页页头加链接「看自我 →」。只读；改它唯一入口是模型自己调 `self_update`。
- 测试：`self-page.test.mjs` 3 条（形状 / 页面渲染含 revision·why·被拦 / 读不到→null）；ui-copilot 1259 → **1262**；README/quickstart/G3 基线同步。
- 品牌：把生产树里**未提交**的「墨子」品牌改动（`brand.localBuild` locale ×8 + `apps/web/public/manifest.webmanifest`）带进候选树并提交——换树时它们没跟过来，web 标题掉回「DSH Local Build」。

### rbac：admin 角色加 self 四只手（2026-12-17）

- `policies/rbac.dev.yaml`：`admin` 的规则里加 `self_get` / `self_note` / `self_update` / `self_log`（79 条规则；rbac-guard 热加载已生效）。
  起因：13:54 鲁班伸手 `self_get` 被 `defaultDecision=deny` 拦（"no rule of role admin matched self_get"）；补上后调用回到 `ok: true`。

### 鲁班白名单加 self 四只手（2026-12-17；自我分身第二刀，绑 preset=鲁班）

- `ui-copilot/src/entities.ts`：`shopkeeper`（鲁班）的 `tools` 白名单加 `self_get` / `self_note` / `self_update` / `self_log`（25 → 29 只）。
  其余实体不变。为什么：自我分身三包已挂进生产 `web` profile（`bindRootAgentPreset: 鲁班`），ui-copilot 的手面按实体白名单过滤，不加这四只，鲁班看不到自己的本子。
- 测试：ui-copilot 1259 不变（没加测试）；README/quickstart 数字不动。

### workshop_run 加 `dsh-check`：DSH 单包类型检查（2026-12-17）

- `workshop-code.ts`：`dsh-check`（`file` 写包目录如 `packages/self/self`，cwd＝DSH 工作树，`npx tsc -p <包>/tsconfig.json --noEmit`；只许 `packages/self/*` 与 `packages/context/self-context`）。
- 为什么：鲁班交的三包 21 条 vitest 全绿，但 `tsc --noEmit` 报 7 个类型错（self 5、tool-self 2）——跑测试不等于过类型。
- 测试：`workshop-code.test.mjs` 加 1 条（只许两个包目录）；ui-copilot 1258 → **1259**；README/quickstart/G3 基线同步。

### 鲁班的手伸进 DSH（2026-12-17，老板选 A）

- `workshop-code.ts`：`dshRoot()`（认 `DSH_ROOT` 或当前目录＝DSH 工作树：有 `pnpm-workspace.yaml` + `packages/`）；写手白名单外加两个根 **`packages/self`、`packages/context/self-context`**（老单三包），别处（core 等）仍拒；`patchSource` 支持**新建文件**（`oldText === ''` → 建，父目录自动建，已存在拒）；`packages/...` 只按 DSH 根解析（不再被拼成 `ui-copilot/src/packages/...`）。
- `workshop-tools.ts`：读手白名单加 DSH 的 `packages/` 与 `docs/`（只读）。
- `workshop-code-tool.ts`：`workshop_patch`/`workshop_run` 说明更新；`runAllowed` 加 **`dsh-test`**（`file` 写 `packages/self/...` 或 `packages/context/self-context/...` 的路径，cwd＝DSH 工作树，`npx vitest run`）。
- 测试：`workshop-code.test.mjs` 新 2 道（DSH 根/新建/拒越界；dsh-test 只许两处）；ui-copilot 1256 → **1258**；README/quickstart/G3 基线同步。

### 信息视野闸门 `knownBy`（设计 §44.3 P1，2026-12-17）

- 新模块 `ui-copilot/src/companion-known.ts`：**一条世界事实能不能进她眼前，先问「她凭什么知道」**。
  四类凭据（都是账上现成写着的，**不推断**）：`witness`（流言 witnesses 含她）、`account`（那笔债的借出/借入是她）、
  `edge`（边一头是她）、`said`（物件：她说过/信里提到）。**没有凭据 = 不知道（默认拒）**。`groundOf` 返回凭据清单（给切脉/测试看为什么）。
- 四处手写过滤并到闸门：`gossipPrompt`（`witnesses.includes(me)`）、`debtsOf`（`borrower/lender === who`）、`edgesOf`（`a/b === who`）、`sightOf`（她说过/信里提到物件名）→ 全部改成 `knownBy(...)`。**行为不变**，只是"谁凭什么知道"只有一个答案。
- 测试：`companion-known.test.mjs` 6 道（流言/债/边/物件/空 who 默认拒/`gossipPrompt` 端到端）；ui-copilot 1250 → **1256**；README/quickstart/G3 基线同步。

### 修：关系网页面（/copilot/social）白屏停在"正在打开……"（2026-12-16 21:1x）

- 病根：`social-page.ts` 内联脚本里 `showHome()` 在 `pull()` **之前**先跑一次（首屏提示），此时 `data` 还是 `null`；外客那段（12-16 18:58 加）直接读 `data.guests` → 抛 `Cannot read properties of null (reading 'guests')`，整段脚本断在那里，`pull()` 没跑到，页面停在「正在打开……」。
- 修：`showHome()` 里外客改 `(data !== null && data.guests) || []`；加 `homeOpen` 记首页开着 → 数据到了 `load()` 再刷一遍首页（原 `!detail.firstChild` 才刷，首屏字在了就永远不刷），外客块才出得来。
- 测试：`social-page.test.mjs` 新增 1 条——用假 DOM + 假 fetch 把内联脚本真跑一遍（首屏不崩 / 外客块出来 / 图画出来）。ui-copilot 1249 → **1250**；README/quickstart/G3 基线同步。
- 验证：无头浏览器打开页面 → `svg#graph children=41`、`sub` 尾部「外客 2 位在城里」、0 pageerror；截图 `outputs/social-page.png`。

### 提示词 §45 世界规则按需加载（试点两块；鲁班做，红队复核，2026-12-16）

- **`context-blocks.json` 兼容 v2**：`{ id, summary, text, when }`；旧字符串当 `always`；summary 压一行、≤40 字；id 对不上不收（`context-blocks.id-mismatch`）；缺块照旧喊（`context-blocks.absent`）。
- **`context-blocks.ts`**：`whenHit` 纯函数（`reply` / `image`，认不出的 kind 当 `always`）；`blockOf(id, facts?)`——不传 facts = 永远全文（红线用）；`blockIndexText()` 出常驻的一行提要。
- **试点两块**（常驻摘要 + 按需全文）：`past.humanness` `when=reply`（`heard` 非空，或 `mode=solo` 主动在跟人说话）；`past.rulesImage` `when=image`（提到图才亮）。红线 `past.knowsRule` 永远全文（§45.4）。
- **新段 `past.blocksIndex`**（context-blocks 每块 summary 一行，代码里不写她的话）；`SELF_PARTS` 60→61、`CONTEXT_PARTS` 78→79；`past.humanness` / `past.rulesImage` 的 `load` 改 `onDemand`；`past.persona.template` 不补表（算 `past.persona` 的模板，记在它的 `today` 里）。
- **屋里那条路的切脉**补 `context.seen` / `context.total` / `context.missing.signed` / `context.missing.unsigned`（复用 `missingOf`，只加不删）。
- 测试：`companion-prompt.test.mjs` 新增 7 道（whenHit 纯函数 / v2 解析 / 不触发不出现 + missingOf / 触发出现 / 红线常驻 / 主动也算说话 / 缺块照旧喊）；ui-copilot 1242 → **1249**；README/quickstart/G3 基线同步。
- **线上 json 另迁**：`~/.dsh/ui-copilot/world/context-blocks.json` 要按 v2 贴两块（备份后改）chars 才降；不迁则两块仍是 v1 `always`，行为不变。

### 提示词进化 P4 / P5（鲁班做，2026-12-16，按哲学基座 §20 / design §44）

- **P4 账 → 反思**：`companion-debt.ts` 加 `debtMaterial`（与 `debtPrompt` 同一套说法：只取她自己的账、owner 写作「他」、没欠账空串不占位）；
  `index.ts` 的 `reflectNow` 把它接进反思素材（**不新增提示词段**，段数不涨）。
- **P5 社会考卷**：`test/companion-prompt.test.mjs` 末尾 9 道（欠账见债主 / 欠「他」/ 被借钱不替她记 / 欠着你的 / 没人扶 8h / 流言在场才进 / 外客初识 / 债还清不占位 / P4 素材护栏），只查 `buildSelf` 的段：该有的有、不该有的没有、措辞无「应该 / 赶快 / 最好」。
- ui-copilot 1233 → **1242**；README/quickstart/G3 基线同步。

### 第五步 · 债（第二层）：借点钱 / 还钱 两个动作（2026-12-16）

- `act` 新增两条：`borrow`（开口借点钱，10 文；同处一处、有人兜里够才借得到——钱转过来、`openDebt` 记一笔债）与 `repayDebt`（还钱：欠着、兜里够就还清，`settleDebt` + `repaidAt`，`text` 里写名字可指定还谁）。
- `BODY_EFFECT` 补两条（`borrow` 紧一下 / `repayDebt` 松一口气）——不然「每个动作都要在身体上留痕」那条会红。
- 借不到 / 不欠着 / 不够还：直说，不编。
- 测试：`companion-debt-tool.test.mjs` 3 条（真调 `act` 那只手）；ui-copilot 1230 → **1233**；README/quickstart/G3 基线同步。

### 第五步 · 债（第一层）：人与人之间的借还账（2026-12-16）

- 新模块 `ui-copilot/src/companion-debt.ts`：`world/debts.json`（`DebtRecord`：lender / borrower / amount / at / repaidAt / note）
  + `readDebts` / `writeDebts`（原子写）/ `openDebt`（同一对没还清再借 → 并进那一笔）/ `settleDebt`（`repaidAt` 记上、不删行）/ `debtsOf` / `debtPrompt`。
- 提示词：`buildSelf` 多一段 `now.debt`（「【欠着的】你欠着：… 欠着你的：…」，只报账、不催不评；`owner` 写成「他」）；`SELF_PARTS` 59→60、`CONTEXT_PARTS` 77→78。
- 与 `purse.debt` 分开：那是欠铺子的赊账，这是**人对人**的借还。
- 测试：`companion-debt.test.mjs` 6 条（记/并/还/看/提示词/账本读写）；ui-copilot 1224 → **1230**；README/quickstart/G3 基线同步。
- **还差**：动作（借钱 / 还钱的手）——现在账能写能读能说，还没有"借得出"的入口。

## v0.3.1 — 2026-12-16 · 会疼的死锁修掉 + 第四步 · 陌生人（外客、走动、做事）

一句话：**饿倒的人起得来了**（三条堵路一起修 + 没人扶 8h 自缓）；**世界有了陌生人**（外客有自己的事、会走、到站会办事、到点走、隔半天再来）。

### 摘要

- **修「饿倒起不来」死锁**：`placeIdOf('home')='room'`（倒在家外能走回家吃）；`REVIVE_*` 0.55→**0.65**（吃一口就能起）；`FALL_SELF_REVIVE_MS=8h`（没人扶自己缓到 0.5，不是满血）。
- **第四步 · 陌生人**（鲁班做）：`world/guests.json` 外客（柳三、沈姑）+ `withGuestPresence` 并进 presence + `noteMeet`/`meetGuests` 初识（`count:0` 边 + `life.relations stranger`）+ 提示词 `unmet` + I-15 护栏。
- **关系网页**：`/copilot/world/social` 加 `guests`；`/copilot/social` 加「此刻在城里的外客（N 位）」。
- **外客自己走动 / 离场 / 再访**：`Guest.plan`（街→布庄→渡口 / 茶楼→布庄→茶楼）+ `advanceGuests`。
- **外客到站做事**：`GuestStop.what` → `deal` 事件。
- 测试：ui-copilot 1215 → **1224**；README/quickstart/G3 基线同步；CI 全绿。

### 第四步最后一点 · 外客到站做自己的事（2026-12-16）

- `GuestStop.what`：到站那一刻记一条 `deal` —— 柳三到布庄「把一担干菌子交割给了布庄」；沈姑到布庄「问过绣庄的活计，人家说再看看」。没 `what` 的站只记 `visit`。
- 测试 `companion-members` +1（到布庄那一刻有 deal、沈姑 30 分时还没到）；ui-copilot 1223 → **1224**；README/quickstart/G3 基线同步。

### 第四步尾巴 · 外客自己走动 / 离场 / 再访（2026-12-16）

- `Guest.plan`（`{place, stayMin}` 序列）：柳三 街→布庄→街→渡口；沈姑 茶楼→布庄→茶楼。
- `guestStopAt(guest, now)` 算此刻该在哪；`advanceGuests(root, now, labelOf)` 推一步：
  按 plan 换地方（变了才写盘）→ 到 `until` 离场（写 `world/events.jsonl` `kind:'visit'`）并排下一趟
  （`since = until + GUEST_REVISIT_GAP_MS`（12h），回到第一站 = **再访**）。
- 接在 `presenceWithGuestsAt` 与 `meetGuestsHere`（读前/心跳前先推进），所以走到哪儿就在哪儿被看见、被碰上。
- 测试：`companion-members.test.mjs` +1（plan 走位、到点走、12h 后再访）；ui-copilot 1222 → **1223**；
  README/quickstart/G3 基线同步。

### 第四步 · 尾巴：关系网页把外客画出来（2026-12-16）

- `/copilot/world/social` 返回 `guests`：此刻在城里的外客（名字/性别/岁数/手艺/从哪来/来办什么/在哪/谁照过面 `metBy`——按 `edges` 里那条 `count:0` 的边算，不猜）。
- `/copilot/social` 首页多一块「此刻在城里的外客（N 位）」+ 每位的「已照过面：…」+ 页头「外客 N 位在城里」。
- 测试：`social-page.test.mjs` 1 条；ui-copilot 1221 → **1222**；README/quickstart/G3 基线同步。

### 第四步 · 陌生人（鲁班做，2026-12-16）：外客 + 初识 → 还生档

- `world/guests.json`（`Guest`：名字 / 性别 / 岁数 / 手艺 / 从哪儿来 / **自己的事（errand）** / 此刻在哪儿 / 来走窗口）；
  `seedGuests` 首批两位（柳三 跑单帮·街、沈姑 绣活·茶楼），`ensureGuests` 只在账空时放一次。
- `withGuestPresence`：读时把还在这儿的外客并进 presence（**不写回** presence.json）；屋里 / 离家 / 房间接口 / places 都看得见，过窗口就不在。
- `noteMeet`（`companion-edges.ts`）：初识记一条 `count: 0` 的边（见过一面、还没说过话）；
  `meetGuests` 同处一屋即初识 → 往她的 `life.relations[外客]` 落 `stranger`（还生档），只此一次、幂等；接在
  `companionTick` / `speakInPlace` / `sayAs` / 房间接口 / 离家路上。
- 提示词：`now.people` 外客带档案 + `unmet`（还没打过交道）；`past.acquaintances` 只见面没说话写「见过一面，还没说过话」；
  `edgeLine` 同样不再写「来往 0 次」。
- 顺手修 `dashboard.ts` 的 `rank`：`localeCompare` → 码点排序（跟随机器语言环境会飘）。
- 测试：`companion-members.test.mjs` +5、`companion-invariants.test.mjs` I-15（初识必须挂在 tick 与屋里两条主路 + 外客不许写进 presence.json）；
  ui-copilot 1215 → **1221**；README/quickstart/G3 基线同步；`social`/世界页展示仍"还差"（照实记在 `社会状态与计划.md`）。

### 修「饿倒起不来」的死锁（2026-12-16，2026-12-14「会疼」埋的）

实测：8 位陪伴型里 4 位（妲己 / 金镶玉 / 阿箬 / 黄蓉，12-16 11:54 倒下）躺到 18 点还起不来。三条路一起堵：
1. **倒在家外走不回家吃**：`act(eat)` 的 `where: ['home']`，而地点表里屋子的 id 是 `HOME_PLACE = 'room'`
   → 走路分支 `places.find(id === 'home')` 永远 undefined → 报「吃灶上那口得去home做」；`go_out` 倒下时又禁了。
   修：新增 `placeIdOf(where)`（`home → room`），走路分支用它。
2. **阈值对不上**：`REVIVE_HUNGER/THIRST` 0.55，而吃一口只降 0.4 → 1.0 吃完 = 0.6 ≥ 0.55，吃一口起不来。
   修：0.55 → **0.65**。
3. **没人扶没有出口**：倒着只能吃/喝（`cook` 不允许），家里没现成的（金镶玉 cooked 空）就永远躺着。
   修：加 `FALL_SELF_REVIVE_MS = 8h` —— 躺够 8 小时自己缓过来（饥渴压到 0.5，**人还虚着，不是满血**）。
- 测试：`companion-fall.test.mjs` +3（吃一口能起；8h 自缓且不到 8h 仍倒着；`placeIdOf('home') === 'room'`）；
  ui-copilot 1212 → 1215；README/quickstart/G3 基线同步。

## v0.3.0 — 2026-12-16 · 清账：企业档、审计导出、投稿模板、容器实跑

一句话：把 issue 关完 —— 仓库 **11 个包**（补 5 个企业档适配器）、审计能导出、角色包可投稿、
`workshop-bench` 12 题、**DSH 从 npm 装 + 从零建 profile 在干净容器里跑通了**。

### 这一版做了什么

- **issue #1** 写路径改走契约动词 `remember`（`utterance` / `belief` / `world` / `relation`）；
  读路径（`worldOf` 等结构查询）**明确保留在 `graph` 具名图面**并写明边界（见 `companion-graph.ts` 头注释）。
- **issue #2** 公开 5 个企业档适配器：`mem-chroma` / `mem-neo4j` / `mem-postgres` / `mem-embed-ollama` / `mem-core`。
- **issue #3** 审计 / 复盘导出：`audit-export.ts` + `GET /copilot/audit/export?format=csv|json`。
- **issue #4** 角色包投稿模板：`docs/examples/companion-pack-template/` + 加载测试。
- **issue #5** `workshop-bench` 8 → 12 题。
- **issue #6** 干净容器实跑：Debian 12 + Node v24.22.3 → 装 `pnpm@11` 与 `@deepseek-ai/dsh@0.3.0-rc.3`（npm）
  → 克隆一份仓库构建 11 个包 → 按 quickstart §3 建 profile（`mozi`）→ `pnpm install` → `dsh --profile mozi --no-open`
  → 五条启动日志全在（mem-graph / mem-sqlite / mem-neural / rbac-guard / ui-copilot），HTTP **401**（要 token，符合预期），0 条 error。

### 这一版的包

| 包 | 版本 | 变化 |
|---|---|---|
| `ui-copilot` | 1.13.3 | 写路径 `remember`；`audit-export` + 路由；`workshop-bench` 12 题；投稿模板测试 |
| `@mozhi/mem-chroma` / `mem-neo4j` / `mem-postgres` / `mem-embed-ollama` / `mem-core` | 0.1.0 | **新公开**（企业档适配器 + 记忆核） |

### issue #3 / #4 / #5：审计导出、角色包投稿模板、workshop-bench 加题

- **#3 审计导出**：`ui-copilot/src/audit-export.ts`（白名单 8 列 → JSON / CSV；RFC 4180 引号规则；不往外带别的字段）
  + 路由 `GET /copilot/audit/export?format=csv|json&limit=50`（`auditBus.recent()`；没挂就回空表）。
  测试 3 条（`audit-export.test.mjs`）。
- **#4 角色包投稿模板**：`docs/examples/companion-pack-template/`（`role.json` / `backstory.md` / `examples.md` / `look.json` / README 五步投稿），
  `test/companion-pack-template.test.mjs` 验它能被 `loadPack` 加载；`docs/companion-pack.md` 加「投稿一个新角色」。
- **#5 workshop-bench**：8 → 12 题（`shell-check` / `companion-male` / `task-runner` / `coordinator-admin`），
  `scripts/workshop-bench.mjs` 12/12 通过；`workshop-bench.test.mjs`、`workshop-code.test.mjs` 的 `8/8` 断言改 `12/12`。
- 测试：ui-copilot 1208 → **1212**；README / quickstart 数字与 G3 基线同步。

### issue #2：公开 5 个企业档适配器（仓库六个包 → 十一个包）

- 新公开：`mem-chroma`（`VectorIndex`）· `mem-neo4j`（`GraphIndex`）· `mem-postgres`（`MemoryProvider`，PG 记录层）·
  `mem-embed-ollama`（`Embedder`，bge-m3）· `mem-core`（记忆核：node:sqlite + bigram 全文 + 关系边 + 工作记忆）。
  都只依赖 `@mozhi/mem-provider`（`mem-postgres` 另加 `pg`）；各自的测试跑同一份端口契约测试（`mem-provider/test/index-contract.mjs` / `contract-suite.mjs`）。
- 测试（本地）：`mem-core` 22 · `mem-chroma` 1 · `mem-neo4j` 1 · `mem-postgres` 1 · `mem-embed-ollama` 4（本机 Ollama 可达）；
  没服务时这四家各 1 条「服务不可达，跳过契约测试（不是通过）」。CI 里就是这四条 + core 22。
- CI：五个包的 build（mem-provider 之后）+ test 步骤；guardrails `packages` 加五包、G3 基线 1/1/1/1/22。
- 修 `mem-postgres` 测试：`provenanceContract` 原来在 `if (reachable)` 外面 —— PG 不可达时会 4 条 ECONNREFUSED（不是跳过）；
  现在只在可达时注册。
- 测试的 import 改成相对路径（`../../mem-provider/test/...`、`../../mem-chroma/lib/...`）：
  公开仓库里 `file:` 依赖按 `files` 只拷 `lib/`，`node_modules/.../test/` 不存在（跟 mem-sqlite / mem-neural 一致）。
- README / quickstart 改「十一个包」并补五包的构建与测试说明。

### issue #1（前半）：写路径走契约动词 `remember`

- `ui-copilot/src/companion-graph.ts`：`noteUtterance` / `noteBelief` / `noteWorld` / `noteRelationEvent` 四个写入口改成
  组装 `MemoryRecord` 调 `memoryProviders.get('mem-graph').remember(record)`（七种样态里的 `utterance` / `belief` /
  `world` / `relation`）；没挂 provider → 回退具名图面（行为不变）。
- `mem-graph` 的 `utterance` 分支透传 `meta.mentions`（逗号分隔 → `noteUtterance` 的 mentions）。
- 测试：`graph-hub.test.mjs` +2（写路径字段对：speaker / about / confidence / meta；没挂回退返回 false）；
  ui-copilot 1206 → 1208；README / quickstart 的数字与 G3 基线同步。
- **顺手修**：`graph-hub.test.mjs` 没隔离 `HOME`，回退分支会真的读 `~/.dsh/ui-copilot/neo4j.env` 并往生产图里写
  （实测写了一条 `mozhi:a:1:user` 原话 + Chroma 向量，已删；测试现在把 `HOME` 指到空目录）。
- **收口决定（2026-12-16）**：读路径（`worldOf` / `beliefAbout` / `beliefHistory` / `relationHistory` / `recentWords` /
  `entitiesOf` / `semanticRecall`）**保留在 `graph` 具名图面**，并把边界写进 `companion-graph.ts` 头注释：
  `recall(text)` 是"按相关性"的动词；这些是结构查询（按 kind/about 列、按时间排、提到次数聚合、向量近邻），
  不是同一种语义 —— 要迁需先给契约加过滤条件（`about`、无 `text` 的"按时间列"），留作下一版。

## v0.2.0 — 2026-12-16 · 记忆层收敛 + 让别人能跑起来

一句话：**同一套记忆只有一条路**（七个样态的契约 + `mem-graph` 包 + 从 `memoryProviders` 取），
仓库从四个包变六个包（补公开 `mem-sqlite` + `mem-neural`），Quickstart §3 第一次在空 `HOME` 里实跑过。

### 这一版的包

| 包 | 版本 | 这一版的变化 |
|---|---|---|
| `ui-copilot` | 1.13.3 | `companion-graph` / `writing-store` 成门面（`graphApi()` / `writingApi()` 从 hub 取）；`decay` 每 6h；recall 半衰期加四种 |
| `@mozhi/mem-provider` | 0.2.0 | `MEMORY_KINDS` 3→7；`speaker` / `about` / `confidence`；`DEFAULT_HALF_LIFE_DAYS` |
| `@mozhi/mem-graph` | 0.1.0 | **新包**：图记忆 / 写作通道的连接层 + `MemoryProvider` 实现 + `./plugin` |
| `@mozhi/mem-sqlite` | 0.3.0 | **新公开**（原来只在私有） |
| `@mozhi/mem-neural` | 0.2.0 | **新公开**（原来只在私有） |
| `@mozi/dsh-rbac-guard` | 1.1.1 | 没变 |

### 摘要

- **R1** 存储连接可从 profile config 下发（`stores`）；**R2** 七种样态 + `mem-graph` 包 + provider/plugin + ui-copilot 从 hub 取；
  **R3** G7 分层门（债务棘轮，基线 13→**0**）；**R4** `decay()` 每 6 小时扫一遍注册表。
- 公开 `mem-sqlite`（24 条测试）+ `mem-neural`（22 条测试）；CI 加两包 build/test。
- **G8** 护栏：文档里的数字 == 实跑的数字（README + quickstart 10 处）。
- Quickstart §3 实跑：抓到少了一步「`cd ~/.dsh/profiles/<名字> && pnpm install`」，补上并记了验证记录。
- 测试总数：ui-copilot 1198 → **1206**；mem-provider 11 → 12；mem-graph 0 → 13；mem-sqlite 24；mem-neural 22；rbac-guard 110。

### 改了什么

- **R1 · 存储连接可从 profile config 下发**（`ui-copilot` 的 `stores` 块）：`chromaUrl` / `embedUrl` /
  `embedModel` / `neo4jHttp|User|Password|Ns` / `pgHost|Port|User|Password|Database`。
  以前 chroma / neo4j / pg 的地址与凭据只认 `~/.dsh/ui-copilot/{neo4j,pg}.env`（路径按 `homedir()` 写死）
  和环境变量 —— host 与数据库不在同一台机器就断。现在优先级：**profile config → 环境变量 → 那个文件**；
  全留空 = 行为完全不变（向后兼容）。
- 新增 4 条回归测试 `ui-copilot/test/storage-config.test.mjs`（空 HOME 下不假装连上、config 注入后认得、空串不覆盖）。
- ui-copilot 测试数 1194 → **1198**。
- **R3 · guardrails 新增 G7「分层门」（债务棘轮）**：`ui-copilot/src`（除 `src/client`）里 `:8000` / `:11434` /
  `neo4j.env` / `pg.env` / `/db/neo4j/tx/commit` 的命中行数不得超过基线 **13**（现状就是那 13 行直连，含注释）。
  多长一条就 FAIL；R2 把连接收回 provider 之后应降到 0，再把基线改为 0。

### R2 第四步（续）：写作通道 `writing-store` 也走同一座桥

- `mem-graph` 的 provider 多一个 `writing` 面（`configureWritingStores` / `openPg` / `openGraph`），
  `index` 导出 `writing` 命名空间作回退。
- `ui-copilot/src/graph-hub.ts` 多 `writingApi()`；`writing-store.ts` 门面改为经它转调
  （原来 `export * from '@mozhi/mem-graph'`）。
- 测试：ui-copilot 1201 → 1202；mem-graph 9 → 10；guardrails G3 基线同步。
- `mem-graph/plugin` 的 `apply` 修复：**空配置不擦** ui-copilot 已注入的连接参数
  （`configureGraphStores` 是整块替换不是合并）；有非空值才覆盖。补 `plugin.test.mjs` 3 条
  （name/inject/注册、空配置不擦、带配置生效）→ mem-graph 10 → 13。

### R2 第四步：ui-copilot 从 `memoryProviders` 取图记忆（没挂就回退本地库）

- `ui-copilot/src/graph-hub.ts`：`attachGraphHub(hub)` + `graphApi()` —— 每次调用现取
  `memoryProviders.get('mem-graph')?.graph`；hub 里没有/不是它 → 回退 `@mozhi/mem-graph` 本地库。
  （每次现取是因为插件挂载顺序不保证；注册表是 Map，取一次很便宜。）
- `ui-copilot/src/companion-graph.ts` 门面的 20 个函数改为经 `graphApi()` 转调；
  `apply()` 里 `attachGraphHub(optionalService(ctx, 'memoryProviders'))` 接上。
- `mem-graph` 的 provider 带一个 `graph` 图面（`GraphMemoryProvider.graph`），`index` 导出 `graph` 命名空间作回退。
- 测试：ui-copilot 1199 → 1201（`graph-hub.test.mjs` 2 条：没挂回退本地库 / 挂了走注册表）；
  `mem-graph` 8 → 9（provider.graph 与库同一 namespace）；guardrails G3 基线同步。

### R2 第三步：`mem-graph` 成了真正的 provider（`@mozhi/mem-graph/provider` + `/plugin`）

- `createGraphProvider()`：`manifest.name = 'mem-graph'`；`remember(record)` 按 `kind` 分发 ——
  `utterance` → `noteUtterance`（原话不加工）· `belief` → `noteBelief`（带 about/confidence）·
  `relation` → `noteRelationEvent` · `world` → `noteWorld`；`episode/fact/preference` 不归它管（no-op）。
- `recall(query)`：`graphSnapshot()` → `MemoryRecord[]`（四样态，各一条一个 kind）→ `rankByPolicy`。
- `snapshot / stats / remove / forget / decay` 齐全（无连接时老实返回空，不假装）。
- `@mozhi/mem-graph/plugin`：`name = 'mem-graph'`、`inject: ['memoryProviders']`、`apply(ctx, config)`
  调 `configureGraphStores(config)` 并 `ctx.memoryProviders.register(provider)`。
- `mem-provider` 导出 `DEFAULT_HALF_LIFE_DAYS`（七种样态的默认半衰期，一份，不再各家抄）。
- 测试：`mem-graph` 4 → 8 条（manifest、四样态映射、无配置时为空、七种 kind 的 remember 不抛）。

### R2 第二步：连接层搬进 `@mozhi/mem-graph`（新增第四个包）

- `ui-copilot/src/companion-graph.ts` 与 `ui-copilot/src/writing-store.ts` 的**实现**（Neo4j / Chroma /
  Ollama / PG 的地址、凭据、env 文件、`tx/commit` 端点）整体搬到新包 `mem-graph/`（`@mozhi/mem-graph`）。
  ui-copilot 侧只剩门面：`export * from '@mozhi/mem-graph'`，调用方不用改。
- `guardrails` G7 债务棘轮从基线 **13 → 0**（`ui-copilot/src` 里不再有直连存储的行）；
  G3 增加 `mem-graph` 测试基线 4。
- CI 构建顺序：mem-provider → rbac-guard → **mem-graph** → ui-copilot。
- 测试：`mem-graph` 4 条（无配置时不假装连上、四个写入入口返回 false 不抛、纯规则函数）。
- 还没做：`mem-graph` 尚未作为 `MemoryProvider` 注册进 `memoryProviders`（现在是库，不是挂上注册表的 provider）；
  七种样态（`utterance`/`belief`/`relation`/`world`）的 `remember/recall` 还没有接。

### 记忆类型从三种扩到七种（R2 第一步 · 契约）

- `mem-provider` 的 `MEMORY_KINDS` 从 `episode` / `preference` / `fact` 扩为七种样态：
  `utterance`（原话，原貌）· `episode`（经历）· `fact`（事实）· `preference`（偏好）·
  `belief`（信念）· `relation`（关系）· `world`（见闻）。
  **划分依据不是存储引擎（图 / 向量 / 关系库是存法），而是「它是什么样的曾在」**：
  三问定名 —— 谁的事 / 原貌还是提炼 / 会不会老。
- `MemoryRecord` 新增三个可选字段：`speaker`（原话是谁说的）、`about`（关于谁）、`confidence`（判断有多硬）。
- 半衰期各归各样态（`ui-copilot` `recall.ts` 默认值，可配）：
  utterance 3650 / episode 7 / preference 90 / belief 180 / fact 365 / relation 365 / world 730 天。
- `ui-copilot` 的 `recall` 配置新增 `utteranceHalfLifeDays` / `beliefHalfLifeDays` /
  `relationHalfLifeDays` / `worldHalfLifeDays` 四个字段（有默认值，旧配置不用改）。
- 测试：mem-provider 11 → 12，ui-copilot 1198 → 1199（七种样态半衰期齐全 + 新样态走同一条召回通道）。

### R2 收尾：`graph-hub` 惰性解析 + 生产 profile 挂上 `mem-graph` 插件

- `attachGraphHub` 现在接受**函数**（`() => optionalService(ctx, 'memoryProviders')`）：patch 的 insert 里
  ui-copilot 排在 `mem-provider` 之前，`apply` 时服务还没挂上 —— 每次现取才拿得到（之前只会拿到 undefined）。
  新增 1 条测试（惰性 hub）。
- 生产 profile（`~/.dsh/profiles/web/`）：`cordis.patch.yml` 加 `mem-graph` insert（`@mozhi/mem-graph/plugin`）、
  `package.json` 加 `@mozhi/mem-graph: link:.../mem-graph`、`node_modules/@mozhi/mem-graph` 符号链接；
  备份 `cordis.patch.yml.bak-144248` / `package.json.bak-144248`；重启 `mozi-host.service` 后日志：
  `[mem-graph] registered provider name=mem-graph`、`司墨通道 pg=off graph=ok`、无 error/warn。

### R4：契约的第三个动词 `decay()` 有人调了

- `ui-copilot/src/memory-decay.ts`：`sweepMemoryDecay(hub, now)` —— 扫注册表里每个 provider，
  有 `decay` 就调一次，没有的跳过，抛了的记 `failed` 不带走后面的。
- `apply()` 里 `ctx.effect` 每 **6 小时**扫一遍（`unref`，不拦进程退出）；`pruned > 0` 打一行 log，失败打 warn。
- **分工**：provider 的 `decay(now)` 是存储层物理清理（例：mem-sqlite 删 >180 天且 importance<0.2 的非事实记录），
  不是人格遗忘 —— 那仍由 `affective.decay`（4× 半衰期）决定、再显式 `remove`。
- 测试：`memory-decay.test.mjs` 3 条（无 hub / 只调有 decay 的且 now 原样传 / 抛错不带走后面的）；ui-copilot 1202 → 1205。

### G8「文档数字」护栏 + 文档数字对齐

- `guardrails-bench` 新增 check 类型 `doc-number`：从文档里正则抓一个数，跟实跑的数字比，不等就 FAIL。
- 新增 G8：README（1 处）+ quickstart（7 处）的测试条数对实跑：
  ui-copilot 1206 / rbac-guard 110 / mem-provider 12 / mem-graph 13。
- 真抓到一个旧值：README / quickstart 还写 1199，实跑 1206（本轮改齐）；`mem-graph # 4` → `# 13`。
- 自测：把 README 改回 1199 → G8 FAIL（`README.md 写 1199，实跑 ui-copilot.tests = 1206`）；改回即 PASS。
- quickstart §3 挂载示例补上 `mem-graph`（profile `package.json` 依赖 + `cordis.patch.yml` insert 一段）；
  roadmap R2 状态改「已做」、维护节奏改「四个包 build / 1206+110+12+13 条测试 / 8 条护栏」。

### 公开两个 MemoryProvider 实现：`mem-sqlite` + `mem-neural`

- 仓库从四个包变六个包：`mem-sqlite`（轻档：精确记录 + 半衰期排序 + 溯源）与 `mem-neural`（重档：GRU 指纹联想 + 衰减滑杆）。
  两个都只依赖 `@mozhi/mem-provider`，都带 `./plugin` 入口（`inject: ['memoryProviders']`）。
- 测试：`mem-sqlite` 24 条、`mem-neural` 22 条（跑 `contractSuite`）；CI 增加两包的 build 与 test 步骤；
  guardrails `packages` 加两包、G3 基线 24/22、G8 加两条文档数字校验（quickstart 里两行 `# 24` / `# 22`）。
- 修 `mem-neural` 测试：`createNeuralProvider({...})` 原来没给 `file: false`，默认落盘 `~/.dsh/mem-neural/state.json`，
  有本机生产状态时 3 条挂（capacity / decay / manifest）；现在全部纯内存。
- README / quickstart 改「六个包」并补两包的构建顺序；roadmap 条目 2 → 已做。

### Quickstart §3 在新环境实跑了一遍（并修好了缺的那一步）

- 2026-12-16：空 `HOME=/tmp/qs-fresh/home` + 干净 `git clone`：§1 六个包 build 全过 → §2 1206/1206 →
  按 quickstart 建 profile（`mozi`）→ `pnpm install` → `dsh --profile mozi --no-open --port 3199` 起来。
- 启动日志五条全在：`[mem-graph] registered` / `[mem-sqlite] registered` / `[mem-neural] registered` /
  `[rbac-guard] active: 75 rule(s)` / `[ui-copilot] active: ...`；`http://127.0.0.1:3199/` → 401（要 token）。
- **发现 quickstart §3 缺了关键一步**：profile 目录要 `pnpm install`；不跑 → `dsh: warning: 6 entries did not activate`
  + `Cannot find package '@mozi/dsh-ui-copilot'`。§3 已补 ③④ 两步（装依赖、起服务）+ 期望日志 + 验证记录。
- `cordis.yml`（profile 根）不存在时 DSH 自己补；首次启动 `司墨通道 pg=off graph=off` 属正常（没配 DB）。
- §5 踩坑表加一行（profile 没装依赖）；roadmap 条目 1 → 已做。

## v0.1.0 — 2026-12-16 · 第一次公开

第一个公开版本：脱敏后的插件源码、三篇工程记录，以及能把它们跑起来的构建/测试。

### 包含什么

| 包 | 版本 | 说明 |
|---|---|---|
| `ui-copilot` | 1.13.3 | 陪伴型角色 + 世界 + 工具的主插件（170 个 TS 源文件，128 个测试文件） |
| `rbac-guard` | 1.1.1 | 按角色规则放行 / 拒绝 / 上报工具调用（7 个源文件，9 个测试文件） |
| `mem-provider` | 0.2.0 | 记忆 provider 契约：recall / remember / decay 一个接口（3 个源文件，4 个测试文件） |

- **三篇文章**：`docs/articles/`
  - 01 · 我们为什么把跑了半年的 Agent 从 WorkSwarm 搬到了 DSH
  - 02 · Agent 自己改代码，谁来证明没坏事？我们拆出红队、蓝队和六条护栏
  - 03 · 长期陪伴型 Agent 缺的不是记忆，是一个不依赖你也在继续的生活
- **8 个陪伴角色包**：`ui-copilot/packs/companions/`（妲己、黄蓉、金镶玉、李师师、欧阳克、杨玉环、王语嫣、阿箬），规范见 `docs/companion-pack.md`。
- **世界配置**：`ui-copilot/packs/world-places.json`。

### 能跑吗

干净克隆后按 `README.md` 的顺序构建（`mem-provider` → `rbac-guard` → `ui-copilot`），然后：

```
node --test test/*.test.mjs      # ui-copilot：1194 条，全过
```

CI：`.github/workflows/ci.yml`，每次 push / PR 都跑。

### 这一版修掉的坑（都是“别人一克隆就会撞上”的那种）

- 补了 `@mozhi/mem-provider` 的依赖声明（原来只在私有仓库里手工软链过）。
- `ui-copilot` 的 `zod` 钉在 `4.6.6`：4.6.7 会让 `src/mempalace.ts` 的 `domainTable(schema)` 触发
  `TS2589 Type instantiation is excessively deep`，把 `tsc` 的堆吃穿（表现为 `JavaScript heap out of memory`）。
- `rbac-guard` 补了两个缺失的 devDependency（`dsh-sandbox-policy`、`dsh-user-approval`），并把 dsh 系列钉到 `0.2.2-rc.1`。
- `ui-copilot` 的 `files` 加上 `packs/**`：否则 `npm pack` 会把 8 个角色包丢掉（装上去只剩默认人设）。
- 三个包各加 `pnpm-lock.yaml`，新克隆不再漂版本。

### 不包含什么

- 真实对话、角色世界运行数据、订单、日志、密钥、个人配置（见 `README.md` 的隐私红线）。
- 图片（`look.json` / `face.json` 是文字描述，不是图）。
- 没有做过的是：在 DeepSeek Harness 宿主里实装并起服务——仓库给的是“能构建、能测”。

---

## 待办（下一版优先看这里）

- v0.2：Quickstart 独立文档；把“自我修改不失控”做成可跑的 benchmark（`ui-copilot/benchmarks/workshop-bench.json` 已在仓库）；
- v0.3：记忆 provider 参考实现；审计/复盘导出；社区可改的角色包示例 + 造角色教程。

> 版本号约定：对外发布用 v0.1 / v0.2（本文件为准）；各包内部的 `package.json` 版本号按各自节奏走。
