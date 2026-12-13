# 历史授权、权限复扫和旧部署参数

> 2026-12-13 归档。仅用于追溯，不代表当前状态、可执行指令或有效授权。回到[项目日志](../../CHANGELOG.md)或[执行规则](../../project-execution-rules.md)。

### 2026-11-09 权限复扫（历史记录）

- 用户授权扫描及验证；已确认 benchshop-ops UID/GID1000，无docker组，sudo只列benchshop-ctl。16:17新交接验收：benchshop-codex使用Codex独立密钥，公钥SHA256:8eOV46qDuVDszJJ4nCBW9umm/FJZIfGVs+laGNhS49w被服务端实际接受。Linux账号仍共享，SSH认证可按指纹区分，wrapper命令日志仍为账号级。Codex不再使用旧共享密钥入口。
- restore-copy会创建含真实数据的ECS副本，须针对演练另获批准，本轮未执行。11月9日依用户完成未完成项的目标，NAS 定时脚本已切换至 `nas-monitor`（metrics/health）与 `nas-backup`（export/ack）；完整备份和回执验收通过。独立临时目录实测缓存缺失时的 `api-image` 完整下载及 OCI 身份核验通过。保留 albert-nas 配置/密钥及旧 root forced-command 密钥；后者仅权限管理会话在完整验收及用户确认后清理。
- 实测生产目录、Compose、data、boten.db 和 deploy/.env 已归 benchshop-ops；2026-10-28 root:root 700/600 证据仅保留为历史，不能作为现行权限或候选兼容验收。禁止因技术上可读写而自行访问敏感内容或改正式数据。
- ISS-2026-011：当前 root wrapper deploy 直接使用该账号可写 Compose，尚未形成可靠的项目隔离边界。该入口正式发布前须由权限管理方收紧配置及可替换父目录的所有权、采用受控发布模板/参数，再复验；本代理不自行改账号、sudoers 或线上权限。
- preflight 目前是信息采集：即使资源/日志限制缺失仍可退出0，且 db-info 的 user_version 不是 Alembic revision。不能将命令成功替代发布门禁通过；维护停写、候选镜像接收/选择、回退仍须具体批准流程。

## 本对话已确认决策与适用边界（2026-11-01 历史归纳）

本节归纳既有用户指示，不新增部署或扩权授权；原发生日期与具体证据见 CHANGELOG 10 月 26～29 日。日期不明确的指示不补造精确时间。

| 事项 | 有效决定 | 不应据此推定 |
| --- | --- | --- |
| 环境角色 | 用户确认 ECS 正式，NAS 调试和备份 | NAS 调试数据可覆盖 ECS |
| 已恢复测试 | 保留原件，依据代码/历史补齐实际缺口 | 已找回原 514 项，或需凑数量 |
| 自动验证 | 浏览器、多标签、客户安全、多语言/尺寸/PDF 均先在隔离环境做 | 可在正式库创建/发送/删除测试业务 |
| ECS 检查 | 授权在线源码、权限、ACL、挂载、配置和备份只读核对 | 可启动候选、执行迁移、改权限或部署 |
| SSH | 已授权专用维护账号/密钥安装，保留原访问；后来用户表示将另准备长期连接 | 已获得无限 root 权限，或长期连接目前已就绪 |
| 基线风险 | 先选择等待修补，后要求寻找受支持替代基线并构建/恢复演练；新 Alpine 候选本机采用已完成 | 默认接受旧 Debian 剩余风险，或授权线上切换 |
| 备份 | 已授权本地未推送提交/工作修改备份到 NAS 并验证恢复 | 源码归档可替代正式业务备份，或允许恢复覆盖正式库 |
| 当前操作边界 | 后续“继续”在当前准备范围内推进；提交、推送、部署分别按明确授权执行 | “可以部署了吗”等询问本身是部署授权 |

- 此前“等待已修补基线”的文字保留为历史决定：对已通过替代基线验证的当前候选，不再重复设为“必须等待 Debian 修补”；仍须执行其余发布门禁。若采用不同基线或候选，重新核对支持、实际包、可达风险和证据，不沿用旧报告。
- 只读读取正式库也不得通过启动自动迁移 API 实现。当前普通 SSH 无权读取的内容不能通过改变卷权限获取；用户提供的终端输出注明来源，工具缺失不等于安全机制不存在。
- 隔离恢复使用独立数据副本、内部网络/无公开端口，清理会话、禁用原账号并使用合成身份，防止复用真实会话或外发业务。演练后仅清理本次隔离资源，复核原备份哈希，保留失败与成功证据。
- 正式卷 root:root 700/600 等既有证据意味着不能直接换成 UID 1000 复用；现候选保留 UID 0 并移除 capabilities/启用 NNP。这是受已核对账号/ACL/挂载条件约束的兼容结论，发布前复核漂移，不是放宽安全或改变正式权限的授权。
- 测试报告按源码/镜像身份及环境绑定；Windows 全量、桌面 Edge 手机视口、Linux 恢复、PDF 自动检查和逐页目视分别记录。新基线最终镜像没有重跑的范围明确列出，不以早期候选结果替代。
- Git HEAD 不足以表示含未提交修改的候选；文档、源码和构建输入发生变化后，按影响重做清单/必要验证并重新备份。旧归档保持不可变，不声称其中已包含后续文档补录。

专项约束继续沿用：[网站设计系统](../../website-design-system.md)、[商业内容聚合规范](../../commerce-content-aggregation-standard.md)、[依赖验证](../../dependency-validation.md)、[CSP 兼容审核](../../csp-compatibility-review.md)。旧专题中 NAS“正式”字样按当前环境分工解释，不能覆盖 ECS 正式数据规则；技术结论以各自日期和当次复核为限。

- NAS：SSH 别名 `albert-nas`，`Albert@192.168.31.69:22`；当前调试 Compose 工作目录 `/vol1/1000/Docker/benchshop-debug`，项目名 `benchshop-nas-debug`，当前宿主机 `releases/candidate-0034-20261101/data` 挂载到 API `/data`，原 `data` 保留；Web 监听 `192.168.31.69:8080`。旧 `/vol1/1000/Docker/benchshop` 仍存在，不是当前运行项目。
- ECS 部署：Compose 项目 `benchshop-production`，实际工作目录 `/opt/benchshop-production`，使用 `docker-compose.yml` 和 `docker-compose.override.yml`；宿主机 `/opt/benchshop-production/data` 挂载到 API `/data`。私有配置为 `deploy/.env`，正式数据库为数据卷内 `boten.db`。
- ECS 候选发布配置（2026-10-28，尚未上线）：显式使用 `-f compose.ecs.yml`，不得合并旧 override（它直接运行 uvicorn 并关闭 lifespan，绕过迁移入口）。必须提供已核验的 `BENCHSHOP_API_IMAGE`、`BENCHSHOP_WEB_IMAGE` 内容地址及 `BOTEN_DATA_DIR`；Web 保持回环 `127.0.0.1:8081:80`，API 不发布端口，使用镜像迁移入口。仅渲染配置不构成启动授权；执行 `up` 会触发迁移，仍须通过第 0 节门禁。现有独立 TLS 入口另行核对，不由此配置替换。
- ECS 0038 本机候选配置（2026-11-17）：API 继续使用迁移入口、内网端口 8001，并显式关闭微信；非 root Web 使用两个只读 Nginx 配置和 `127.0.0.1:8081:8080`。由权限管理方按实际配置校验摘要，切换独立 TLS 的 Web 回源到 `web:8080`，API 仍直接回源 `api:8001`。回退恢复 0036 的 Compose、镜像和对应 TLS 回源，涉及已迁移数据库时使用经校验的停写备份恢复。发布状态及具体检查见 [0038 Web 8080 切换记录](../../CHANGELOG.md#0038-web-8080-切换与导入前核对)。
- ECS 管理连接沿革（2026-10-28）：当时安装并验证了普通账号 `benchshop-ops` 和本机别名 `benchshop-ecs`，启用了严格主机密钥校验。现行 Codex 身份和权限以本文件顶部的 [ECS 运维账号交接](../../project-execution-rules.md#ecs-运维账号交接2026-12-10) 为准。NAS 备份和监控使用各自受限入口。
- 2026-09-11 的 Git 授权是历史记录；本轮按 2026-09-12 最新指示仅作本地提交。提交前索引为空，使用明确文件清单暂存源码、测试与文档，不纳入未跟踪源资料，不推送远端。

### NAS 当前候选部署与数据定位（2026-11-01）

- 用户已单独授权当前冻结候选上线 NAS 8080；此为调试环境授权，不外推到 ECS。Compose 项目仍 benchshop-nas-debug，显式配置 /vol1/1000/Docker/benchshop-debug/compose.yaml，API/Web 分别为 1d6565b5…/d144ab52… 内容 ID。
- 当前运行数据位于 /vol1/1000/Docker/benchshop-debug/releases/candidate-0034-20261101/data，来源最新已核验 ECS 快照 20261101T104738709809Z（源归档另固定在发布目录 source-ecs-backup.tar.gz），已迁移到 0034 并隔离真实会话/账号/旧分享；测试产生的合成记录仅留在 NAS 副本。
- 原 /vol1/1000/Docker/benchshop-debug/data 及旧镜像保留，但不再由当前 API 挂载。旧数据/配置备份在 debug-backups/before-candidate-0034-20261101；恢复前明确目标，停 NAS 写入并保留新调试现场，仅恢复 NAS 旧 Compose 指向原数据，不执行 ECS 回灌或数据库降级。
- NAS API 运行 UID/GID 1000:1001、无 capabilities、NNP、仅连接实际 Internal=true 网络，适配 NAS 自有副本；不得把这个 UID 配置直接套到 ECS root:root 700/600 卷。
- NAS Web 挂载只读 nginx-debug.conf/debug-environment.js，保留候选缓存/MIME/404，注入调试标识和 noindex；因此 NAS HTML 有明确注入差异，不宣称其传输字节等同正式镜像原 HTML。API 端口不公开，8080/Lucky 原映射保留。

## 11 月 10 日 NAS 版本记录

2026-11-10 本轮用户端更新：NAS 8080 Web `a78cf49cdc3f…`，API `93c68600b052…`；回退依据为 `debug-backups/before-round-closeout-20261110/compose.yaml` 与旧 Web 镜像 `edfae8c1…`。同目录保留 SQLite 在线快照（quick_check=ok）及其他文件归档，二者分时采集，不作为停写一致性备份；回退前保护调试现场，不得回灌 ECS。

2026-11-10 主页样式更新：NAS 8080 Web `edfae8c1922c…`、API `93c68600b052…`；回退依据为 `debug-backups/before-public-ui-20261110/compose.yaml` 及旧 Web 镜像 `8524aa16…`，同目录保留切换前 SQLite 在线快照（quick_check=ok）及其他文件归档；回退前保护调试现场，不得回灌 ECS。

2026-11-10 后台 UI/无障碍更新：NAS 8080 Web `8524aa16a8a4…`、API `93c68600b052…`；回退依据为 `debug-backups/before-admin-a11y-20261110/compose.yaml` 和旧 Web 镜像 `f572e01e…`，同目录保留切换前 SQLite 在线快照（quick_check=ok）及其他文件归档；回退前保护调试现场，不得回灌 ECS。

2026-11-10 页眉页脚更新：NAS 8080 Web `f572e01ea0e3…`、API `93c68600b052…`；回退依据为 `debug-backups/before-header-20261110/compose.yaml` 和旧 Web 镜像 `ceb7716b260e…`，同目录包含切换前 SQLite 在线备份 `boten.db`（quick_check=ok）及其他数据文件归档 `data-files.tar.gz`。回退前保护调试现场，数据副本不回灌 ECS。

2026-11-10 导航故障修复：NAS 8080 Web 更新至 `ceb7716b260e…`，API 与数据卷不变；上一版 Web `6a6d4548ecc3…` 和切换前 Compose `debug-backups/before-navfix-20261110/compose.yaml` 保留，回退先保护调试现场，不回灌 ECS。

2026-11-10 页面反馈更新：NAS 8080 Web 已切换至 `6a6d4548ecc3…`，API 保持 `93c68600b052…`、数据卷不变；切换前调试数据和原 Compose 在 `debug-backups/before-feedback-20261110`，原 Web v8 镜像 `ac9b384a2445…` 保留。需要回退时先保护切换后的调试数据，再使用该 Compose 恢复 Web；不得回灌 ECS。

2026-11-10 NAS 调试站更新：当前 `benchshop-nas-debug` 数据卷为 `/vol1/1000/Docker/benchshop-debug/releases/kit-20261109/data`，基于已验证 ECS 备份副本并迁移至 0035（20261109_0036 `saved_configs.document_code` 已应用）；原会话已清除、原账号停用、原分享关闭，仅沿用已有三个合成调试身份。当前镜像为 API v8 `93c68600b0…`、Web v8 `ac9b384a24…`（v7 Web `a21999696f61…`、v5 API `5b42791868fe…` 等旧镜像保留可回退）。切换前数据归档及旧 Compose 位于 `debug-backups/before-kit-20261109`、`before-kit-v3/v4/v5-20261109`、`before-ui-v6/v7-20261109` 及 `before-ui-v8-20261110` 对应目录，原镜像和数据卷保留；不得将 NAS 副本回灌 ECS。下文 11 月 1 日数据卷路径仅为历史记录。
