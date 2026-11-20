# 0039 模板计划 apply 扩展（待复审，未安装）

更新：2026-11-20 12:30 +08:00

## 用途

在计划绑定入口已安装的基础上，让 `apply` 使用计划记录中的 0039 模板路径，而不是活动的 0038 Compose；helper 的 `apply-gate` 同时校验独立模板和 0038 基线。补丁基于当前已安装的计划绑定入口 `fe378330…` 和 helper `509f3d05…`，**未安装**。

## 变更

- 入口 `apply_0039`：从计划读取 `compose_ecs_path`，只接受活动 Compose 或 `releases/templates/` 下的受保护路径，并用该路径执行 Compose。
- `cmd_apply` 预检：验证模板绝对路径、拒绝 symlink；校验 `previous_compose_ecs_path` 和 `previous_compose_ecs_sha256` 对应活动 0038。
- helper `apply_gate`：接受计划的模板路径作为 Compose artifact；校验模板路径位于 `releases/templates/`，并校验 0038 基线路径/摘要。
- 活动 `releases/compose.ecs.yml` 不变；未改服务、镜像或 TLS。

## 使用方式（复审并安装后）

```sh
sudo -n /usr/local/bin/benchshop-release apply <plan-id> --confirm
```

应用前提仍是：四张镜像已导入、计划已登记、三项 handover 回执已完成、旧容器已停止、最终备份/维护标记有效；这些条件由既有 `apply-gate` 检查。

## 复验

- 入口 `bash -n`：通过。
- 入口 `test_entry.py`：12 项 PASS。
- helper `py_compile`：通过。
- helper 测试 `test_release_handover.py`：59 passed。
- **未执行**完整 ECS apply（需要项目方导入镜像、登记计划和维护窗口授权）；本补丁仅候选，未安装。

## 文件摘要

- `benchshop-release`：`ce3cd990594ffeba8e4626d6367d3f56ba02db30d3472625dec9492e78d88cd4`
- `release_handover.py`：`044ade50ee3da2f06bbf526b9d63b5b68a0e8bf1660f5712b44875a426a82dca`
- 入口 patch：`c3bc1594d27d9644dd02b5de443abc4914bd15d3d28217410aabcd262918b97e`
- helper patch：`df4b1c74fce5620d26133c4bf8d501a2c5ff21304b90c1031f2af06bd279f891`
- 基线：入口 `fe378330…`；helper `509f3d05…`。

## 限制

本补丁改变模板计划 `apply` 的允许条件，必须由项目方按现有复审流程审核，并由用户单独授权安装；当前在机仍运行计划绑定入口和旧 helper，且没有 0039 镜像/计划。apply 扩展未完成前不得启动候选或切换生产。
