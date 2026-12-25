# BenchShop ECS 当前状态

## 当前状态

2026-12-15 对照已有记录整理，未实时连接 ECS。最近一次有发布证据的版本是 `0040-app-20261208`，计划 `20261208T125335Z`，数据库修订 `20261122_0040`。12 月 10 日已复核 Web `02dc920…`、API `7facbdb…` 与计划一致。短摘要只供检索，操作前重新核对完整摘要与回退绑定。

[发布记录](../docs/CHANGELOG.md#2026-12-08) · [读回复核](../docs/CHANGELOG.md#2026-12-10) · [有效待办](../docs/CHANGELOG.md#有效待办)

12 月 8 日沟通记录中两处镜像验证链接多退了一级目录。本机可从[镜像等价性报告](../output/ecs-prep-20261208/20261208-0040-app-equivalence.json)查阅，生成文件不随 Git 分发。

---

## 以下为 0039 历史交接（2026-11-20）

下文的基线、回退凭证及授权仅适用于当时窗口。

- **后续发布协作。** 项目方已在共享记录登记[下次交接的填写项](COMMUNICATION.md#next-release-handoff)。下一候选冻结后由项目方发起，执行人和窗口随当次计划确认。
- **ECS 0039 已部署待用户业务验收。** 北京时间 13:40:19 开放，正式计划 `20261120T043125Z` 六阶段齐全。公网首页、后台和就绪均 200，微信关闭。
- 停写后的最终快照 `20261120T051724860041Z` 已在 NAS 校验并得到 ECS 确认，两端 SHA-256 `28ce86d796853540c5263e63abffa37df92ca6ed84ed2a8738611912387482cf` 一致。
- API、Web、TLS 均匹配冻结镜像。DB 为 `20261118_0039`、完整性正常、外键 0。TLS 生效配置双端一致，回源 `web:8080`、`api:8001`。0038 镜像、Compose 及旧 TLS 容器已保留。[最新交接](COMMUNICATION.md) · [项目日志](../docs/CHANGELOG.md#2026-11-20)

## 维护前生产基线

- ECS 生产：0038 在线。
- API/Web：`benchshop-candidate:api-0038-20261116` / `web-0038-20261116`，API healthy，readiness OK。
- DB：revision `20261115_0038`，integrity ok，外键 0。
- TLS：生效配置的首页回源 `web:8080`，API 回源 `api:8001`。宿主和容器配置 SHA-256 均为 `fea980be…`，加载证据有效。证书至 2027-01-03，微信保持关闭。
- 正式入口/helper：已安装计划绑定审核版 `fe378330…` / `509f3d05…`，在机复核均为 `root:root 0755`，项目账号不可写。[入口和模板回执](handover/0039-plan-binding-installed.json)
- `benchshop-ops` 新 SSH 会话已加入 `docker` 组，Docker socket 可写。权限例外以管理方只读回执为准。[权限回执](handover/benchshop-ops-docker-group.json)

## 已完成

- 用户批准本轮共享 NAS 隔离构建，标记为非独立构建。最终 0039 API、Web、TLS 与 0038 安全回退 API、Web 已复扫，Trivy 当前数据库均为零命中。五份归档通过单标签、配置和层摘要只读复验。[发布草案](0039-release-plan-draft.json)
- 最终镜像通过 0038 → 0039 → 0038 私有 HTTPS 联测。NAS 8080 容器和端口与基线一致，50 次采样均为 200。演练数据副本与临时网络已清理。
- SSH 两条入口恢复；NAS 备份/监控恢复。
- 0038 在线备份 `20261119T145519448954Z` 双端验证；ECS 隔离恢复演练通过。
- 0039 入口复审：ZIP `bef65135…`、补丁 `22f3a1a7…`、候选入口 `fc3c8b65…`、helper `509f3d05…`；测试 `59 passed` / `12 PASS`。
- 0038 全栈回退通过；回退必须用 `api-0038-20261116` / `web-0038-20261116`；closeout 标签是 0036。
- 0039 首批镜像与后续复建的 OCI 归档摘要分别记录在原回执和本轮草案。
- 本轮复建前曾验证以下临时候选：
  - API `benchshop-candidate:api-0039-src1` / `sha256:767950ad…`
  - Web `benchshop-candidate:web-0039-sec2` / `sha256:a75aec81…`
  - TLS `benchshop-candidate:tls-0039-sec2` / `sha256:211d7d7e…`
- 应用候选隔离运行通过；TLS 候选使用合成证书 HTTPS 200。
- 修复包 `/vol1/1000/Docker/benchshop-ecs-backup/preflight-0039-remediation-bundle-20261120T164022Z.tar.gz`，SHA `7b3e5c96…`。

## 窗口准备记录

管理方 10:18 回执确认暂无独立 Linux amd64 构建机或受控 CI。用户已批准本次共享 NAS 例外。[构建入口回执](handover/0039-build-host-access.json) · [沟通记录](COMMUNICATION.md)

1. 已核验审核版入口和核验程序。在 root 私有目录独立暂存的 0039 Compose（`a5778b6a…`）由管理方回执确认。
2. 0039 正式计划 `20261120T043125Z` 已登记并核验，四张候选与安全回退镜像凭证已封存。独立模板计划的实际 `apply` 扩展仍需单独隔离复验、复审与授权。[沟通记录](COMMUNICATION.md)
3. 维护窗口、停写排空后的最终备份、正式六阶段执行待安排及授权。若漏洞库已过期，在执行前使用最新数据库复扫同一批镜像。

## 权威回执

- ECS：`/opt/benchshop-handover/verification/0039-preflight.json`
- SHA-256：`4051e18290211c5c69f7e97d02f65699b49a83238c4ffd9813bf20a9eae1426a`
- 完成度审计：`not_complete`

## 2026-11-20 12:24 更新

- 计划绑定入口已安装：`fe378330…`；helper `509f3d05…`；原审核版 `fc3c8b65…` 已备份。
- 0039 模板 `a5778b6a…` 已暂存；活动 0038 Compose `89aa3dac…` 未变。
- `plan --compose-template`/`verify` 可用；模板计划 `apply` 拒绝（exit 12），apply 扩展未实现。
- 随后由项目方受控导入四张 API/Web 镜像，正式计划 `20261120T043125Z` 绑定独立 0039 Compose、线上 0038 基线和封存的等价凭证。来源和模板核验通过，现用 API/Web 均与 0038 基线相符。[等价凭证](handover/20261120-0039-image-equivalence.json)
- 生产 0038 API healthy、readiness OK；微信关闭。
- 回执：`/opt/benchshop-handover/verification/0039-plan-binding-installed.json`，SHA `7f770135…`。

## 2026-11-20 12:40 更新

- 四张镜像/四份受保护导入回执已齐：0039 API/Web、0038 API/Web；归档/层摘要与草案一致。
- 镜像等价凭证已安装：`/opt/benchshop-production/releases/verification/20261120-0039-image-equivalence.json`，SHA `108c60d4…`，root:root 0600。
- 0039 计划尚未登记；最新计划仍为 0038 `20261117T111539Z`。
- TLS 候选未导入；apply 扩展未安装；生产 0038 healthy；未启动候选、未停写、未迁库、未切换 TLS。

## 2026-11-20 12:45 更新

- 0039 计划 `20261120T043125Z` 已登记，root:root 0600；只读 verify 通过：source_evidence=True、compose_match=True，当前仍为 0038 previous。
- 未启动候选；apply 扩展、TLS 导入、维护窗口/最终备份仍待完成。

## 2026-11-20 12:46 更新

- 0039 计划 `20261120T043125Z` 已登记/verify 通过；当前仍运行 0038 previous。
- apply 扩展候选 `ce3cd990…` / helper `044ade50…` 已准备，项目方明确需另行审核；当前未安装，模板计划 apply 仍拒绝。
- TLS 候选未导入；维护窗口、最终备份和六阶段未授权。
- 生产 0038 healthy；未启动候选、未停写、未迁库、未切换 TLS。

## 2026-11-20 12:52 部署门禁汇总

| 门禁 | 状态 | 证据/下一步 |
|---|---|---|
| 0039 入口/模板/计划绑定 | 完成 | 入口 `fe378330…`；模板 `a5778b6a…`；计划 `20261120T043125Z` verify 通过 |
| 四张镜像/回执/等价凭证 | 完成 | 0039 API/Web、0038 API/Web；凭证 `108c60d4…` |
| apply 扩展 | 待审核/安装 | 候选 `ce3cd990…`/`044ade50…`；当前模板计划 apply 仍拒绝 |
| TLS 候选导入 | 待授权 | 归档 `a756ad77…`；现有导入器仅 API/Web |
| 维护窗口/停写/最终备份 | 未授权 | 需用户批准窗口和停写排空后的最终备份 |
| 六阶段/正式切换 | 未授权 | 计划已登记，但未启动候选/未迁库/未切换 TLS |

生产仍为 0038 healthy；微信关闭；本轮无部署动作。

## 2026-11-20 13:04 更新

- apply v2 入口/helper 已安装并 verify；当前仍为 0038 previous，未执行 apply。
- 后续仍需最终备份/维护窗口授权、TLS 导入与切换授权。

## 2026-11-20 13:09 更新

- TLS 候选已导入（root-only docker load），容器/TLS 未替换；固定输入已绑定导入回执。
- 证书身份仍为 2C 保持现状；维护窗口/最终备份/apply 未授权。

## 2026-11-20 13:41 部署完成

- 0039 已上线：API `710d726e…`、Web `698244c1…`、TLS `8cfe98c8…`；DB revision 0039；公网 200、微信关闭。
- 六阶段回执齐备；最终备份 `20261120T051724860041Z` verified/acknowledged。
- 旧 TLS 容器/旧 0038 镜像/0038 Compose 保留，未删除。
