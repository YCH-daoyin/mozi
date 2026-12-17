# Quickstart —— 从 clone 到跑起来

这份是给**第一次拿到这个仓库**的人写的。读完你应该能：装好十一个包 → 跑过 1278 条测试 → 知道东西该放到哪。

> 环境：Node.js **22**、pnpm **11**、Linux/macOS（Windows 未验证）。

---

## 1. 克隆 + 按顺序构建十一个包

仓库里十一个包**有依赖顺序**，跳着来会报「找不到模块」：

```sh
git clone <仓库地址>
cd mozi

# 1) 记忆 provider —— ui-copilot 以 file:../mem-provider 依赖它
cd mem-provider && pnpm install --frozen-lockfile && pnpm run build && cd ..

# 2) 两个 MemoryProvider 实现：轻档（精确记录）与重档（GRU 联想）
cd mem-sqlite && pnpm install --frozen-lockfile && pnpm run build && cd ..
cd mem-neural && pnpm install --frozen-lockfile && pnpm run build && cd ..

# 2b) 企业档适配器（各自对应一个外部服务；没有服务也能构建，测试会写"跳过"）
cd mem-chroma && pnpm install --frozen-lockfile && pnpm run build && cd ..
cd mem-neo4j && pnpm install --frozen-lockfile && pnpm run build && cd ..
cd mem-postgres && pnpm install --frozen-lockfile && pnpm run build && cd ..
cd mem-embed-ollama && pnpm install --frozen-lockfile && pnpm run build && cd ..
cd mem-core && pnpm install --frozen-lockfile && pnpm run build && cd ..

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
| `@mozhi/mem-chroma` / `mem-neo4j` / `mem-postgres` | 企业档端口适配器（`VectorIndex` / `GraphIndex` / `MemoryProvider`） | 跑同一份端口契约测试（`mem-provider/test/index-contract.mjs`）；服务不达时测试写"跳过" |
| `@mozhi/mem-core` | 记忆核（sqlite + bigram 全文 + 关系边 + 工作记忆）· 也带上 `mem-chroma` / `mem-embed-ollama` 的可选接入 |
| `@mozhi/mem-embed-ollama` | `Embedder` 端口（bge-m3，Ollama） |
| `@mozhi/mem-graph` | `ui-copilot` 的 `dependencies`（`file:../mem-graph`） | `src/companion-graph.ts` / `src/writing-store.ts` 是它的门面（`export * from '@mozhi/mem-graph'`） |
| `@mozi/dsh-rbac-guard` | `ui-copilot/test/apply-route.test.mjs`、`plan.test.mjs` | 测试直接 `import ../../rbac-guard/lib/rules.js` |

`lib/` 与 `node_modules/` 都不入库（`.gitignore`），必须自己构建。

---

## 2. 跑测试（1278 条）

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
# tests 1278
# pass 1278
# fail 0
```

另外十个包：

```sh
cd ../rbac-guard && node --test test/*.test.mjs         # 110
cd ../mem-provider && node --test test/*.test.mjs       # 12
cd ../mem-sqlite && node --test test/*.test.mjs         # 24
cd ../mem-neural && node --test test/*.test.mjs         # 22
cd ../mem-graph && node --test test/*.test.mjs          # 13
cd ../mem-core && node --test test/*.test.mjs           # 22
cd ../mem-chroma && node --test test/*.test.mjs         # 1（Chroma 不达 → 跳过那条）
cd ../mem-neo4j && node --test test/*.test.mjs          # 1（Neo4j 不达 → 跳过那条）
cd ../mem-postgres && node --test test/*.test.mjs       # 1（PG 不达 → 跳过那条）
cd ../mem-embed-ollama && node --test test/*.test.mjs   # 1（Ollama 不达 → 跳过那条）
```

---

## 3. 挂进 DeepSeek Harness（DSH）

本仓库是 **DSH 的插件包**，不是独立服务。挂载点在 **DSH 的 profile** 里（`~/.dsh/profiles/<名字>/`；名字自己起，别用 DSH 自带的那几个，比如 `web`）。

**① profile 的 `package.json`**：用 `link:` 指到本地 clone 的路径。

```json
{
  "name": "dsh-profile-mozi",
  "private": true,
  "dependencies": {
    "@mozi/dsh-ui-copilot": "link:/path/to/mozi/ui-copilot",
    "@mozi/dsh-rbac-guard": "link:/path/to/mozi/rbac-guard",
    "@mozhi/mem-provider": "link:/path/to/mozi/mem-provider",
    "@mozhi/mem-sqlite": "link:/path/to/mozi/mem-sqlite",
    "@mozhi/mem-neural": "link:/path/to/mozi/mem-neural",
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
    - id: mem-sqlite
      name: "@mozhi/mem-sqlite/plugin"
      config:
        filePath: /path/to/your/mem-sqlite/records.jsonl

- insert:
    - id: mem-neural
      name: "@mozhi/mem-neural/plugin"

- insert:
    - id: rbac-guard
      name: "@mozi/dsh-rbac-guard"
      config:
        rulesFile: /path/to/mozi/policies/rbac.dev.yaml
        onConfigError: deny-all
```

**③ 给 profile 装依赖**（不能省）：

```sh
cd ~/.dsh/profiles/<名字> && pnpm install
```

> 不跑这一步，起服务时会出现 `ui-copilot (@mozi/dsh-ui-copilot): failed to import: ModuleNotFoundError: Cannot find package '@mozi/dsh-ui-copilot'`，
> 顶部是 `dsh: warning: 6 entries did not activate`。

**④ 起服务**：

```sh
dsh --profile <名字> --no-open --port 3080
```

正常启动日志应有（顺序不一定）：

```
[mem-graph] registered provider name=mem-graph
[mem-sqlite] registered provider name=mem-sqlite durable=true store=file:...   # 没配 filePath 时是 store=memory
[mem-neural] registered provider name=mem-neural associative=true
[rbac-guard] active: 75 rule(s) from .../policies/rbac.dev.yaml
[ui-copilot] active: ... shopkeeperMemory=mem-sqlite ...
dsh web: http://127.0.0.1:3080/?token=...
```

> 首次启动看到 `[ui-copilot] 司墨通道 pg=off graph=off` 是**正常**的：没有 PG / Neo4j 的连接配置（`~/.dsh/ui-copilot/{pg,neo4j}.env` 或 profile config 的 `stores`），只是通道关着，不是报错。
> `cordis.yml`（profile 根，内容是 `[]`）如果不存在，DSH 会自己补，不用手写。

**验证记录（2026-12-16）**：空 `HOME` + 干净 `git clone` → §1 六个包 build 全过 → §2 `1278/1278` →
§3 上面 ①②③④ → 五条启动日志（mem-graph / mem-sqlite / mem-neural / rbac-guard / ui-copilot）都在，
`http://127.0.0.1:3199/` 回 401（要 token，符合预期）。
**容器复验（2026-12-16，issue #6）**：`node:24-bookworm-slim`（Debian 12 + Node v24.22.3）里
`npm i -g pnpm@11` + `npm i -g @deepseek-ai/dsh@0.3.0-rc.3` → 复制仓库构建 11 个包 → 按 §3 建 profile → `pnpm install` →
`dsh --profile mozi --no-open --port 3210` → 五条启动日志全在、`/` 回 401、0 条 error。**DSH 从零装也验过了。**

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
| 起服务时 `Cannot find package '@mozi/dsh-ui-copilot'`、`6 entries did not activate` | profile 目录没装依赖 | `cd ~/.dsh/profiles/<名字> && pnpm install`（§3 ③） |

**已验证的**（2026-12-16）：空 `HOME` + 干净 clone → §1 六个包构建 → §2 测试 1278/1278 → §3 建 profile → `pnpm install` → 起服务，五个插件全注册、HTTP 3199 端口能访问（401 要 token）。本地 + GitHub Actions 都过。
**没验证的**：在另一台**没装过 DSH 的**机器上，把 DSH 自己也从零装一遍（那是 DeepSeek Harness 仓库的事，本仓库只负责插件包）。

---

## 6. 下一步看什么

- 关于"为什么是这几个包、为什么这样分层"：`docs/articles/01-super-agent-workshop.md`
- 关于"改代码时怎么不失控"：`docs/articles/02-agent-self-modification-boundaries.md`
- 关于"角色包怎么加一个新人物"：`docs/companion-pack.md`
- 版本变更：`CHANGELOG.md`
