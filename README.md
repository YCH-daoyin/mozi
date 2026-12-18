# 墨子（Mozi）

墨子是一个长期运行的、可受控自我改造的 Agent 系统。它运行在 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 之上，把 agent 的执行循环、记忆、关系、长期状态、工坊与验收流程做成插件层；本仓库公开的是脱敏后的插件源码、测试与技术文章。

> 本仓库是**公开发布版**，由私有开发仓库按白名单导出并脱敏。真实聊天、角色世界数据、订单、日志、密钥与个人配置永不在本仓库中。

## 目录

- `ui-copilot/`：墨子插件源码与测试（脱敏版）
- `mem-provider/`：记忆 provider 契约（七种样态）· `mem-sqlite/` + `mem-neural/` + `mem-postgres/`：MemoryProvider 实现 · `mem-graph/`：图记忆 / 写作通道的存储层 · `mem-chroma/`（向量索引）+ `mem-neo4j/`（关系索引）+ `mem-embed-ollama/`（向量化）+ `mem-core/`：企业档适配器与记忆核 · `rbac-guard/`：RBAC 护栏
- `docs/`：GitHub Pages 站点与文章
  - `docs/index.md`：文章索引
  - `docs/articles/`：文章正文
  - `docs/quickstart.md` / `docs/companion-pack.md` / `docs/make-a-companion.md`：说明文档
- `scripts/check-public.py`：发布前隐私与密钥检查

**文档**：`docs/quickstart.md`（从 clone 到跑起来）· `docs/companion-pack.md`（角色包规范）·
`docs/make-a-companion.md`（造一个新角色）· `docs/roadmap.md` · `CONTRIBUTING.md` · `CHANGELOG.md`

## 文章

1. [把超级 Agent 当车间，而不是聊天框](docs/articles/01-super-agent-workshop.md)
2. [一个 Agent 如何改自己而不失控](docs/articles/02-agent-self-modification-boundaries.md)
3. [长期陪伴型 Agent 缺的不是记忆](docs/articles/03-companion-agent-pressure-and-continuity.md)

## 运行插件

插件面向 DeepSeek Harness 使用。需要 Node.js、pnpm 和 DSH 宿主环境；在 `ui-copilot/` 下安装依赖并构建：

仓库里有十一个包，**按顺序**装/构（`ui-copilot` 的源码与测试引用另外几个的编译产物）：

```sh
# 1) 记忆 provider —— ui-copilot 以 file:../mem-provider 依赖它
cd mem-provider && pnpm install && npm run build && cd ..

# 2) 两个 MemoryProvider 实现：轻档（精确记录）与重档（GRU 联想）
cd mem-sqlite && pnpm install && npm run build && cd ..
cd mem-neural && pnpm install && npm run build && cd ..

# 2b) 企业档适配器（各自对应一个外部服务）
cd mem-chroma && pnpm install && npm run build && cd ..
cd mem-neo4j && pnpm install && npm run build && cd ..
cd mem-postgres && pnpm install && npm run build && cd ..
cd mem-embed-ollama && pnpm install && npm run build && cd ..
cd mem-core && pnpm install && npm run build && cd ..

# 3) RBAC 护栏 —— ui-copilot 的测试直接 import ../../rbac-guard/lib/rules.js
cd rbac-guard && pnpm install && npm run build && cd ..

# 4) 图记忆存储层 —— 连接（Neo4j / Chroma / Ollama / PG）都在它里面
cd mem-graph && pnpm install && npm run build && cd ..

# 5) ui-copilot 本体
cd ui-copilot && pnpm install && npm run build
TZ=Asia/Shanghai node --test test/*.test.mjs      # 1301 条
```

> 跑 ui-copilot 的测试前还要两件事（CI 里已自动做，本地手动）：
> 1. 有 8 条会真跑 `ffmpeg`（出片/拼接）—— 装一下 ffmpeg；没有它那 8 条会 `spawn ffmpeg ENOENT`。
> 2. 有 4 条读"世界条款" `~/.dsh/ui-copilot/world/context-blocks.json`（运行期数据，不在仓库里）——
>    先 `mkdir -p ~/.dsh/ui-copilot/world && cp ui-copilot/test/fixtures/context-blocks.json ~/.dsh/ui-copilot/world/`。
> 时区用 `TZ=Asia/Shanghai`：有 4 条按"早上/夜里/一个时辰"判时辰，跑在 UTC 上会挂。

> 版本已用各包的 `pnpm-lock.yaml` 钉住：`zod` 钉在 4.6.6（4.6.7 的 zod 会让 `mempalace.ts` 的类型实例化爆炸，`tsc` OOM）——
> 升级依赖后请重跑上面的测试；`node_modules` 与 `lib/` 不入库，需要自己构建。

具体宿主装配方式以 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 文档为准。

## 发布流程

1. 在 `docs/articles/` 写 Markdown，更新 `docs/index.md`。
2. 先过隐私检查：`python3 scripts/check-public.py`。
3. 提交到本公开仓库，GitHub Pages 从 `main` 分支 `/docs` 构建。
4. 知乎/掘金/公众号等平台按平台改写，文末链回本站原文。

## 隐私红线

严禁提交：API key、token、cookie、Authorization 头、密码、真实角色对话与记忆、世界房间数据、订单/工单、本机绝对路径、日志、带个人信息的截图，以及任何可定位到真实个人或设备的内容。

## 许可

MIT，见 `LICENSE`。
