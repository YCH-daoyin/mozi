# 参与贡献

## 先把东西跑起来

完整步骤见 [`docs/quickstart.md`](docs/quickstart.md)。最短路径：

```sh
cd mem-provider && pnpm install --frozen-lockfile && pnpm run build && cd ..
cd rbac-guard   && pnpm install --frozen-lockfile && pnpm run build && cd ..
cd ui-copilot   && pnpm install --frozen-lockfile && pnpm run build

# 跑测试前的三条前置（CI 里自动做）：
# 装 ffmpeg：apt-get install -y ffmpeg  或  brew install ffmpeg
mkdir -p ~/.dsh/ui-copilot/world
cp ui-copilot/test/fixtures/context-blocks.json ~/.dsh/ui-copilot/world/context-blocks.json

cd ui-copilot && TZ=Asia/Shanghai node --test test/*.test.mjs     # 1194 条
```

## 提 PR 之前，跑这三条

```sh
python3 scripts/check-public.py                            # 隐私红线，必须 OK
cd ui-copilot && node scripts/guardrails-bench.mjs         # 6 条护栏，必须 6/6 PASS
cd ui-copilot && node --test test/*.test.mjs               # 1194 条，不能少
```

**测试条数不能少**：基线是 `ui-copilot 1194 / rbac-guard 110 / mem-provider 11`
（`guardrails-bench` 的 G3 会检查；加了测试就顺手把 `ui-copilot/benchmarks/guardrails.json` 里的基线往上调）。

## 几条约定

- **不要动 zod 的版本**：`ui-copilot` 钉在 `4.6.6`。`4.6.7` 会让 `src/mempalace.ts` 的
  `domainTable(schema)` 触发 `TS2589 Type instantiation is excessively deep`，
  表现为 `tsc` 直接 `JavaScript heap out of memory`（这条是踩出来的，不是猜的）。
- **隐私红线**：不要提交真实对话、角色世界数据、数据库（`*.db`/`*.sqlite*`）、
  司墨的写作数据（`novels/`、`司墨/`）、密钥、个人路径。`scripts/check-public.py` 会拦。
- **改了行为就改 `CHANGELOG.md`**；说明文档写在 `docs/`。
- 一个 PR 只做一件事；提交信息说清"为什么"，中文或英文都行。
- 新增角色包：照 `docs/make-a-companion.md`，并且**补一条 `loadPack` 测试**（照
  `test/companion-pack-example.test.mjs` 抄）。

## 不知道从哪开始？

看 [`docs/roadmap.md`](docs/roadmap.md) 的「下一版」，或提一个 issue 说你在哪一步卡住了——
卡住的位置本身就是最有用的反馈。
