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
