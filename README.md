# BOTEN BenchShop 设备选配与报价系统

客户从设备页或购物车提交询价，业务员在工作台接单、制作并发送报价，客户在个人中心查看收到的版本和下载 PDF。购物车也可独立生成分享码或无价配置清单。

| 我要找什么 | 入口 |
| --- | --- |
| 当前发布、验收、有效待办 | [更新日志](docs/CHANGELOG.md#有效待办) |
| 已确认范围、待决定的产品问题 | [需求与验收](docs/requirements.md) |
| 故障、复现和修复证据 | [问题记录](docs/issues.md) |
| 页面、表格、弹层和交互 | [网站设计规范](docs/website-design-system.md) |
| 设备归组、排序、数量和 PDF | [业务内容规范](docs/commerce-content-aggregation-standard.md) |
| 开发环境、数据与发布约束 | [执行规则](docs/project-execution-rules.md) · [部署与阶段回执](deploy/README.md#下次受控发布如何使用阶段回执) |
| 以前的实施计划、截图和验收说明 | [历史归档](docs/archive/README.md) |

## 架构与运行边界

```mermaid
flowchart LR
  U[客户与员工] --> T[正式 HTTPS 入口]
  T -->|页面和静态资源| W[Web 8080]
  T -->|同源 API 请求| A[FastAPI 8001]
  A --> R[业务校验与仓储]
  R --> D[(SQLite)]
  A --> F[上传文件]
  A --> P[PDF 生成]
  P -->|读取素材| F
```

图中端口是 ECS 内部回源端口。[仓库 Compose 模板](compose.ecs.yml)另将 Web 映射到宿主机回环 8081，不能据此推断 TLS 实际上游。NAS 8080 是独立的调试入口，测试数据与正式库隔离。具体版本、部署回执与尚未完成的验收以[日志当前状态](docs/CHANGELOG.md#当前状态)为准。


| 层 | 职责与代码入口 |
| --- | --- |
| 浏览器 | 三个同源静态 HTML 入口共用 FastAPI。[/](apps/web/index.html) 管目录和购物车，[/account/](apps/web/account/index.html) 管本人分享、询价和已收报价，[/admin/](apps/web/admin/index.html) 管员工工作台。页面脚本、CSS、品牌资源均在 `apps/web/`。 |
| API | [应用入口](services/api/backend/main.py) 注册认证、目录、业务单据、客户工作区和媒体路由，统一请求 ID、错误处理与写操作审计。业务路由校验角色、归属和版本，仓储执行查询及事务。[接口与本机启动](services/api/backend/README.md) |
| 存储与文档 | SQLite 保存目录、客户、快照、报价交付与操作回执。[迁移入口](services/api/backend/database_upgrade.py) 识别项目库并验证完整性，上传图片单独保存。PDF 由 [ReportLab 服务](services/api/backend/pdf_service.py) 在 API 端生成。 |
| 环境 | 本机隔离开发使用回环 Web 8081 → API 8001。8082 是连接 NAS 调试 API 的本机代理。NAS 8080 用于调试和备份，ECS 承载正式业务。正式 TLS 分别将页面和 API 请求转给 Web 8080、API 8001。部署记录见[当日发布](docs/CHANGELOG.md#2026-12-08)。 |

## 业务功能与修改入口

| 场景 | 数据如何流动 | 修改与回归入口 |
| --- | --- | --- |
| 设备、目录与购物车 | 后台维护双语目录、适用设备、排序及双币参考价。客户选择整机配置或独立套件、工具、附件。每份已保存的整机配置有独立身份，即使型号相同也要分别计数。 | [目录维护](apps/web/admin/catalog-v2.js) · [购物车](apps/web/js/cart.js) · [目录排序回归](tests/test_commerce_catalog_order.py) |
| 分享与无价导出 | 客户填写备注后选择创建分享码或直接导出 PDF。分享可供他人预览、按当前可用性导入。直接导出只读取当前条目，生成本次配置清单。 | [分享仓储](services/api/backend/commerce_repository.py) · [购物车 API](services/api/backend/config_routes.py) · [快照复用回归](tests/test_share_snapshot_reuse.py) |
| 询价与客户身份 | 设备页和购物车提交时保存本次姓名、国家／地区、电话及选填邮箱。工作台按本次信息检索。接单后，转报价在同一事务保存报价并更新询价状态。已有有效绑定的客户由账号 ID 识别。 | [询价仓储](services/api/backend/inquiry_repository.py) · [转报价路由](services/api/backend/config_routes.py) · [跨币种询价回归](tests/test_inquiry_quote_currency.py) |
| 报价与收件 | 报价可直接创建，也可来自分享或询价。工作稿可修改，保存校验版本。发送产生交付版本，个人中心及客户 PDF 读取该账号收到的快照。改稿后到再次发送前，客户仍看到上次发送的内容。 | [工作台](apps/web/admin/admin.js) · [报价与交付](services/api/backend/quote_repository.py) · [历史版本回归](tests/test_quote_history_snapshots.py) |
| 客户认领、关联与转交 | 员工可按所有客户、我认领的、我创建的筛选。注册账号、员工维护的资料、当前负责人、单据经办人各自有明确身份。管理员先预览再转交。关联资料或认领客户不会触发报价发送。 | [客户工作区](apps/web/admin/customers.js) · [客户权限路由](services/api/backend/staff_customer_routes.py) · [归属回归](tests/test_customer_ownership.py) |
| 个人中心与运营 | 个人中心展示本人业务记录。管理员和业务员按角色使用概览，账号管理和审计由管理员进入。微信网页入口已实现，保持关闭；小程序另处于规划阶段。 | [客户页面](apps/web/account/account.js) · [概览](apps/web/admin/dashboard.js) · [微信专题](docs/wechat-miniprogram-plan.md) |

## 按改动定位代码

| 改动 | 从哪里开始 | 一起验证 |
| --- | --- | --- |
| 登录与会话 | [认证路由](services/api/backend/auth_routes.py) | 前台和工作台固定 24 小时，刷新不续期，断网恢复保留未保存内容 |
| 设备与目录 | [工作台目录](apps/web/admin/catalog-v2.js) · [后台路由](services/api/backend/admin_routes.py) | 设备适用性、双语可见性、冷加载及保存重开 |
| 询价与交付 | [询价仓储](services/api/backend/inquiry_repository.py) · [报价仓储](services/api/backend/quote_repository.py) | 本次联系方式与绑定账号分开，改稿不覆盖已发送快照 |
| 数量与设备归属 | [报价行规则](services/api/backend/quote_lines.py) · [聚合规范](docs/commerce-content-aggregation-standard.md) | 区分缺失与无效数量，核对同型号多台设备及从属配置 |
| PDF 与排序 | [目录排序](services/api/backend/catalog_order.py) · [PDF 服务](services/api/backend/pdf_service.py) · [跨入口回归](tests/test_commerce_catalog_order.py) | 同一快照核对工作台、转报价、中英文导出的顺序、币种和分页，保留历史送达版本 |
| 环境与发布 | [部署说明](deploy/README.md) · [执行规则](docs/project-execution-rules.md) | 分别核对源码、构建输入、实际镜像和数据库修订，保留配套回退证据 |

`apps/web` 和 `services/api/backend` 是应用源码，`tests` 存回归用例，`deploy` 管构建与部署工具，`ecs` 存受控交接材料。`output`、`outputs` 存本机生成物，`wheels` 和 `security/apks` 是外部构建输入。历史材料从[归档目录](docs/archive/README.md)查询。

## 本机验证

从仓库根目录按[后端快速启动](services/api/backend/README.md#快速启动)配置 Python 3.12、独立数据库和上传目录。静态站必须显式指定 `--mode isolated` 才会把请求发给本机；省略模式的代理默认指向 NAS。完整 Python 测试限定在项目测试目录，防止同时收集历史恢复副本。

```powershell
.\services\api\backend\.venv312\Scripts\python.exe -m pytest -q tests
```

变更询价、报价或交付时，使用合成客户和业务员从两个询价入口各走一次，交叉检查中英文、CNY/USD、改填联系信息、已发送后再改稿和客户下载。变更界面时补测窄屏、键盘和原生 200% 的末项与固定操作区。[业务链浏览器用例](tests/browser_commerce_journey_real.cjs) · [详情抽屉用例](tests/browser_business_drawers.cjs)

9 月根 README 的完整原文可在本地通过 `git show 3529057:README.md` 查阅。
