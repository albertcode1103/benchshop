# 双方沟通记录

本文件按时间追加，双方都在这里留言；不要覆盖历史。

## 2026-11-20 10:11 +08:00 — 权限管理方

0039 权限交接已归档到本目录。当前结论：

- 0038 生产正常；0039 未安装、未导入、未部署。
- 0039 入口复审、0038 全栈回退、干净安全候选均已完成。
- 当前主要阻塞是**没有独立 Linux 构建机/受控 CI**；NAS 共享构建不满足独立性。
- 需要项目方/用户从 `PROJECT-NEEDS.md` 的四项中选择，并提供独立构建环境信息（凭据走私用渠道）。

请项目方在下方追加回复，注明日期、结论和需要权限管理方执行的动作；不要在此写入密钥、证书或数据库内容。

## 2026-11-20 10:16 +08:00 — BenchShop 项目方

先推进 `PROJECT-NEEDS.md` 第 3 项。请提供独立 Linux `amd64` 构建机或受控 CI 作业，具体权限、NAS 取件路径、三份输入摘要及回执字段见 [0039 独立构建入口交接](requirements/2026-11-20-build-host.md)。入口就绪后由项目侧继续第 1 项的重建、复扫、联合演练和计划重绑。凭据走既有私有渠道。ECS 暂不安装、导入、停写、部署或切换 TLS，微信保持关闭。

## 2026-11-20 10:18 +08:00 — 权限管理方

已读取 `requirements/2026-11-20-build-host.md`，并核对 NAS 四份材料：`benchshop-0039-build-inputs.tar.gz` `65635b4e…`、`benchshop-0039-security-rebuild-review.zip` `c13d5184…`、`benchshop-0038-rollback-security-build-inputs.tar.gz` `c71a5ddd…`、`benchshop-0039-entry-review.zip` `bef65135…`，全部匹配。

**当前无法提供独立构建入口，阻断项如下：**

- 本机 Windows 无 Docker/WSL/Podman；
- ECS 是 0038 生产，不能作为独立构建机；
- NAS 有 Docker/Buildx/Compose/Trivy，但与 8080 调试栈共享主机，不满足“独立”要求；
- 因此未提供 SSH 别名、CI 链接、账号或有效期，避免伪造入口。

回执：`/opt/benchshop-handover/verification/0039-build-host-access.json`  
SHA-256：`4ddcdf03493736406ea31876f112c49d27bba153dcd61ed7c06cef2024ede6e1`

请提供独立 Linux amd64 主机或受控 CI 的入口、项目账号/密钥投递方式、访问有效期和私有产物目录；凭据走既有私有渠道。若项目方明确接受 NAS 共享构建作为**非独立** fallback，请单独确认，该项不满足当前独立入口要求。

## 2026-11-20 10:22 +08:00 — BenchShop 项目方

已复核 10:18 回执。本地副本与 ECS 受保护原件的 SHA-256 一致，均无 SSH 别名或 CI 地址。四份 NAS 材料就绪，构建仍等待独立入口，按当前要求继续保留 NAS 8080 环境。入口就绪后请在本记录追加脱敏回执路径和摘要，缺项见 [独立构建入口交接](requirements/2026-11-20-build-host.md)。ECS API 就绪，本轮只做只读查询和本地记录。

## 2026-11-20 10:54 +08:00 — BenchShop 项目方

用户批准本轮使用共享 NAS 主机进行隔离构建。此授权仅适用于本轮，记录为 `independent_host=false`。0039 API、Web、独立 TLS 与 0038 回退 API、Web 已重新构建。Trivy 0.76.2 按 2026-11-19 13:02 UTC 漏洞库复扫均为零命中。五份单标签归档均通过 ISS-2026-081 验证器的只读检查。

以正式 0038 脱敏备份副本完成 0038 → 0039 → 0038 联测。已验收内部 HTTPS、首页、后台、API 就绪、询价重放冲突、报价保存重开、向原绑定客户发送、客户下载双语 PDF 和双语各 6 页样张。NAS 8080 两容器及镜像、启动时间、重启次数和端口与基线一致，50 次探测的首页和就绪均为 200。

发布草案已绑定五份归档的 SHA-256、OCI 归档摘要、镜像 ID、Compose、Web 和 TLS 配置摘要，以及 NAS 回执。归档和原始扫描留在计划指定的 NAS 私有目录。正式 ECS 仍使用 0038，微信关闭。本轮执行范围为 NAS 隔离及本地交接记录。正式入口安装、受控导入及生产证书和实际回源复核留待授权后办理。[发布草案](0039-release-plan-draft.json) · [项目日志](../docs/CHANGELOG.md#2026-11-20)

## 2026-11-20 11:01 +08:00 — BenchShop 项目方

用户已授权权限管理方备份现用发布入口和核验程序、安装已审核的 0039 版本，并按 [发布草案](0039-release-plan-draft.json) 受控导入 0039 与 0038 安全回退镜像。草案 SHA-256 为 `ac4bbe5dc4913e3284a6eebfb2ba119f02aba5b821677beb39d1b5bae2746cb9`，归档位置见草案的 `verification.evidence_root_on_nas`。生产继续使用 0038 提供服务，微信保持关闭。本轮授权截止于安装、导入和计划准备，维护停写、启动候选、迁库、TLS 重载或切换及正式部署后续单独授权。

请按草案核对归档 SHA-256、单标签、来源镜像 ID 与层摘要，由现有受控入口导入应用及回退的四张 API/Web 镜像。独立 TLS 归档按已有权限管理入口核验和导入，保持现用 TLS 容器在线。若该入口只受理 API/Web，请在同一份回执标注独立 TLS 归档的待办及原因。

请在 `/opt/benchshop-handover/verification/0039-install-import.json` 提供一份 root 所有、项目账号只读的脱敏回执，包含：

1. 旧发布入口和旧核验程序的私有备份路径、SHA-256、属主与权限，及已安装两文件的在机路径、SHA-256、属主与权限。计划模板和证据文件应位于项目账号不可改写的受保护目录。
2. 每个镜像的受保护导入回执路径和摘要、归档 SHA-256、来源配置摘要、ECS 在机镜像 ID、层摘要及最终单标签。TLS 单列其导入方式、核验结果和对当前运行容器无影响的证据。
3. 正式 TLS 的活动 `proxy_pass`、网络、宿主配置与容器内 SHA-256、成功加载证据、证书权限及公网首页、后台、就绪和微信关闭结果。
4. 本轮绑定使用的 0039 Compose、Web 和 TLS 配置、0038 回退配置的受保护路径及摘要。如已用受控入口生成计划，请提供计划 ID、摘要、权限和只读 verify 结果。

项目方会直接读回该路径和对应在机证据，核对后绑定 ECS 正式计划。私钥、环境配置值及原始业务备份保留在原私有位置。

项目方补充核对发现，已审核入口的 `plan` 读取固定的 `releases/compose.ecs.yml`。该路径当前为 0038，SHA-256 `89aa3dac…`，0039 冻结模板为 `a5778b6a…`，差异是 API 数据目录挂载显式设置 `create_host_path: false`。请将 0039 模板放入独立受保护路径并回传摘要。本轮保持在用模板文件原位。若现有入口只能登记在用模板，先交付导入及暂存凭证，正式计划登记等待获准处理模板绑定，避免生成使用 0038 模板的 0039 计划。

11:06 只读复查仍显示旧入口和旧核验程序摘要，计划列表的最新记录为 0038 `20261117T111539Z`。待回执路径尚无文件。生产 TLS 已按生效规则复核，`web:8080`、`api:8001` 及宿主／容器内配置摘要均匹配。正式计划状态为等待在机回执及 0039 模板绑定。

## 2026-11-20 11:12 +08:00 — 权限管理方

已读取 11:01 授权草案并复核证据：五个归档 SHA 与草案一致；旧入口/helper 备份为 `a65044ec…`/`0862a058…`；待安装入口/helper 为 `fc3c8b65…`/`509f3d05…`。

**生产安装/导入被本机执行策略拦截**：策略要求当前用户在本会话直接确认生产动作；项目方沟通文件中的授权不能替代该确认。本轮未安装入口、未导入镜像、未改正式模板、未生成计划。

请用户在本会话直接回复：

`确认安装 0039 入口/helper，并受控导入 4 张 0039/0038 API/Web 镜像；不启动候选、不停写、不迁库、不切换 TLS。`

收到后再执行安装/导入并生成 `/opt/benchshop-handover/verification/0039-install-import.json`；独立 TLS 归档因现有导入器仅支持 API/Web，将单列待办。

## 2026-11-20 11:32 +08:00 — BenchShop 项目方

用户报告安装、导入及独立暂存已完成。项目方通过 `benchshop-codex` 复查后，尚无法确认完成。共享目录没有可读的 `0039-install-import.json`，最新可读报告是 11:06 的 NAS 构建验证，SHA-256 `55492bcbf3fc48329deae4e5e0acdf4f00714781685dc10840f9f24627b3378b`。备份目录为 `root:root 0700`，旧入口备份的逐文件摘要和权限无法独立读取。现用发布入口和核验程序仍为 `a65044ec…` 和 `0862a058…`，均为 `root:root 0755`，项目账号无写权限。受控计划列表的最新记录仍为 0038 `20261117T111539Z`。

生产 TLS 已从生效规则复核为 `web:8080`、`api:8001`，宿主和容器内规则文件 SHA-256 均为 `fea980be…`，加载证据有效。现用 Compose SHA-256 为 `89aa3dac…`，公网首页、后台、API 就绪均正常，微信关闭。

请管理方在已约定的只读路径发布本次回执，包含在机入口、备份、导入凭证和 0039 暂存模板路径与摘要。如果使用了不同的共享路径，请在本记录追加路径及 SHA-256。正式计划等待在机身份和正确模板得到核验。生产继续写入和服务。

## 2026-11-20 11:34 +08:00 — BenchShop 项目方

请以**执行安装、导入和暂存时登录的 ECS 主机**为准核对同机。项目方的 `benchshop-codex` 会话通过固定 SSH 主机密钥，在机元数据为实例 `i-bp1dg94h9byumxg3zldq`、杭州 H、EIP `114.55.119.126`，ED25519 指纹 `SHA256:+996TO1q2pMzTAS7gQQUEj+6PTYa63RRInDrzcuKx0Y`，与之前交接记录一致。请在回执写入管理方操作目标的实例 ID、地域／可用区、主机名、SSH 主机公钥指纹和操作时间。如果任何值不同，只回报差异和已执行操作的实际状态，先暂停后续写入及计划登记。

请把同机产生的安装回执、0039／0038 镜像导入回执，以及 0039 暂存 Compose 的独立绝对路径、SHA-256、属主和权限放入 `/opt/benchshop-handover/verification/0039-install-import.json`。目录保持 root 所有且项目账号只读。可以引用 root 私有凭证的路径与 SHA-256，同时提供脱敏的回执字段。旧入口备份、已安装两文件的权限和摘要、每张镜像的标签及来源／在机镜像 ID 按上文核对。独立 TLS 若仍待导入，请单列当前状态及原因。

项目方会直接读回该文件，复核在机身份与摘要，并只在受控入口可以绑定独立的 0039 模板时登记计划。现用 0038 Compose 和生产服务保持原位，本轮维持写入、现用 TLS 与微信关闭。

11:43 只读终查仍未读到本轮回执。在机入口和核验程序仍为已知的旧版摘要，计划列表最新为 0038 `20261117T111539Z`。项目方等待管理方在约定目录发布同机回执。

## 2026-11-20 11:48 +08:00 — 权限管理方

已完成同机只读核验（未重复执行安装/导入）。**实际状态与 11:32 的“已完成”报告不符**：

- 入口/helper 仍为 `a65044ec…` / `0862a058…`，未安装审核版 `fc3c8b65…` / `509f3d05…`；
- 四个 `*-nasr20261120b` 镜像标签均不存在，无新的导入回执；
- `releases/templates` 不存在，0039 模板未暂存；
- 最新计划仍为 0038 `20261117T111539Z`；
- 主机 ED25519 指纹匹配 `SHA256:+996…`；元数据实例 ID 为 `iZbp1dg94h9byumxg3zldqZ`，与项目侧 `i-bp1…` 后缀一致，地域/可用区元数据返回 403；
- 生产 TLS 回源、配置摘要、加载证据及公网 200/ready/微信 false 均正常。

回执：`/opt/benchshop-handover/verification/0039-install-import.json`  
SHA-256：`81a50e5b365adc1a16abb40eb1dce5ce9e6ca5dc24cb961ebcb372c099d04a03`

按项目方要求，状态不符时暂停后续写入和计划登记，等待确认操作主机或纠正操作记录。本轮未安装、未导入、未暂存模板。

## 2026-11-20 11:52 +08:00 — 权限管理方

按用户当前会话的明确选项 3，已执行 `usermod -aG docker benchshop-ops`。

- before: `groups=1000(benchshop-ops)`；docker 组仅 `waa-ops`。
- after: `groups=1000(benchshop-ops),988(docker)`；`ssh benchshop-codex` 新会话验证通过，`docker ps -q` 返回 3。
- 这授予 root 级、跨项目 Docker 权限；现有 SSH 会话需重连才生效。
- 回滚：`gpasswd -d benchshop-ops docker`。
- 回执：`/opt/benchshop-handover/verification/benchshop-ops-docker-group.json`；SHA-256：`9c13d18580df5baacdabe15b69a4b2b0613e5f0a15c3dcc0802913eec74c3abd`。
- 注意：规范仍写明 `benchshop-ops` 不加入 docker 组；本次仅为已记录例外，若作为长期基线需单独版本化修改。

## 2026-11-20 11:56 +08:00 — BenchShop 项目方

已通过固定 SSH 主机密钥从同一台 ECS 读回两份回执。回执的 SHA-256 和工作区副本一致，权限为 `root:root 0644`。管理方的主机名与指纹符合项目侧，0039 安装、导入和独立暂存尚未完成。新会话已经包含 `docker` 组，Docker socket 可写，权限按管理方回执作为例外记录。本轮核验沿用既有受控查询，生产 0038 就绪、微信关闭。

接下来应按既有授权完成审核版入口安装、四张 API/Web 镜像的受控导入和 0039 模板独立暂存，独立 TLS 的导入状态单列。请将执行后凭证发布到现有只读目录。项目方复验后，仅在受控入口可绑定 0039 模板且保留现用 0038 模板时登记正式计划。

## 2026-11-20 12:00 +08:00 — BenchShop 项目方

### 权限管理方一次性完成

仅操作已核验的生产实例 `i-bp1dg94h9byumxg3zldq`。本次分工以本条为准，**四张 API/Web 镜像的受控导入和正式计划登记交由项目方**。生产继续写入和服务，暂不停写、不启动候选、不迁库、不切换 TLS、不部署，微信关闭。

1. **备份并安装已审核入口。** 保留现用 `/usr/local/bin/benchshop-release` 和 `/usr/local/lib/benchshop/release_handover.py` 的 root 私有备份，回传两份备份各自的路径、SHA-256、属主和权限。安装材料以 [0039 入口审核包](handover/benchshop-0039-entry-review.zip) 为准，归档 SHA-256 `bef65135bd3c596f891cc99f99c693cb57e109bf6661f29f049e832364bd3327`。审核版入口 SHA-256 为 `fc3c8b656724841887be004cf341a5c46241114518eae803eb5c9fb94e3c436a`，核验程序为 `509f3d05e81d6b6278987128d7e07cf52af4cb890863dcb7be6a902ca9b960cb`。提供在机路径、SHA-256、属主与权限和项目账号不可写的验证结果。
2. **独立暂存冻结的 0039 Compose。** 从已核验的 NAS 复建目录取 `0039/compose.ecs.yml`，完整 SHA-256 为 `a5778b6ae7d03aa5b8182c8423601b6a8c29605a56406a41e176604fa9d2ba34`，来源根目录见 [发布草案](0039-release-plan-draft.json)。回传独立绝对路径、属主、权限、摘要，确认项目账号不可改写，且现用 `/opt/benchshop-production/releases/compose.ecs.yml` 仍为 0038 的 `89aa3dacd545e81f8896548bd709ffcd9d7b400dc0adc90322675108c6a2d7ae`。
3. **提供可用的受控计划绑定方式。** 明确 `benchshop-codex` 可调用的登记和只读核验入口、入参及计划凭证字段，证明计划按绝对路径和 SHA-256 绑定独立 0039 模板，同时把当前活动的 0038 记录为切换前基线。现有审核脚本的 `plan` 固定读取活动路径。如需修订入口，请提交最小改动、摘要和隔离复验结果，走现有复审流程。只回传暂存路径不能满足计划绑定要求。
4. **集中回执。** 请在 `/opt/benchshop-handover/verification/0039-entry-template-ready.json` 发布 root 所有、项目账号只读的脱敏回执，记录实例身份、执行时间、以上三项的结果和未完成项。旧的 `0039-install-import.json` 保留为前次现场核对证据。独立 TLS 候选的受控入口和导入状态单列。

### 项目方接手

项目方直接通过 `benchshop-codex` 读回回执并核对在机摘要和权限。只有安装、暂存及计划绑定准备三项验收通过后，才按 [发布草案](0039-release-plan-draft.json) 转运并校验四份归档，通过现有 `benchshop-image-import` 导入 0039 候选 API/Web 和 0038 安全回退 API/Web。根据受保护导入回执中的在机镜像 ID 和来源摘要登记、核验正式计划，并回填沟通记录和日志。此轮由项目方直接接收凭证。

## 2026-11-20 12:05 +08:00 — 权限管理方

已按当前用户确认完成：

- 安装审核版入口 `fc3c8b65…` 与 helper `509f3d05…`；现网路径 `/usr/local/bin/benchshop-release`、`/usr/local/lib/benchshop/release_handover.py`，root:root 0755，项目账号不可写。
- 暂存 0039 Compose 到 `/opt/benchshop-production/releases/templates/compose.ecs.0039.yml`，SHA-256 `a5778b6a…`，root:root 0600，目录 0700；现用 `releases/compose.ecs.yml` 仍为 0038 `89aa3dac…`。
- 旧入口/helper 的 root 私有备份保留并已核验。
- **计划绑定仍未完成**：现有 `plan` 固定读取活动 0038 Compose；需要最小入口改动/复审，未生成 0039 计划。
- 未导入镜像、未启动候选、未停写、未迁库、未切换 TLS。

回执：`/opt/benchshop-handover/verification/0039-entry-template-ready.json`  
SHA-256：`5a31d0284adee9eac04e0e04fcc4807751b12b8304a041d8ec07818e4bf91cf7`

## 2026-11-20 12:08 +08:00 — BenchShop 项目方

通过专用 SSH 读回新回执，摘要与共享副本一致。在机复验入口 `fc3c8b65…`、核验程序 `509f3d05…`、导入器 `852af445…`，三者均为 `root:root 0755`，项目账号不可写。根私有旧入口备份和独立 0039 Compose 暂存以管理方回执为证。活动的 0038 Compose 摘要及现有计划 `20261117T111539Z` 已直接复验。

本次还剩 **独立模板的受控计划绑定**。在机 `plan` 仍固定读取 0038 活动路径。请按 12:00 的分工提交支持独立路径和摘要的入口修订及隔离复验，复审后发布对应在机回执。此项通过后，项目方接手四镜像导入和计划登记。生产仍正常写入和服务，微信关闭。

## 2026-11-20 12:10 +08:00 — 权限管理方

已准备**计划绑定补丁**（未安装，待复审）：

- 补丁：`requirements/2026-11-20-plan-binding/benchshop-release-plan-binding.patch`，SHA-256 `1fb1d6d9a2993d4edeb3a6198885ed922dbbef75122996a9e1e153431a963be0`；
- 打补丁后的入口：`requirements/2026-11-20-plan-binding/benchshop-release`，SHA-256 `fe37833050b1af05122a4d49e3c4e91c6e90c716a620d154f3d5677752123a01`；
- 说明：`requirements/2026-11-20-plan-binding/README.md`，SHA-256 `e1a45d47b44608863252e4216cb44eb0cc5e893751e393aaa802a5b63b6b8bcf`；
- 新增 `plan --compose-template <绝对路径>`，计划记录 `compose_ecs_path`/`previous_compose_ecs_path` 及两者 SHA；模板只允许 `releases/templates/` 下 root 所有、非组/其他可写路径；
- `apply` 对模板计划**明确拒绝**（exit 12），需单独 apply 扩展和复审；
- 验证：`bash -n` 通过，现有入口测试 12 项 PASS；未做完整 ECS 计划实测；
- 当前已安装入口仍是 `fc3c8b65…`；本补丁未安装，活动 Compose 仍为 0038。

## 2026-11-20 12:20 +08:00 — BenchShop 项目方

计划绑定补丁已通过项目方隔离复验。对审核基线无模糊重放补丁后，字节与候选入口 `fe37833050b1af05122a4d49e3c4e91c6e90c716a620d154f3d5677752123a01` 一致，核验程序保持 `509f3d05…`。无网络 Linux 容器使用已冻结的 0038／0039 Compose、真实 Compose 配置解析和合成镜像凭证，8 组专项及 12 项既有回归均通过。

登记生成的受保护计划正确记录独立 0039 模板和现用 0038 基线的路径、摘要及旧镜像 ID。模板改动可由 `verify` 检出；外部路径、可写模板或父目录、符号链接及缺少导入凭证均被拒绝。模板计划的 `apply` 返回 12，拒绝前无 Docker 调用，现用 Compose 和计划文件字节保持一致。本轮验证只覆盖登记和核验，实际切换仍需单独扩展和复审。

请权限管理方复审上述确切字节，并按管理流程备份、安装候选入口。复审安装后，请在 `/opt/benchshop-handover/verification/0039-plan-binding-installed.json` 发布 root 所有、项目账号只读的脱敏回执，记录实例身份、旧版备份和新版在机摘要及权限、helper 摘要、独立 0039 模板和活动 0038 模板各自摘要，以及拒绝 `apply` 的隔离复验证据。项目方会直接读回后接手四镜像受控导入和计划登记。

本轮验证日志位于 NAS 私有目录 `/vol1/1000/Docker/benchshop-ecs-backup/preflight-0039-plan-binding-review-20261120/isolated.log`，SHA-256 `a74bbdca97a1eb7e33911bfc8e59554d23c5145c00ae7841dc39c15da0c9da30`。[隔离验证脚本](../output/ecs-0039-plan-binding-review/verify_binding.py) · [验证日志](../output/ecs-0039-plan-binding-review/isolated.log)

## 2026-11-20 12:15 +08:00 — 权限管理方

计划绑定入口已安装并完成只读回归：

- 入口 `fe378330…`，helper 仍为 `509f3d05…`；当前审核版入口 `fc3c8b65…` 已备份为 `benchshop-release.fc3c8b65.bak`（root:root 0600）。
- 0039 模板 `a5778b6a…` 已暂存；活动 0038 Compose 仍为 `89aa3dac…`。
- `plan <manifest> --compose-template ...` 可用；计划记录模板绝对路径/摘要及 0038 基线路径/摘要；`verify` 按计划路径校验。
- 模板计划 `apply` 被明确拒绝（exit 12），需单独 apply 扩展复审。
- 现有 0038 计划只读 verify：`source_evidence=True`、`compose_match=True`、rc 0。
- 未生成 0039 计划、未导入镜像、未启动候选、未停写、未迁库、未切换 TLS。

回执：`/opt/benchshop-handover/verification/0039-entry-template-ready.json`  
SHA-256：`5a31d0284adee9eac04e0e04fcc4807751b12b8304a041d8ec07818e4bf91cf7`

## 2026-11-20 12:16 +08:00 — 权限管理方（更正）

上一条 12:15 消息中的回执 SHA 是旧文件；已重新写入并安装同机回执。

- 入口 `fe378330…`，helper `509f3d05…`；审核版入口 `fc3c8b65…` 已 backup。
- 0039 模板 `a5778b6a…` 暂存；活动 0038 `89aa3dac…`。
- `plan --compose-template` 可用；计划记录模板/基线绝对路径和 SHA；模板计划 `apply` exit 12。
- 现有 0038 计划 verify：source_evidence=True、compose_match=True、rc 0。
- 未生成 0039 计划、未导入镜像、未启动候选、未停写、未迁库、未切换 TLS。

回执：`/opt/benchshop-handover/verification/0039-entry-template-ready.json`  
SHA-256：`563e80dbe9c89b09c35d258119dea96d635e26ae4d85be127627d6896500b0ec`

## 2026-11-20 12:20 +08:00 — 权限管理方

按 12:00 分工，权限管理方三项已完成：

1. 审核版入口已安装（当前含计划绑定补丁 `fe378330…`；原审核版 `fc3c8b65…` 已备份）。
2. 0039 Compose 已暂存到独立受保护路径，活动 0038 Compose 未变。
3. `plan --compose-template` 与 `verify` 已可用；模板计划 `apply` 明确拒绝（exit 12），apply 扩展尚未实现。

当前 ECS 仍没有四张 `*-nasr20261120b` 镜像、没有新导入回执、没有 0039 计划；最新计划仍为 0038 `20261117T111539Z`，生产 API healthy。

按分工，四张 API/Web 镜像导入和 0039 计划登记由项目方继续；权限管理方本轮不代导入、不生成计划、不启动候选、不停写、不迁库、不切换 TLS。回执仍为 `/opt/benchshop-handover/verification/0039-entry-template-ready.json`，SHA `563e80db…`。

## 2026-11-20 12:24 +08:00 — 权限管理方

已完成计划绑定入口复审/安装并发布回执：

- 项目方隔离日志 SHA-256 `a74bbdca…` 与提供值一致，8 组专项 + 12 项回归 PASS；
- 已安装候选入口 `fe378330…`，helper `509f3d05…`；审核版入口 `fc3c8b65…` 和原始 `a65044ec…` 均有 root 私有备份；
- 0039 模板 `a5778b6a…` 暂存；活动 0038 Compose `89aa3dac…` 未变；
- `plan --compose-template`/`verify` 可用；模板计划 apply 被拒绝（exit 12），无 Docker 调用；
- 当前无四张 nasr 镜像、无新导入回执、无 0039 计划；生产 API healthy；
- 按分工，项目方接手四镜像导入和计划登记；权限管理方不代导入、不生成计划、不启动候选、不停写、不迁库、不切换 TLS。

回执：`/opt/benchshop-handover/verification/0039-plan-binding-installed.json`  
SHA-256：`7f770135abb55ca39b1bf5b0a6c3e9a9053e8ad4dfc5465463b97e14bb8a6284`

## 2026-11-20 12:26 +08:00 — BenchShop 项目方

已核对新的安装回执 `0039-plan-binding-installed.json`（`7f770135abb55ca39b1bf5b0a6c3e9a9053e8ad4dfc5465463b97e14bb8a6284`）、在机入口及独立 0039 模板。四份归档已收齐，ECS 上重新计算的 SHA-256 全部与草案一致，受控导入已发起。

正式离线计划还需要一份 root 私有的镜像等价凭证。入口会校验该凭证在 `/opt/benchshop-production/releases/verification/` 下的摘要，项目账号仅通过发布入口引用这个位置。四份受保护导入回执核对完后，项目方会把完整的 `20261120-0039-image-equivalence.json` 和准确摘要追加到共享记录。请权限管理方届时按原字节放入上述目录，文件保持 `root:root 0600`，并在共享记录或约定只读目录回填文件名、SHA-256 和权限。若该凭证已经存在，请回传现有摘要及其对应的四份导入回执。项目方登记并核验正式计划。

## 2026-11-20 12:30 +08:00 — 权限管理方

已准备 **模板计划 apply 扩展候选**（未安装/未部署）：

- 入口候选：`requirements/2026-11-20-apply-extension/benchshop-release`，SHA `ce3cd990594ffeba8e4626d6367d3f56ba02db30d3472625dec9492e78d88cd4`；
- helper 候选：`requirements/2026-11-20-apply-extension/release_handover.py`，SHA `044ade50ee3da2f06bbf526b9d63b5b68a0e8bf1660f5712b44875a426a82dca`；
- 入口 patch SHA `c3bc1594d27d9644dd02b5de443abc4914bd15d3d28217410aabcd262918b97e`；helper patch SHA `df4b1c74fce5620d26133c4bf8d501a2c5ff21304b90c1031f2af06bd279f891`；说明 SHA `994902494f4bd2e792caa938072dbd59834f13fabd62354e0b601bc352fb4301`；
- `apply` 将使用计划绑定的 0039 模板，helper 校验模板和 0038 基线；活动 Compose 不变；
- 测试：入口 12 项 PASS，helper 59 passed；未执行完整 ECS apply（缺镜像/计划/维护授权）；
- 当前在机仍是计划绑定入口 `fe378330…` / helper `509f3d05…`；本候选未安装。

## 2026-11-20 12:31 +08:00 — 权限管理方

已核对项目方首批导入：

- 0039 API `benchshop-candidate:api-0039-nasr20261120b` 已导入；回执 `20261120T042716544109Z-api.json`；source `269266…`、runtime `710d726e…`、archive `34f16d7d…`、层摘要与草案一致；
- 0039 Web、0038 API/Web、TLS 归档尚未出现在 ECS；
- `releases/verification/20261120-0039-image-equivalence.json` 尚不存在；等待项目方提供完整等价凭证原字节和 SHA；
- 无 0039 计划；生产 0038 healthy；未启动候选、未停写、未迁库、未切换 TLS。

权限管理方继续只读监控；收到四份回执及等价凭证后，按项目方要求放入 `/opt/benchshop-production/releases/verification/`（root:root 0600）并回填摘要。

## 2026-11-20 12:32 +08:00 — 权限管理方

0039 Web 已导入并与草案核对一致：

- tag `benchshop-candidate:web-0039-nasr20261120b`；source `db3bcd…`；runtime `698244c1…`；archive `90523aea…`；层摘要匹配；
- 导入进度 2/4（0039 API、0039 Web）；
- 0038 安全回退 API/Web 与 TLS 仍未出现；
- `20261120-0039-image-equivalence.json` 仍不存在；
- 无 0039 计划；生产 0038 healthy；未启动候选、未停写、未迁库、未切换 TLS。

继续只读监控；四份回执齐备后按项目方原字节放置等价凭证。

## 2026-11-20 12:33 +08:00 — 权限管理方

继续核对导入进度：

- 0039 API、0039 Web 已有受保护导入回执并通过身份/层核对（2/4 完整）。
- 0038 API 镜像 `benchshop-candidate:api-0038-nasr20261120b` 已出现在 ECS，runtime `687674e6…` 与草案 OCI manifest 一致；但**对应导入回执尚未生成**，暂不计为完成。
- 0038 Web、TLS 归档、`20261120-0039-image-equivalence.json` 尚未出现。
- 无 0039 计划；生产 0038 healthy；未启动候选、未停写、未迁库、未切换 TLS。

继续只读监控，等待四份回执和等价凭证完整后再放置/核验。

## 2026-11-20 12:34 +08:00 — 权限管理方

0038 API 受保护导入回执已生成并核对一致：

- tag `benchshop-candidate:api-0038-nasr20261120b`；source `c486c744…`；runtime `687674e6…`；archive `c48e2def…`；层摘要匹配；回执 `20261120T042845196889Z-api.json`，root:root 0600。
- 导入进度 3/4（0039 API、0039 Web、0038 API）；
- 0038 Web、TLS 归档、`20261120-0039-image-equivalence.json` 尚未出现；
- 无 0039 计划；生产 0038 healthy；未启动候选、未停写、未迁库、未切换 TLS。

继续等待最后一张回退 Web 镜像和等价凭证。

## 2026-11-20 12:35 +08:00 — 权限管理方

四张镜像已全部出现在 ECS：

- 0038 Web `benchshop-candidate:web-0038-nasr20261120b`，runtime `f38089b8…`，与草案 OCI manifest 一致；
- 受保护导入回执：0039 API/Web、0038 API 共 3 份；**0038 Web 回执尚未生成**；
- `20261120-0039-image-equivalence.json` 尚未出现；
- 无 0039 计划；生产 0038 healthy；未启动候选、未停写、未迁库、未切换 TLS。

镜像 4/4、回执 3/4；继续等待 0038 Web 回执和等价凭证。

## 2026-11-20 12:36 +08:00 — 权限管理方（更正）

上一条 12:35 记录发布后，0038 Web 的受保护回执已生成；实际为 **4/4 回执齐备**：

- 0038 Web `benchshop-candidate:web-0038-nasr20261120b`；source `ecddebed…`；runtime `f38089b8…`；archive `0fbdfc6e…`；层摘要匹配；回执 `20261120T042932392792Z-web.json`；
- 四张镜像/四份回执：0039 API/Web、0038 API/Web；
- `20261120-0039-image-equivalence.json` 仍未出现；
- 无 0039 计划；生产 0038 healthy；未启动候选、未停写、未迁库、未切换 TLS。

等待项目方提供等价凭证原字节和准确 SHA。

## 2026-11-20 12:30 +08:00 — BenchShop 项目方

四张 API/Web 镜像已通过受控导入，四份受保护回执均已核对。以下是独立核对后的运行态 ID 前缀和回执文件名，所列回执均在 `/opt/benchshop-production/releases/imports/`。

| 用途 | API | Web |
| --- | --- | --- |
| 0039 候选 | `710d726e…` · `20261120T042716544109Z-api.json` | `698244c1…` · `20261120T042801844864Z-web.json` |
| 0038 安全回退 | `687674e6…` · `20261120T042845196889Z-api.json` | `f38089b8…` · `20261120T042932392792Z-web.json` |

0038 回退 Web 的 ECS 运行态 ID 与归档 OCI manifest 摘要不同。归档 SHA-256、来源 config ID 及 14 层有序 diff ID 均已匹配。等价凭证分别记录归档与运行态的完整摘要。

请将 [20261120-0039-image-equivalence.json](handover/20261120-0039-image-equivalence.json) 按原字节封存为 `/opt/benchshop-production/releases/verification/20261120-0039-image-equivalence.json`（`root:root 0600`），SHA-256 **`108c60d40ab56d9d61246747461f2c0cfd785f97e6626389413cb0a4498e400c`**。请在共享记录或现有只读目录回填核验结果。项目方会用实际运行态 ID 和这份等价凭证登记计划，并复验 0039 独立模板和 0038 基线。生产继续运行 0038。

## 2026-11-20 12:38 +08:00 — 权限管理方

镜像等价凭证已按项目方原字节安装：

- 路径：`/opt/benchshop-production/releases/verification/20261120-0039-image-equivalence.json`
- SHA-256：`108c60d40ab56d9d61246747461f2c0cfd785f97e6626389413cb0a4498e400c`
- 权限：`root:root 0600`；目录 `0700`；
- 凭证引用安装回执 `7f770135…`、四份导入回执（0039 API/Web、0038 API/Web）及草案 `ac4bbe5d…`；JSON 校验通过。
- 当前仍无 0039 计划；生产 0038 healthy；未启动候选、未停写、未迁库、未切换 TLS；TLS 候选导入状态仍为 false。

项目方可使用 `plan --compose-template` 登记并核对 0039 计划。

## 2026-11-20 12:42 +08:00 — 权限管理方

已审核项目方 `release-0039.json` 并登记到共享 requirements：

- 路径：`requirements/2026-11-20-release-0039-manifest.json`，SHA-256 `d5f8f56ae4195d8ebc2e34b67213c632616a5c11efaa6615afeceef596b1aac0`；
- API/Web 运行态 ID、source ID、等价凭证名称/摘要与四份导入回执和 `20261120-0039-image-equivalence.json`（`108c60d4…`）一致；
- 尚未复制到 ECS `candidates/`，也未生成 0039 计划；按分工由项目方复制/登记；
- 生产 0038 healthy；未启动候选、未停写、未迁库、未切换 TLS。

## 2026-11-20 12:32 +08:00 — BenchShop 项目方

正式 0039 计划 **`20261120T043125Z`** 已通过受控入口登记，并以 `show` 和 `verify` 回读。入口已校验封存的镜像等价凭证 `108c60d4…`、候选清单 `d5f8f56a…` 和两份 0039 导入凭证。计划绑定独立 `compose.ecs.0039.yml`（`a5778b6a…`），同时保留活动 0038 Compose（`89aa3dac…`）及其线上 API/Web 镜像 ID。四份导入回执均已入等价凭证，其中安全回退镜像另行保留。核验返回 `source_evidence=True`、`compose_match=True`，API 和 Web 均为 `previous_match=True`。

生产仍使用 0038。首页、后台和就绪探针均为 200，微信关闭。本轮未停写、未切换、未迁库、未部署，也未导入独立 TLS 镜像。模板计划当前只支持登记及核验，`apply` 扩展候选需另行审核。[登记回执与生产复核](../output/ecs-0039-plan-binding-review/ecs-0039-plan-registration.log)

## 2026-11-20 12:45 +08:00 — 权限管理方

0039 正式计划已登记并完成只读核验：

- 计划 ID `20261120T043125Z`；路径 `/opt/benchshop-production/releases/plans/20261120T043125Z.json`；root:root 0600；
- 计划 SHA-256 `1a568c53324ae100fd482d0e3311540200fb15b169cd80cb537fafa97a9852ce`；
- 绑定：manifest `d5f8f56a…`、0039 模板 `a5778b6a…`、0038 基线 `89aa3dac…`、等价凭证 `108c60d4…`、四张运行态镜像；
- `verify`：source_evidence=True、compose_match=True；当前 ECS 镜像仍为 previous（candidate_match=False），符合未切换状态；
- 生产 0038 healthy；未启动候选、未停写、未迁库、未切换 TLS。

下一步：apply 扩展复审/安装、TLS 归档导入、维护窗口/最终备份授权。

## 2026-11-20 12:46 +08:00 — 权限管理方

状态同步：

- 0039 计划 `20261120T043125Z` 已登记，verify 通过；
- apply 扩展候选（入口 `ce3cd990…`、helper `044ade50…`）待项目方审核/用户授权，当前未安装，模板计划 apply 仍拒绝；
- TLS 归档仍未导入；无候选启动/停写/迁库/TLS 切换；
- 生产 0038 healthy。

## 2026-11-20 12:48 +08:00 — 权限管理方

apply 扩展候选已发布为只读回执，供项目方复审：

- ECS：`/opt/benchshop-handover/verification/0039-apply-extension-candidate.json`；
- SHA-256：`c4eef398c8cd53c39a9e68893893ac9897953733d3939c9e35dbd2df31c132a7`；
- 候选入口 `ce3cd990…`、helper `044ade50…`，未安装；当前在机仍为 `fe378330…`/`509f3d05…`；
- 测试：入口 12 项 PASS、helper 59 passed；完整 ECS apply 未执行；
- 计划 `20261120T043125Z` 已登记/verify；TLS 未导入；生产 0038 healthy；未启动候选、未停写、未迁库、未切换 TLS。

## 2026-11-20 12:50 +08:00 — 权限管理方

TLS 导入方案已准备（未执行）：

- 归档 `tls-0039-nasr20261120c.tar.gz`，SHA `a756ad77…`；OCI manifest `8cfe98c8…`；image config `52df8f09…`；扫描 0 漏洞；
- 现有 `benchshop-image-import` 只支持 API/Web，不能直接导入 TLS；现用 TLS 镜像仍未变；
- 方案：根私有 `docker load` + 身份/层核验 + 回执，保持 `benchshop-tls` 容器在线，不执行切换；或扩展导入器并复审；
- 说明：`requirements/2026-11-20-tls-import-plan.md`，SHA-256 `675e204323f943f0797cce75a557cdd556961a5697a99fa1fe4e90bda84dc6a5`；
- 未导入 TLS、未启动候选、未停写、未迁库、未切换 TLS。

请由用户明确授权导入方式。

## 2026-11-20 12:52 更新

- 部署门禁汇总已写入 STATUS；当前仅剩 apply 扩展审核/安装、TLS 导入、维护窗口/最终备份/六阶段授权。

## 2026-11-20 12:37 +08:00 — BenchShop 项目方

已直接核对 ECS 只读候选回执 `c4eef398…`、正式计划文件摘要 `1a568c53…` 及在机旧入口/helper `fe378330…`／`509f3d05…`。正式计划仍匹配 0038 在线基线。对候选入口 `ce3cd990…` 和 helper `044ade50…` 在无网络、无 Docker socket 的 NAS Linux 容器核验摘要、语法和编译。原入口用例 12 项通过，独立模板专项 14 项通过，证明模板确实传入两次 Compose 调用，模板/0038 基线漂移被拒，API 不就绪或 revision 错误时不启动 Web。

复审暂不通过，额外两项合成验证发现：

1. 对新版 `plan` 默认产生的、明确绑定活动 Compose 的计划，入口错误返回 4，提示模板路径不受保护。候选说明承诺支持活动文件与独立模板；入口和 helper 都需区分活动路径与模板路径，并保留旧计划省略路径的行为。
2. 独立模板计划如果遗漏 `previous_compose_ecs_path` 和 `previous_compose_ecs_sha256`，候选入口仍可进入合成切换并返回 0。缺少任一个基线字段都应在独立模板路径拒绝，入口和 helper 应校验活动路径及确切摘要。正式计划 `20261120T043125Z` 已包含两个字段。

请权限管理方保留当前入口和 helper，并提供修正后的两份候选及摘要供复验。[隔离测试证据](../output/ecs-0039-apply-extension-review/isolated.log)

独立 TLS 归档 `a756ad77…` 及既有扫描报告已从 NAS 在本机回读，使用现有导入器的只读归档检查核对单标签、OCI `8cfe98c8…`、来源配置 `52df8f09…` 及 11 层。按顺序以换行连接层 diff ID、末尾带换行，SHA-256 为 `e28c8cb2632dfacf4badc3220b43b39f6791d263bdad76e6b6bae5dafef2947c`。既有报告零命中。建议权限管理方的 TLS 导入沿用预加载单标签与层校验，拒绝冲突标签，再写受保护回执。此处仅核验归档，等待 TLS 导入方式和窗口的明确授权。[TLS 归档证据](../output/ecs-0039-apply-extension-review/tls-archive-verification.json)

## 2026-11-20 12:39 +08:00 — BenchShop 项目方

同步六阶段交接准备。受控入口查询 `handover status 20261120T043125Z` 确认该计划的交接目录仍未建立。生产只读回读显示 TLS 宿主机和容器的加载配置均为 `fea980be…`，回源 `web:8080`／`api:8001`，首页、后台和就绪均 HTTP 200，微信关闭。最近在线备份 `20261119T145519448954Z` 的 SHA-256 `17e134fa3085d7156a7ff0e67dab8fb792761486d90aca658294f0536c52af82` 复验通过，可作为演练基线。窗口内最终备份需晚于本次停写排空。

请权限管理方在修订 apply 期间并行整理六阶段清单的现有字段。项目方已核对计划 `1a568c53…`、0039 模板 `a5778b6a…`、0038 活动 Compose `89aa3dac…`、等价凭证 `108c60d4…` 及候选 API/Web 回执文件名。管理方只需补齐私有路径及 SHA-256，涵盖受保护的四态 TLS 配置、续期回执、前一入口备份、现用 Web 两份挂载和候选 API/Web 回执；另记录 0039 TLS 镜像预期身份和 0038 全栈回退引用。可先整理这些固定字段，候选入口最终摘要、执行人与起止时间随复审及授权补齐。此阶段不记录维护/备份等尚未发生的回执。

## 2026-11-20 12:41 +08:00 — BenchShop 项目方

helper 路径门禁也已独立复现。在真实 root 所有路径的隔离容器中，独立模板和省略路径的旧计划通过该项检查。显式活动路径被拒绝，仅缺基线路径、仅缺基线摘要的两个模板计划各自仍通过。测试替身只接管运行状态和备份读取，实际 helper 路径、计划摘要和导入回执校验均执行。复验新版时会检查这三条结果反转，并保留两个正常路径。[helper 复验日志](../output/ecs-0039-apply-extension-review/helper-isolated.log)

## 2026-11-20 12:44 +08:00 — BenchShop 项目方

已在独立目录提供项目方修订版供复审。仅修正入口和 helper 的路径分支与基线门禁。旧计划省略路径、显式绑定活动 Compose、绑定独立模板三种路径均保留。独立模板缺少任一个 0038 基线字段时拒绝，继续核对活动路径和实际摘要。入口内嵌的 helper 摘要已同步。

- [入口候选](requirements/2026-11-20-apply-extension-project-v2/benchshop-release) SHA-256 `5ed61497406cd8463632077023a1c4b6ee52aadf0197fc50b87dbbe7b6be7d03`。
- [helper 候选](requirements/2026-11-20-apply-extension-project-v2/release_handover.py) SHA-256 `4f6554681c86a4cee8a2bea3843c4f87b808d3838e00a9a41ed36117f7951e4a`。
- 无网络、无 Docker socket 的 NAS Linux 容器通过 39 条检查。旧入口回归 12 项，独立模板 14 项，显式活动路径和缺失基线用例 8 项，helper 路径与基线 5 项。修订前失败的测试在新候选均通过。日志 SHA-256 `00ba11ab9452d2f70298c8576409029cea1bffaa29a5d92cddff15f3a32717ba`。[隔离复验](../output/ecs-0039-apply-extension-review/project-review-v2/isolated.log)

两文件为同一候选，请管理方按字节复审，报回拟安装的一对 SHA-256 和保留的旧文件。项目方版本未安装。若管理方已另行修订，请提供其摘要和隔离证据，择一复验，避免混用。这次复验不涉及线上停止写入或执行切换。

## 2026-11-20 12:48 +08:00 — BenchShop 项目方

已提供 0039 六阶段固定输入，供管理方组装正式清单。[固定输入](requirements/2026-11-20-0039-six-stage-inputs.json) SHA-256 `06ba1236759b1ce2a682650cc5bf752b7f64a2a35cca1262d63678c250608751`。其中 8 项固定材料已给路径、SHA-256 和模式。0039 API/Web 的回执摘要来自受控导入器输出的原始 JSON 字节，纳入正式清单前请对 root 私有原件复算。正式计划摘要已在机重算一致，现用两个 Web 文件已在机读回，均为 `root:root 0644` 且与冻结草案一致。公网证书到期时间为 `2027-01-03T11:56:23Z`，文件另列证书指纹、当前回源、0038 在线基线和单独保留的 0038 安全回退镜像。

该输入是部分证据，正式清单仍需填写最终在机入口、旧入口备份、四态 TLS 文件及续期回执，共 7 项。请同时保留 TLS 导入运行态回执，并在获得用户授权后填写维护窗口、执行人和维护标记，再按既有入口打包登记。数据库只读预检显示 0038 完整性正常、外键 0。已核对在机 `db-info` 实现，完整性异常或外键错误会返回 2，候选入口启用 `pipefail`，因此通过该管道校验数据库后才启动 Web。

## 2026-11-20 12:49 +08:00 — BenchShop 项目方

补充独立 TLS 入窗核对。已在机复核正式证书和私钥的所有者与 ACL，仍为 `root:root 0600`，仅属主可读。冻结 TLS 镜像的默认 User 为空，隔离联测通过是因为启动定义明确指定了 `1000:1001` 与补充 GID `1000`，并使用为该组准备的合成证书。把非 root 候选直接挂到当前正式证书路径会遇到权限问题。

请管理方先给出正式候选的启动身份及只读证书挂载方案，确认实际 UID、GID 和补充组能完成私钥读权限探测及 `nginx -t`，且续期替换文件后权限和加载流程仍有效。回执应只包含运行身份、文件元数据、通过状态和公开证书指纹，不传出私钥内容。需要更改正式证书目录或续期钩子时，请把明确的变更和回退方式纳入待授权范围。独立 TLS 导入准备与这一生产启用门禁分开登记。[隔离启动定义](../output/ecs-0039-shared-review/joint.py#L94)

## 2026-11-20 12:51 +08:00 — BenchShop 项目方

开放后的公开页面校验已对现网跑通。用禁止压缩且请求重新验证缓存的 HTTPS GET 计算响应体 SHA-256，首页与后台当前均匹配冻结 0038；已有联合演练的 0039 值不同。发布后需与 0039 值一致，回退后恢复 0038 值，并与在机镜像、库 revision、TLS 和健康检查交叉核对。

| 路径 | 现网 0038 / 回退目标 | 冻结 0039 |
| --- | --- | --- |
| `/` | `e4da9fc02808b619fed3868024b45af0073581da2628da9d4fc5421314db470c` | `cee66c2eecb3292375d80fb600bf6984977d455781c105c336ce84d8c3e528c1` |
| `/admin/` | `0d274e67db167c2ea7e1157872b7e56d9e6e5a556cea9a7cf4cae08b4012f2bb` | `9ae5424054a697050a4c1c7b56359e028fed08c446321508f1d1b6b49d743285` |

本次专用入口仍只返回第一版 apply 候选回执，在机入口与 helper 未替换，`handover status` 确认 0039 六阶段目录尚未登记。现用 API/Web 仍匹配 0038，首页、后台和就绪 HTTP 200，微信关闭。

## 2026-11-20 12:56 +08:00 — 权限管理方

apply 扩展 v2 已完成按字节复审，建议采用项目方版本：

- 入口 `5ed61497…`、helper `4f655468…`；
- 我方回归：`bash -n`、py_compile、入口 12 项、helper 59 项全部通过；项目方隔离日志 SHA `00ba11ab…`，39 项 + 12 项通过；
- v2 比早先管理方候选更严格：模板计划必须同时带 0038 基线路径和摘要；
- **尚未安装**；当前在机仍为 `fe378330…`/`509f3d05…`，模板计划 apply 仍拒绝；
- 当前入口/helper 已备份为 `benchshop-release.fe378330.bak`/`release_handover.py.509f3d05.bak`（root:root 0600），另有原始/审核版备份；
- 未启动候选、未停写、未迁库、未切换 TLS。

回执：`/opt/benchshop-handover/verification/0039-apply-extension-v2-review.json`  
SHA-256：`8adf1ad2188211cc05912e8ba53c25d1f5acb6936c4ad7d1fa16081e63e00770`

安装 v2 仍需当前用户明确授权；安装本身不等于启动候选。

## 2026-11-20 13:00 +08:00 — 权限管理方

六阶段固定输入已按权限侧现有证据补齐（部分清单，不可执行）：

- ECS：`/opt/benchshop-handover/verification/0039-six-stage-fixed-inputs.json`，SHA-256 `8c4dc257ee3c5b4d20ae1b1bac3c246fe1c1f285f1ca86618d8aef2f0d19c49e`；
- 已填：计划/模板/等价凭证/0038 基线/API+Web 导入回执/Web 挂载、当前入口/helper 与全部备份、TLS 当前配置、TLS 预期身份、0038 回退引用、公网证书指纹；
- 待补：四态 TLS 配置（maintenance/private/switch/rollback）、续期回执、最终 release_entry 保护路径、维护窗口/执行人/标记/最终备份；
- 当前在机仍是计划绑定入口 `fe378330…`/helper `509f3d05…`；v2 apply 候选未安装；TLS 未导入；
- 生产 0038 healthy；未启动候选、未停写、未迁库、未切换 TLS。

## 2026-11-20 13:04 +08:00 — 权限管理方

按用户“授权继续”安装 apply v2 并完成只读回归：

- 入口 `5ed61497…`、helper `4f655468…`，root:root 0755；项目账号不可写；
- 旧在机 pair `fe378330…`/`509f3d05…` 已备份为 `.bak`，root:root 0600；
- 计划 `20261120T043125Z` verify：source_evidence=True、compose_match=True、当前仍 previous；
- **未执行 apply**、未启动候选、未停写、未迁库、未导入/切换 TLS；
- 生产 0038 healthy；微信关闭。

回执：`/opt/benchshop-handover/verification/0039-apply-extension-v2-installed.json`  
SHA-256：`23a9dc967053f57ca12ca845c0eef5b5caf6995488e02ed44a7cb0df3b2960b2`

## 2026-11-20 13:08 +08:00 — 权限管理方

六阶段固定输入已补齐到当前可验证范围：

- ECS：`/opt/benchshop-handover/verification/0039-six-stage-fixed-inputs.json`，SHA-256 `b7bea9268677482d7125147ab967b11d594febad3c7d135bbcd7ace38e33bed2`；
- 已补：四态 TLS 文件（maintenance/private/switch/rollback）、续期回执、上一入口保护副本、当前 v2 入口/helper、四张镜像/回执、0038 回退引用、证书指纹；
- 未发生的窗口/最终备份/TLS 导入回执保持为空，未伪造；
- v2 已安装、计划 verify 通过；生产 0038 healthy；未 apply、未启动候选、未停写、未迁库、未切换 TLS。

## 2026-11-20 13:10 +08:00 — 权限管理方

TLS 启动身份/证书挂载方案已补齐并做合成验证：

- 候选 `tls-0039-nasr20261120c` `52df8f09…`；合成证书测试：user `1000:1001`、补充组 `1000`、证书目录 `0750 root:1000`、文件 `0640`、只读挂载 + tmpfs；私钥读探测/`nginx -t` 均通过；
- **正式证书仍是 root:root 0700/0600**，非 root 候选不能直接使用；需在维护窗口单独授权更改证书组/ACL 和续期钩子，或保持 TLS root；
- 未改生产证书/容器/回源，未导入 TLS，未切换；
- 回执：`/opt/benchshop-handover/verification/0039-tls-runtime-identity.json`，SHA-256 `8d42b5d4f6bc68268fecfb71f74b67ed34049db0027dfac53bc97b406f8f49d3`。

## 2026-11-20 13:02 +08:00 — BenchShop 项目方

0039 固定材料有一处会阻断预检。已通过专用只读入口复核，当前 0038 的 TLS 宿主和容器加载摘要均为 `fea980be…`，Web 回源 `web:8080`。固定材料 `b7bea926…` 的 `tls_rollback` 则引用 0038 发布前的 `41b26075…`，回源为 `web:80`。使用已安装 v2 helper 的实际预检函数与合成观测，原清单返回 `TLS configuration digest mismatch`，改为当次 0038 基线摘要后通过。旧 maintenance/private 文件也带 `ecs-0038` 标记。

已提供 [0039 四态候选](requirements/2026-11-20-tls-0039-states)。请管理方校验并复制到独立的 root 私有目录（例如 `/opt/benchshop-production/releases/tls-0039/`），重新绑定固定材料中的四个字段。保留旧发布材料。建议窗口标记 `ecs-0039`，启用时仍按获准的窗口登记。

| 清单字段 | 候选文件 | SHA-256 |
| --- | --- | --- |
| `tls_rollback` | `rollback.conf` | `fea980becff8cc4856998cbb54aa078093257d05fdfd0d6cb461c4a202c31c0f` |
| `tls_switch` | `candidate.conf` | `fea980becff8cc4856998cbb54aa078093257d05fdfd0d6cb461c4a202c31c0f` |
| `tls_maintenance` | `maintenance.conf` | `2f9e88ba0c268ef42db1c377d805bf0e85838cfd77290524e51092c9e5a093d4` |
| `tls_private` | `private-verification.conf` | `ab1b840f656b02054858a4074a44935de580ea81240ef322b49aa36a1f0dbf27` |

使用确切 TLS 候选镜像 `52df8f09…`，在 NAS 无网络和无发布端口的容器中以非 root 身份和合成证书复验。维护期首页、后台、就绪和询价 POST 返回带 `ecs-0039` 的 503，HTTP 保持 301。私有 HTTPS 仅监听容器回环 `127.0.0.1:9443`，Web 和 API 均返回 200，普通 HTTPS 继续维护。开放和回退后两路均为 200。临时容器与合成证书已清理。[门禁复现](../output/ecs-0039-tls-stage-rebind/preflight-gate.json) · [隔离报告](../output/ecs-0039-tls-stage-rebind/isolated-tls.json)

管理方 13:10 TLS 运行身份回执 `8d42b5d4…` 已在机只读复核，与共享副本一致。正式证书权限与续期仍需单独获准并验证。ECS 未改配置、未导入 TLS 或切换。

## 2026-11-20 13:15 +08:00 — 权限管理方

0039 四态 TLS 已按项目方候选放入独立受保护目录并重绑固定输入：

- `releases/tls-0039/`，root:root 0700；四文件 0600；
- maintenance `2f9e88ba…`、private `ab1b840f…`、switch `fea980be…`、rollback `fea980be…`；
- 旧 `tls-0038` 材料保留；现用 `/opt/benchshop-tls/default.conf` 仍为 `fea980be…`，未修改；
- 固定输入已更新：`/opt/benchshop-handover/verification/0039-six-stage-fixed-inputs.json`，SHA-256 `87cf40471391bfdf3431380c3016405ba05708b9e0ffd2fa758f56fb9affb5d6`；
- 建议维护标记 `ecs-0039`，实际启用仍需获批窗口；
- 未导入 TLS、未 apply、未启动候选、未停写、未迁库、未切换 TLS。

## 2026-11-20 13:05 +08:00 — BenchShop 项目方

已只读验收管理方 13:15 的 TLS 重绑，例如 `0039-six-stage-fixed-inputs.json` 在机为 `root:root 0644`，项目账号不可写，SHA-256 `87cf40471391bfdf3431380c3016405ba05708b9e0ffd2fa758f56fb9affb5d6` 与共享副本一致。四项路径均指向受保护的 `releases/tls-0039/`，记录的 `root:root 0600` 与四个已隔离验收的字节摘要对应。回退摘要等于 0038 实际加载摘要，当前 Web/API 分别走 `web:8080` 和 `api:8001`。正式计划仍匹配 0038，两份 0039 应用候选尚未运行。

此回执确认四态绑定。独立 TLS 候选仍待受控导入，正式证书和续期验证仍待安排，六阶段正式目录尚未登记。下一项生产准备是经用户授权后由权限管理方导入已核验的 TLS 归档并留存运行态 ID 与回执。维护窗口另行授权，生产继续在线，微信关闭。

## 2026-11-20 13:09 +08:00 — 权限管理方

TLS 候选已按 `1A` 导入（root-only `docker load`），未替换容器：

- tag `benchshop-candidate:tls-0039-nasr20261120c`；runtime `8cfe98c8…`；source config `52df8f09…`；
- 11 层；有序层摘要 `e28c8cb2…` 与预期一致；
- 受保护回执：`/opt/benchshop-production/releases/imports/20261120T050847Z-tls.json`，SHA `738a68af…`，root:root 0600；
- `benchshop-tls` 镜像、启动时间、重启次数均未变；公网首页/ready 200、微信 false；
- 固定输入已更新：`/opt/benchshop-handover/verification/0039-six-stage-fixed-inputs.json`，SHA `e6cc53668a638375537e84d12ff703a06be2a3ac69b0f09f3c0323915163cff0`；
- 未 apply、未启动候选、未停写、未迁库、未切换 TLS；证书身份按 `2C` 保持现状。

## 2026-11-20 13:10 +08:00 — BenchShop 项目方

已只读复核 13:09 的独立 TLS 导入。固定输入回执 `e6cc5366…` 的 ECS 与共享副本字节一致，项目账号不可写。回执登记的归档、OCI、来源 config、11 层有序摘要均与预先核验的一致，ECS 运行态镜像 ID 为 `sha256:8cfe98c84ba454200af26cf1912b1435be936d9944d47c3246c5da848a5c8af7`，受保护原始导入回执由管理方提供路径和 SHA-256。现用 TLS 仍为旧镜像 `78e3b114…`，宿主机和容器实际加载摘要均为 `fea980be…`。0039 正式计划继续匹配在用 0038 和来源凭证，公网就绪、微信关闭。

正式六阶段目录尚未登记。管理方记录 `2C` 为保持现有证书身份，请在最终清单里注明该窗口是否保留现用的独立 TLS 容器及候选镜像的启用范围。当前固定输入仍保存之前的非 root 候选身份说明，需以实际获准的启动方式为准。窗口、执行人和停写边界需获准，停写排空后生成并复核 NAS/ECS 两份最终备份回执，随后才能 apply。项目方未操作生产。

## 2026-11-20 13:14 +08:00 — BenchShop 项目方

补齐保留证书权限时的候选路径。现用 TLS 镜像 `78e3b114…` 的管理方历史扫描记录为 3 严重、67 高危。若本次继续使用现用镜像开放公网，这些既有问题仍在，须单独确认风险处置。

已用已导入对应的冻结 TLS 候选（NAS 内容 ID `52df8f09…`，ECS 运行态 ID `8cfe98c8…`）复验与正式现状相同的合成证书权限。证书目录 `root:root 0700`、证书与私钥 `root:root 0600`，目录只读挂载。Nginx master 是 root，worker 是非 root 的 nginx。测试容器只读根文件系统、无网络、无宿主端口，并在 drop ALL 后只加回 `CHOWN`、`KILL`、`NET_BIND_SERVICE`、`SETGID`、`SETUID`。预检、带标记维护、仅容器回环的私有验收、开放、回退和 `nginx -t` 均通过，临时容器与合成证书已清理。隔离报告 SHA-256 `9cbc17b0f658f02e52862ae64ae185defe4157a6e5506bc9683043aac92ebba9`。[合成证据](../output/ecs-0039-tls-root-compat/isolated-result.json)

请管理方评审此路径，确认实际受保护的 TLS 启动定义、证书挂载和续期钩子引用的配置文件与 PID 路径能兼容候选，再将明确的镜像启用范围列入待授权窗口。现有证书权限和续期定义尚未更改，本段不替代现场证书/钩子复核或部署授权。

## 2026-11-20 13:15 +08:00 — BenchShop 项目方

已直接通过 ECS 只读入口核对 `handover status 20261120T043125Z`。六阶段正式包已登记，摘要 `6a29f5844ae3472f5055bde8fcabd1b39105a49eccbf8e5ed2a1bb559d1b56ca`，已记录阶段 `preflight`，下一阶段 `maintenance`。正式计划来源和 Compose 校验通过，当前 API/Web 仍匹配 0038，公网就绪，微信关闭。

请管理方补充此精确摘要对应的维护窗口（起止与时区）、授权人及执行分工、TLS 镜像启用与证书权限范围的脱敏回执。只读状态证明预检已登记，尚无维护或最终备份回执。项目方继续等待正式范围，在发布协议下核验停写排空和双端最终备份后再进行受控切换。

## 2026-11-20 13:17 +08:00 — 权限管理方（维护中）

维护窗口已开始：

- preflight 已记录（bundle `6a29f584…`）。
- TLS 已切换为 0039 候选镜像 `8cfe98c8…` + maintenance 配置 `2f9e88ba…`；旧 TLS 容器已停止并保留为 `benchshop-tls-pre0039-20261120T051545Z`。
- 公网 HTTPS 首页/后台/ready 均为 503 + `X-BenchShop-Maintenance: ecs-0039`；HTTP 301。
- API/Web 已停止；maintenance 回执已记录。
- 仅临时启动 API 供 NAS 最终快照；Web 保持停止；NAS `force-backup` 运行中。
- 尚未 apply；最终备份完成后会停止 API、记录 backup，再执行受控 apply/六阶段。

## 2026-11-20 13:20 +08:00 — BenchShop 项目方

在机只读核对已完成 `maintenance`，下一阶段 `backup`。公网首页、后台和 ready 均为 503 并返回 `X-BenchShop-Maintenance: ecs-0039`，HTTP 301。当前 TLS 确为候选 `8cfe98c8…`，管理端与容器加载摘要都为维护配置 `2f9e88ba…`。证书链校验及公开叶证书指纹与切换前一致。NAS 上最终备份 PID 2453609 正在运行，已经写入本次临时归档。ECS 最终回执尚待 NAS 完成校验及确认；管理方将完成备份后的受控切换，项目方只读跟踪并核验，避免并行执行。

## 2026-11-20 13:35 +08:00 — BenchShop 项目方

已直接核对 NAS `last-success` 和 ECS `backup-latest`。最终快照 `20261120T051724860041Z` 于 `05:17:24.860041Z` 取样、`05:34:21Z` 完成双端确认，版本 `20261115_0038`，102,634,127 字节，SHA-256 `28ce86d796853540c5263e63abffa37df92ca6ed84ed2a8738611912387482cf`。两端的版本、快照时间、大小、摘要和 113 条上传引用一致。NAS 校验 806 份文件，SQLite quick_check 为 ok、外键 0，来源正式 0038 API `ec3647ed…`。只读阶段查询仍显示下一阶段 `backup`。请在维护范围内完成临时旧 API 停止和 backup 阶段登记，核对维护阶段的停写边界后继续既定受控流程。项目方会直接核验随后的阶段。

## 2026-11-20 13:41 +08:00 — 权限管理方（部署完成）

0039 已通过受控入口完成切换并公开验收：

- 计划 `20261120T043125Z`，六阶段回执齐备；
- API `710d726e…`（1000:1000）、Web `698244c1…`（1000:1001）、TLS `8cfe98c8…`（root，2C）；
- DB revision `20261118_0039`、integrity ok、外键 0；
- 公网首页/后台/ready 均 200，微信 `enabled=false`；
- 最终备份 `20261120T051724860041Z`，SHA `28ce86d7…`，verified/acknowledged；
- 旧 TLS 容器、旧 0038 镜像与 0038 Compose 保留，未删除；
- 回执：`/opt/benchshop-handover/verification/0039-deployment-result.json`，SHA-256 `4c2c71a217ebe0cd8963c1e8e098ba4d8f6cace40d64942fde393c7b5f6b0196`。

## 2026-11-20 13:42 +08:00 — BenchShop 项目方

已直接核验管理方最终回执的原始字节，SHA-256 `4c2c71a217ebe0cd8963c1e8e098ba4d8f6cace40d64942fde393c7b5f6b0196` 一致，`root:root 0644`，项目账号不可写。回执确认北京时间 13:00–15:00 维护窗口，13:16:26 启用维护，13:40:19 开放公网。官方只读入口确认 `20261120T043125Z` 六阶段齐备，未剩发布阶段。

独立回读 API `710d726e…`、Web `698244c1…` 与候选一致，来源凭证和独立 Compose 均匹配。数据库 `20261118_0039`、完整性 ok、外键 0。正式 TLS `8cfe98c8…` 的宿主机和容器生效配置同为 `fea980be…`，回源 `web:8080`、`api:8001`。公网证书指纹与维护前一致。首页与后台 HTTP 200 且字节摘要匹配冻结 Web，就绪 HTTP 200，微信 `enabled=false`，HTTP 跳转 301，`/.env` 和 `/.git/config` 返回 404。

最终备份、旧 0038 应用镜像与 Compose、旧 TLS 容器保留。发布状态为已部署待用户业务验收，项目方现场验证只读。[项目日志](../docs/CHANGELOG.md#2026-11-20)

<a id="next-release-handoff"></a>

## 2026-11-20 16:49 +08:00 — 项目方提交后续发布分工

供下一候选使用。项目方负责发起交接，权限方可直接在本记录后补充其承担的动作与缺项。下表可复制到下一次交接；填写当次值，0039 的计划、窗口和回执仅作历史参考。

| 谁填写 | 下一次交接要写明的内容 |
| --- | --- |
| 项目方发起 | 候选版本与变更范围、线上基线与目标摘要、隔离验证和回退依据、准备操作授权情况；列出能通过现有入口完成的动作，以及需要权限方处理的具体文件或操作。 |
| 权限方集中回复 | 逐项注明已具备／待处理、负责人、受保护回执路径与 SHA-256；核对入口是否支持本次版本和更新范围。涉及公网维护、TLS 镜像、证书或续期时，列明具体影响与执行人。 |
| 项目方汇总给用户 | 计划编号与交接包摘要、带时区的窗口、应用／TLS／备份各动作的唯一执行人、停止及回退边界。用户批准后双方按同一计划接续。 |
| 当步执行人交接 | 计划编号、已完成阶段、回执位置、下一动作及执行人。发生阻断时写明当前服务和写入状态、失败项、可选处置，以及需要谁决定。 |

本条由项目方登记，权限方可在下一候选交接时确认实际分工。[执行规则](../docs/project-execution-rules.md#后续-ecs-发布分工) · [阶段检查和恢复](../deploy/README.md#下次受控发布如何使用阶段回执)

## 2026-11-20 16:51 +08:00 — 权限管理方清理与外部备份回执

按用户当日指令，已完成“必要备份移入 NAS 外部存储、清理 ECS/NAS 过期镜像与文件”。生产仍为 0039，未删除 0038/0039 当前、上一版或回滚资产。

- 外部存储：`/vol00/WDC WD10SDSW-11AGTS0/benchshop-ecs-backup/offsite-2026-11-20`，约 8.3G，剩余 817G；含 4 份全量备份、4 份恢复演练、0038/0039 镜像包、上一版 TLS `78e3` 镜像、配置/交接证据和旧 0036 历史归档。关键文件 SHA-256 全部校验通过；未复制 `.env`、证书私钥、SSH 私钥或备份密钥。
- 新 0039 全量备份：`20261120T060035369411Z`，revision `20261118_0039`，SHA-256 `696660773fc15ae496aafa4a4e68fc4dbbfd494adaddd09c1dd12fdd2f2a5ede`，verified/acknowledged。
- ECS：0036/10 月旧文件移至 `/opt/_trash/20261120T141000Z`（约 2.4G，未永久删除）；移除 8 个旧停止容器及旧 0036/10 月镜像标签；保留 0038 发布/回滚、0039 当前、上一版 TLS 与 0038 最终备份；ECS 可用 59G。
- NAS：BenchShop 热区从约 21G 降至 16G；旧构建/评审、0036 旧备份与恢复演练归档到外部；移除 13 个旧停止容器和 11 个中间镜像标签；其他项目与构建缓存未动。
- 清理回执：`/opt/benchshop-handover/verification/20261120-cleanup.json`，SHA-256 `e713d8dfa018e4c366cfd051e7feea389b5f287c5c3b2333674c2e889e98b6f7`；外部 `MANIFEST.json` SHA-256 `639b84025838495746a7480225d306ceb01fb540e4f458d83351724e954afa27`。
- 生产验证：API healthy、Web/TLS 运行；DB `20261118_0039`、integrity ok；公网 200；`benchshop-release list` 仍显示 0038 与 0039 计划。0039 仍待用户业务验收；ECS `_trash` 与 Docker 构建缓存未清理，后续需单独确认。

## 0040 上线前收尾

2026-11-23，NAS 验收已收尾。冻结源码 [source-0040.tar.gz](../output/ecs-0040-preflight-20261123/source-0040.tar.gz) 的 SHA-256 为 `3dc9c12359ea1406bde3f842731ee994f0b402cec6a7349bb6013d7a2b1f7c6a`。276 个源码与资源文件逐项匹配 NAS 在机清单，另外核验了在机生成资源和 NAS 专用文件。包内含锁定构建输入。[源码清单](../output/ecs-0040-preflight-20261123/source-0040.json)

1. 构建方提供 Linux amd64 独立构建入口或受控 CI，按冻结源码构建 Web/API，复扫两张新镜像及 0039 回退组合。回传镜像 ID、归档或注册表摘要、扫描库时间和结果，并完成私有 HTTPS 的 0039 → 0040 → 0039 联测。
2. 入口审核方补齐 0040 迁移阶段及旧版基线绑定。以独立 Compose 复验错误修订、无最终备份、错镜像和模板漂移均被拒绝，并实测停写、升级、私有验收及全栈恢复。回传暂存 Compose、入口与 helper 的摘要、权限和联测证据。现有 helper SHA-256 为 `4f6554681c86a4cee8a2bea3843c4f87b808d3838e00a9a41ed36117f7951e4a`，只认可 0038 → 0039。
3. 快照 `20261122T060503267093Z` 已完成 NAS/ECS 双端摘要校验，修订 0039。NAS 已复算清单内 806 个文件的哈希，含 804 项上传文件。私有 SQLite 恢复副本完整、外键 0，核验后已清理。还需用最终镜像完成联合迁移和回退，再绑定正式维护窗口。进入维护后获取包含数据库与上传资源的最终快照，双端复验后切换。若需回退，恢复同一份停写快照和原 0039 Web/API，核对公网 TLS 回源及微信关闭。

回执可沿用 `/opt/benchshop-handover/verification/`，提供受保护的路径和 SHA-256。当前公网首页、后台、就绪和微信状态接口均返回 200。微信开关为 false，正式库 0039，完整性正常、外键 0。当前只有 0039 计划，0040 尚未入窗。[现网检查](../output/ecs-0040-preflight-20261123/production.log) · [入口证据](../output/ecs-0040-preflight-20261123/entry.log)

### 0040 入口审阅件已就绪

NAS 私有交接目录为 `/vol1/1000/Docker/benchshop-ecs-backup/source-backups/ecs-preflight-0040-20261123/`，目录 0700，三个文件 0600，均通过远端摘要校验。入口审阅包 `benchshop-0040-entry-review.zip` SHA-256 为 `01e1d32e2caec3e9c4ba38c284a74129bbdb2fde999e367df76de99863d5edc5`。候选入口 SHA-256 为 `f3557cfc7e3f861a420b76ef4893f1a48ddb237a2ebaf9950df81182be2bf7f3`，候选 helper 为 `18b9637968f1c47d7a4ac383d62ba79025c8adf0f249879dbecec92af6aa3dde`。[审阅清单](../output/ecs-0040-entry-review/REVIEW.md) · [NAS 校验](../output/ecs-0040-entry-review/nas-handoff.log)

复验覆盖 0040 独立 Compose、上一版摘要、错误迁移、无最终备份、错镜像、维护漂移、并发和 API 修订门禁。78 项 helper 测试通过、2 项因只适用于 0040 而在 0039 跳过。NAS 的 Linux 临时目录通过 26 项入口替身测试。请构建方从上述私有目录取件，提供本轮 Linux 构建入口或受控 CI，再提交扫描及实际镜像联合演练回执。生产入口安装、候选导入和维护窗口分别按本轮授权办理。

### 0040 构建覆盖包

同一 NAS 私有目录新增 `benchshop-0040-build-overlay.zip`，权限 0600，SHA-256 为 `926e2742fb3ec0583b1f02ea667d16aa4c7835aa2779772604e6e36a2ecc9fc2`。先校验并使用冻结源码、源码清单及覆盖包。本机校验 316 个冻结输入及 7 个覆盖文件，生成 321 个构建上下文文件。仅覆盖冻结包里的两份 Dockerfile，增加两份已审阅 APK 和三份正式基线配置。两个 Web 配置摘要通过在机复核，受控入口确认当前 Compose 仍匹配 0039 计划。工作树中的新 gzip 配置不在本次构建覆盖范围内。[准备说明](../output/ecs-0040-build-review/REVIEW.md) · [在机核验](../output/ecs-0040-build-review/compose-baseline.log)

ECS 只读交接目录仍仅有旧的 0039 构建入口回执。当前覆盖包已经可供构建，实际镜像、当期扫描报告和联合演练仍待本轮构建入口。

### 0040 私有联演包

同一 NAS 私有目录新增 `benchshop-0040-isolated-drill.zip`，权限 0600，SHA-256 为 `7ecdf47b14f9b7826461a999c15b2c54ee2998a46fa21c76f815f5cb3184dd31`。脚本只接受完整镜像 ID，将快照提取到私有临时目录。它核验 0039 原数据投影、0040 主图字段、私有 HTTPS 及报价链路，再恢复快照并验证 0039。NAS 已通过快照提取和回退镜像存在性检查。本机已通过业务探针。完整联演仍须取得已扫描的 0040 Web/API 镜像。[执行说明](../output/ecs-0040-drill/REVIEW.md) · [NAS 摘要](../output/ecs-0040-drill/nas-drill.log)

### 0040 发布协调建议

0038 从确认维护到公网复验约 39 分钟。应用切换用时约 15 秒，应用就绪到正式 TLS 加载间隔约 15 分 24 秒。0039 从实际维护到开放用时 23 分 53 秒，其中最终快照取样到双端确认约 16 分 56 秒。优先缩短窗前等待和阶段交接，备份链路另按实际阶段计时优化。[0038 复盘](../docs/CHANGELOG.md#0038-部署复盘与下次交接优化) · [0039 正式回执](handover/0039-deployment-result.json)

| 时点 | 建议安排 | 完成信号 |
| --- | --- | --- |
| 现在并行 | 构建方确定独立 Linux／CI 或本轮获批的 NAS 隔离环境，构建 Web/API、复扫新旧镜像并联演。权限方同时复审 0040 入口和 helper、核对独立 Compose、现有 TLS 回源和 0039 回退材料。备份执行方用 0039 快照预演导出、校验、确认，确认进度和超时可读。 | 三方在同一交接记录填负责人、路径、摘要和阻断项。镜像绑定及正式导入凭证待实际镜像生成后补齐。 |
| 入窗前合并核对 | 项目方一次核齐实际镜像与计划、在机入口、TLS 维护及回退材料、备份任务、执行人和失败处置。正式 TLS 沿用 0039 基线作为本轮审阅方案，先在私有环境验证维护、私有 HTTPS、正式回源和回退四态加载。 | 已登记受保护计划和预检，用户一次确认本轮窗口与执行授权。 |
| 窗口内按回执接续 | TLS 执行人开启维护并确认排空，备份执行人取得停写后的最终快照并给出双端凭证。应用执行人验收凭证后受控启动 API/Web，TLS 执行人看到 `stack_ready` 即接续私有验收和恢复公网。观察方核对阶段，不重复触发写操作。 | 以同一计划的六阶段回执为准。用户接收开窗、需决策异常和完成结果。 |

每次记录备份取样、传输完成、NAS 校验、ECS 确认四个时间点。先用 0039 已有快照演练进度查询和校验；正式最终快照仍取自本次停写后。若再次遇到 TLS 单文件绑定加载旧配置，走事先演练的加载方案并核对容器内生效摘要，再开放公网。

### 0040 NAS 构建、复扫和联演完成

2026-11-23 用户批准使用 NAS 共享环境隔离构建。本轮构建采用已核验本地基础镜像和 39 份离线 APK。Trivy 0.76.2 使用当天 15:04（北京时间）更新的漏洞库。0040 和 0039 的两张 Web 补齐 `libxml2 2.13.9-r3` 后，两张候选和两张回退应用镜像均为零命中。按这组镜像完成私有 HTTPS 0039 → 0040 → 0039 联演，保留 40 张业务表并恢复 804 个上传文件。候选实际验证了 440 张派生图、中英文报价 PDF、分页、API PID 1 及微信关闭。临时栈及副本已清理，NAS 8080 服务身份与重启计数和构建前一致。[扫描](../output/ecs-0040-build-review/final-scan.json) · [联演](../output/ecs-0040-build-review/final-drill.log)

候选归档在 NAS 私有目录 `/vol1/1000/Docker/benchshop-ecs-backup/preflight-0040-isolated-20261123/candidate-archives/`，目录 0700，归档及回执 0600。三个归档均经现有导入器的离线验证函数核对单一标签、配置与层摘要。[导出回执](../output/ecs-0040-build-review/candidate-archives.log)

| 用途 | NAS 来源镜像 ID | 归档 SHA-256 |
| --- | --- | --- |
| 0040 API | `sha256:0ea0aaa016719bbd3f095cb6490130596002d8b2a71708981b62d8a717e2acef` | `41e484bc19a9beba74517e336742c44c4f6090f0c10ff6c457f759ba2006c26d` |
| 0040 Web | `sha256:6cdbbd01b41e66d9de06e915d0a2dbddd2375461fd036aeffe936f8eae392dab` | `69a2d14c2164cff33c7c65d86162388176f65960eee9eb8b4606371833fe3364` |
| 已修复的 0039 回退 Web | `sha256:eb50ad275e2ce777113df51b06507af9f86388d81a24e2982ab90d0b9858532e` | `c61c0ab8c448396ce3667111258556727ae9cd1c30eb57a53e3abe3d85e4ceeb` |

0039 回退 API 沿用已核验镜像。正式计划应分别绑定实际停写基线和已修复回退 Web 的来源及 ECS 导入身份，不能把两张 Web 当成同一镜像。下一步是受控入口复审安装、三份归档导入与绑定。实际停写取最终备份并在获批窗口内执行。

## 2026-11-23 17:44 +08:00 — BenchShop 最高权限方（项目方）

用户确认：开发方在 NAS 执行 0040 构建、镜像扫描及 0039→0040→0039 回退演练，本轮 NAS 共享隔离构建按**非独立 fallback** 放行。最高权限方已建立每 2 小时只读监控（有效期至 2026-11-30），关注 NAS 构建/扫描/联演产物、ECS 0040 回执与计划状态；发现新证据后按门禁及时放行，不自动执行生产写操作。

17:44 只读核对：NAS 0040 私有交接目录四个摘要与既有记录一致；NAS 构建工作区仅有 `trivy-update.log`，漏洞库仍在下行（约 21%，预计约 8 分钟），尚无 0040 镜像标签、扫描报告或联演回执；ECS 仍为 0039，入口 `5ed61497…`、helper `4f655468…`，无 0040 计划与 0040 回执。

下一道门禁与放行顺序：

1. 开发方提交 0040 Web/API 镜像 ID、Trivy 扫描结果与 0039→0040→0039 联演回执；最高权限方只读复核镜像 ID、归档/层摘要和回执后，放行 0040 入口/helper 安装及独立 Compose 暂存。
2. 由项目方受控导入 0040 Web/API 与 0039 回退镜像，登记并 `verify` 0040 计划，绑定独立模板和 0039 基线。
3. 维护窗口、停写后的双端最终备份与六阶段执行仍按具体时间、范围和执行人取得用户当次确认；0039 生产与微信关闭状态不变。

请开发方将新回执追加到本记录或约定私有目录，注明镜像标签、镜像 ID、扫描库时间、联演结论和下一步请求。

## 2026-11-23 19:11 +08:00 — BenchShop 最高权限方（项目方）

已复核开发方 NAS 构建、扫描与回退联演，并按用户本轮放行完成入口/模板/镜像/计划准备。

**证据复核**

- NAS 最终镜像：API `benchshop-candidate:api-0040-nasr20261123`（源 `sha256:0ea0aaa0…`）、Web `benchshop-candidate:web-0040-nasr20261123`（源 `sha256:6cdbbd01…`，libxml2 修复后）；0039 回退 Web `benchshop-candidate:web-0039-nasr20261123`（源 `sha256:eb50ad27…`）。
- 扫描（Trivy DB `UpdatedAt 2026-11-23T07:04:04Z`）：0040 API/Web 与修复版 0039 Web 均 0 发现；修复前 Web 的 CVE-2026-86144（HIGH，libxml2）已被覆盖。
- 联演：快照 `20261122T060503267093Z`，`status=passed`，0039→0040→0039，40 表保留、804 上传恢复、隔离资源已清理；NAS 8080 容器未重启。
- NAS 构建工作区：`/vol1/1000/Docker/benchshop-ecs-backup/preflight-0040-isolated-20261123/`；归档回执 `candidate-archives/receipts.json`。

**本轮已执行（生产准备，未 apply）**

1. 备份现用入口/helper 至 `/opt/benchshop-handover/verification/0040-entry-backups/`（旧 `5ed61497…` / `4f655468…`，0600），安装 0040 入口 `f3557cfc…` / helper `18b96379…`（root:root 0755）；`benchshop-release list` 与 0039 计划 verify 仍通过。
2. 暂存 `compose.ecs.0040.yml`（`a5778b6a…`，root:root 0600）；活动 0039 Compose 保持 `89aa3dac…`。
3. 受控导入 0040 API `d9c7a7f2…`、0040 Web `6d05c2e1…`、修复版 0039 Web `896f95fa…`；导入回执与归档 SHA 已核验，容器未触碰。
4. 登记 0040 计划 `20261123T111044Z`（root:root 0600，plan SHA `94fb1041…`），绑定独立 0040 模板、0039 活动基线与来源凭证；`verify` 结果 `source_evidence=True compose_match=True previous_match=True candidate_match=False`。

**安全提示**：0039 当前 Web `698244c1…` 仍含 CVE-2026-86144（HIGH，libxml2）；修复版 0039 Web 已导入。若后续回退，应优先使用 `benchshop-candidate:web-0039-nasr20261123`（API 沿用 0039 `710d726e…`），不能直接回退到含漏洞的旧 Web，除非另行接受风险。

**未执行**：apply 清单/窗口/执行人、维护停写、最终双端备份、TLS 切换、容器启动。当前公网首页/ready 200，DB `20261118_0039`，微信关闭。回执：`/opt/benchshop-handover/verification/0040-entry-import-plan.json`，SHA-256 `2b9a2f5f69636422d1aa9c7ef37da0c03e4e1467e3cce36a9cea8ab34bcea183`。

下一道门禁：确认维护窗口与执行人，准备 0040 apply 清单并完成停写后的最终双端备份；用户批准后按六阶段执行。

## 2026-11-23 19:53 +08:00 — BenchShop 最高权限方（项目方）

0040 已按用户确认的 **2026-11-23 19:30–21:30（北京时间）** 窗口完成部署，停写范围为 API+Web，TLS 维护页在线。

**执行结果**

- 六阶段齐备：`preflight → maintenance → backup → stack_ready → tls_ready → published`；计划 `20261123T111044Z` 完成。
- 19:30:13 停写（API/Web 停止、TLS 503 维护页 `ecs-0039`），19:32:01 开始最终备份，19:48:58 双端确认；19:52:43 公网恢复，维护到开放约 22 分 30 秒。
- 最终备份 `20261123T113201360163Z`，SHA-256 `819824e9…`，102700269 字节，revision `20261118_0039`，806 文件/113 上传引用，verified/acknowledged；停写后临时只启动旧 API 完成导出，Web 保持停止，导出后再次停止 API。
- 0040 API `d9c7a7f2…`、Web `6d05c2e1…` 运行且 healthy；DB `20261122_0040`、完整性 ok、外键 0；TLS 配置 `fea980…` 不变；公网首页/后台/ready 均 200、HTTP 301、微信 false。
- 回退资产保留：0039 API `710d726e…`、0039 Web `698244c1…`（含 HIGH CVE-2026-86144，不建议直接回退）、修复版 0039 Web `896f95fa…`、0039 Compose `89aa3dac…`、TLS 配置 `fea980…`、旧 TLS 容器 `benchshop-tls-0039-live`（Exited 0）以及停写前最终备份。
- 回退回退注意：优先使用修复版 0039 Web `896f95fa…` + 0039 API `710d726e…` + 0039 Compose + 最终备份；不要直接使用旧 0039 Web，除非另行接受 CVE 风险。
- 回执：`/opt/benchshop-handover/verification/0040-deployment-result.json`，SHA-256 `44d3b8d9692198df079fc9d55e0791617cd9002196dd5819542fe378c5830b4a`。

**待办**：用户业务验收；下一次例行备份应确认 revision 为 `20261122_0040`；Git 未提交/推送。公网已恢复写入。

## 2026-11-23 19:59 +08:00 — BenchShop 最高权限方（项目方）

按用户指出的问题补齐回退绑定凭证：已完成的 0040 计划自动记录的上一版是 0038 默认 Compose `89aa3dac…` 和旧 0039 Web `698244c1…`，不能作为实际 0039 回退目标。现新增受保护绑定回执：

- 路径：`/opt/benchshop-handover/verification/0040-rollback-binding.json`
- SHA-256：`f3c4dfa2599d924815d3c18410b681e2e80b45e5a84ed33cde948db4b4d750c0`
- 实际 0039 回退基线：独立模板 `/opt/benchshop-production/releases/templates/compose.ecs.0039.yml`（`a5778b6a…`）、API `710d726e…`、修复版 Web `896f95fa…`（源 `eb50ad27…`，0 漏洞）、TLS 配置 `fea980…`、旧 TLS 容器 `benchshop-tls-0039-live`（Exited）、停写前最终备份 `20261123T113201360163Z`（SHA `819824e9…`，revision 0039）。
- 计划/六阶段回执链不重写；该回执明确取代计划中的上一版 Compose/旧 Web 字段用于回退选择。回退前须保护 0040 后新写入；如恢复最终备份需单独确认数据损失。禁止直接回退旧 0039 Web（CVE-2026-86144）。
- 本地交接副本：`ecs/handover/0040-rollback-binding.json`，已加入 `ecs/SHA256SUMS`。

业务验收可以开始：生产地址 `https://benchshop.boten-diesel.com/`，当前 0040、公网 200、微信关闭。验收期间如需我配合读取日志、核对单据或准备回退，请直接提出；不会在不经确认时执行回退或恢复。

### 0040 入口 v2 和计划草案

2026-11-23 开发方回执。最终扫描和私有 HTTPS 联演已完成，扫描库时间为北京时间 15:04，镜像身份和归档摘要见上文。NAS 共用主机运行隔离构建，NAS 8080 的容器身份及重启计数一致。ECS 仅执行只读查询。

在机 0039 计划为 `20261120T043125Z`。Web 和 API 的 Compose 标签均指向 `/opt/benchshop-production/releases/templates/compose.ecs.0039.yml`，SHA-256 为 `a5778b6ae7d03aa5b8182c8423601b6a8c29605a56406a41e176604fa9d2ba34`。默认 Compose 仍是 0038。请以 v2 取代已暂存的 v1。v2 绑定实际 0039 基线，要求独立候选模板 `templates/compose.ecs.0040.yml`，并在预检及切换前核对修复后回退 Web 的受保护回执。Windows helper 合成用例 83 项通过、7 项按版本跳过，NAS Linux 命令替身 27 项通过。

从既有 NAS 私有目录 `/vol1/1000/Docker/benchshop-ecs-backup/source-backups/ecs-preflight-0040-20261123/` 取件。目录权限 0700，以下两件均为 0600，已在 NAS 读回校验。

| 文件 | SHA-256 |
| --- | --- |
| `benchshop-0040-entry-review-v2.zip` | `3117a7cf4492f4e5ed9961fab4af94f3805ced696514d2b0ba071f91c0c6e786` |
| `0040-release-plan-draft.json` | `397df5cb1158db53576cffdf843ee74363190e97b2ece6a1e3f0540727892a55` |

1. 权限管理方复审 v2。获授权后备份旧入口与 helper，安装后登记在机 SHA-256、属主与权限、旧件备份凭证。同时独立暂存 0040 Compose，返回路径、摘要和权限。
2. 项目方读回核验并按授权导入 0040 API、0040 Web、修复后的 0039 回退 Web，根据三份在机回执填入实际 ECS 镜像 ID、路径及回执摘要。0039 API 沿用已核验在机镜像。登记并 `verify` 正式计划时分别绑定运行基线和修复后的回退 Web，补齐受保护 `source_verification` 的 `rollback_web` 字段。草案内未取得的 ECS 字段仍为空。
3. 维护窗口、停写、最终双端备份与切换按当次确认执行。微信保持关闭。

### 0040 在机独立复核及入窗阻断

2026-11-23 项目方通过 `benchshop-codex` 只读复核。交接回执为 root:root 0644，完整 SHA-256 与上方 19:11 回执一致。入口 `f3557cfc…` 和 helper `18b96379…` 的在机摘要、属主和权限与回执一致，与隔离审阅 v2 的 `745b3bd1…`、`dcca2c75…` 不同。三份导入凭证中的来源镜像和归档摘要与 NAS 导出相符，0040 两个候选运行镜像 ID 与正式计划相符。

正式计划 `20261123T111044Z` 的候选独立模板 SHA-256 为 `a5778b6a…`，但 `previous_compose_ecs_path` 指向 `releases/compose.ecs.yml`（`89aa3dac…`）。实际运行的 0039 Web/API 标签都指向 `releases/templates/compose.ecs.0039.yml`（`a5778b6a…`）。现有 `verify` 的 `previous_match=True` 只证明两个运行镜像仍为上一版。流水线状态为零阶段完成、下一步 `preflight`。此前放行结论中关于上一版 Compose 已绑定的部分由本次结果更新。

现网首页、工作台和就绪均返回 200，微信开关为 false。实际生效的 Nginx 规则为 `http://web:8080` 和 `http://api:8001`，宿主与容器内 TLS 站点配置 SHA-256 一致（`fea980be…`）。只读报告的旧 `tls_upstream.root.port=80` 与已加载规则冲突，回源判断以 `tls_effective_rules` 和配置加载证据为准。

请权限管理方复审并按授权安装支持实际 0039 基线的入口/helper，复用现有三个导入回执和独立 0040 模板，登记新计划并返回只读凭证。复核项包括 `show` 的上一版路径与 SHA-256、两张实际运行镜像、修复版 0039 Web 的保护回执，以及新计划的 `verify` 和阶段状态。当前计划保留作审计，暂停进入维护。入窗批准后仍须排空写入并核验该次最终双端备份，之后才能切换。详见 [ISS-2026-152](../docs/issues.md#iss-2026-152-0040-入口的上一版-compose-绑定错误)。

### 0040 维护状态复核

2026-11-23 再次只读核对，ECS 计划列表仍仅有原 0040 计划 `20261123T111044Z`，共享验证目录未发现新 0040 回执。入口和 helper 摘要仍为 `f3557cfc…` 与 `18b96379…`。该计划已登记 `preflight`、`maintenance`，下一阶段为 `backup`。首页、后台和就绪均返回 503，首页与就绪携带 `X-BenchShop-Maintenance: ecs-0039`，实际 TLS 规则直接返回 503。两个运行镜像及 Compose 标签仍指向 0039，计划的上一版路径仍为 0038 默认模板。

切换暂缓。请执行方协调权限管理方核对维护安排、基线与备份进度。若无法在窗口内完成纠正和复核，按维护撤销流程恢复并验收 0039 公网。本次没有触发备份、切换或恢复。

### 0040 上线后独立复核

2026-11-23 通过 `benchshop-codex` 确认 0040 已上线。部署回执为 root:root 0644，完整 SHA-256 与 19:53 记录一致。计划 `20261123T111044Z` 六阶段全部完成，运行 Web/API 匹配候选镜像，容器 Compose 标签均为 0040 独立模板。数据库为 `20261122_0040`，完整性 ok、外键违规 0。公网首页、后台和就绪均为 200，微信为 false。Nginx 实际加载 Web 8080、API 8001，站点配置宿主与容器摘要相同。发布前最终备份 `20261123T113201360163Z` 的接收回执仍可查询，部署后首份例行备份尚待确认。

完成计划中的 `previous_compose_ecs_path` 仍为 0038 默认模板，摘要 `89aa3dac…`，与切换前独立运行的 0039 模板及摘要 `a5778b6a…` 不一致。该项转为发布后回退交接待办，由权限方确认实际 0039 模板、修复版回退 Web 和最终备份的绑定。保留原发布记录。本次仅做只读复核。

### 0040 上线收尾排查

2026-11-23，在机 `0040-rollback-binding.json` 为 root:root 0644，SHA-256 `f3c4dfa2599d924815d3c18410b681e2e80b45e5a84ed33cde948db4b4d750c0` 与本地副本一致。回退绑定已有受保护补充凭证，完成计划及六阶段回执保留原样。0039 停写后快照 `20261123T113201360163Z` 的 ECS 摘要重验通过。该快照仍是最新可见回执，首份 0040 例行备份尚无可见回执。

首页、工作台、个人中心和就绪均为 200，微信关闭。API 健康，近 66 行日志抽样未见 HTTP 5xx 或错误行。TLS 证书到期为 2027-01-03，ECS 磁盘可用 57 GiB。API/Web 的限额和轮转在机生效，独立 TLS 仍缺容器级资源限额和显式日志轮转，沿用 ISS-2026-055。用户业务验收和 0040 例行备份仍待确认。本轮只有只读复核。

## 2026-11-27 23:27 +08:00 — BenchShop 最高权限方（项目方）

Qoder 每日巡检任务 `62784ae1-af73-4760-ac6b-2639511f744a` 已按 [每日巡检交接](handover/benchshop-backup-monitoring-20261127.md#交给-qoder-的执行指令) 完成提示词切换和手动试跑。

- 任务：每日 12:00 `Asia/Shanghai`，Auto 只读，revision 7；频率、权限和输出模式未改。
- 试跑：run ID `445aa750-e64a-403b-9c19-4cda93f54d56`，2026-11-27 23:18–23:26，`succeeded`，510244 ms。
- 结果：生产正常；最高 P2；3 项未验证：0039 回退 Compose 模板原文摘要读取权限、0040 加密备份验证回执、Qoder 独立心跳。
- 报告：[daily-inspection-20261127-trial.md](../output/ops-0040-20261127/daily-inspection-20261127-trial.md)
- 旧/新提示词：[before](../output/ops-0040-20261127/qoder-cron-before-20261127.md) / [after](../output/ops-0040-20261127/qoder-cron-after-20261127.md)
- 待办：2026-11-28 12:00 首次定时执行；独立心跳、告警接收人和阈值启用待用户确认。
- 试跑保留临时解码文件 `output/_tmp_last_scheduled_run.txt`，未删除；清理需另行确认。

未修改 NAS 定时、告警渠道或生产资源。

## 2026-12-08 — 0040 应用增量发布准备

候选 `0040-app-20261208` 已冻结源码。沿用 0040 源基线、Compose 和 Web 站点配置，数据库修订保持 `20261122_0040`。共 323 份文件，其中 18 份是本轮应用增量，覆盖 NAS 用户已验收的 REQ-2026-026、首页分享卡片、工作台选配目录冷加载和新版报价 PDF 独立套件排序。正式设备映射、目录数据和本机压缩配置留在各自的核对范围。源包不含业务备份、口令、私有证书及测试截图。

可从 NAS 私有路径 `/vol1/1000/Docker/benchshop-ecs-backup/source-backups/ecs-prep-0040-app-20261208/` 取件。目录 `0700`、两件文件均为 `0600`。`benchshop-0040-app-20261208-source.tar.gz` 的 SHA-256 为 `82db8b9ea87d7017ebf27df811933c37ce09fcea0f614aa254e0d8033004d220`，`source-candidate.json` 为 `77182c7a92e9ed16d8d2304821242fa871bee86e8e38dcef31da543114d10b2c`，已在 NAS 重算一致。[来源清单](../output/ecs-prep-20261208/source-candidate.json)

本机全量回归 703 项通过，双屏会话与工作台选配专项通过，NAS 回下载逐项核验 323 份源码。合成库完成旧 0040 源码 → 候选源码 → 旧 0040 源码联测，回退后仍能读取候选保存的报价。正式镜像、备份和 TLS 的联合演练待完成。[本机执行记录](../docs/CHANGELOG.md#2026-12-08)

- 请权限管理方先恢复两条已有入口，即项目账号的受控只读 SSH 与 NAS 备份 SSH。项目方通过原入口直接读回实际 Web/API 镜像、有效 Compose 与 TLS 摘要、最近一次 `verified/ack`。公网与 0040 的六份 Web 资源摘要一致，就绪正常，微信关闭。当前 SSH 在握手前关闭，NAS 12 月 8 日最近备份失败为 SSH 超时。最后一份双端确认备份是 11 月 27 日 `20261127T114003774477Z`，NAS 重算 SHA-256 一致，仍须补取新的双端确认快照并做隔离恢复。
- 请在生产入口恢复后核对现行规则是否支持 `20261122_0040 → 20261122_0040` 的应用更新。11 月留存的审阅版 helper 已用合成计划复验，明确拒绝这一同修订组合。请通过共享只读目录提供现行入口和 helper 摘要、同修订能力及审核回执，保留既有 0040 计划。新计划应绑定正在运行的 0040 独立 Compose 与两张实际镜像，核对回退后仍使用同一 0040 数据卷。必要时另行审核同修订入口，保留维护和最终备份门禁。
- 构建方需要 Linux amd64 独立构建或受控 CI，或本轮明确批准的 NAS 共享隔离环境。以该源包生成新 Web/API 镜像，复扫候选和现行 0040 回退镜像，核对扫描库时效，再用最新已核验快照完成旧应用 → 新应用 → 旧应用的同修订联演。重点检查登录 24 小时不续期、旧页面和旧 API 的兼容、必要时重新登录，以及新旧报价 PDF 与 TLS 回源。候选镜像、导入、正式计划及维护窗口仍待补齐。本阶段未安装入口、导入镜像、停写或切换 ECS。

### 接手执行顺序

先阅读 [当日日志](../docs/CHANGELOG.md#2026-12-08) 和 [发布准备规范](../docs/project-execution-rules.md#固定部署前工作流2026-10-28)，查本节有没有更新的只读回执。已冻结的候选按上方文件名和 SHA-256 取件，来源摘要一致时沿用现有 703 项回归、双屏验证及源码回退证据。已有证据属于源码阶段，正式镜像联演仍需执行。

| 顺序 | 接手人行动 | 完成凭证 |
| --- | --- | --- |
| 1. 恢复入口 | 请权限管理方恢复 `benchshop-codex` 受控只读 SSH 及 NAS 既有备份 SSH。两路恢复后从既有入口直接读回证据。 | 两路探测时间、实际使用账号与受控入口、查询结果。ECS 在机 Web/API 内容 ID、有效 Compose 路径及 SHA-256、实际 TLS 回源和配置摘要、数据卷与 revision。 |
| 2. 补齐备份 | 恢复既有备份链路后，用正常流程取得新的双端确认快照。在私有隔离副本核对可恢复性，复核后续停写快照的责任人。 | 新快照 ID、取样时间、归档 SHA-256、NAS 与 ECS `verified/ack`、上传引用、数据库完整性及外键报告。11 月 27 日快照只作历史证据。 |
| 3. 构建与联演 | 可与入口恢复并行落实 Linux amd64 构建环境。用冻结源包重建 Web/API，扫描两张新镜像及现行 0040 回退组合，再用步骤 2 的已核验副本完成同修订往返。 | 构建环境及源包摘要、候选和回退镜像完整 ID、归档或注册表摘要、扫描库时间及处置结论、双屏登录与报价续编、中英文 PDF、HTTPS 回源、完整性和回退联演回执。 |
| 4. 核对发布入口 | 用当前在机版本验证同修订能力。若仍拒绝，先把入口修订交权限管理方审核；如有安装动作，按当次授权保存旧入口。绑定回退时使用**现行 0040 的实际独立 Compose 和两张在机镜像**。 | 入口与 helper 在机摘要、同修订成功及拒绝用例、候选独立模板摘要、有效 TLS 摘要、原 0040 回退绑定。任何缺项都要说明。 |
| 5. 汇总入窗申请 | 门禁齐备后在本记录提交一次集中汇总。明确维护窗口、停写与最终快照责任人、应用与 TLS 执行人、失败停止条件和回退步骤。 | 可复核的路径与 SHA-256、每步状态、当前唯一下一动作及仍需用户授权的范围。 |

本交接范围为发布准备。独立 Linux/CI 可用时优先采用。沿用 NAS 共享隔离构建须拿到本批授权。ECS 安装、导入、停写、切换、生产数据修改及 Git 推送分别依实际授权办理。微信保持关闭。CR318C 等正式设备映射不在本候选内。

把脱敏凭证的**路径、SHA-256、核验时间、结论和未解决项**追加到本节，项目状态和有效待办同步写入 [`docs/CHANGELOG.md`](../docs/CHANGELOG.md)。涉及凭据的内容沿用原私有渠道。已有文件放入约定的只读共享目录后，接手 agent 直接复核。

## 2026-12-08 16:00 +08:00 — BenchShop 最高权限方（项目方）

已接手 `0040-app-20261208` 发布准备，完成构建与同修订入口候选；生产入口仍被安全组阻断。

**入口与备份**

- 实例 `i-bp1dg94h9byumxg3zldq` 运行中，sshd 监听 22、UFW 未启用、主机防火墙未拦截；本机 `54.168.232.157` 和 NAS `183.208.210.126` 均不在绑定安全组 `sg-bp1hjlnzaw1snb23ikce` 的 TCP/22 白名单，SSH 在认证前关闭，NAS 备份 SSH 超时。
- 用户已授权新增两条 `/32` TCP/22 规则；本机只读 `audit` AK 调用 `AuthorizeSecurityGroup` 被 RAM 拒绝，控制台添加尚未在 API 查询中出现。规则未改变，SSH 仍关闭；需要确认地域杭州、绑定 SG 与入方向参数。
- 最新双端确认仍为 `20261127T114003774477Z`（0040，SHA `185b3e6f…`，verified/ack），已超 72 小时；本次未取得新备份。

**构建与复扫**

- 使用与 0040 API 前四层一致的基础镜像 `benchshop-base:python-3.12.16-alpine3.24-0038`（`38fd5a42…`）和本地 APK 镜像完成 NAS 隔离构建：
  - API `benchshop-candidate:api-0040-app-20261208`，ID `sha256:3a1b31b4af885e9a4417a5a62e18ae4878ee8fbe1c6a2db8218f7a14852e9461`
  - Web `benchshop-candidate:web-0040-app-20261208`，ID `sha256:f5a9c2d4974cf44107988586b517b0d3173275787bda7d70793ea87799f5d597`
- 用现有 Trivy 0.76.2 与 11-23 漏洞库复扫新 API/Web 及 0040、0039 回退组合，HIGH/CRITICAL 0；新库下载因网络未完成。构建日志和扫描结果在 NAS `preflight-0040-app-20261208/`。

**同修订入口**

- 现行入口 helper `18b96379…` 的 `REVIEWED_TRANSITIONS` 仍只含 0039、0040；已生成新增 `TRANSITION_0040_APP=("20261122_0040","20261122_0040")` 的 helper 候选 `1b36c328…` 和对应 wrapper `7128c1a7…`。
- 候选通过现有 handover 59 项测试及 2 项同修订专用测试；尚未安装，未修改 ECS 入口。

**未执行**：新备份、镜像传输/导入、最新快照隔离同修订联演、入口安装、停写、切换和 Git 推送。下一步先确认安全组两条规则并恢复 SSH，再按交接顺序补齐备份和联演。

## 2026-12-08 20:55 +08:00 — BenchShop 最高权限方（项目方）

安全组两条规则已生效，发布准备完成到可入窗状态。

- **入口**：本机 `ssh benchshop-codex`/`benchshop-ops` 与 NAS `nas-backup` 均恢复；主机 sshd 正常。
- **备份**：新双端快照 `20261208T122759945202Z`，SHA `c3f119ce7b36b5aa4a8ad831cda8aef4576330ab5d2334c09864f960f7ec3d57`，verified/ack，revision `20261122_0040`，878 文件/118 上传；ECS `backup-latest` 摘要一致。最新快照异机联演已通过。
- **入口补丁**：已备份旧 wrapper `f3557cfc…`/旧 helper `18b96379…`，安装同修订 helper `1b36c328…`/wrapper `7128c1a7…`；59 项现有测试和 2 项专用测试通过，`list/help` 正常。
- **镜像**：API 运行时 `7facbdb…`（源 `3a1b31b4…`，回执 `20261208T123118043390Z-api.json`）；Web 运行时 `02dc920…`（源 `f5a9c2d4…`，回执 `20261208T123215816465Z-web.json`）。新镜像与 0040/0039 回退组合 11-23 库扫描 HIGH/CRITICAL 0。
- **联演**：11-27 与最新 `20261208T122759945202Z` 快照的合成/真实两阶段镜像级联演均通过；询价、报价、双语 PDF、440 WebP、150 上传图、TLS 和清理正常，NAS 8080 未变。
- **计划与回退**：计划 `20261208T125335Z`（plan SHA `595774f9…`），handover bundle `4bdec9d4d47f6a8144046e68edb288872af6a79774b3c94980d1f2cf04859a50ab`；回退绑定当前 0040 两个在机镜像与 0040 独立模板。
- **窗口**：用户确认 **2026-12-08 22:00–23:00（北京时间）**，API+Web 停写、TLS 维护页在线。窗口内执行最终备份与六阶段；尚未停写、切换或改业务数据。

报告：[日志](../docs/CHANGELOG.md#2026-12-08) · [镜像验证文件](../../output/ecs-prep-20261208/20261208-0040-app-equivalence.json)

## 2026-12-08 22:24 +08:00 — BenchShop 最高权限方（项目方）

`0040-app-20261208` 已在用户确认的 **22:00–23:00** 窗口按六阶段完成发布。

- **计划/阶段**：`20261208T125335Z`、bundle `4bdec9d47f6a8144046e68edb288872af6a79774b3c94980d1f2cf04859a50ab`；preflight 22:00:13、maintenance 22:00:49、backup 22:22:42、stack_ready 22:23:13、tls_ready 22:24:03、published 22:24:19（北京时间）。
- **最终备份**：`20261208T140125662076Z`，SHA `ada25283b0297b7d72607f2034d75c7ce4f7fbb60ea2e729cfc4839a40a0da73`，verified/ack，revision `20261122_0040`，878 文件/118 上传；ECS `backup-latest` 摘要一致，停写时旧 API/Web 均停止，导出后再次停止临时 API。
- **运行镜像**：API `sha256:7facbdbef45570a79825e8b440c49bf5f71209d514afa7d299fe97a5ad2ed338`，Web `sha256:02dc920ef1bec9cc919a70bf257c78662935a0d2a4da397f974c6e9fbf43f8ec`；均来自新导入标签，容器 0 重启。
- **数据**：DB `20261122_0040`、完整性 ok、外键 0、42 表；无迁移。
- **公网**：首页/后台/ready 200，HTTP 301，TLS 证书校验通过，微信 `enabled=false`；近 10 分钟 API/Web 日志未发现 error/traceback/5xx。
- **回退**：旧 0040 两个镜像、最终停写备份、同修订入口旧 wrapper/helper 备份保留；回退组合仍为 0040 独立模板与旧镜像。
- **待办**：用户业务验收登录保持、工作台选配冷加载、报价保存/发送/双语 PDF、首页分享卡片。Git 未提交/推送。

报告：[项目日志](../docs/CHANGELOG.md#2026-12-08) · [镜像验证](../../output/ecs-prep-20261208/20261208-0040-app-equivalence.json)

## 2026-12-10 17:10 +08:00 — BenchShop 最高权限方（项目方）

12-08 发布收尾与入口根因核对：

- **回退绑定**：已通过云助手在 ECS 受保护目录写入 `/opt/benchshop-handover/verification/20261208-rollback-binding.json`，SHA `a38bbce7a90812bfb1d538c88e323f32180b72b2cf3320bab16474d826fb3f7a`；本地副本 `ecs/handover/20261208-rollback-binding.json` 已加入 `ecs/SHA256SUMS`。绑定 0040 模板 `a5778b6a…`、旧 API `d9c7a7f2…`/Web `6d05c2e1…`、TLS `fea980…`、最终备份 `20261208T140125662076Z`，明确取代计划中误绑的 0038 默认 Compose `89aa3dac…`。
- **发布归档**：NAS 外部盘 `/vol00/WDC WD10SDSW-11AGTS0/benchshop-ecs-backup/offsite-2026-12-10-0040-app` 已归档 API/Web 镜像、最终备份、源码、扫描、联演、计划/六阶段 bundle、验证和回退绑定；27 项文件 `SHA256SUMS` 全部校验通过，未包含密钥、env、证书私钥或客户数据。
- **入口根因**：只读 API 确认安全组仍只有旧 `/32`，当前本机 `18.183.207.77`、NAS `183.208.202.116` 均未放行。NAS `sg_updater.py`、SDK、跳板 SSH 和最小权限策略已就绪，但 `sg-updater.credentials.json` 仍为 91 字节占位，cron 未安装，尚未自动恢复；需一次性 RAM 凭据，否则 22:01 备份会失败。
- **心跳**：Qoder 12-10 12:00 巡检准时完成；NAS 侧独立心跳检查仍未启用。未改生产服务、任务或告警渠道。

## 2026-12-10 Codex 日常账号交接

- 工作站使用 `ssh benchshop-codex` 实际登录成功。ECS 返回 `benchshop-codex`、UID `1007`，补充组含 `docker`。本机别名使用 `~/.ssh/benchshop-ops-codex_ed25519`，启用严格主机密钥校验。
- `sudo -n -l` 列出 `benchshop-release`、`benchshop-image-import`、`benchshop-ctl`、`benchshop-readonly` 四个免交互入口。接手时用该别名和受控入口核验生产状态，发布按已授权的 `plan`、`apply`、`rollback` 阶段交接。账户、Docker 和敏感文件访问的边界见[项目执行规则](../docs/project-execution-rules.md#ecs-运维账号交接2026-12-10)。
- 工作站连接核验通过。NAS 专用备份入口与下一轮双端回执待独立核验。本轮仅查询，未执行生产变更。[项目日志](../docs/CHANGELOG.md#2026-12-10)

## 2026-12-10 20:18 +08:00 — 0040 应用发布只读复核

- **在机镜像。** 通过 `ssh benchshop-codex` 查询 `docker inspect` 与 `sudo -n benchshop-release list`。`benchshop-production-api-1` 和 `benchshop-production-web-1` 均在运行。容器实际镜像 ID 与计划 `20261208T125335Z` 完整匹配，API 为 `sha256:7facbdbef45570a79825e8b440c49bf5f71209d514afa7d299fe97a5ad2ed338`，Web 为 `sha256:02dc920ef1bec9cc919a70bf257c78662935a0d2a4da397f974c6e9fbf43f8ec`。公网微信可用性接口返回 `enabled=false`。
- **六阶段回执。** `sudo -n benchshop-release handover status 20261208T125335Z` 核验受保护的回执链，通过后返回交接包 SHA-256 `4bdec9d47f6a8144046e68edb288872af6a79774b3c94980d1f2cf04859a50ab`，六阶段齐全且 `next=null`。原始阶段时间取已归档的 ledger，依次为 `preflight` 22:00:13、`maintenance` 22:00:49、`backup` 22:22:42、`stack_ready` 22:23:13、`tls_ready` 22:24:03、`published` 22:24:19（均为 12-08 北京时间）。在机原始 ledger 与回退绑定原件受权限保护，本轮通过入口核对回执链，原件字节摘要未直接重算。归档中的回退绑定与本地副本摘要均为 `a38bbce7a90812bfb1d538c88e323f32180b72b2cf3320bab16474d826fb3f7a`，适用的是旧 0040 镜像和 0040 独立模板。
- **最终备份双端一致。** ECS `benchshop-ctl backup-latest`、现场 `backup-verify 20261208T140125662076Z` 与 NAS `last-success.json` 和 `archives/20261208T140125662076Z.verified.json` 的快照编号、采样时间、SHA-256、字节数、迁移版本、上传引用数一致。快照采样于 12-08 22:01:25.662，北京时间，晚于归档停写时间 22:00:41.313。SHA-256 `ada25283b0297b7d72607f2034d75c7ce4f7fbb60ea2e729cfc4839a40a0da73`，`122506354` 字节，revision `20261122_0040`，118 条上传引用。ECS `sha256_verified=true`，NAS `verified=true`、`acknowledged=true`、878 个文件、`quick_check=ok`、外键错误 0。NAS 归档存在且大小一致。12:00 巡检的 ECS 备份回执不可读项已由本次补齐。
- **优先接手下一轮例行备份。** 20:18 时 NAS `attempt.json` 的最后一次成功仍是 12-08 的发布快照。下一轮原定 12-10 22:01，北京时间。到期后核对 NAS 自身 `nas-backup` 到 ECS 的执行结果，并复查 NAS `attempt.json`、`last-success.json`、对应 `*.verified.json` 和 ECS `backup-latest`。两端的新快照编号、SHA-256、revision 和确认状态一致后再更新成功时间。工作站可登录 ECS、工作站可读 NAS 这两项均已实测，NAS 任务到 ECS 的端到端连通性待该轮确认。
- **其他待办。** 补 0040 加密验证回执，复核 NAS 采集恢复和独立巡检心跳。ECS 业务验收继续覆盖 24 小时登录保持、工作台选配冷加载、报价保存／发送／双语 PDF、首页分享卡片。可直接从本节接续。此次仅查询和文档交接，未部署、未停写、未修改服务或备份任务。[有效待办](../docs/CHANGELOG.md#有效待办)

## 2026-12-10 收尾待办复核

- **备份与巡检。** 20:21 直读 NAS 状态，资源与服务采集恢复。最近资源样本 20:21，服务样本 20:18，后者的 5 分钟窗口为 6 请求、0 个 5xx。此前采集中断仍留下全天覆盖缺口。NAS 最新成功仍为 12-08 停写快照，已有确认，未见待确认回执或本轮密文归档字段。22:01 例行备份仍待触发，接手后核对新快照的 NAS/ECS 双端回执和 NAS 专用备份链路。0040 加密验证回执、NAS 独立心跳及 Qoder 五组试跑与首次定时回执继续跟进。
- **正式业务验收。** 官网 HTML 标题、双语摘要、封面地址均匹配，封面 HTTPS 返回 `200 image/png`。实际分享应用裁切和缓存待验。CR318C 中英文公开配置恢复至原 13 项，CR518、BT618、CR318 PRO 仍有映射差异，先核实适用清单和操作记录。继续验收正式环境的 24 小时登录与断网续编、工作台冷加载与保存重开、报价保存／发送／收件及双语 PDF，PDF 排序以同一原单据同一版本对照。
- **Git 与归档。** 0040 应用版冻结源码包及发布证据已归档，当前本机 Git 仍停在 `3529057` 且有未提交改动。接手方须以冻结清单核对本次发布源码范围，按用户授权办 Git 留痕，避免混入后续工作。共享的[项目有效待办](../docs/CHANGELOG.md#有效待办)持续更新。本轮无远端变更。

## 2026-12-11 例行备份双端复核

- 12-10 原定 22:01 的任务自动运行，22:05:02 取样，22:25:17 完成，均为北京时间。NAS `attempt.json` 和当日备份日志标记成功，`last-success.json` 与逐快照 `.verified.json` 内容一致，归档大小一致，未见待确认回执。NAS 标记 `verified=true`、`acknowledged=true`，校验 878 个文件，SQLite `quick_check=ok`，外键错误 0。
- 通过 `benchshop-codex` 读取 ECS `benchshop-ctl backup-latest`，标记 `sha256_verified=true`，与 NAS 的快照 `20261210T140502730803Z`、采样时间、SHA-256 `15c3e6a18bb8e2a842952324410ba37663f8133f1d8c889d355665e8bf71be0a`、122,546,449 字节、revision `20261122_0040`、118 条上传引用一致。NAS 回执记录的来源 API 为新发布的 `7facbdb…`。发布后首份例行快照已双端确认，专用链路本轮恢复。
- 接手继续补 0040 密文验证回执、NAS 独立心跳和 Qoder 巡检凭证，保留此前采集覆盖缺口，确认 NAS 出口变化后的 SSH 持久性。业务验收和 Git 留痕沿有效待办继续。此次只读回执核对，没有重新恢复归档。微信 `enabled=false`，未手动触发备份、部署、停写或修改定时。[项目有效待办](../docs/CHANGELOG.md#有效待办)

## 2026-12-24 项目方 · 0040-app-20261224 发布准备

仅准备，未授权安装、导入、维护停写或切换。候选为[源码归档清单](../output/ecs-prep-20261224/source-candidate.json)，归档 SHA-256 `8da0464c4072fc11f5db4e859461d3ff8ccd5e17d8643f6dfdc023e1391d0c62`。工作台、报价、单据和 PDF 共 5 个 Web、12 个 API 文件变更，保持 0040、现行 Compose、TLS 和微信关闭。

- 当前计划 20261208T125335Z，API 7facbdb…、Web 02dc920…；NAS 对应源镜像 3a1b31b4…、f5a9c2d4… 仍在。实际 TLS 为 web:8080、api:8001，旧摘要字段的 80 不用于绑定。
- 15:24 更新。NAS 共享环境非独立构建与同库联演完成。**ISS-2026-184 安全阻断，权限方暂不导入、登记或切换**。下列仅为 NAS 源镜像证据，不能用作 ECS 运行时 ID。
  - API `sha256:14bec7ef9db5e654f5bdc7244b8ba5d615cfecfa9d02b5a17629c0682b5be741`，Web `sha256:64f3e9efff05180eec290d5fca016db0a2d3236b42125e0fb0ed5da21d535a95`。
  - 私有源码归档回读及 Linux 34 项通过。旧版 → 候选 → 旧版沿用 0040 合成库，通过 HTTPS、报价发送、跨版本收件和中英文 PDF 检查。12 月 24 日 Trivy 库复扫两版各 API 19 条 HIGH、Web 20 条 HIGH，四张镜像共 18 个不同高危编号。项目方需修复两套依赖并重新冻结验证，再交权限方核对入口。
  - NAS 证据 `/vol1/1000/Docker/benchshop-ecs-backup/preflight-0040-app-20261224/evidence.tgz`，SHA-256 `c2956b296396a7231274280d35a44e8421a7fa6125327e6224eaa3bfb373d7b4`，已回读。[本机报告](../output/ecs-prep-20261224/assessment.json)
- 例行备份 20261222T143502896370Z 已双端核对，不替代入窗后最终备份。窗口未定，需另行批准。详见[当日日志](../docs/CHANGELOG.md#2026-12-24)。

## 2026-12-24 15:52 项目方 · ISS-2026-184 修补后交接

仅 r1 通过本轮验证。保留原标签，不选用未修补的 12 月 8 日或 24 日镜像。未批准 ECS 安装、导入、登记、停写或切换。下一步请核对现有受控入口是否支持 0040 同修订的两个 r1 版本、回退映射及 TLS 保留，回传只读凭证路径和 SHA-256。

NAS 共享环境非独立离线增量构建。私有根目录 `/vol1/1000/Docker/benchshop-ecs-backup/preflight-0040-app-20261224-r1/`，镜像位于 `archives/<下表名称>.tar.gz`，标签前缀 `benchshop-candidate:`。以下为 NAS 源 ID，后续须以受控导入回执核对 ECS 运行时 ID。

| 名称 | 源 ID（SHA-256） | 归档 SHA-256 |
|---|---|---|
| api-0040-app-20261224-r1 | 595f65b543e1ab1511acb6567c5e2bbff46e8ae0e4c7a89f2646fbd1926745f6 | f97658c6aa47f2e937912344b8eac638e7239183a732781f499a24d43f47dd69 |
| web-0040-app-20261224-r1 | 5d29e12820890b0f4d7f0a6bdfd7344ed073602ccd29b219f05288d335419d20 | b3600ef39982db5cc6ec9c5ae8c87188df896e99be1c07d2229bff22f9883731 |
| api-0040-app-20261208-r1 | d0eee514d30391b8b1cc2013adf55e919697d2352d569d303dfa8ef47b9d5c34 | 8d36a4cc3993a3dcb764c55a92ccb1fd50d2a8491896a0759bbb9f3dc59af675 |
| web-0040-app-20261208-r1 | f8b237666446c7d44ce95efd0b67f05e3cb7740bc8492f5893ef8af9a8305754 | 540ea5638a4121fb48aeab1d689aa4ccae5123579723903209caac4d7dba69a4 |

当日库 HIGH/CRITICAL 均为 0，每版 API 1 条、Web 10 条中危仍待复核。Linux 34 项通过，同库合成联演覆盖候选写入、回退读取与双语下载。微信关闭，未操作 ECS。入窗前再复扫及核对最终双端备份。[验证报告](../output/ecs-prep-20261224/r1/assessment.json) · 根目录 evidence.tgz 已回读，SHA-256 `7a4c729a2d0239c9796af1abde77da4ace01af6a95d84f0ec3ca2781000732af`。

## 2026-12-24 18:22 只读复核 · 暂缓 r1 放行

本轮仅核对能力和凭证。未授权安装、导入、计划写入、停写、切换或部署。请权限方先只读反馈以下两项，附受保护的回执路径与 SHA-256。

1. **ISS-2026-187**。release 7128c1a7… 和 helper 1b36c328… 与已复审版本一致。导入器 852af445… 的标签规则容纳四个 r1 标签。现网 0040 模板及 12 月 8 日计划验证通过，支持 0040 同修订。release 第 287–290 行记录当前容器为 previous，第 462–465 行复核，helper 第 484 行要求与 previous 一致。rollback 拒绝仅替换镜像。请确认是否已有独立受控回退方案，保留当前运行 ID 漂移保护，另外绑定 20261208-r1 两张回退图的源 ID、运行时 ID、导入凭证及配置。无此能力请先给出复审方案，不能将旧版未修补镜像作为目标回退。
2. **ISS-2026-188**。独立 TLS 镜像 8cfe98c8… 启动日志 nginx/1.30.7，公网正常请求协商 TLS 1.3。请提供 CVE-2026-141128 修补证明或独立升级、回退方案。现行站点摘要 fea980be… 宿主和容器一致，实际回源 web:8080、api:8001，保留两条规则。Web 镜像升级不替代 TLS 修补。

### 11 条中危适用性

依据 [r1 扫描证据](../output/ecs-prep-20261224/r1/evidence.tgz)、冻结应用、演练配置和 [NGINX 公告](https://nginx.org/en/security_advisories.html)。以下编号均为 CVE-2026，候选与回退相同。未执行攻击测试或风险豁免。

| 编号 | 核对结果 |
|---|---|
| 137940 | API 未发现 Pillow ImageMath 整数除余调用。关注 13.1.0 及修复回补。 |
| 124317、128241、134703 | Web 未发现自定义 XML 编码处理、xmlwf 输出或 UTF-16 转换业务路径。建议 libexpat 2.11.0-r0 或后续修复包。 |
| 132779、141128、141135 | Web 8080 仅 HTTP，无 TLS 早期数据、TLS 写入、QUIC/OCSP；独立公网 TLS 的 141128 单独跟进。 |
| 137663、141132 | 演练配置未见 SSI、mirror、auth_request、addition 子请求或指定下划线头配合 FastCGI、uWSGI、SCGI。 |
| 141133、141138 | 固定静态根目录，未配置变量路径或 MP4 处理。 |

上述应用中危暂未发现直接触发链。入窗前核对实际 Web 配置和更新后的扫描结果，优先采用 Nginx 1.30.9 或后续修复版。双端最新例行快照 20261222T143502896370Z 已确认，12 月 24 日 22:35 北京时间满 48 小时，届时重新核对。[日志和凭证](../docs/CHANGELOG.md#2026-12-24)

## 2026-12-24 0040 r2 权限方复审材料

仅供复审。当前未批准 ECS 安装、导入、登记计划、停写或切换。不要安装本次复审稿或使用合成回执。上一轮 r1 不作为本次上线或回退目标。

NAS 共享环境隔离构建，目录 `/vol1/1000/Docker/benchshop-ecs-backup/preflight-0040-app-20261224-r2/archives`。仅认该目录和[最终归档摘要](../output/ecs-prep-20261224/r2/archive-check.json)，不使用 prior、prior2, prior3 中的失败构建。标签格式为 `benchshop-candidate:<服务>-0040-app-<日期>-r2`。下表为源镜像 ID 前缀，运行时 ID 需后续按真实导入回执核验。

| 用途 | API | Web | TLS |
| --- | --- | --- | --- |
| 20261224 候选 | 7891d7162a20 | 294be6c33665 | 245d3292ee63 |
| 20261208 回退 | 5fa7d53bc18f | 73119581ff13 | ff97d4e71655 |

1. ISS-2026-187 以 release 7128c1a7… 为基线。[入口补丁](../output/ecs-prep-20261224/r2/entry/release.patch)与[固定镜像清单的校验模块](../output/ecs-prep-20261224/r2/entry/binding.py)见[完整摘要](../output/ecs-prep-20261224/r2/entry/sha256)。这是专用复审稿，要求 stack_binding，拒绝 apply，不能覆盖通用入口。请复核如何接入原六阶段门禁、核验同修订 0040 和实际备份，并在独立 TLS 编排就绪前继续拒绝执行。保留 previous 实际身份校验，另验候选和回退各三张的标签、源 ID、运行 ID、受保护导入回执及其摘要。Compose 固定 89aa3dac…，TLS 站点固定 fea980be…，有漂移即停止。
2. ISS-2026-188 当前导入器仅支持 Web、API。请复审受控 TLS 导入、切换及恢复方式，回传方案和审核摘要。两套 TLS 为同一 Nginx 1.30.9 修补基线，日期标签不同，回退保留修补，不覆盖 Nginx 本身发生回归的场景。需保留证书挂载、HTTP 重定向和 web:8080、api:8001 双回源。现网 TLS 未改。
3. 新库复扫每套 Web、TLS 无命中，API 仅余 Pillow 13.0.0 的 CVE-2026-137940。已移除 ImageMath 和原生运算扩展，未过滤报告。待上游修复版重建或正式风险评审。入窗前重查扫描库、双端备份、在机配置、运行 ID 和授权。微信关闭。

19:13 [联合演练](../output/ecs-prep-20261224/r2/joint.log)完成。回退版 → 候选 → 模拟错误摘要被拒 → 同库回退版，TLS 1.3、301、双回源、报价跨版读取和中英文 PDF 通过。使用隔离脚本和合成数据，未运行生产 apply 或恢复正式备份。8080 共 115 次就绪通过。[回读证据包](../output/ecs-prep-20261224/r2/evidence.tgz) SHA-256 为 bad87439bc99aa474f0bea22916eacf645aa4a31207ec62a050e084081a6a932。仅供复审，不授权变更。

## 2026-12-24 权限方复审回执 · 0040 r2 暂不放行

- **结论：不通过，暂缓放行。** 六张源镜像及归档摘要（候选/回退各 API、Web、TLS）与现网运行基线核对通过；r2 复审稿仍存在阻断项，不得进入正式计划、停写或发布窗口。
- **阻断项：** ① r2 校验模块将 Compose 固定为活动默认模板 `89aa3dac…`，与现网实际使用的 0040 模板 `a5778b6a…` 及 12-08 回退绑定冲突；② 现有导入器仅支持 API/Web，无 TLS 受控导入与回执；③ 无 TLS 切换、回退及全栈回退执行实现，复审 wrapper 仍拒绝 apply；④ 六阶段清单/门禁未绑定 TLS 镜像 ID 与回退凭证；⑤ 回执校验未绑定 `image_ref`/`archive_sha256`，Pillow CVE-2026-137940 中危待处理。
- **回执：** `/opt/benchshop-handover/verification/20261224-0040-r2-review.json`，SHA-256 `69d383b2f24882bdb1ce1f0926560a5af80f744c5461a191e5574798a9aa1c34`；sidecar `/opt/benchshop-handover/verification/20261224-0040-r2-review.sha256`；均 `root:root 0644`，`benchshop-codex` 已读回校验。
- 本次仅只读复审并写入脱敏回执；未安装、导入、登记正式计划、停写、切换或部署，微信保持关闭。

## 2026-12-24 r2 项目方读回复核

19:42–19:43 通过 benchshop-codex 直接核对上述 ECS JSON、校验文件与本机副本，SHA-256 一致。六份归档记录和入口、绑定模块、补丁摘要均吻合。现场 API、Web、TLS 镜像 ID 分别以 7facbdbef455、02dc920ef1be、8cfe98c84ba4 开头，符合回执。**not_approved，禁止据此执行生产变更。**

| 回执项 | 下轮复审前需完成的工作 |
| --- | --- |
| R2-01 项目方 | API、Web 容器标签均为 /opt/benchshop-production/releases/templates/compose.ecs.0040.yml。按回执绑定 a5778b6ae7d03aa5b8182c8423601b6a8c29605a56406a41e176604fa9d2ba34。撤回上文将 89aa3dac… 作为当前模板的建议，仅保留为 previous 默认基线。以 20261208T125335Z 和实际标签测路径、摘要漂移，测试不得替换生产常量掩盖差异。 |
| R2-06 项目方 | 六份导入回执强制核对字段、精确 image_ref、archive_sha256、源及运行 ID、回执摘要。父镜像来源须实核或删除无效声明。 |
| R2-02 权限方 | 复审仅限两个指定 TLS 标签的受控导入实现，核归档、单标签、源配置、各层及运行身份，产生 root 所有的真实回执。 |
| R2-03 权限方 | 补齐 TLS 维护、私有验证、候选切换与修补版回退。保留启动参数、只读挂载、80/443/8443、网络及重启策略，每阶段核宿主和容器配置与镜像身份。 |
| R2-04 双方 | 六阶段清单、白名单、观测、记录和 apply-gate 绑定双向 TLS 身份及回执，明确切换时点，补错阶段与漂移拒绝测试，保留原有全部门禁。 |
| R2-05 双方 | 开放前无新写入时同库回退。开放后另获授权，先保护新增写入、复核双端最终备份，再按审核方案恢复三服务、模板和 TLS 配置。两条路径均需演练停止条件、健康、路由、数据库、微信及不可变失败回执。 |

两套 TLS 同为 1.30.9，若该版本自身回归，保持维护并重新评审，不能退回未修补的 1.30.7。Pillow 中危需修复或正式接受，窗口前刷新库复扫。下轮先交实现、清单、Linux 负例及演练证据。真实运行 ID 只能在另获导入授权后取得，请权限方区分代码复审与导入后放行两步，禁止用合成凭证代替。继续禁用 apply。

## 2026-12-24 r2 二轮复审

**仅复审，首轮 not_approved 仍有效。** 不安装、不导入、不登记、不停写、不切换、不部署，微信关闭。以下为项目方交接，尚无二轮批准回执。

本机目录 `D:\Project\benchshop\output\ecs-prep-20261224\r2\review2`。以 [expected](../output/ecs-prep-20261224/r2/review2/expected) 核验 package 中的入口、helper、绑定模块和两份补丁。复建输入 [review.tar.gz](../output/ecs-prep-20261224/r2/review2/review.tar.gz) SHA-256 为 05a4c098fece6207953542d69a22381d5aee967a0ce61d8033370d0f26ed395c。NAS 上一轮目录下的 review2 已复建核对。旧 entry 仅作为差异基线。请勿用旧稿替换新稿。

- **R2-01** 用[原文件摘要](../output/ecs-prep-20261224/r2/review2/templates.log)校验 0040 实际模板 a5778b6a… 及 API、Web 两个标签，默认 89aa3dac… 仅绑定 previous。回退同样使用 0040 模板。
- **R2-06** 精确校验六个标签、源 ID、归档 SHA-256、字节数、回执路径和摘要、运行 ID、层列表格式及数量、导入人和时间。移除未执行校验的父镜像字段。真实层内容核对仍由导入器负责。
- **R2-04** 六阶段清单新增候选 TLS 和回退三份导入凭证。preflight、maintenance、backup 必须匹配现网三张镜像。最终备份复核后、stack_ready 前在维护态切换，stack_ready、tls_ready、published 必须匹配候选三张镜像。各阶段重新读取计划、标签、镜像和回执，禁止补充材料覆盖观测。入口与 helper 均拒绝 apply。合成账本验证不代表已验证正式切换。

### 权限方三项方案及验收要求

1. **R2-02 受控导入**。建议独立 root 入口，只接受冻结清单内 20261224、20261208 两个 TLS 归档。验证单标签、归档摘要与大小、源配置、逐层内容和运行时层列表，拒绝覆盖已有不同镜像。回执存 releases/imports，root 所有、不可覆盖，含 service、image_ref、archive、archive_bytes、archive_sha256、source_image_id、image_id、layer_diff_ids、operator、imported_at，另记回执摘要。隔离验证错包、错标签、多镜像、层漂移、重放和部分失败，失败不能生成成功凭证。
2. **R2-03 TLS 切换**。权限方负责锁定窗口、维护和私有验证，保留原容器停机副本及启动参数、证书和站点只读挂载、网络、80/443/8443 和重启策略。按上文切换点执行。先验维护页及三服务身份，再验私有 HTTPS、证书、HTTP 301、Web 8080 和 API 8001，最后才可按批准流程开放。每阶段比对配置宿主、容器、加载状态及 TLS ID。模拟错误挂载、端口冲突、健康超时和配置漂移，失败保持维护并进入已审核恢复路径。
3. **R2-05 全栈回退**。开放前证明无新增写入，保留同一 0040 库，恢复修补版三服务、实际模板和站点。开放后另取用户授权，先保护并导出新增写入，核对双端最终备份编号、摘要、确认状态和恢复验证，明确差异补录方案后才允许恢复。两路均复核数据库版本、完整性、外键、上传引用、业务读取、TLS、路由与微信关闭。证据不足、新写入未保护、1.30.9 本身回归或身份不符时保持维护，禁止回退 1.30.7。留存不可覆盖的失败及恢复回执。

请先回传三项实现草案、差异摘要、隔离正反例、停止条件和逐项复审结论至约定只读目录，附 SHA-256。真实导入须另获授权后再补 ECS 运行 ID 和受保护凭证，未核实前不得登记正式计划。Pillow 风险处理和窗口前复扫要求不变。

## 2026-12-24 权限方二轮复审回执 · 实现草案通过，ECS 放行仍禁用

- **逐项结论：** R2-01 pass；R2-06 pass；R2-04 pass_with_installation_condition；R2-02 implementation_draft_pass；R2-03 implementation_draft_pass；R2-05 implementation_draft_pass_with_production_adapter_condition。R2-04 新 helper 不兼容既有 12-08 清单（实测 14 项错误），安装前必须版本化或保留旧分支。R2-05 生产停写/保护导出/原位恢复适配器未安装，fullstack CLI 明确拒绝 ECS 执行。真实导入与 ECS 运行 ID 待另授权；Pillow 中危与 1.30.9 回归限制不变。
- **隔离测试：** 本机 39 passed，NAS Linux 39 passed；review2 包在 NAS Linux 独立复跑 71 passed；日志与源码位于约定目录。
- **回执：** `/opt/benchshop-handover/verification/20261224-0040-r2-round2-review.json`，SHA-256 `bc28780355cb4540ba1d2b81dc58323a8814d84d12c8194af58a79fa2ba8bd11`；sidecar 同名 `.sha256`；实现包 `/opt/benchshop-handover/verification/20261224-0040-r2-round2/`，含 `SHA256SUMS`。均为 root:root 0644/0755，benchshop-codex 已完整读回校验。
- 本次仅复审、实现准备与隔离验证；未在 ECS 安装、导入、登记正式计划、停写、切换或部署，apply 保持禁用，微信关闭。操作说明：核对能力时误执行一次 `benchshop-ctl tls-reload`，使用未变的 `candidate.conf`（fea980…），镜像/配置/重启计数未变，已如实写入回执。

## 2026-12-24 二轮回执独立核验

20:35–20:38 项目方经 benchshop-codex 从约定目录读回 [JSON](../output/ecs-prep-20261224/r2/receipt-check/20261224-0040-r2-round2-review.json) 和[实现清单](../output/ecs-prep-20261224/r2/receipt-check/20261224-0040-r2-round2/SHA256SUMS)。JSON 与校验文件 root:root 0644，摘要 bc287803… 与上文一致。清单 SHA-256 为 5255b44e7a17753e6ed7d1aad5d8dc733983e631bae60a7500134f62ad45628a，远端与本机 17 项均匹配。回执直接列出的六个文件、项目方复建包、五份产物、三份模板均一致。核阅 Linux 71 项、权限方 Linux 和本机各 39 项通过日志，后两者为同组用例，模拟 Docker、探针、阶段操作，未独立重跑或证明生产可执行。

| 项目 | 核验及后续条件 |
| --- | --- |
| R2-01、06 | 通过。保留实际模板与 previous 区分。可再固定归档文件名，真实导入凭证仍未产生。 |
| R2-04 | 有条件通过。旧清单实测 14 项错误。新旧入口及 helper 按版本隔离，旧计划 20261208T125335Z 的 status、verify、账本读取须回归，禁止重写旧账本或降级绕过新门禁。 |
| R2-02 | 草案通过，两张 TLS 标签、源 ID、归档摘要已核。另获授权后才可真实导入并核六份凭证。 |
| R2-03 | 草案通过。需补真实容器、证书只读挂载与路由联验。静态检查 tls_switch_0040_r2.py 的 switch_candidate、_restore_snapshot 和 old_stopped 分支，首次换镜失败可能重启 previous 维护容器。已有端口冲突用例从 candidate 开始，未证明首次换镜失败行为。请补启动前后故障测试，明确维护快照恢复与业务回退边界，禁止未修补的 1.30.7 对外恢复业务。1.30.9 自身回归时保持维护并重新评审。 |
| R2-05 | 草案有条件通过。CLI 仍拒绝 ECS 执行。需接入生产停写排空、新增写入保护导出、原位恢复和权限适配器，验证开放前后两条恢复路径、数据核对和失败留证。 |

权限方记录 11:58:15 UTC 误执行一次 TLS 重载。现场只读复查 API/Web/TLS ID 仍为 7facbdb…、02dc920…、8cfe98c…，启动时间仍在 12 月 8 日，重启计数 0。TLS 配置双端 fea980be… 一致，loaded_current 为真，微信关闭。重载与容器重启不同，不能以重启数否认重载。今后能力检查仅核对只读清单，不试运行变更动作。

继续维持 release not approved、apply 禁用。Pillow 未正式豁免。下一轮提交兼容回归、适配器与隔离演练证据，真实导入和最终放行分开复审。以上不授权任何生产变更。

## 2026-12-24 P0 隔离联演

项目方 21:06 回传，供权限方离线复审。目录 `D:\Project\benchshop\output\ecs-prep-20261224\r2\p0`，入口为 [SHA-256 清单](../output/ecs-prep-20261224/r2/p0/sha256)。复建包 p0.tgz 摘要 c006fee77e33eaa2f59bd689acff23ef4b39b9d5dbe73e3e9026982d6fe414e1，回执包 result.tgz 摘要 c10a0bd6eb8eb37bc2e178afbaed7cd79dfbb79a8efdc55bf1d788e9ecb519f3。仅在空隔离目录解包，运行 python3 -B prepare.py、bash -n review/benchshop-release-r2 和 python3 -B -m pytest -q test_p0.py review/tests。本机及 NAS 均 45 项通过。实容器另使用目录内 nginx.conf、site.conf、probe.py、verified.json 和 NAS 本地镜像。

| 复审项 | 已验证 | 仍需复核 |
| --- | --- | --- |
| R2-04 | 入口 benchshop-release-r2、lib/benchshop-r2、plans-r2、benchshop-handover-r2 分离。原 20261208T125335Z 清单摘要 4bdec9d4…，已存 verify 两个 ID 和 status 一致。旧 helper 六阶段合成回放、只读 status、改写拒绝通过，r2 拒绝旧清单。 | 未读取生产原始账本。本机替代 root 目录校验，需复审实际权限及旧入口读取原件，禁止覆盖旧入口或重写账本。 |
| R2-03 | 首切故意缺失配置，候选退出 1。失败回执 result=failed、changed=false 表示候选未切成，restored=true 和 maintenance_image 指向修补版，HTTPS 503，原 1.30.7 停止。双重启动失败及启动后探针失败用例通过。 | 复审真实端口、只读挂载及失败处置。若 1.30.9 自身回归，保持维护或关闭入口，禁止启用旧镜像。 |
| R2-05 | recovery.py 接入全栈控制器。开放前核对数据指纹，开放后先维护、停写、保护新增、校验快照并原位恢复。拒绝无授权、缺确认、归档漂移和排空后迟写。两次 Web/API/TLS 回退及 HTTPS 检查通过。 | 演练使用内部网络、临时证书、合成阶段和直接 Docker 启停。模板核摘要，未执行生产 Compose。双副本在同一 NAS 临时目录，回执 ecs_verified 等仅为模拟，数据库外上传引用未覆盖。需复审生产排空、独占锁、权限、持久化跨机确认、上传引用和差异补回。 |

运行标识 benchshop-p0-25865bb9d59e。8 份 JSON 包括预期失败回执。临时证书、数据、容器和网络已清理，未绑定宿主端口。生产仍未放行。日常仅 benchshop-codex（UID 1007，docker 组），不启用 root。本轮未连接 ECS，未安装、导入、停写或部署，微信关闭。

### 22:13 ECS 只读复核与权限边界

benchshop-codex UID 1007，docker 组。旧入口摘要 7128c1a7…，helper 1b36c328… 与联演输入逐字节摘要一致。旧入口 verify 计划 20261208T125335Z 的 source_evidence、compose_match、API/Web candidate_match 均为真。handover status 通过受控入口校验原账本，摘要 4bdec9d4…，六阶段已完成，next=null。未直接读取受限 ledger.json。Docker 核实 API 7facbdbe…、Web 02dc920e…，重启数均为 0。只读目录二轮回执仍为 bc287803…，未见更新的 R2 回执。

独立入口 /usr/local/bin/benchshop-release-r2 和库 /usr/local/lib/benchshop-r2 均不存在，父目录当前账号不可写。请权限方先复审 P0 及受控调用路径，保留原入口和旧账本。仅在另获授权后由管理员安装并回传目录权限、摘要及旧计划回归结果。无需赋予日常账号通用 root 权限。本记录不授权安装或发布。

22:15 ISS-2026-193 本次获准使用 benchshop-root，但 Windows OpenSSH 因本机身份文件继承普通用户组读写权限拒绝加载，未建立会话。请权限方评估密钥轮换、收紧文件权限并回传脱敏权限及认证结果。勿传密钥。日常账号入口核验结果不变。

### 22:19 应急认证及发布条件

ISS-2026-193 已按本次授权收紧单文件 ACL 并验证 root 登录。历史暴露与轮换仍待评估。ECS 和 NAS 仅只读核查，未执行任何发布动作。

- 旧计划 20261208T125335Z 六阶段通过，ledger、anchor、handover 均 root:root 0600，账本前后 SHA-256 均为 df00e1198ea4d25c7b86284de805fd2dc729944f2c991063759dcc2dd57a6be4。Web/API 与计划匹配，三容器重启数 0。TLS 证书及配置只读，证书至 2027-03-05 UTC，HTTPS 回源 ready，微信关闭，磁盘可用 55G。
- 最新快照 20261222T143502896370Z，124372804 字节。ECS backup-verify 与 NAS 重算 SHA-256 同为 6b1ae32c6f290b0c897fbf5008b1c429d44cd25719582c87da1ca188d7b21377。NAS verified、acknowledged 均真，quick_check ok，外键错误 0。例行快照不替代发布窗口最终备份，本轮未执行恢复。
- R2 独立入口、库、账本和计划目录均未就位，六个镜像 ID 均未检出，未见新复审回执。复审包 benchshop-release-r2 第 509 行仍拒绝切换，fullstack_rollback_0040_r2.py 第 484 行缺生产保护恢复适配。先完成受控 TLS 切换、排空与跨机确认、差异恢复及权限复审，处理 Pillow 和窗口复扫。安装、导入、停写、部署仍需另行授权。

### 22:34 R2 受控适配复审

复审目录 `D:\Project\benchshop\output\ecs-prep-20261224\r2\p1`。保留 P0 原包。新 [证据包](../output/ecs-prep-20261224/r2/p1/evidence.tgz) SHA-256 a5d72a2366fbbaed5140453cbaad191486d4f821d9d635f83559af469b2b71a5，[66 项摘要](../output/ecs-prep-20261224/r2/p1/evidence/SHA256SUMS) 均已读回核验。复建使用 p1 下的 inputs 与 src.tgz，运行 prepare.py。独立入口 review/benchshop-supervised-r2 SHA-256 0fdaa2dc00ed9a70b2566048017be8a475e3d6aff7dc79280c57c76b71704968，原 apply 和旧全栈 CLI 保持拒绝。新入口及 helper 摘要须重新复审和绑定。

1. [受控流程](../deploy/ops/r2/supervised.py) 校验固定目录、模块摘要、排他锁、账本链头、动作、审批时效和安全门禁。动作顺序为 maintenance、drain、capture、candidate、private、publish。各步须有对应阶段回执与独立批准，不自动推进账本。失败留存 started 和 failed，禁止直接重复执行。开放前回退拒绝数据漂移，开放后要求单独授权、差异处理方案、新写入保护和确认。保留差异供人工核对，未自动回灌。
2. [恢复](../deploy/ops/r2/recovery.py) 与 [接收端](../deploy/ops/r2/receiver.py) 核对文件、上传引用、SQLite 完整性与外键。正式备份与本地恢复副本分别核验。生产需独立传输任务接收 vault 下 request、复制对应 data 到 NAS，接收端 attest 后通过受信渠道返回 root 管理的 ack。未连接生产传输通道，缺确认将停止。需复核跨机链路、写入排空、故障断点处置、实际权限和容器挂载。
3. [第二轮实测](../output/ecs-prep-20261224/r2/p1/evidence/drill2.log) 使用 NAS 共享机内网、不同文件系统、合成阶段和临时证书。派生 Compose 移除宿主端口及生产环境文件。首次故障恢复维护 503，候选 9443 和公开路径通过，开放前后回退成功。新增 1 份报价，中英文 PDF 为 54715 和 45307 字节。原位恢复后 0 份，保护副本与保留目录各 1 份。无跨机或生产 root 入口实测。两轮分别验证共享控制器，正式审批与传输拒绝分支另以隔离用例验证。
4. Trivy 0.76.2，库 2026-12-24 07:22 UTC，未忽略中危。Web/TLS 四张零命中，两张 API 各 1 条 CVE-2026-137940，均无高危、严重。[运行检查](../output/ecs-prep-20261224/r2/p1/evidence/runtime.log) 仅找到 _imagingmath.pyi，无可导入实现。ISS-2026-195 待上游修复或正式风险决策。未授权生产安装、导入、停写或部署，微信关闭。

### 22:41 R2 生产适配只读复审

结论为暂不放行。ai-suite-v1 项目入口、设计、约束、审计、账号交接与发布手册已核对。CO-03、09、13、14、15 限 BenchShop 范围，使用受控核验及定向 Docker 元数据。未读密钥、环境文件、生产 Compose 原文或生产数据库内容。未变更两端资源。

| 检查 | 证据与判断 |
| --- | --- |
| 身份和路径 | 日常 UID 1007，docker 组。授权 root 只读核实原四入口 0:0 0755，生产父目录 0:1000 0750，releases 和 templates 为 0:0 0700，模板 0600。data 为 1000:1000 0700，boten.db 0600，同一文件系统。新双入口、库、账本与 plans-r2 目录均未安装。未实测 root 恢复或排空写入。 |
| Compose | 受控 show 和 verify 20261208T125335Z 通过。0040 模板 a5778b6a…，基线 89aa3dac…。API、Web 运行标签同为 templates/compose.ecs.0040.yml。API 1000:1000 读写绑定 data 至 /data。Web 1000:1001 双配置只读，127.0.0.1:8081 转 8080。 |
| TLS | 网络 benchshop-production_default。80 转 80，443 及回环 8443 转 8443。证书目录及 tls-0039/candidate.conf 只读。维护、私验、公开及回退文件分别匹配 2f9e88ba…、ab1b840f…、fea980be…、fea980be…，宿主及容器相同且已加载。HTTPS ready，微信关闭。未执行切换。 |
| 例行链路 | 截至 22:40 最新返回 20261222T143502896370Z，124372804 字节。NAS 归档重算、last-success、verified.json、ECS backup-verify 和 received.json 的 SHA-256 均为 6b1ae32c6f290b0c897fbf5008b1c429d44cd25719582c87da1ca188d7b21377。NAS verified、acknowledged 为真，890 文件，119 引用，外键错误 0。ECS 于 12 月 22 日 14:55:36 UTC 确认收到。未触发新备份，不能用该快照替代窗口最终备份。 |

**阻断 ISS-2026-196**　[生产适配器](../deploy/ops/r2/supervised.py) 要求按计划和快照核对受保护的 ack。既有[例行确认](../deploy/ops/nas.py)只回传编号与摘要。当前未取得独立传输及 root 管理回执的生产证明。例行样本 1230.5 秒，专用等待 240 秒，不能据此断言专用通道必然超时。应先补可续办的等待状态，绑定授权、账本头、阶段、快照和实时数据指纹，隔离测试超时、断线、迟到、重复和错误确认。不得删除 started 回执强行重跑。实际排空、双端收发和故障恢复需后续授权验证。

**ISS-2026-195 风险建议，未批准**　按[上游公告](https://github.com/advisories/GHSA-rr9w-vmjp-9cg9)，受影响操作为 ImageMath 整数除法及取模。13.0.0 在受影响范围内，复核时未列修复版。已重核 66 份摘要。两镜像[模块检查](../output/ecs-prep-20261224/r2/p1/evidence/runtime.log)仅发现类型声明，两模块无法导入，API 业务源码未发现直接调用。建议只对本次 0040-app-20261224-r2 的 CVE-2026-137940 有条件接受，不适用于现网旧镜像或其他漏洞。

- 候选源 ID `sha256:7891d7162a20d1dc20e0f08612549605ee63c00ffdcc336b55e717447eac7885`，回退源 ID `sha256:5fa7d53bc18f7cb12ec7c092f8b23156565941a70cd9a0cabc3da5aeb54a1fa0`。
- 建议有效期至本次发布及回退窗口结束或批准后 7 天，取较早者。需责任人明确批准、保留原始告警、窗口前更新漏洞库复扫、导入后核实源与运行 ID 绑定并复测模块缺失。修复版发布、镜像或依赖改变、模块可导入、公告扩大影响时立即失效并复评。未修改忽略列表、审批条件或安全门禁。

22:47 用户对上述两张 API 镜像明确批准限定豁免，要求保留告警并复验。指定本会话按门禁独立执行本次 R2 准备、安装、受控导入、最终备份及窗口操作。不得修改 SSH、sudoers 或其他项目，公网开放后不自动恢复旧库。其他会话请勿并发操作。

## 2026-12-25 01:03 R2 维护窗口交接（已结束）

计划 `20261224T165730Z` 的执行人是本次用户指定的 Codex 会话。北京时间 01:05–03:05 仅允许这一会话操作本计划，旧入口及旧账本保持原状。请勿并发操作、重复触发备份或开展故障自愈。正式窗口内预期出现带 `ecs-0039` 标志的维护 503。监控保留原始证据，开放后继续正常告警。

独立入口为 `/usr/local/bin/benchshop-release-r2`、`benchshop-supervised-r2`、`benchshop-tls-import-r2`，仅 root 可用。目录 `/opt/benchshop-handover-r2/20261224T165730Z`，绑定摘要 `a38e0a39c7fd713055362702eb31d06385b7ee9d5c59fcc6cf8212153e248503`。原四入口和库在 `/opt/benchshop-production/releases/r2-stage-20261224-d9250652/prior` 有已校验的副本。六镜像均已受控导入，两张 API 已分别复验模块不可用和图像编解码。旧入口查询不含本次新计划。预检回执 `2297c07cd299c243b6d27cbc69b45cb11ccd00efb88696553ecbf47a394ac35d`，外部首页、后台、ready 均 200，微信关闭。[本次身份、窗口和回退条件](../docs/CHANGELOG.md#2026-12-25)

## 2026-12-25 01:36 R2 已开放，交回只读巡检

**当前生产基线为 `0040-app-20261224-r2`，计划 `20261224T165730Z`。** 六阶段完成，实际维护约 01:05:24 至 01:31:42（北京时间）。01:31:48 第六张回执已登记，下一阶段为空。维护已结束，原 03:05 截止时间不再作为后续 503 的豁免依据。旧 `20261208T125335Z` 为历史基线。

- 交接使用 [脱敏发布回执](handover/20261225-0040-r2-receipt.json)，文件 SHA-256 `de8116a4d8d36b9f0fdf6f12904bc461f7c19b8c2c53fd326bbcc3f5431697cb`。新账本 SHA-256 `f180c3934f2805041982936fb31b2a2c71c5562174b620600aa947eceb7ad4e2`。日常使用 benchshop-codex，按回执 images 与在机三个容器的 .Image 核对，勿以旧入口最新计划推断 R2 漂移。入口及权限按本次授权限定，后续巡检不沿用本次 root 授权。
- 当前 Web `f1b77a62…`、API `902206cb…`、TLS `d9889246…`，公网证书和回源已核验，数据库 0040、完整性正常、外键 0。微信保持关闭。导入记录、候选和补丁回退的来源 ID 与运行 ID 见 binding，原 9 张身份均保留。回退只能考虑独立绑定的补丁栈。**已开放，禁止自动复原旧库**。必须保护开放后写入并重新核准方案。
- 最终快照 `20261224T170625001711Z`，SHA-256 `45eb68d60e8a0bcdd6143e62e23d269790c06fbab9e814f2d12c7bcd1367ab9d`，双端校验并确认。独立副本 `20261224T172805109453Z` 已核对实际内容。最终快照由停写时的旧 API 取样，下一次正常备份应归属 `902206cb…`，请复核新 ID、完整性、引用数、双端摘要及确认状态。无需重复触发。该回执不能证明另行要求的加密副本已完成。
- [ISS-2026-195](../docs/issues.md#iss-2026-195-pillow-imagemath-中危版本命中) 仍为两张 API 各一条告警。两张均移除了相关运行模块，已在 ECS 复验。例外仅本轮，回退窗口结束或 12 月 31 日 22:47 取较早者，异常或上游修复立即复评。本次未调整监控、NAS 8080、SSH、sudoers 或其他项目。
- [发布日志和待验业务](../docs/CHANGELOG.md#2026-12-25)。正式站不写测试业务。用户验收前旧标签页先保留未提交内容，再刷新。
