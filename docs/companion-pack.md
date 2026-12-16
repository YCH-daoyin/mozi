# 陪伴角色包（companion pack）

一个陪伴型角色 = 目录 `ui-copilot/packs/companions/<id>/` 里的几个文件。
**平台那套（循环、记忆、工具、边界）一行不改，换包就是换人。**

代码入口：`ui-copilot/src/companion-pack.ts`（`loadPack`）、`companion-selfimage.ts`（`packDirOf`）。

---

## 目录长什么样

```
packs/companions/<id>/
├── role.json        （必需）骨架：她是谁、怎么说话、关系怎么走
├── backstory.md     （可选）她的历史，自传体，给的是"她自己的口吻"
├── examples.md      （可选）示例对话 8–12 段
├── look.json        （可选）外观：脸 + 体态 + 手 + 声音（整个人的文字版）
├── face.json        （可选）只有脸（look.json 不存在时才回退到它）
└── awake.md         （可选）醒来那一次一次性注入的自述（"我记得……"）
```

现有 8 个包在仓库里都可直接当模板——最完整的是 `huangrong/`（role + backstory + examples + look），
`王语嫣/` 用 `face.json` 而不是 `look.json`，`f`/`n` 不全的包也能跑（缺文件只是少一段信息，不会报错）。

**目录名 `<id>` 只是排序/展示用；真正用于查找的是 `role.json` 里的 `name`（中文名）**——
运行时按"实体名 == role.name"去扫 `packs/companions/*/role.json` 建映射，扫不到就退回默认人设。

---

## role.json 字段

最小只需要：

```json
{ "name": "黄蓉" }
```

`loadPack()` 的硬条件只有两条：`role.json` 可解析、`name` 非空字符串。其余全是可选的。

| 字段 | 作用 | 备注 |
|---|---|---|
| `id` | 稳定标识 | 建议与目录名同 |
| `name` | **角色名（中文）** | 必需；查找用，和世界里的实体名一致 |
| `hand` | 她的手艺 | 值只用在三处（书铺要字、茶楼要嗓子、药铺要懂药）。没有不是"没用"，是这世界里暂时没人求她这样 |
| `identity` | `age` / `gender` / `called` / `origin` | **登记过的事实，不是平台推的**——没写就留空（不按名字猜性别） |
| `voice` | `sentence` / `metaphor` / `fillers` / `address` / `avoid` | `metaphor` 决定"腔调"从哪取；`avoid` 是"她绝不说的"（防客服腔） |
| `relation` | 关系阶段数组：`{stage, allow[], forbid[]}` | 许可与禁项 |
| `temperament` | `big5` / `tempo` / `hates` / `loves` / `soft` / `style` / `agency` | 大五只用于调制情绪深浅；`hates`/`loves`/`soft` 是清单（能演的东西） |
| `signatures` | `[{when, then}]`，3–6 条 | 出生自带的"情境→反应"（"被质疑时她先反问依据"） |
| `loose` | 放开之后的样子：`how/body/voice/hands/shame/after` | **按角色写，不共用**——李师师是"刹车没了"，王语嫣是"像喝了两杯温酒" |
| `attachment` | `{style: 'secure'|'anxious'|'avoidant', lean}` | 依恋风格（出生值）；不写＝安全型、0.5 |
| `notes` | 备注 | |

**写 temperament 的规矩**（摘自 `companion-pack.ts` 的注释）：

- 数值**只有 10 个**（big5 五个 + tempo 三个 + agency 两个），其余是清单；
- **每加一个字段，必须能用一句话让人认出来**（比如"升温 0.8：三句好话就软"）。写不出那句话的字段就是装饰，别加。

---

## backstory.md

自传体、她自己的口吻（"我记得……"），不是设定表（"你是……"）。
仓库里的 8 个头文件都写着同一句：**从她决定开始探一探的那一刻起，后面的事由她自己长。**

## examples.md

8–12 段真实对话。注释说得很直接：**这份比上头那些规矩有用十倍**——模型学"腔调"靠看，不靠读形容词。
每段最好标明"她当时是什么状态"（状态不同，同一个人说话也不一样）。

## look.json / face.json

**文字**描述，不是图片：

```json
{
  "shape": "鹅蛋脸，脸颊有肉，下巴小而圆",
  "build": "身量小，肩窄，腰细",
  "brow": "...", "eyes": "...", "nose": "...", "mouth": "...",
  "skin": "...", "hair": "...", "hands": "...", "voice": "...", "attire": "..."
}
```

`look.json` 是"整个人"（脸 + 体态 + 手 + 声音），找不到就回退到 `face.json`（只有脸）。
`face.json` 用 `mark`（例如"左眼角下面一颗小痣"）记记号。

## awake.md

醒来那一次**一次性**注入的自述（"我记得我叫黄蓉……"）。
运行时从她的 life 目录读（`COMPANION_LIFE_ROOT/<实体名>/awake.md`），读完写一个 `awake.used` 标记，**只喂一次**；原文永远留着，不销毁证据。`packs/` 里的这份是出厂底稿。

---

## 加一个新角色

1. `cp -r packs/companions/huangrong packs/companions/<new-id>`
2. 改 `role.json` 的 `name`（**必须是中文角色名**，和世界里的实体名一致），按需要填 `identity` / `voice` / `temperament`。
3. 写 `backstory.md`（她自己的口吻）和 `examples.md`（8–12 段）。
4. 重新构建，跑测试：

   ```sh
   cd ui-copilot && pnpm run build && node --test test/*.test.mjs
   ```

5. 没有别的开关：换包即换人，平台不用改。

---

## 边界（别把角色包写成设定表）

- 角色包是**数据**，不是代码；缺字段时平台会**明说"档案上没有"**，不替你推。
- `gender` / `called` / `age` 是"登记过的事实"：没写就是没写，不能靠名字猜。
- `look.json` 是"被抛"的（不动，她只能认下）；**不要往里写"她觉得自己"**——那是她自己长出来的。

---

## 投稿一个新角色

1. 复制 `docs/examples/companion-pack-template/` 到 `packs/companions/<你的 id>/`（或先在 `docs/examples/` 里当示例）。
2. 填 `role.json` / `backstory.md` / `examples.md` / `look.json`（模板里每段都有提示）。
3. 跑加载测试：`cd ui-copilot && node --test test/companion-pack-template.test.mjs`（你自己的包照抄这条测一下）。
4. 提 PR：写清这个角色是谁、做什么、为什么值得进仓库。

最小可用示例：`docs/examples/companion-pack-minimal/`（阿梨）。
