# 0039 计划绑定补丁（待复审，未安装）

更新：2026-11-20 12:10 +08:00

## 用途

在不改变活动 `releases/compose.ecs.yml`（仍为 0038 `89aa3dac…`）的前提下，让 `plan` 按绝对路径和 SHA-256 绑定独立的 0039 模板，并记录 0038 为切换前基线。补丁基于已审核入口 `fc3c8b65…`；**当前未安装**。

## 使用方式（审核并安装后）

```sh
sudo -n /usr/local/bin/benchshop-release plan <manifest> \
  --compose-template /opt/benchshop-production/releases/templates/compose.ecs.0039.yml

sudo -n /usr/local/bin/benchshop-release verify <plan-id>
```

- `--compose-template` 只接受 `/opt/benchshop-production/releases/templates/` 下的绝对路径。
- 路径文件及所有祖先必须 root 所有且非组/其他可写；拒绝 symlink。
- 缺省 `plan` 行为不变，继续使用活动 Compose。

## 计划凭证新增字段

- `compose_ecs_path`：0039 模板绝对路径
- `compose_ecs_sha256`：模板 SHA-256（`a5778b6a…`）
- `previous_compose_ecs_path`：活动 0038 Compose 路径
- `previous_compose_ecs_sha256`：活动 0038 Compose SHA-256（`89aa3dac…`）

## 安全护栏

`apply` 对 `compose_ecs_path` 与活动路径不一致的计划**明确拒绝**（exit 12），避免把 0039 计划错误套用到 0038 Compose。模板计划的适用/部署需要单独的 apply 扩展和复审，本次不包含。

## 变更范围

- 仅修改 `benchshop-release` 的 `plan`/`verify`/apply 预检分支。
- 不修改 `release_handover.py`（helper 仍为 `509f3d05…`）。
- 不修改活动 Compose、服务、镜像或 TLS。

## 复验结果

- `bash -n`：通过。
- 现有入口测试 `test_entry.py`：12 项 PASS（success、门禁、镜像漂移、API 不健康、旧 revision、rollback 拒绝、并发锁等）。
- **未执行**完整 `plan --compose-template` 的 ECS 实测；当前补丁仅为待复审候选，需项目方审核并单独授权安装/计划生成。

## 文件摘要

- `benchshop-release`：`fe37833050b1af05122a4d49e3c4e91c6e90c716a620d154f3d5677752123a01`
- `benchshop-release-plan-binding.patch`：`1fb1d6d9a2993d4edeb3a6198885ed922dbbef75122996a9e1e153431a963be0`
- 基线入口 `fc3c8b65…`；helper `509f3d05…`。
