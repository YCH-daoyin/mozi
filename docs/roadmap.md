# Roadmap

> 对外以 `CHANGELOG.md` 的版本为准；这里只写「下一版要做什么、为什么」。
> 当前已发布：**v0.1.0**（2026-12-16）

---

## v0.2 —— 让别人能真的跑起来

| # | 做什么 | 为什么 | 状态 |
|---|---|---|---|
| 1 | **Quickstart 的 §3（挂进 DSH）实跑验证一遍** | 那一节是照着一个在跑的 profile 抄的，**没在新机器上从零跑过**——新用户第一步就会撞它 | 未开始 |
| 2 | **`mem-provider` 参考实现**（内存版或 JSONL 版） | 仓库里现在只有 3 个文件的**契约**，想知道"记忆这块怎么落地"的人找不到可抄的 | 未开始 |
| 3 | 文档里的数字自动校验 | README 里写着 `1194`（测试条数），是硬编码的；下次加测试它就旧了。把"文档写的数 == 实跑的数"加进 `guardrails-bench` 当 G7 | 未开始 |
| 4 | 把上面三条拆成 GitHub issue 挂出来（`enhancement`） | 公开承诺比私下待办有用 | 未开始 |

## v0.3 —— 让别人能往上加东西

| # | 做什么 | 为什么 |
|---|---|---|
| 1 | 审计/复盘导出（`audit.ts` 的"最近改了什么"可导出） | 文章 02 讲红蓝队与审计，但现在只有内部记录，没有能看的视图 |
| 2 | 角色包生态：2–3 个社区可改的示例角色 + 造角色教程（**教程已有**：`docs/make-a-companion.md`；示例包已有 `docs/examples/companion-pack-minimal/`）→ 补**可投稿的模板** | 开源早期最缺的是"我能插一脚"的地方 |
| 3 | `workshop-bench` 加更多造人题（`benchmarks/workshop-bench.json` 已有最小版） | 把"鲁班造人"的口径也钉成可跑的基准 |

---

## 维护节奏（重复动作，不是任务）

| 频率 | 动作 |
|---|---|
| 每次 push/PR | CI 自动：`check-public` → 三个包 build → 1194 条测试 → `guardrails-bench`（6 条护栏） |
| 每周 | 跑一次 `~/文档/mozi-stats/snapshot.py` 看仓库流量（只保留 14 天，必须定期落盘）；看 issue |
| 每次发版 | 改 `CHANGELOG.md` → `git tag -a vX.Y.Z` → GitHub Release（v0.1.0 的流程就是模板） |
| 每月 | 依赖有没有要升的（**zod 不能升**：4.6.7 会让 `mempalace.ts` 的 `domainTable()` 类型实例化爆炸，`tsc` OOM） |

---

## 不做的

- 不开 dependabot 自动升依赖（zod 一升就 OOM，自动 PR 会天天红）
- 不搞 CODE_OF_CONDUCT / 贡献者协议 / 人工 review 流程：现在没人来，这些是官僚
- 不为"看起来像大项目"堆模板
