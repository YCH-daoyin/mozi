# RBAC 策略：模板与业务策略分离

这里只放**规范模板**，不放任何真实业务策略。部署时由业务仓库自己的
`.dsh/rbac.yaml` 覆盖，两边职责严格分开：

| 谁 | 放什么 | 为什么 |
|---|---|---|
| `dsh-plugins/policies/rbac.policy.yaml` | 白名单基线模板：角色分层、受保护路径、危险命令类目 | 作为评审基准与上手样例；随引擎一起演进 |
| 业务仓库 `.dsh/rbac.yaml` | 真实角色名、真实会话绑定、真实业务路径 | 安全策略必须进 Git、过 Code Review、可回溯 |

## 基线原则

1. **默认拒绝**：`defaultDecision` 缺省即 `deny`。没写规则 ≠ 允许。
2. **硬拒绝先于询问**：同一角色内把 `deny` 规则写在 `ask` 规则之前，保证"受保护路径"不会被"确认后放行"覆盖。
3. **路径靠沙箱，命令类目靠 RBAC**：正则只挡得住写得出来的形态；真正的文件边界交给 DSH 的 `sandbox-policy`。
4. **角色绑定从保守开始**：`sessions['*']` 绑到最低权限角色（`viewer`），逐个会话提升。

## 使用

```yaml
# $DSH_HOME/profiles/<profile>/cordis.patch.yml
- id: rbac-guard
  config:
    rulesFile: /abs/path/to/your-repo/.dsh/rbac.yaml
```

`rulesFile` 用**绝对路径**（相对路径按 DSH 进程的 `process.cwd()` 解析，不是仓库根）。

## 文件

- [`rbac.policy.yaml`](rbac.policy.yaml) — 白名单模板（viewer / operator / admin 三档）。
- 演示用宽松策略在 [`../rbac-guard/examples/rbac.loose.yaml`](../rbac-guard/examples/rbac.loose.yaml)，只用于联调，不要上生产。
