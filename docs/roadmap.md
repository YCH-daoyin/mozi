# Roadmap

> 对外以 `CHANGELOG.md` 的版本为准；这里只写「下一版要做什么、为什么」。
> 当前已发布：**v0.2.0**（2026-12-16）

---

## v0.2 —— 让别人能真的跑起来

### 重构（先做：分层已经被破了）

| # | 做什么 | 为什么 | 状态 |
|---|---|---|---|
| **R1** | 存储连接从 profile config 下发：`ui-copilot.config.stores`（chromaUrl / embedUrl / embedModel / neo4j* / pg*） | 原来 chroma / neo4j / pg 的地址与凭据只认 `~/.dsh/ui-copilot/*.env`（路径按 `homedir()` 写死）+ 环境变量 → host 与数据库不在同一台机器就断。现在：**profile config → 环境变量 → 文件**，全空 = 行为不变 | **已做**（2026-12-16，`storage-config.test.mjs` 4 条） |
| **R2** | 把直连收回 provider：`companion-graph.ts` / `writing-store.ts` 改成从 `memoryProviders` 取，删内联 `fetch`/Cypher | 现在同一套记忆有两条路：`mem-sqlite`/`mem-neural` 走注册表，**chroma/neo4j/pg 是 ui-copilot 直连**；`mem-chroma`/`mem-neo4j`/`mem-postgres` 5 个适配器写了没挂。**卡点：契约要先扩**（现在 `MemoryRecord` 只有 episode/preference/fact，装不下"原话/关系/世界"） | **已做**（2026-12-16）：① 契约扩成**七种样态**（`utterance` / `episode` / `fact` / `preference` / `belief` / `relation` / `world`，按「谁的事 / 原貌还是提炼 / 会不会老」定名，见 `mem-provider/src/index.ts` 的 `MEMORY_KINDS` 注释）；② **连接层整体搬进 `@mozhi/mem-graph` 包**（`ui-copilot/src/companion-graph.ts` / `writing-store.ts` 只剩门面 `export * from '@mozhi/mem-graph'`，`G7` 基线 13→**0**）。③ `mem-graph` 有了 **provider 面**（`createGraphProvider()`：`remember` 按 kind 分发到原话/信念/关系/见闻，`recall` 用 `rankByPolicy`，`snapshot/remove/forget/stats` 齐全）与**插件面**（`@mozhi/mem-graph/plugin`：`inject: ['memoryProviders']` → `register`）。④ **ui-copilot 从 hub 取了**：`apply()` 里 `attachGraphHub(memoryProviders)`，`companion-graph` 门面每个函数经 `graphApi()`（`memoryProviders.get('mem-graph')?.graph`，没挂就回退本地库）——`graph-hub.test.mjs` 2 条验过两条路。⑤ **写作通道（`writing-store`）同一座桥**：`writingApi()` → provider 的 `writing` 面（`configureWritingStores` / `openPg` / `openGraph`）。⑥ **已挂生产 profile**（2026-12-16 14:42，`~/.dsh/profiles/web/cordis.patch.yml` insert `mem-graph` + profile `package.json` 依赖 + node_modules 符号链接；重启 `mozi-host.service` 后日志见 `[mem-graph] registered provider name=mem-graph`，`司墨通道 graph=ok`；配置备份 `cordis.patch.yml.bak-144248`、`package.json.bak-144248`） |
| **R3** | `guardrails-bench` 的 G7「分层门」（**债务棘轮**）：`ui-copilot/src`（除 `src/client`）命中 `:8000` / `:11434` / `neo4j.env` / `pg.env` / `tx/commit` 的**总行数不得超过基线 13**；新长一条就 FAIL；降到 0 再改基线 | 没有它，R2 修完还会再长回去。**现状 = 13，就是那 13 行直连（在 companion-graph.ts 6 处 + writing-store.ts 7 处，含注释）** | **已做**（2026-12-16，棘轮；R2 搬走连接层后基线已改 **0**） |
| **R4** | 顺手清账：让契约的第三个动词 `decay()` 有人调 —— `ui-copilot/src/memory-decay.ts` 的 `sweepMemoryDecay(hub, now)`，`apply()` 里每 6 小时扫一遍注册表里带 `decay` 的 provider（没实现的跳过、一个失败不带走下一个） | 契约 3 个动词只有 2 个在跑。**分工**：provider 的 `decay(now)` 是**存储层物理清理**（例：mem-sqlite 删 >180 天且 importance<0.2 的非事实记录），不是人格遗忘（那仍是 `affective.decay`）；本机 mem-sqlite 现在 925 条、最老 1 个月 → 首次跑 pruned=0 | **已做**（2026-12-16，`memory-decay.test.mjs` 3 条） |

### 让别人能真的跑起来

| # | 做什么 | 为什么 | 状态 |
|---|---|---|---|
| 1 | **Quickstart 的 §3（挂进 DSH）实跑验证一遍** | 那一节是照着一个在跑的 profile 抄的，**没在新机器上从零跑过**——新用户第一步就会撞它 | **已做**（2026-12-16：空 `HOME` + 干净 clone → §1 六包 build → §2 1206/1206 → §3 建 `mozi` profile → `pnpm install` → `dsh --profile mozi --no-open --port 3199`；五条启动日志全在、HTTP 401。**实测发现 §3 缺了「profile 目录里 pnpm install」那一步**（不装 → `6 entries did not activate` + `Cannot find package '@mozi/dsh-ui-copilot'`），已补写；`cordis.yml` 由 DSH 自动补；首启 `pg=off graph=off` 正常。未验证：DSH 自身在新机器从零装） |
| 2 | **公开 `mem-sqlite` + `mem-neural`**（替换原来那条"写个参考实现"） | 契约 + hub + 插件 + 契约测试套件都在，但**仓库里没有任何一个 MemoryProvider 实现**（它们本来只在私有）；两个包各 565/465 行，只依赖 `mem-provider`，`test/provider.test.mjs` 已经在调 `contractSuite` | **已做**（2026-12-16：`mem-sqlite` 24 条、`mem-neural` 22 条，都过 `check-public`；CI 加两包 build/test；`mem-neural` 测试改成 `file: false` 纯内存——原来读到了本机生产 `state.json`） |
| 3 | 文档里的数字自动校验 | README 写着 `1198`（测试条数）是硬编码的；下次加测试它就旧了。把"文档写的数 == 实跑的数"加进 `guardrails-bench` 当 G8 | **已做**（2026-12-16：G8「文档数字」，`doc-number` check 类型；README + quickstart 里 8 处数字对实跑；把数字改旧会 FAIL，实测过） |
| 4 | 把上面几条拆成 GitHub issue 挂出来（`enhancement`） | 公开承诺比私下待办有用 | **已做**（2026-12-16：#1 七种样态 remember/recall 接入 · #2 公开 5 个企业档适配器 · #3 审计/复盘导出 · #4 角色包投稿模板 · #5 workshop-bench 造人题 · #6 DSH 自身从零装 + 干净容器实跑） |

## v0.3 —— 让别人能往上加东西

| # | 做什么 | 为什么 |
|---|---|---|
| 1 | 审计/复盘导出（`audit.ts` 的"最近改了什么"可导出）· issue **#3** | 文章 02 讲红蓝队与审计，但现在只有内部记录，没有能看的视图 | **已做**：`ui-copilot/src/audit-export.ts` + 路由 `GET /copilot/audit/export?format=csv\|json&limit=50`（白名单 8 列：at/iso/type/outcome/actor/tool/source/tenantId；没挂 auditBus 回空表） |
| 2 | 角色包生态：2–3 个社区可改的示例角色 + 造角色教程（**教程已有**：`docs/make-a-companion.md`；示例包已有 `docs/examples/companion-pack-minimal/`）→ 补**可投稿的模板** · issue **#4** | 开源早期最缺的是"我能插一脚"的地方 | **已做**：`docs/examples/companion-pack-template/`（含 README 投稿步骤）+ `test/companion-pack-template.test.mjs`；`docs/companion-pack.md` 加「投稿一个新角色」 |
| 3 | `workshop-bench` 加更多造人题（`benchmarks/workshop-bench.json` 已有最小版）· issue **#5** | 把"鲁班造人"的口径也钉成可跑的基准 | **已做**：8 → **12** 题（shell-check / companion-male / task-runner / coordinator-admin）；runner 12/12 通过 |

---

## 维护节奏（重复动作，不是任务）

| 频率 | 动作 |
|---|---|
| 每次 push/PR | CI 自动：`check-public` → 四个包 build → 1206 + 110 + 12 + 13 条测试 → `guardrails-bench`（8 条护栏） |
| 每周 | 跑一次 `~/文档/mozi-stats/snapshot.py` 看仓库流量（只保留 14 天，必须定期落盘）；看 issue |
| 每次发版 | 改 `CHANGELOG.md` → `git tag -a vX.Y.Z` → GitHub Release（v0.1.0 / v0.2.0 的流程就是模板） |
| 每月 | 依赖有没有要升的（**zod 不能升**：4.6.7 会让 `mempalace.ts` 的 `domainTable()` 类型实例化爆炸，`tsc` OOM） |

---

## 不做的

- 不开 dependabot 自动升依赖（zod 一升就 OOM，自动 PR 会天天红）
- 不搞 CODE_OF_CONDUCT / 贡献者协议 / 人工 review 流程：现在没人来，这些是官僚
- 不为"看起来像大项目"堆模板
