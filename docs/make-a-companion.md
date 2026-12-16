# 造一个新角色（companion pack 教程）

> 字段参考在 `docs/companion-pack.md`；这里只讲**怎么一步步做出一个能跑的**。
> 现成的最小样本：`docs/examples/companion-pack-minimal/`（阿梨）——照着改就行。

---

## 0. 先记住这条：换包就是换人

平台那套（循环、记忆、工具、边界）**一行都不用改**。你要写的只有数据：

```
ui-copilot/packs/companions/<新 id>/
├── role.json       （必需）骨架：name 是唯一硬条件
├── backstory.md    （强烈建议）她的历史，自传体
├── examples.md     （强烈建议）8–12 段对话
├── look.json       （可选）外观文字版
└── awake.md        （可选）醒来那一次给她的话（运行时在 life 目录，这里是底稿）
```

**查找用的是 `role.json` 里的 `name`（中文名）**——它必须跟世界里叫她的名字一致。目录名只是排序用。

---

## 1. 抄一份最小样本

```sh
cp -r ui-copilot/packs/companions/huangrong ui-copilot/packs/companions/<new-id>
# 或者从示例起步（更小、更好改）：
mkdir -p ui-copilot/packs/companions/<new-id>
cp docs/examples/companion-pack-minimal/* ui-copilot/packs/companions/<new-id>/
```

## 2. 改 `role.json`

**最小能跑：**

```json
{ "name": "阿梨" }
```

**建议填的（示例包就是这样）：**

```json
{
  "id": "ali",
  "name": "阿梨",
  "hand": "针线",
  "identity": { "age": 20, "gender": "女", "called": "阿梨" },
  "traits": {
    "temperament": { "openness": 0.6, "conscientiousness": 0.7, "extraversion": 0.4,
                    "agreeableness": 0.7, "neuroticism": 0.35, "honesty": 0.8 },
    "ability": { "wit": 0.6, "handiness": 0.85, "empathy": 0.7 }
  },
  "attachment": { "style": "secure", "lean": 0.5 }
}
```

**三条规矩**（来自 `companion-pack.ts` 的注释，不是我们编的）：

- `identity.gender` / `called` 是**登记过的事实**：没写就留空，平台**不会**按名字猜性别。写错了比不写更糟。
- `traits.temperament` 的数值**只有 10 个**；其余是清单（`hates`/`loves`/`soft`）。**每加一个字段，必须能用一句话让人认出来**（"升温 0.8：三句好话就软"）——写不出那句话就是装饰，别加。
- `relation` 四档（stranger/familiar/close/friction）**已经废弃**，别再照老角色包抄它。

## 3. 写 `backstory.md`（她的历史）

- **第一人称、她自己的口吻**（"我记得……"），不是设定表（"你是……"）。
- 只写"她记得到的那一段"，**写到她决定开始探一探的那一刻为止**——后面的事由她自己长。
- 硬条件：>200 字（测试会看）。

示例（阿梨）：

```
我记得我娘的手。她坐在窗下缝我的棉袄……
```

## 4. 写 `examples.md`（示例对话）

- **8–12 段**（示例包只有 3 段，是"最小"不是"最好"）。
- 每段标明**她当时是什么状态**（生分 / 熟了 / 不肯答）——同一个人状态不同，说话不一样。
- 注释原话：**这份比上面那些规矩有用十倍**。模型学腔调靠看。

## 5. 写 `look.json`（可选）

全是**文字**，不是图片（`look.json` 是"整个人"：脸 + 体态 + 手 + 声音；没有它就回退 `face.json`）。
字段见 `docs/companion-pack.md`。**别往里面写"她觉得自己"**——那是她自己长出来的。

## 6. 验证

```sh
cd ui-copilot
pnpm run build
node --test test/companion-pack*.test.mjs      # 角色包那几条
node --test test/*.test.mjs                    # 全量（1194 条）
```

**加一条测试**（推荐，照 `test/companion-pack-example.test.mjs` 抄）：`loadPack(<你的包>)` 不为 `undefined`、`role.name` 对、`history`/`examples` 长度 > 200。

> 为什么必须加：没有测试的包**不会有人去验证**，下次改字段它就悄悄失效了。

## 7. 进世界

1. 重启服务/重新装配（`packs/` 是按目录扫的，进程内会缓存一次：`packDirCache`）。
2. 在世界里建这个实体（名字 = `role.json` 的 `name`）。
3. 她第一次开口前要读到 `awake.md`（运行时在 `~/.dsh/ui-copilot/companions/<name>/awake.md`，读完写 `awake.used` 标记，只喂一次）。

---

## 常见坑

| 现象 | 原因 |
|---|---|
| 她的提示词里没有历史 | `backstory.md` 没命名对（必须是这个名字）或没放对目录（`packs/companions/<id>/`） |
| 找不到包、退回默认人设 | `role.json` 缺 `name`，或 `name` 和世界里的实体名不一致 |
| 性别/称呼是空的 | `identity.gender` / `called` 没写——平台不猜 |
| 改了包不生效 | 进程内 `packDirCache` 缓存了，重启；且要 `pnpm run build`（读的是 `lib/`） |
