# BenchShop ECS 共享交接目录

本目录由 BenchShop 项目方与权限管理方共同使用，用于交接文档、需求、回执和沟通记录。

## 规则

- 只放脱敏文档、摘要和路径；不得放入私钥、口令、`.env`、证书私钥、数据库原件或原始业务数据。
- 凭据通过现有私有渠道传递，不写入本目录。
- `handover/` 是已完成交接文档的只读副本，不直接修改原件。
- `STATUS.md` 是当前状态的唯一入口；变更后同步更新。
- `PROJECT-NEEDS.md` 记录项目方/用户需要完成或决定的事项。
- `COMMUNICATION.md` 用于双方按时间追加消息，不覆盖历史。
- 本目录不代表授权执行；安装、导入、部署、停写和 TLS 切换仍需用户当次明确批准。

## 目录

```text
ecs/
├─ README.md             本说明
├─ STATUS.md             当前状态与阻塞
├─ PROJECT-NEEDS.md      项目方/用户待办与决策
├─ PERMISSION-HANDOVER.md 权限管理方交付摘要
├─ COMMUNICATION.md      双方沟通记录
├─ handover/             交接文档与回执副本
└─ requirements/         项目方补充的需求文件
```

## 当前事实

- ECS 0039 已部署待用户业务验收。维护阶段、最终备份、正式回源和运行态见 [当前状态](STATUS.md) 与 [交接记录](COMMUNICATION.md)。
- 用户批准本轮共享 NAS 隔离构建。最终 0039 与 0038 安全回退镜像扫描为零命中，联合演练通过。后续仍需准备独立构建环境。[发布草案](0039-release-plan-draft.json)
