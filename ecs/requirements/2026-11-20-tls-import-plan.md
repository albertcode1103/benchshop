# 0039 独立 TLS 导入方案（待授权，未导入）

更新：2026-11-20 12:50 +08:00

## 现状

- TLS 候选归档在 NAS：`/vol1/1000/Docker/benchshop-ecs-backup/preflight-0039-shared-review-20261120a/artifacts/tls-0039-nasr20261120c.tar.gz`
- SHA-256：`a756ad7757cebd632c1ef48349b2e89c4578a371c741716997ccd194c07690b9`
- OCI index manifest：`sha256:8cfe98c84ba454200af26cf1912b1435be936d9944d47c3246c5da848a5c8af7`
- 候选运行态/配置摘要以草案为准：image config `sha256:52df8f09204204e2dbd91b6c92e2c3e0e0dad6e0138c2a5515bda447a2fc3e14`；配置 `fea980be…`
- 扫描：0 漏洞，报告 SHA `ac2c8900…`
- 当前 ECS 没有该 TLS 候选；现用 TLS 镜像仍为旧 `78e3b114…`。

## 关键限制

现有 `/usr/local/bin/benchshop-image-import` 只接受 `--service {api,web}`，不能直接导入 TLS。项目方 12:00 已说明：若入口只受理 API/Web，TLS 导入状态单列待办。

## 建议的受控方式（需用户授权，未执行）

1. 将归档以原字节传到 ECS `candidates/imports/`，回算 SHA `a756ad77…`；
2. 由 root 在隔离步骤执行 `docker load`（不启动、不替换 `benchshop-tls`），核对：
   - tag `benchshop-candidate:tls-0039-nasr20261120c`
   - OCI index manifest `8cfe98c8…`
   - image config `52df8f09…`
   - 层摘要与草案一致；
3. 写 root-only 导入回执（归档 SHA、来源/运行态 ID、层摘要、操作人、时间）；
4. 保持现用 TLS 容器与配置不变；切换留待维护窗口和单独授权。

替代方案：对 `benchshop-image-import` 增加 `tls` 服务支持，提交最小补丁/测试并复审；在复审前不能直接用现有入口导入 TLS。

## 边界

- 不修改 `benchshop-tls` 容器、证书挂载或现行 `proxy_pass`；
- 不启动 0039 应用候选；
- 不停止写入或执行数据库迁移；
- 不进行正式部署/TLS 切换。
