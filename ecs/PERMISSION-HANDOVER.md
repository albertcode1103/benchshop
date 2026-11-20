# 权限管理方交付摘要

更新：2026-11-20 10:11 +08:00

## 已完成

- SSH：`benchshop-codex` 与 NAS backup/monitor 入口恢复；主机密钥未变。
- 0038 备份：`20261119T145519448954Z`，NAS/ECS 双端 SHA 和 revision 一致；ECS 隔离恢复演练通过。
- 0039 入口：复审包 SHA `bef65135…`，补丁 `22f3a1a7…`，候选入口 `fc3c8b65…`，helper `509f3d05…`；测试 59 passed / 12 PASS。
- 0038 全栈回退：`api-0038-20261116` + `web-0038-20261116`，0039→0038 演练通过。
- OCI：正式 0039 API/Web 和干净候选均已记录 OCI manifest digest。
- 干净安全候选：
  - API src1 `767950ad…`（0 漏洞）
  - Web sec2 `a75aec81…`（0 漏洞）
  - TLS sec2 `211d7d7e…`（0 漏洞）
- 修复包 SHA `7b3e5c96…`；补丁内容复审通过。
- 原入口/helper 私有备份：`/opt/benchshop-handover/verification/0039-entry-backups/`。

## 未完成

- 独立 Linux 构建机/CI；
- 项目方源码审查和新 0039 计划/入口绑定；
- 生产 TLS 证书/DNS/边缘验证；
- 正式安装授权与 ECS 六阶段执行；
- registry RepoDigest（如需）。

## 权威路径

- ECS 回执：`/opt/benchshop-handover/verification/0039-preflight.json`
- SHA：`4051e18290211c5c69f7e97d02f65699b49a83238c4ffd9813bf20a9eae1426a`
- 构建环境登记：`/opt/benchshop-handover/verification/0039-build-environment.json`
- 本目录副本：`handover/`
