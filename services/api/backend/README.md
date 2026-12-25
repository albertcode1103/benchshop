# BenchShop API 开发指南

后端为 Python 3.12、FastAPI、SQLite 和 ReportLab。下列命令从仓库根目录运行。源代码位于 `services/api/backend/`，根目录的 `backend/` 是默认的本地数据位置。目录维护、询价、报价等改动可先按[业务入口图](../../../README.md#业务功能与修改入口)定位。

## 快速启动

首次建立环境并安装开发依赖。已有项目虚拟环境可从第二段开始。

```powershell
py -3.12 -m venv services\api\backend\.venv312
.\services\api\backend\.venv312\Scripts\python.exe -m pip install -r services\api\backend\requirements-dev.txt -c services\api\backend\constraints-py312.txt
```

为一次合成验证建立独立目录。以下设置和 API 启动命令在同一个 PowerShell 窗口运行。

```powershell
$devData = Join-Path ([IO.Path]::GetTempPath()) ("benchshop-dev-" + [guid]::NewGuid())
$env:PYTHONPATH = (Resolve-Path services\api).Path
$env:BOTEN_ENV = "development"
$env:BOTEN_DATABASE_PATH = Join-Path $devData "synthetic.db"
$env:BOTEN_UPLOAD_DIR = Join-Path $devData "uploads"
$env:BOTEN_WECHAT_WEB_ENABLED = "0"
.\services\api\backend\.venv312\Scripts\python.exe -m backend.database_upgrade --initialize
.\services\api\backend\.venv312\Scripts\python.exe -m backend.seed
.\services\api\backend\.venv312\Scripts\python.exe -m uvicorn backend.main:app --host 127.0.0.1 --port 8001
```

在第二个窗口从同一仓库根运行静态站。打开 `http://127.0.0.1:8081/`、`/account/` 或 `/admin/`；静态站同域转发 `/api/`。接口文档在本机 API 的 `http://127.0.0.1:8001/docs`。继续同一批合成数据时复用第一次的目录和环境变量；只在新库首次导入演示目录。`backend.create_admin` 可在同一隔离环境交互式创建测试管理员。

```powershell
.\services\api\backend\.venv312\Scripts\python.exe -m deploy.local_dev_server --mode isolated --port 8081
```

## 数据库、健康检查与文件

- [统一升级入口](database_upgrade.py) 在本机新库可初始化。已有库先查项目核心表和 Alembic 修订，跨版本升级先做迁移前备份，最后检查完整性与外键。缺表、缺版本或版本未知时先核对源库及备份。容器入口使用 `--require-existing`。当前源码迁移头为 [`20261122_0040`](migrations/versions/20261122_0040_catalog_home_images.py)，实际运行修订须独立核验。[迁移源码](migrations/versions)
- `GET /api/v1/health` 用于检查进程响应。`GET /api/v1/ready` 以只读连接查迁移版本和产品表；失败时外部返回 503，内部记录阶段、SQLite 错误码和耗时。两项须分别观察。[诊断实现](readiness.py)
- `BOTEN_DATABASE_PATH`、`BOTEN_UPLOAD_DIR` 分别指向 SQLite 和目录上传。备份恢复须同时考虑图片引用。[维护命令](database_maintenance.py) 的 `check`、`backup` 和 `restore` 处理数据库文件；恢复先在临时副本升级并核验，通过后才替换目标。生产停写、双端备份和回退按[发布规则](../../../docs/project-execution-rules.md)执行。
- `BOTEN_CORS_ORIGINS` 配置明确来源。浏览器的同源入口由 [runtime-config.js](../../../apps/web/js/runtime-config.js) 提供。目录由 API 返回，`data.js` 供初次导入使用。
- `BOTEN_PDF_FONT_PATH` 可覆盖字体；[PDF 服务](pdf_service.py) 使用本地字体、品牌标志和图片生成文件。含价、无价、图文、文件编号及跨页表头见[文档规范](../../../docs/commerce-content-aggregation-standard.md#10-pdf-文档规范)。

## 业务接口与数据边界

下表路径均相对于 `/api/v1`。接口模型以代码及本机 OpenAPI 为准。

| 使用方 | 路由示例 | 应核对的行为 |
| --- | --- | --- |
| 目录、账号 | `GET /products`、`POST /auth/login`、`GET /auth/me` | 登录态与角色由服务器判定；对客户返回的目录过滤参考价和内部备注。[目录](repository.py) · [认证](auth_routes.py) |
| 购物车、分享 | `POST /cart/share`、`POST /cart/export/pdf`、`POST /customer/shares/{code}/import` | 新建与复用均受本人范围、有效期和内容限制。导出购物车配置清单带本次备注，导入分享时校验条目可用性。[业务路由](config_routes.py) |
| 客户、询价经办人 | `POST /customer/inquiries/current-configuration`、`POST /customer/inquiries/cart`、`GET /staff/inquiries`、`POST /staff/inquiries/{inquiry_id}/convert-to-quote` | 提交幂等键绑定提交者及请求内容。工作台查询同时覆盖本次联系人与原账号。转报价按请求币种读取价格，报价写入与询价状态更新同事务。[询价仓储](inquiry_repository.py) |
| 报价经办人 | `GET /quotes`、`POST /quotes`、`GET /quotes/requests/{request_key}`、`POST /staff/quotes/{quote_id}/deliver` | 保存/重试、导出和发送是不同操作。检查来源、版本、经办权限和接收账号。列表有已发版本时优先显示其金额，工作稿后续修改可显示「有更新」。[报价仓储](quote_repository.py) |
| 客户收件箱 | `GET /customer/me/quotes`、`GET /customer/me/quotes/{quote_id}/pdf` | 依据当前账号的有效交付读取已发送版本。草稿和其他客户的版本留在各自权限范围内。[价格与行汇总](quote_lines.py) · [交付记录](quote_repository.py) |
| 客户工作区、后台管理 | `GET /staff/customer-workspace`、`GET /admin/products`、`GET /admin/audit-logs` | 注册客户、员工私有资料和跟进关系分别处理。认领、关联和转交具有不同权限，转交前预览影响。[客户工作区](staff_customer_routes.py) · [管理路由](admin_routes.py) |

## 自动化测试

```powershell
.\services\api\backend\.venv312\Scripts\python.exe -m pytest -q tests
```

合成库覆盖幂等、版本冲突、来源客户、币种、交付快照、备份恢复和 PDF。需要实际页面、缩放或下载的变更，再从 [tests](../../../tests) 选相应浏览器用例。依赖安装和镜像验证使用各自的[依赖记录](../../../docs/dependency-validation.md)，每次执行结果登记在[更新日志](../../../docs/CHANGELOG.md)。
