# Quickstart —— 从 clone 到跑起来

这份是给**第一次拿到这个仓库**的人写的。读完你应该能：装好六个包 → 跑过 1206 条测试 → 知道东西该放到哪。

> 环境：Node.js **22**、pnpm **11**、Linux/macOS（Windows 未验证）。

---

## 1. 克隆 + 按顺序构建六个包

仓库里六个包**有依赖顺序**，跳着来会报「找不到模块」：

```sh
git clone <仓库地址>
cd mozi

# 1) 记忆 provider —— ui-copilot 以 file:../mem-provider 依赖它
cd mem-provider && pnpm install --frozen-lockfile && pnpm run build && cd ..

# 2) 两个 MemoryProvider 实现：轻档（精确记录）与重档（GRU 联想）
cd mem-sqlite && pnpm install --frozen-lockfile && pnpm run build && cd ..
cd mem-neural && pnpm install --frozen-lockfile && pnpm run build && cd ..

# 3) RBAC 护栏 —— ui-copilot 的测试直接 import ../../rbac-guard/lib/rules.js
cd rbac-guard && pnpm install --frozen-lockfile && pnpm run build && cd ..

# 4) 图记忆存储层 —— 连接（Neo4j / Chroma / Ollama / PG）都在它里面
cd mem-graph && pnpm install --frozen-lockfile && pnpm run build && cd ..

# 5) 主插件
cd ui-copilot && pnpm install --frozen-lockfile && pnpm run build
```

**为什么必须这个顺序：**

| 包 | 被谁用 | 用它的什么地方 |
|---|---|---|
| `@mozhi/mem-provider` | `ui-copilot` 的 `dependencies`（`file:../mem-provider`） | 源码 `src/index.ts` import 它 |
| `@mozhi/mem-sqlite` | 挂进 profile 的 `plugin`（`@mozhi/mem-sqlite/plugin`） | 轻档 MemoryProvider（`remember` / `recall` / `decay` / 溯源） |
| `@mozhi/mem-neural` | 挂进 profile 的 `plugin`（`@mozhi/mem-neural/plugin`） | 重档 MemoryProvider（GRU 联想、衰减滑杆） |
| `@mozhi/mem-graph` | `ui-copilot` 的 `dependencies`（`file:../mem-graph`） | `src/companion-graph.ts` / `src/writing-store.ts` 是它的门面（`export * from '@mozhi/mem-graph'`） |
| `@mozi/dsh-rbac-guard` | `ui-copilot/test/apply-route.test.mjs`、`plan.test.mjs` | 测试直接 `import ../../rbac-guard/lib/rules.js` |

`lib/` 与 `node_modules/` 都不入库（`.gitignore`），必须自己构建。

---

## 2. 跑测试（1206 条）

```sh
cd ui-copilot

# 三件前置（CI 里自动做，本地手动）：
#   a) 8 条 drama 测试会真跑 ffmpeg
sudo apt-get install -y ffmpeg          # 或 brew install ffmpeg
#   b) 4 条测试读"世界条款"（运行期数据，不在仓库里）——用仓库里的夹具
mkdir -p ~/.dsh/ui-copilot/world
cp test/fixtures/context-blocks.json ~/.dsh/ui-copilot/world/context-blocks.json
#   c) 4 条按时辰的断言要用北京时间
TZ=Asia/Shanghai node --test test/*.test.mjs
```

期望最后几行：

```
# tests 1206
# pass 1206
# fail 0
```

另外五个包：

```sh
cd ../rbac-guard && node --test test/*.test.mjs     # 110
cd ../mem-provider && node --test test/*.test.mjs   # 12
cd ../mem-sqlite && node --test test/*.test.mjs     # 24
cd ../mem-neural && node --test test/*.test.mjs     # 22
cd ../mem-graph && node --test test/*.test.mjs      # 13
```

---

## 3. 挂进 DeepSeek Harness（DSH）

本仓库是 **DSH 的插件包**，不是独立服务。挂载点在 **DSH 的 profile** 里（`~/.dsh/profiles/<名字>/`）：

**① profile 的 `package.json`**：用 `link:` 指到本地 clone 的路径。

```json
{
  "name": "dsh-profile-mozi",
  "private": true,
  "dependencies": {
    "@mozi/dsh-ui-copilot": "link:/path/to/mozi/ui-copilot",
    "@mozi/dsh-rbac-guard": "link:/path/to/mozi/rbac-guard",
    "@mozhi/mem-provider": "link:/path/to/mozi/mem-provider",
    "@mozhi/mem-graph": "link:/path/to/mozi/mem-graph"
  },
  "dsh": { "profile": { "bundles": ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app"] } }
}
```

**② profile 的 `cordis.patch.yml`**：patch 层不能凭空新增条目，要用 `insert` 列表。

```yaml
- insert:
    - id: ui-copilot
      name: "@mozi/dsh-ui-copilot"

- insert:
    - id: mem-provider
      name: "@mozhi/mem-provider/plugin"

- insert:
    - id: mem-graph
      name: "@mozhi/mem-graph/plugin"

- insert:
    - id: rbac-guard
      name: "@mozi/dsh-rbac-guard"
      config:
        rulesFile: /path/to/your/rbac.yaml
        onConfigError: deny-all
```

> 上面这两段是从一个**已经在跑的 profile** 抄下来再脱敏的；**我没有在新机器上从头跑过一整套 DSH 装机**（见 §5 的"没验证"）。
> 具体装配口径以 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 文档为准。

---

## 4. 数据放在哪（哪些不许进仓库）

运行期数据在 `~/.dsh/ui-copilot/`，**不在本仓库里，也不要提交**：

| 路径 | 是什么 |
|---|---|
| `world/context-blocks.json` | 世界条款（她会读到的那些文本） |
| `companions/<名字>/` | 每个角色的生活数据（日记、关系、账本…） |
| `novels/<书名>/` | 司墨的写作数据（**小说正文**，绝不入库） |
| `companions/司墨/` | 司墨的生活数据 |

`scripts/check-public.py` 会拦：`*.db/*.sqlite*/*.ndjson/*.jsonl`、`novels/`、`司墨/`、`state.db`、`orders.json`、`.env`、图片、密钥、私有路径、邮箱、手机号。
**提交前跑一遍**：`python3 scripts/check-public.py`（退出码 0 才算干净）。

---

## 5. 踩过的坑（都试出来了，别重踩）

| 现象 | 原因 | 修法 |
|---|---|---|
| `tsc` 报 `JavaScript heap out of memory` | `zod` 4.6.7 让 `src/mempalace.ts` 的 `domainTable(schema)` 类型实例化爆炸 | 钉 `zod@4.6.6`（`package.json` + lockfile 已经钉死） |
| `Cannot find module '@mozhi/mem-provider'` | 没构建 mem-provider，或 `ui-copilot` 没装这个依赖 | 按 §1 顺序来（`ui-copilot/package.json` 里已声明 `file:../mem-provider`） |
| CI 上 `pnpm install` 退出码 1：`[ERR_PNPM_IGNORED_BUILDS] esbuild` | pnpm 11 默认不跑依赖的构建脚本 | `ui-copilot/pnpm-workspace.yaml` 里的 `allowBuilds: {esbuild: true}`（已加） |
| 测试挂 8 条：`spawn ffmpeg ENOENT` | 测试真跑 ffmpeg | `apt-get install ffmpeg` |
| 测试挂 4 条：`blockOf()` 返回空串 | 读 `~/.dsh/ui-copilot/world/context-blocks.json`（运行期数据，仓库里没有） | 拷夹具：`test/fixtures/context-blocks.json` |
| 测试挂 4 条（按时辰的） | runner 是 UTC | `TZ=Asia/Shanghai` |

**没验证的**：在一台干净机器上从零跑一整套 DSH 装机 + 起服务，我没有做过；上面 §3 是结构抄写不是实跑记录。
**已验证的**：干净克隆 → §1 构建 → §2 测试 1206/1206（本地 + GitHub Actions 都过）。

---

## 6. 下一步看什么

- 关于"为什么是这几个包、为什么这样分层"：`docs/articles/01-super-agent-workshop.md`
- 关于"改代码时怎么不失控"：`docs/articles/02-agent-self-modification-boundaries.md`
- 关于"角色包怎么加一个新人物"：`docs/companion-pack.md`
- 版本变更：`CHANGELOG.md`
