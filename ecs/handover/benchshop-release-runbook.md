# BenchShop 受控发布 / 回退运行手册

> 适用范围：`benchshop-production`
> 状态：入口与离线导入工具已准备；**本轮未导入镜像、未部署、未停写、未修改正式数据**。
> 前置：Codex 已获 BenchShop root；正式切换仍需用户当次明确授权。

## 1. 结论摘要

| 项目 | 结果 |
|---|---|
| 发布入口 | 已使用 root-owned `releases/compose.ecs.yml`，非旧 override；哈希与 Codex 候选一致 |
| 迁移入口 | 候选 API 自带 `/app/deploy/api-entrypoint.sh`，启动即执行 `backend.database_upgrade` |
| 镜像交付 | `benchshop-image-import` 已导入 API/Web：校验归档 SHA256 → `docker load` → 核对来源/运行态 ID → 写 root 回执；未启动生产容器 |
| 镜像等价 | 运行态 ID 与 NAS ID 不同是 Docker 29 containerd 索引摘要 vs config digest 的差异；已用 config digest + 19/12 层 `diff_ids` 双向证明等价 |
| 5 个 root 文件 | 已按批准定向归一为 `1000:1000 600`；内容哈希不变；4 个 webp 与 fa85 元数据属于同一 option 图，非孤儿 |
| 隔离验证 | 隔离副本 + 候选 API 演练通过：0033→0036、readiness 200、UID 1000/cap_drop 生效、媒体 200 |
| 维护/回退 | 2026-11-12 已完成停写、最终备份与切换；计划 `20261112T071538Z` 执行成功 |

## 2. 发布入口（已验证）

发布使用 root-owned：

```text
/opt/benchshop-production/releases/compose.ecs.yml
```

- 与候选 `D:\Project\benchshop\compose.ecs.yml` 的 SHA256 均为
  `bbb9a14a9b41d5237fb5007ab88d56ba69f20ddc9404202203cab2f3836f09de`。
- `benchshop-release` 通过 `--project-directory /opt/benchshop-production -p benchshop-production -f compose.ecs.yml` 运行。
- 环境注入：`BENCHSHOP_API_IMAGE`、`BENCHSHOP_WEB_IMAGE`、`BOTEN_DATA_DIR=/opt/benchshop-production/data`。
- **不叠加** `/opt/benchshop-production/docker-compose.override.yml`：旧 override 会把 API entrypoint 改为 `--lifespan off`，绕过 `python -m backend.database_upgrade`。
- API 入口源码哈希：`5964987b5d821c56e74cec70a07d9f2e95533462a81e996a7d2bb38f3dbf11c8`（`deploy/api-entrypoint.sh`）。
- 入口顺序：准备 DB/上传目录 → `python -m backend.database_upgrade` → Uvicorn `0.0.0.0:8001`。

已只读确认的候选容器配置：

| 服务 | user | cap_drop | no-new-privileges | mem | cpus | pids | entrypoint |
|---|---|---|---|---|---|---|---|
| api | `1000:1000` | `ALL` | true | 1536m | 2.0 | 256 | `/app/deploy/api-entrypoint.sh` |
| web | 未设置 | 未设置 | 未设置 | 256m | 1.0 | 128 | 默认（nginx 监听 80） |

当前已验证计划：`20261112T071538Z`；旧计划 `20261112T071128Z` 仅引用 NAS ID、无等价证明，**不得用于部署**。

**残余风险**：web 未做非 root / 去 capabilities / no-new-privileges，与 api 基线不一致。不得由权限管理方直接改候选；如需整改由 Codex 修改候选镜像或 compose 后重新评审（nginx 监听 80 需保留绑定权限或改为 8080）。

## 3. 镜像交付（离线导入，已实现待安装）

NAS 候选镜像：

| 服务 | NAS tag | NAS image ID | 大小 | RepoDigest |
|---|---|---|---|---|
| API | `benchshop-candidate:api-closeout-20261112-v5` | `sha256:43afa06f1d95be4bccd1b96811f929c919dce6285f899522882229721934008c` | 291,110,067 | 无 |
| Web | `benchshop-candidate:web-closeout-20261111-v3` | `sha256:b27536a72a3fa2a8600f5e58f205e3910ce79053fc434c440825d70d570dbe39` | 311,375,326 | 无 |

这些是本地镜像 ID，不是 ACR digest，不能直接写进 `repo@sha256` manifest。

NAS 隔离演练报告（已通过）：

```text
/vol1/1000/Docker/benchshop-ecs-backup/full-site-reports/full-site-c5cfb053ab4545d89344b8fbc6ce1631/report.json
```

- `status=passed`、revision `20261109_0036`
- `https_ca_verified=true`、`web_api_proxy=true`、`static_variants_verified=440`
- `original_business_projection_preserved=true`
- `copied_sessions_removed=true`、`copied_accounts_disabled=true`
- 报价/PDF/客户视图等检查通过

### 3.1 NAS 导出与校验

```bash
# NAS，在镜像所在 Docker 环境执行
docker image inspect --format '{{.Id}} {{.Size}}' benchshop-candidate:api-closeout-20261112-v5
docker image inspect --format '{{.Id}} {{.Size}}' benchshop-candidate:web-closeout-20261111-v3
docker save benchshop-candidate:api-closeout-20261112-v5 | gzip > api-0036.tar.gz
docker save benchshop-candidate:web-closeout-20261111-v3 | gzip > web-0036.tar.gz
sha256sum api-0036.tar.gz web-0036.tar.gz
```

导出后 image ID 必须仍为 `43afa06f…` / `b27536a7…`。

### 3.2 传输到 ECS

目标目录（项目账号可写，勿放生产 data）：

```text
/opt/benchshop-production/candidates/imports/
```

传输方式二选一：

- Codex 从 NAS 拉取后 `scp` 到 ECS（NAS 当前为 forced-command 账号，需用户临时授权普通传输，或由用户本人从 NAS 拷贝）。
- 用户本机中转：NAS → 本机 → ECS。

传输前后都必须核对同一个 SHA256；不允许跳过校验。

### 3.3 ECS 受控导入

安装后由项目账号执行（或 root 直接执行）：

```bash
sudo -n /usr/local/bin/benchshop-image-import imports/api-0036.tar.gz \
  --service api \
  --tag benchshop-candidate:api-closeout-20261112-v5 \
  --image-id sha256:43afa06f1d95be4bccd1b96811f929c919dce6285f899522882229721934008c \
  --sha256 <api 压缩包 SHA256> --confirm

sudo -n /usr/local/bin/benchshop-image-import imports/web-0036.tar.gz \
  --service web \
  --tag benchshop-candidate:web-closeout-20261111-v3 \
  --image-id sha256:b27536a72a3fa2a8600f5e58f205e3910ce79053fc434c440825d70d570dbe39 \
  --sha256 <web 压缩包 SHA256> --confirm
```

脚本行为：

1. 归档必须位于 `candidates/` 下、普通文件、非符号链接、≤2GiB、`.tar/.tar.gz/.tgz`；
2. 校验归档 SHA256；
3. tag 已存在且指向其他镜像 → 拒绝；本地已有该 image ID → 只打 tag，不重复 load；
4. `docker load` 后校验 tag 解析出的 image ID；若本机为 Docker 29、ID 与来源 config digest 不同，则用归档内 config blob 的 SHA256 证明同源，并在回执同时记录 `source_image_id` 与运行态 `image_id`；
5. 写 root-owned 回执 `releases/imports/<UTC>-<service>.json`（600），记录归档名/SHA256/tag/image ID/操作人；
6. **不启动、不替换任何容器，不删除归档**。

### 3.4 release manifest（离线形式）

`candidates/release-0036.json`：

```json
{
  "source": "offline",
  "api_image": "benchshop-candidate:api-closeout-20261112-v5",
  "api_image_id": "sha256:dcf84f2d...",
  "api_source_image_id": "sha256:43afa06f...",
  "web_image": "benchshop-candidate:web-closeout-20261111-v3",
  "web_image_id": "sha256:26a0644b...",
  "web_source_image_id": "sha256:b27536a7...",
  "verification_file": "20261112-image-equivalence.json",
  "verification_sha256": "4b6fbad5...",
  "notes": "0036 offline import; runtime IDs verified equivalent to NAS source IDs"
}
```

`benchshop-release` 已支持两种 manifest：

- 省略 `source` 或 `source=registry`：`repo@sha256:<64hex>`，直接使用 ACR digest；
- `source=offline`：`repo:tag` + 运行态 `image_id` + 来源 `source_image_id`；plan 会要求存在匹配的导入回执，并校验 `verification_file` 哈希；apply/rollback 前若 tag 漂移则拒绝。

### 3.5 运行态 ID 与来源 ID 的等价证明

ECS 为 Docker 29.8.2 + containerd image store，`docker image inspect .Id` 返回 OCI 索引摘要；NAS 为 Docker 28，返回 config digest。

| 服务 | NAS 来源 ID（config digest） | ECS 运行态 ID（索引摘要） | 层数 | 层 diff_ids |
|---|---|---|---|---|
| API | `sha256:43afa06f…` | `sha256:dcf84f2d…` | 19 | 完全一致 |
| Web | `sha256:b27536a7…` | `sha256:26a0644b…` | 12 | 完全一致 |

证明方法：

1. 归档 SHA256 与 NAS 导出值一致；
2. 在 ECS 对运行态镜像 `docker save` 后读取 config blob，SHA256 分别等于 `43afa06f…` / `b27536a7…`；
3. NAS 与 ECS 的 `RootFS.Layers`（diff_ids）逐项、顺序完全一致；
4. `Entrypoint/Cmd/User/Env/WorkingDir/ExposedPorts/Labels/Created/Arch/Os` 全部一致；
5. `Size` 不同是 containerd 展开大小口径差异，不影响内容。

审计记录（root 600）：

```text
/opt/benchshop-production/releases/verification/20261112-image-equivalence.json
sha256 4b6fbad52ae36a2b13b08ef85af8e6179022b1a80a38177a723b9080241e0e23
```

导入回执（root 600）：

```text
/opt/benchshop-production/releases/imports/20261112T071100Z-api.json
/opt/benchshop-production/releases/imports/20261112T071120Z-web.json
```

已验证计划：`20261112T071538Z`（旧计划 `20261112T071128Z` 已被取代，不得使用）。

## 4. 5 个 root:root 600 文件：用途与结论

位置：`/opt/benchshop-production/data/uploads/catalog/.variants/`

运行账号已确认：`benchshop-ops` = `uid=1000(benchshop-ops) gid=1000(benchshop-ops)`，与候选容器 `user: "1000:1000"` 一致。数据目录 `data` 为 `1000:1000 700`，DB `600`，其余 646 个变体为 `1000:1000 600`，均可读写。

| 文件 | 大小 | 用途 | 修正前影响 |
|---|---|---|---|
| `fa853f7d8f634c40ace293c57d668456.png.json` | 748 B | option 图 `fa85…png` 的 WebP 变体元数据；JSON 内 `sha256=b8bbfcf5…` 正是 4 个 webp 的 digest | 不可读 → `variant_path()` 返回 None → 退回 482,682 B 原图 |
| `b8bbfcf5…-v2-160.webp` | 3,184 B | 同一 option 图的 160px 变体 | 元数据不可读时不会被服务 |
| `b8bbfcf5…-v2-480.webp` | 12,172 B | 480px 变体 | 同上 |
| `b8bbfcf5…-v2-960.webp` | 31,578 B | 960px 变体 | 同上 |
| `b8bbfcf5…-v2-1600.webp` | 63,496 B | 1600px 变体 | 同上 |

更正：4 个 webp 不是孤儿，均被 `fa85…png.json` 引用，属于同一张 option 图的完整变体集。DB 的 `options.image_path` 引用文件名 `fa853f…png`，不会出现 b8bb 字样。

**已执行（2026-11-12 15:07:07，用户已批准）**

- 对象：上述 5 个文件，非递归。
- 变更：`root:root 0600` → `benchshop-ops:benchshop-ops 0600`（uid/gid 1000）。
- 内容：未修改；前后 SHA256 完全一致（diff 为空）。
- 执行人：权限管理会话，经 `ssh benchshop-root`；root SSH 公钥登录记录在 `journalctl -u ssh`。
- 授权依据：用户当日明确批准“5 个文件定向 chown”事项。
- 记录：
  - `/opt/benchshop-production/releases/permissions/20261112-root-variants-before.txt`
  - `/opt/benchshop-production/releases/permissions/20261112-root-variants-after.txt`
  - `/opt/benchshop-production/releases/permissions/20261112-root-variants-authorization.txt`

执行后状态：5 个文件均 `1000:1000 600`，`runuser -u benchshop-ops -- test -r` 通过；uploads 下仅剩原图 `fa853f…png` 为 `root:root 644`（可读，无需调整）。

回退命令（需另行批准）：

```bash
chown root:root <5 个文件>
chmod 0600 <5 个文件>
```

## 5. 维护窗口流程

### 5.1 窗口前（只读）

1. `sudo -n benchshop-release plan release-0036.json` → 记录 plan ID。
2. `sudo -n benchshop-release verify <plan-id>` → `source_evidence=true`、`compose_match=true`、`previous_match=true`；离线计划缺少来源/校验证据时 apply/rollback 会拒绝（exit 10）。
3. `sudo -n benchshop-ctl preflight` → images/db/volumes/resources/disk/config/health 全通过。
4. `sudo -n benchshop-ctl backup-latest` → 记录最新备份 id 与 `snapshot_at`。
5. `sudo -n benchshop-ctl disk` → 可用空间 ≥20GB（当前 66GB）。
6. 确认两个应用镜像已导入且 image ID 与 manifest 一致。
7. 确认 5 个文件已按批准方案修正（如批准）。

### 5.2 窗口内（按序执行）

1. 公告进入维护；`sudo -n benchshop-release maintenance-stop --confirm`（停 api/web，TLS 不动，外部为 502）。
2. `sudo -n benchshop-ctl status` 确认两个容器 stopped。
3. 最终备份依赖 API 容器内执行快照（`docker exec`），因此：
   - 仅临时启动 API：`docker start benchshop-production-api-1`；**web 保持停止**，TLS 仍指向已停 web，外部保持 502；
   - 触发 NAS `nas-backup force-backup`（100MB 链路约 15 分钟，不能用 9 分钟级超时）；
   - 备份成功后 `docker stop benchshop-production-api-1`，确认 api/web 均 stopped，再进入 apply。
4. `sudo -n benchshop-ctl backup-latest`：确认 `snapshot_at` 晚于停写时间、`sha256_verified=true`；必要时 `backup-verify <id>`。
5. 记录最终备份 id 作为回退依据；定时备份不能替代本次最终备份。
6. `sudo -n benchshop-release verify <plan-id>` 复核状态未漂移；`apply` 在 api/web 均 stopped 时会跳过健康检查，只做镜像/DB/卷/资源/磁盘/配置检查。
7. `sudo -n benchshop-release apply <plan-id> --confirm`。
   `database_upgrade` 会在迁移前把当前库备份到容器内 `/data/migration-backups/boten-<UTC>.db`（`keep=0` 不清理），与 NAS 最终备份互为冗余。
8. 观察：`status`、`health`、`logs api 100`、`db-info`（revision 应为 `20261109_0036`）。
9. 冒烟：`/api/v1/ready`、首页/商品/报价/PDF、option 图 `?width=160/480/960/1600`、后台登录。
10. 记录结果；成功则 `releases/<plan-id>/result.json` 为 `success`。

维护窗口：**2 小时**（用户 2026-11-12 确认）。

- 停写确认：5 分钟
- 最终备份 + 校验 + 回执：20–30 分钟
- 镜像/计划/等价记录复核：10 分钟
- apply + 0033→0036 迁移 + 健康：15 分钟
- 冒烟（页面/报价/PDF/媒体/后台）：20 分钟
- 失败回退/缓冲：40–50 分钟

职责：执行人 Codex（root）；停写与备份结果共同确认：权限管理方 + Codex；回退决策人：用户；切换授权：用户当次明确批准。

## 6. 失败中止与回退矩阵

| 阶段/现象 | 处理 | 数据库 |
|---|---|---|
| 窗口前检查失败 | 取消窗口，不执行 apply | 不变 |
| 停写后、最终备份失败/回执异常 | `maintenance-start --confirm`，恢复服务，取消窗口 | 不变 |
| apply 在容器启动前失败（compose/config） | `maintenance-start --confirm`；确认容器仍为旧镜像 | 不变（迁移未运行） |
| 候选 API 启动失败（迁移报错/崩溃） | 不自动回退；保留日志 → `maintenance-start`（旧容器若已被替换则不可用）→ 走“镜像回退”或“DB 恢复” | 可能已迁移到 0036 |
| apply 成功但健康失败 | 先 `rollback <plan> --confirm` 做镜像回退；若旧 API 不能运行在 0036 上，则走 DB 恢复 | 先 0036，必要时恢复 0033 |
| 镜像回退被拒绝（tag/ID 漂移） | 停止操作，人工核对 image ID，禁止强行改 tag | 不变 |
| 需要恢复数据库 | 停 api/web → 保留现库为 `boten.db.failed-<ts>` → 从 NAS 最终备份或 `/data/migration-backups/` 迁移前快照恢复 → 校验 revision/计数/外键 → 用备份 DB 替换 → `rollback` 启动旧镜像 → 健康检查 | 回到 0033，窗口内写入丢失 |

原则：

- 0034–0036 为增量迁移（两张新表 + `saved_configs.document_code`），旧 API 通常可在 0036 上运行；仍以健康检查和冒烟为准，失败再恢复备份。
- `rollback` 只回镜像，不降级数据库。
- 迁移后已有写入时，恢复旧版本必须恢复最终备份，不得原地降级。
- DB 恢复单独授权，不做自动动作。
- 任何“移动/覆盖数据库”的操作前先保留原文件，不删除。

## 7. 隔离验证与本次窗口执行结果

### 7.1 本次窗口（2026-11-12）

- `15:22:51` `maintenance-stop`：api/web 停止，TLS 未动。
- `15:24:00` 首次导出完成，但在 api/web 全停时 NAS 触发 `docker exec` 失败（`remote_export_failed`）；该导出未形成最终备份。
- `15:23:48` 临时启动 API（web 保持停止，外部仍 502）以执行官方快照路径。
- `15:26:54` web 被外部 `restart`；同期存在 Codex 专用密钥会话，wrapper 无 `restart` 日志；已再次停止 web。
- `15:33:19` 最终快照 `20261112T073319323794Z`（101,425,193 B，SHA `ffad8505…`），`15:50:01` NAS 校验/回执完成：revision `20261012_0033`、`quick_check=ok`、外键 0、`verified=true`、`acknowledged=true`。
- `15:50` 停止 API，确认 api/web 均 stopped；`verify` 通过（source_evidence/compose/previous 均 true）。
- `15:51:16` `apply 20261112T071538Z --confirm` 成功：API `dcf84f2d…`、Web `26a0644b…`；API `user=1000:1000`、`cap_drop=ALL`、`no-new-privileges`、healthy。
- 迁移：`0033 → 0034 → 0035 → 0036`；`db-info` revision `20261109_0036`、integrity ok、外键 0；迁移前备份 `data/migration-backups/boten-20261112-075101-232208.db`。
- 冒烟：`/` 200、`/admin/` 200、`/api/v1/ready` 200；原图 482,682 B；`?width=160/480/960/1600` 均 200 `image/webp`，大小与文件一致。
- 5 个文件保持 `1000:1000 600`；`.variants` 651 个文件全部 `1000:1000 600`。
- 已知差异：Web 仍为 root、无 cap_drop/no-new-privileges；TLS 容器无资源/日志限制。

### 7.2 切换前隔离演练

- 最新备份 `20261111T120503182009Z` 经 `restore-copy` 生成隔离副本：
  `/opt/benchshop-restore-tests/20261111T120503182009Z`（1000:1000 700）。
- 副本初始 `quick_check=ok`、外键 0、revision `20261012_0033`、`options` 媒体引用 107 条。
- 容器级演练（`benchshop-drill-api-20261112`，候选 API）：
  - `user=1000:1000`、`cap_drop=[ALL]`、`no-new-privileges:true`、`--network none`、仅挂载隔离副本；
  - 启动即执行迁移 `0033 → 0034 → 0035 → 0036`；
  - `/api/v1/ready` 返回 200 `{"status":"ready"}`；
  - 媒体变体请求返回 200 `image/webp`（2,912 B）；
  - 副本 DB：revision `20261109_0036`、`quick_check=ok`、外键 0；
  - 自动生成 `/data/migration-backups/boten-20261112-071147-734982.db`；
  - `docker run` 未带 compose healthcheck，故 `Health=none`；以 readiness 作为健康依据；
  - 演练后已 `docker stop`，exit 0；容器保留，清理需另行批准。
- 镜像等价记录：`releases/verification/20261112-image-equivalence.json`（见 §3.5）。
- 计划：旧 `20261112T071128Z` 已被取代；**已验证计划 `20261112T071538Z`**（`compose_match=True`、`previous_match=True`、candidate_match=False，符合当前仍运行旧镜像）。
- 生产数据、生产容器、生产 DB 均未被修改；未执行 apply/maintenance-stop。

## 8. 交付给 Codex 的安装与使用命令

脚本来源（本工作区）：

```text
.aliyun-ai-ops-spec/ai-suite/scripts/benchshop-release
.aliyun-ai-ops-spec/ai-suite/scripts/benchshop-image-import
```

期望 SHA256：

```text
19fe6209eea1ef46e1c838a8caf4de948fd56952cd281c8ef3bbfd34604726a9  benchshop-release（0038 修订版；旧版备份见 releases/importer-backups/benchshop-release.20261117T093403Z）
1a24a1ae20b1e20a7997d7217268affa9768665844c0104e0a04d1364006ed24  benchshop-image-import
```

当前 ECS 状态：两个 wrapper 已安装（上述哈希），sudoers drop-in 已生效；API/Web 镜像已导入并生成回执；等价校验记录已安装；计划 `20261112T071538Z` 已于 2026-11-12 15:51 成功 apply，API healthy、readiness OK、DB revision `20261109_0036`。

安装（Codex root；先校验哈希再安装，禁止从 candidates 直接执行）：

```bash
install -o root -g root -m 0755 <已验证路径>/benchshop-release /usr/local/bin/benchshop-release
install -o root -g root -m 0755 <已验证路径>/benchshop-image-import /usr/local/bin/benchshop-image-import
printf 'benchshop-ops ALL=(root) NOPASSWD: /usr/local/bin/benchshop-image-import\n' \
  > /etc/sudoers.d/benchshop-ops-import
chmod 440 /etc/sudoers.d/benchshop-ops-import
visudo -c
```

安装后自检（只读）：

```bash
sudo -n /usr/local/bin/benchshop-release help
sudo -n /usr/local/bin/benchshop-release list
sudo -n /usr/local/bin/benchshop-image-import --help
```

发布命令：

```bash
sudo -n benchshop-release plan release-0036.json
sudo -n benchshop-release verify <plan-id>
sudo -n benchshop-release show <plan-id>
sudo -n benchshop-release apply <plan-id> --confirm
sudo -n benchshop-release rollback <plan-id> --confirm
sudo -n benchshop-release maintenance-stop --confirm
sudo -n benchshop-release maintenance-start --confirm
```

## 9. 未完成 / 阻塞

1. Web 容器安全基线缺口（root、无 cap_drop/no-new-privileges）待整改。
2. TLS 容器仍无 CPU/内存/pids/日志限制。
3. NAS 定时脚本仍为 root；最终备份身份切换未完成。
4. 首次失败产生的 `.partial`（NAS 0 B/54 MB、ECS 0 B）待批准清理；旧计划 `20261112T071128Z` 标记保留。
5. 文档尚未同步到 `/opt/ai-suite/spec`（可选）。
6. 后续变更仍按 `plan → verify → apply --confirm` 流程；回滚/DB 恢复仍需当次授权。