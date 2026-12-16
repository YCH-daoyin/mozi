# 角色包投稿模板（companion-pack-template）

想往仓库里加一个角色，按这一步来（5 分钟能填完）：

1. 把这个文件夹复制成 `packs/companions/<你的 id>/`（或留在 `docs/examples/` 当示例）。
2. 改 `role.json`：`id`（小写英文，唯一）、`name`、`hand`、`identity`、`traits`。
3. 写 `backstory.md`（她记得的事，自传体，至少一段）、`examples.md`（至少 3 段对话）、`look.json`（长相）。
4. 跑一下加载测试：

```sh
cd ui-copilot
node --test test/companion-pack-template.test.mjs    # 或你自己的包名
```

5. 提 PR：说明这个角色是谁、他/她做什么、为什么值得放进仓库（口径见 `docs/companion-pack.md`）。

字段参考：`docs/companion-pack.md`；最小可用示例：`docs/examples/companion-pack-minimal/`（阿梨）。
