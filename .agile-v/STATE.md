# STATE.md

**C3** | **2026-12-27** | **DocMind AI / 智析知识库** 5 大核心商业化改造全部落地并验证通过 | on `main`

## Done

1. **多模型切换 + 成本监控**：
   - `backend/app/config.py` 与 `llm_service.py` 扩展接入 **DeepSeek**（`DEEPSEEK_API_KEY`）与 **Claude**（`ANTHROPIC_API_KEY` / OpenRouter Claude），支持 OpenAI / Claude / DeepSeek / Gemini 一键切换。
   - 新增 `backend/app/services/cost_tracker.py` 统计每次问答的检索耗时（`retrieval_ms`）、Prompt/Completion Token 用量与按模型价格表估算费用（USD），前端 `ChatMessage` 与 `/dashboard` 实时透明展示。
2. **多源知识库管理后台**：
   - `backend/app/services/pdf_processor.py` 扩展支持商品 FAQ CSV（`.csv`）结构化解析与行号溯源（`Row N`）。
   - 新增 `POST /documents/reindex` 一键重建 FAISS + BM25 索引、`POST /documents/load-demo` 一键载入 AURA Audio 电商 FAQ 示例知识库；前端 `KnowledgeBasePanel` 展示文档 `indexed` 状态、Chunk 数、一键重建索引与示例载入。
3. **可信溯源 + 防幻觉兜底**：
   - `backend/app/agents/pipeline.py` 与 `routes/chat.py` 新增相似度阈值守门（`MIN_SIMILARITY_THRESHOLD=0.25`），低于阈值时跳过 LLM 拒绝胡编（零费用），自动返回安全兜底文案并标记 `needs_human_handoff: true`，前端高亮弹出「Contact Human」引导卡片。
4. **1 行代码嵌入式悬浮挂件 + 模拟英文电商品牌 Demo 首页**：
   - 封装零依赖 `frontend/public/widget.js`（iframe 悬浮气泡，支持 `window.DocMindWidget.ask(...)`）与独立挂件页 `/widget`。
   - 改造 `/` 首页为模拟海外 DTC 英文电商品牌站 **AURA Audio**，右下角直接挂载真实可对话的 `widget.js` 悬浮客服；后台 `/dashboard` 提供可视化配置与一键复制 `<script src=".../widget.js"></script>`。
5. **转人工工单 + Webhook 通知 + 运营监控后台**：
   - 新增 `backend/app/services/support_store.py`（SQLite 持久化 `handoff_tickets` 与 `chat_logs`）、`webhook_notifier.py`（支持 Slack / 飞书 / 企业微信推送与测试）、`routes/support.py`（`/tickets`、`/analytics/summary`、`/webhooks/status`、`/webhooks/test`）。
   - 新增共用弹窗 `HumanHandoffModal` 与商业运营控制台 `/dashboard`（AI 解决率、总 Token/费用、平均检索耗时、工单管理、Webhook 测试与会话日志明细）。

## Validation

- 后端：`python -m compileall -q app` 与 `unittest discover -s tests` 全部 **15 项单测通过**（含 `test_commercial_features.py` Cloudflare Turnstile 校验、每日 80% 预算预警去重、单 IP 每日配额、全站当日费用统计、会话级 Webhook 隔离、`LocalHashEmbeddings` 零联网离线向量兜底，以及 `embedding_meta.json` 持久化与旧索引 Embedding 失配自动重建自愈）。
- 前端：`npm run check:frontend`（`tsc --noEmit` + `eslint --max-warnings 0`）与 `npm run build` 全部通过。
- 线上防刷额度、无感人机校验与 80% 预算自动告警完成：
  - `backend/app/config.py` 与 `.env.example` 新增 `DAILY_BUDGET_USD`、`DAILY_MAX_ASK_GLOBAL`、`DAILY_ASK_LIMIT_PER_IP`、`DAILY_UPLOAD_LIMIT_PER_IP`、`MAX_DOCUMENTS_PER_SESSION`、`BUDGET_ALERT_THRESHOLD=0.8`、`TURNSTILE_SECRET_KEY` 及每小时频控项。
  - `backend/app/services/turnstile.py` + `frontend/src/lib/turnstile.ts` + `frontend/src/lib/api.ts`：接入按需启用的 Cloudflare Turnstile 无感人机校验（`POST /upload` 与 `POST /tickets`），未配置密钥时自动降级放行，不影响本地开发。
  - `backend/app/services/support_store.py` + `webhook_notifier.py` + `routes/chat.py`：新增 `ip_daily_quotas` 与 `daily_alerts` 持久化表；当日费用或总问答达到预算 80% 时，后台守护线程自动复用全局飞书 / Telegram / 企微 / Slack / WhatsApp Webhook 发送预警（按 UTC 日自动去重，每天只发一次）。
- SEO + GEO 底座落地（正式域名 `https://docmind.ailongdev.cn/`）：
  - 新增 `frontend/public/robots.txt`（放行搜索爬虫及 GPTBot/OAI-SearchBot/ClaudeBot/PerplexityBot/Google-Extended，屏蔽 `/widget` 与 `/api-status`）、`sitemap.xml`、`llms.txt`、`llms-full.txt` 与 `1200×630` 品牌 `og-image.png`。
  - 改造 `frontend/index.html`：移除失效 `/bg-images/bg-57.avif` preload，补齐 Canonical、Open Graph / Twitter Card、3 组 JSON-LD Schema（`WebSite` / `SoftwareApplication` / `FAQPage`）与 `<noscript>` 语义化摘要。
  - 新增 `frontend/src/hooks/use-page-meta.ts` 并在 `App.tsx` 挂载 `RouteMetaManager`，实现全站路由级中英动态 `<title>` / `description` / `canonical` 与 `/widget`、`/api-status` 自动 `noindex`。
- UI/交互升级完成：
  - `widget.js` 支持 `show()`/`hide()` 路由级显隐与开合态图标切换，离开 `/` 不再遮挡其他页面；`/widget` 移除底部输入框下方快捷问题按钮以保持输入区简洁。
  - 新增 `FormattedMessage` 轻量安全 Markdown 渲染器，`/chat` 与 `/widget` 回答气泡优雅呈现加粗/列表/行内代码。
  - 首页 `/` 升级 3 款定制矢量商品卡片、评分与划线原价；`/chat` 增加本会话累计 Token/费用汇总条、发问自动收起知识库面板、默认模型改为 `deepseek-chat` 并与后端 `/models` 默认值自动对齐、以及 Toast 反馈；`/dashboard` 重构为 3-Tab 运营控制台（解决率环形进度图、日志/工单状态筛选、Widget Studio 实时所见即所得外观预览）；全站补齐中英双语 i18n。

## Remaining / Next

- 已完成全部 5 大商业化功能升级、极简 UI 重构、全站中英双语、独立语种多格式演示文档（PDF/MD/CSV）、国内外 5 大安全通知渠道（含零配置仿真预览、不落盘临时测试、脱敏回显、SSRF 白名单、会话级隔离）、线上防刷限流与每日预算熔断、仓库冗余清理，以及 `docs/PRD.md`、`docs/TECHNICAL_DESIGN.md`、`docs/DEPLOYMENT_DOCKER.md`、中英文可切换 `README.md` / `README.zh-CN.md`、独立第三方嵌入示例 `examples/widget-embed-demo.html`（同步托管于 `frontend/public/widget-embed-demo.html` 且在 `/dashboard` 挂件工坊提供直达链接）与双模式 Docker 部署配置（完整双容器 `docker-compose.yml` + 2核2G 极简轻量版 `backend/requirements-lite.txt`、`backend/Dockerfile.lite`、`docker-compose.lite.yml`、`deploy/nginx-host-docmind-lite.conf.example`，统一绑定 `127.0.0.1:18082`）全套交付。
- 后续可选：接入 Cloudflare Turnstile 无感人机校验、SMTP 邮件回执通知、配置 Docker Compose 或部署至云端演示环境。
