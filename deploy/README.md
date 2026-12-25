# BenchShop 部署与恢复说明

ECS 是正式业务环境，NAS 8080 是可写的调试副本。NAS 每日汇总运维问题，每 48 小时按原任务接收业务备份。调试库与备份归档分别保存。正式版本、回退凭证和用户验收以[更新日志](../docs/CHANGELOG.md)为准。

### 0040 构建依赖准备（Linux amd64）

从可信归档 `benchshop-0040-app-20261208-source.tar.gz` 恢复外部依赖。先核对整包 SHA-256 为 `82db8b9ea87d7017ebf27df811933c37ce09fcea0f614aa254e0d8033004d220`，不符则停止。在空的暂存目录执行以下命令，再将输出按相对路径放入候选构建上下文，避免覆盖开发源码。

```sh
tar --wildcards -xzf "$ARCHIVE" 'wheels/*.whl'
```

`ARCHIVE` 为已核验归档的绝对路径，命令使用 GNU tar。确认 32 个 wheel 与归档逐字节一致。旧归档里的 OpenSSL 包仅供还原历史版本。

ISS-2026-184 的 r1 镜像以各自原镜像的完整 ID 为父层。NAS 私有目录 `/vol1/1000/Docker/benchshop-ecs-backup/preflight-0040-app-20261224-r1/` 中的 `frozen.sha256` 和四个构建 tar 固定了 Dockerfile、父层、包 URL 和 SHA-256。复建前核对交接证据和原镜像 ID，使用无网络构建及新标签，禁止覆盖旧标签。部署时只使用对应已验收的镜像归档。

后续从源码构建时，从 Alpine 3.24 main/x86_64 获取 Web Dockerfile 指定的 6 个包，或从已验证的 Web r1 构建 tar 中仅提取 `*.apk` 至空的 `security/apks/`。核对签名及每包摘要。API 按自身清单下载并核验。Git 不包含外部依赖。更新时同步核对 `tests/test_deployment_dependency_constraints.py`。从源码全量重建须独立复扫和联演，不沿用 r1 增量镜像的验证结果。

| 目的 | 从这里开始 |
| --- | --- |
| 本机隔离启动和数据库初始化 | [API 快速启动](../services/api/backend/README.md#快速启动) |
| 更新 NAS 8080 | [NAS 发布顺序](../docs/project-execution-rules.md#5-每次-nas-发布的顺序现行)。沿用现有镜像和端口，核对实际差异、回退组合及合成验收。 |
| ECS 发布、恢复中断的交接 | [六阶段回执](#下次受控发布如何使用阶段回执)和[正式数据与回退规则](../docs/project-execution-rules.md#5-失败处置)。ECS 采用独立 TLS，页面回源 Web 8080，API 回源 8001。 |
| 查找旧 NAS 部署、首次安装及 Git 更新命令 | [历史 NAS 部署流程](../docs/archive/2026-09/nas-deployment-procedures.md) |

## 部署前准备

### 可复用的本机发布预检与打包

在本机项目根目录执行（不访问或修改 NAS/ECS）：

```powershell
.\services\api\backend\.venv312\Scripts\python.exe -m deploy.release_bundle --check --database backend/boten.db --uploads uploads/catalog
```

预检没有阻断项、相关代码与图片经用户授权提交，且暂停源端编辑后，使用一个不存在的私有输出目录生成发布包：

```powershell
.\services\api\backend\.venv312\Scripts\python.exe -m deploy.release_bundle --database backend/boten.db --uploads uploads/catalog --output tmp/release-NEW-ID
```

输出 `release.tar.gz`、`manifest.json` 和数据库快照。归档内 `code/` 为代码与静态资源，`data/boten.db` 为在线备份，`data/uploads/catalog/` 为上传目录；数据库和上传图片不得复制到 Web 静态根目录。包含账号等私有信息，发布包不能进入 Git、公共共享链接或公开站点。

工作区未清理、引用图片未跟踪/缺失、LFS 指针、非法路径、数据库损坏、源文件在归档中变化都会阻断。输出目录已存在时拒绝覆盖。失败输出保留供检查，重试使用新目录，不把失败包用于发布。

该打包入口用于已授权的数据归档或隔离恢复。应用发布使用冻结镜像、受控模板和六阶段回执。开发库或 NAS 调试副本不能随应用更新覆盖正式业务库。

## 数据备份、检查与恢复

以下原生命令用于已确认的本机隔离 Compose 项目。ECS 使用专用受控入口；NAS 8080 的调试数据和定时备份任务分别管理。

```sh
# 查看实时日志
docker compose logs -f api
docker compose logs -f web

# 检查 SQLite 完整性
docker compose exec api python -m backend.database_maintenance check

# 创建并只保留最近 30 份备份
docker compose exec api python -m backend.database_maintenance backup --output-dir /data/backups --keep 30

# 清理超过 90 天的分享码
docker compose exec api python -m backend.cleanup
```

ECS 业务的 NAS 定时备份沿用 48 小时周期，分别核验两端回执并从隔离副本验证恢复。SQLite 在线备份与包含上传文件的业务一致性快照分别记录。

恢复数据库时，先停止服务，再按程序的确认式恢复命令执行：

```sh
docker compose down
docker compose run --rm --entrypoint python api -m backend.database_maintenance restore /data/backups/<备份文件名> --confirm RESTORE --safety-dir /data/backups/pre-restore
docker compose up -d
```

恢复前，维护脚本会额外保存当前数据库；恢复后使用 `database_maintenance check` 验证。

全新部署请先创建配置中指定的数据目录并授予 API 运行账号写入权限。确认用于首次初始化后，可显式执行 `docker compose run --rm --entrypoint python api -m backend.database_upgrade --initialize`。日常启动要求目标目录已有可验证的 BenchShop 数据库。

## NAS 加密备份恢复

2026-11-09 用户选择将 ECS 备份认证加密后放入指定的 NAS 外置盘；实现及自动任务是否切换，以 `docs/CHANGELOG.md` 最新记录为准。归档使用 `BENCHSHOP-AES256GCM-1` 格式，依赖 Python `cryptography`；恢复密钥是 32 字节二进制文件，NAS 私有目录和维护电脑私有 `.ssh` 各保存一份。不要将密钥、明文备份或客户数据放入 Git、聊天、外置目标盘或公开共享。

在可信 Linux 环境中，先建立仅当前用户可访问的私有恢复目录，并从受控位置取回密钥和 `encrypted_archive.py`；以下命令中的路径必须按实际情况替换：

```sh
umask 077
mkdir -m 700 /private/path/benchshop-recovery
python3 encrypted_archive.py decrypt '/path/to/backup.tar.gz.aesgcm' \
  /private/path/benchshop-recovery/backup.tar.gz --key-file /private/path/backup-recovery.key
```

解密时会校验认证标签；密钥错误、文件受损或目标已存在时命令失败，不能将残缺输出当作备份。之后使用项目现有恢复校验工具在隔离目录检查清单、数据库完整性和上传引用；先进行不联网的模拟，不得把恢复副本直接覆盖 ECS。恢复密钥丢失将无法解密，独立密钥副本应随设备更换迁移并定期验证。

## 一次性交接包、阶段回执与发布前预检

本机实现对应 REQ-2026-002。源码为 `deploy/ops/release_handover.py`，现有受控入口的增量补丁为 `deploy/ops/benchshop-release-handover.patch`。它们仅核验和登记发布证据，服务切换继续调用现有发布入口，TLS 操作由权限管理方执行。

### 一次性交接

以 `deploy/ops/release-handover.example.json` 填写当次完整清单。模板含占位值，填写完成并验证后才能打包。使用实际计划编号、新旧运行态镜像 ID、迁移版本、主机名、维护标记、带时区的窗口和证书有效期。所有时间均需明确时区，微信字段固定为 false。

清单同时登记 15 份受保护文件的绝对路径、SHA-256、root 属主和模式，涵盖正式计划、两张镜像导入回执、镜像来源等价证明、Compose、两个 Web 配置、维护/私有验收/正式回源/回退 TLS 配置、旧 Compose、旧发布入口、当前发布入口和续期回执。实际名称以模板为准。候选文件调整后重新生成交接包及其摘要。

```powershell
python deploy/ops/release_handover.py pack manifest.json output/next-release-handover
python deploy/ops/release_handover.py status output/next-release-handover --sha256 VERIFIED_BUNDLE_SHA256
```

交接目录包含规范化的 `handover.json` 和空 `ledger.json`。pack 输出的 SHA-256 为规范化交接文件的实际字节摘要。把该摘要经可信交接渠道交给权限管理方；其在受保护的 `anchor.json` 中登记 `{"bundle_sha256":"..."}`。摘要用于绑定内容，正式可信性来自 root 控制的目录和入口权限。

### 复用现有入口

补丁安装后，以下子命令通过现有 `benchshop-release` 调用。check 一次报告当前阶段全部失败项，非零退出表示未通过。record 要求显式确认，只在校验成功后写回执。status 输出已完成阶段和下一步。

```sh
sudo -n /usr/local/bin/benchshop-release handover check PLAN_ID preflight
sudo -n /usr/local/bin/benchshop-release handover record PLAN_ID preflight --confirm
sudo -n /usr/local/bin/benchshop-release handover status PLAN_ID
```

此子命令固定读取 `/opt/benchshop-handover/PLAN_ID/`。自动采集复用 `benchshop-release verify`、`benchshop-ctl db-info/ps` 和 `benchshop-readonly`，同时读取已登记文件的摘要与权限、访问公网及应用回环的只读接口。任何缺失证据均保留失败项；维护期间回环停止会导致部分采集失败，阶段校验只要求该阶段适用的观测。

阶段依次为 preflight、maintenance、backup、stack_ready、tls_ready、published。各阶段都检查计划、镜像、迁移版本、文件和 TLS 摘要。maintenance 要求两个旧容器停止及停写/排空凭证，backup 要求停写之后的 NAS/ECS 最终备份均校验并确认，stack_ready 要求回环应用就绪，tls_ready 要求维护期间的容器内私有 HTTPS 凭证，published 要求公网恢复、Web 回源 8080、API 回源 8001 和微信关闭。

每份回执包含计划及交接包摘要、前序摘要、实际执行账号、时间和证据。写入使用独占锁与原子替换，并保留既有只读访问模式。重复登记当前已完成阶段返回原回执；重新检查现场状态使用 check 或重新采集。更改窗口或候选应建立新的交接版本及计划，不能改写已有回执链。崩溃留下锁时，由权限管理方确认原进程结束并保留现场后处理锁。

### 权限管理方补充的证据

受保护的 `supplements/STAGE.json` 只接收停写、排空、停止时间、NAS/ECS 备份回执和私有 HTTPS 验收结果，禁止覆盖自动采集的配置、镜像及公网观测。

- maintenance 文件提供 `writers_paused=true`、`requests_drained=true` 和本次 `stopped_at`。
- backup 文件提供仍有效的停写/排空确认，以及 `nas_backup`、`ecs_backup`。前者取实际 NAS `*.verified.json`，后者取现有 `benchshop-ctl backup-verify ID` 输出。本次快照须晚于 maintenance 回执的停止时刻，临时旧 API 在最终核验前再次停止。
- tls_ready 文件提供 `private_https` 对象，字段为 `plan_id`、`bundle_sha256`、`observed_at`、`location="tls-container-loopback"`、`verified_certificate=true`、`homepage=200`、`api_ready=200`。由 TLS 执行方在 TLS 容器内完成证书校验及两路探测后登记。

现场观测和私有验收凭证有效期为五分钟，最后备份的快照时间另按停写边界检查。回执校验保留当时证据的有效性，status 可在窗口结束后查询历史。执行账号由操作系统取得，正式通过 sudo 入口登记时为 root，调用方另由现有 wrapper 审计记录；这些字段不提供应用/TLS 人员的独立密码学签名。

### 下次受控发布如何使用阶段回执

发布前由应用和 TLS 执行方共用同一计划编号、交接包摘要和窗口。应用执行方负责受控应用切换，TLS 执行方负责维护、私有验收、正式回源和授权范围内的全栈回退，NAS 备份执行方负责停写后的最终快照。权限管理方将需双方读取的脱敏结果放在受保护交接位置，双方以 `handover status PLAN_ID` 查询进度。

| 回执 | 登记前的动作与证据 | 回执通过后放行 |
| --- | --- | --- |
| `preflight` | 冻结新旧镜像、正式计划及配置，核对备份和回退材料、证书、维护响应和运行态采集所需的入口。窗口开始时重新核对现场版本、健康和授权时间。 | TLS 执行方启用维护，业务写入暂停并排空后方可停旧栈。 |
| `maintenance` | TLS 维护已加载，公网首页、后台与 API ready 均带当次标记返回 503。旧 API/Web 均已停止，记录实际停写时刻。 | NAS 执行本次最终备份。若现用导出依赖旧 API，按已审阅方案临时仅启动旧 API，保持公网维护、Web 停止且业务写入路径隔离。 |
| `backup` | 核验 NAS 和 ECS 同一份停写后快照及回执。临时旧 API 再次停止，检查实际容器状态。 | 应用执行方通过现有受控入口应用候选。 |
| `stack_ready` | 候选 API 健康且 Web 就绪，核对回环首页、ready、实际镜像与数据库修订，公网仍为维护，微信关闭。 | TLS 执行方加载本次私有验收配置，从 TLS 容器回环携带正式域名验证证书和两路响应。 |
| `tls_ready` | 私有 HTTPS 验收结果与同一计划、交接包摘要和当前配置绑定，公网仍为维护。 | TLS 执行方加载已冻结的正式回源。 |
| `published` | 从公网核对首页、后台、API ready 与微信开关，再检查 TLS 实际回源、加载记录及双侧摘要。 | 通知业务验收，检查下一次例行备份的实际数据库修订。 |

对 `status` 返回的下一阶段，先运行 `handover check`，再运行 `handover record ... --confirm`。两条命令都必须成功才执行表中下一动作。命令失败、中途断线或交接暂缓时，先读 `status` 并核实容器和 TLS 的现场状态，确认当前动作是否完成后再处理，避免重复停栈、重建或回退。`record` 对已登记阶段的重试会返回既有回执。准备阶段的证据在窗口开始时须按现场状态复核。

已有发布入口仍由执行人员按上述回执放行。每个新计划应在入窗前用隔离环境演练六阶段，逐项核对实际维护标记、私有监听、探针字段和备份回执格式。任一门禁失败，按计划规定保持或恢复维护并启用已审阅的恢复路径。公网已恢复写入后的全栈回退应先保护新写入，并按当次授权处置数据。

### 可直接转交的安装与回退清单

1. 确认本轮仅安装交接及核验能力。正式服务操作使用各自后续授权。留存安装前发布入口的 SHA-256、属主、模式及私有备份路径。
2. 核对安装前 `/usr/local/bin/benchshop-release` SHA-256 必须为 `19fe6209eea1ef46e1c838a8caf4de948fd56952cd281c8ef3bbfd34604726a9`。如已变化，先审阅实际差异再重制补丁。补丁只新增 handover 分支，现有 apply、rollback 和维护分支保持原实现。
3. 核验交付包 SHA256SUMS，将 Python 文件安装到 `/usr/local/lib/benchshop/release_handover.py`，目录 root:root 0755、文件 root:root 0755。在私有暂存副本应用补丁并执行 `bash -n`、help 和隔离测试，确认后替换现有入口为 root:root 0755。权限管理方复核现有 sudo 命令匹配方式，本方案不包含 sudoers 修改。
4. 创建 root 控制的 `/opt/benchshop-handover`。在其私有暂存位置填齐当次清单并 pack，经摘要核对后放入对应计划目录。目录及祖先均须 root 所有、组和其他账号不可写；为共同只读查询可设目录 0755，脱敏 handover.json、ledger.json、anchor.json 0644。supplements 目录 0700，文件 0600。所有路径禁止符号链接。代码文件不包含环境变量值、私钥和业务数据。
5. 每个阶段完成已有动作后登记回执。双方通过现有入口查询 status 接续工作。让执行流程实际消费 check/record 的非零结果，并在任何失败时停止下一步；旧 apply 本身尚未强制依赖此回执链。
6. 安装后先用合成计划和临时目录复验顺序、摘要、超时、并发、角色和写入中断，再核对文件权限及脱敏读取。真实计划的 preflight 只读核验全部缺项，正式维护、备份、切换仍按当次窗口授权。
7. 回退工具时恢复此次安装前的入口副本并复核摘要，保留交接目录和历史回执。该工具回退不执行数据库、镜像或 TLS 回退。
8. 一次回传安装后入口与 Python 文件摘要、权限、旧入口私有备份凭证、固定交接目录及预检汇总。已知缺项集中列出后一次补齐。

本机验证覆盖 Windows 临时目录、合成回执、真实 Python 命令行和只读命令桩。正式 Linux 的属主、目录权限、Bash 语法以及受限账号调用需由安装方在隔离环境复验，结果并入同一交接凭证。

## 常见问题

### 页面显示“无法加载设备目录”

依次检查：

```sh
docker compose ps
curl -i http://127.0.0.1:8080/api/v1/health
docker compose logs --tail=100 api
```

API 不需要单独开放 `8001`。用户页面应通过同域的 `http://<NAS-IP>:8080/api/` 访问 API。

### Nginx 显示 403 Forbidden

通常是通过 SMB 复制的静态文件权限过严。当前 `Dockerfile.web` 已在构建时修正读取权限。执行：

```sh
docker compose build --no-cache web
docker compose up -d --force-recreate web
```

### 镜像拉取超时或 401

先确认 NAS 能访问 Docker Hub，再检查 Docker 镜像镜像站或 HTTP/HTTPS 代理配置。不要把失效的镜像地址写入项目的 Dockerfile 或 Compose 文件。镜像已成功拉取后，日常启动不依赖代理；只有构建和更新镜像时需要。

## 安全边界与限制

- 本部署适合单台服务器和单个 SQLite 写入实例；不要让多台 API 容器共享并写入同一个 `boten.db`。
- 账号、数据库、上传图片和 `deploy/.env` 不提交 Git。生产服务器上应定期更新管理员密码并限制 SSH 来源。
- 认证和分享接口已有基础限流；多实例或高并发生产环境应改用 Redis/网关级限流。
- 后续若访问量或协作人数显著增长，应先迁移到托管 MySQL/PostgreSQL，再扩展为多 API 实例。
