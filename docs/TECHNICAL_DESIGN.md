# DocMind AI（智析知识库）产品技术实现文档

> **文档版本**：v2.2  
> **代码基线**：`d:\github\AI\docmind-ai`（React 18 + TypeScript + Vite 8 / FastAPI + Python 3.11+ + FAISS + SQLite）  
> **更新日期**：2026-12-28

---

## 1. 系统总体架构

DocMind AI 采用前后端分离架构，前端为 React + TypeScript SPA（同时托管零依赖嵌入式脚本 `widget.js`），后端为 FastAPI 异步服务，内置 7-Agent RAG 编排引擎、会话级混合检索存储（FAISS + BM25）、SQLite 运营与工单存储以及多平台通知分发器。

```mermaid
flowchart LR
    subgraph Client["前端层 (React 18 + TS + Vite 8)"]
        HOME["/ 快速体验页"]
        CHAT["/chat 知识库问答"]
        DASH["/dashboard 运营与嵌入后台"]
        WJS["public/widget.js (1行代码嵌入)"] --> WPAGE["/widget 独立客服 iframe"]
    end

    subgraph API["FastAPI 后端服务 (app/main.py)"]
        UP["routes/upload.py\n(/upload /documents /reindex /load-demo)"]
        CH["routes/chat.py\n(/ask /ask/stream SSE)"]
        SP["routes/support.py\n(/tickets /analytics /webhooks)"]
        HL["routes/health.py & runtime_summary.py"]
    end

    subgraph Core["核心引擎层"]
        PROC["PDFProcessor\n(PDF/DOCX/MD/TXT/CSV + 语种检测)"]
        VS["SessionVectorRegistry\n(LRU 会话隔离 FAISS + BM25)"]
        PIPE["7-Agent Pipeline\n(防幻觉守门 + 相关性剪枝溯源)"]
        LLM["LLMService + CostTracker\n(7 厂商容灾 + 分语种 Prompt + Token计费)"]
        WH["WebhookNotifier\n(飞书/企微/Slack/Telegram/WhatsApp + SSRF白名单)"]
    end

    subgraph Storage["轻量持久化层（零外部中间件依赖）"]
        DISK["backend/faiss_index/sessions/<uuid>/\n(index.faiss + documents.json + chunks.json)"]
        DB["backend/data/docmind.db (SQLite)\n(chat_logs + handoff_tickets + session_webhooks)"]
    end

    Client -->|"X-Chat-Session-Id (UUID v4)"| API
    UP --> PROC --> VS --> DISK
    CH --> PIPE
    PIPE --> VS
    PIPE --> LLM
    CH --> DB
    SP --> DB
    SP --> WH
```

---

## 2. 技术栈选型

| 层级 | 技术组件 | 说明 |
| --- | --- | --- |
| **前端** | React 18、TypeScript 5.4、Vite 8、Tailwind CSS、React Router 6、Lucide Icons、Sonner | 极简哑光深色 UI、零重型状态管理框架、原生 `fetch` + `ReadableStream` SSE 解析 |
| **嵌入式挂件** | 原生 IIFE `frontend/public/widget.js` + `/widget` 路由 | 零外部依赖，通过 `postMessage` 实现宿主页面与 iframe 双向通信（提问、开关、语言同步） |
| **后端 API** | Python 3.11+、FastAPI、Uvicorn、Pydantic v2 | 异步路由、SSE 流式响应、IP 滑动窗口限流 |
| **检索与向量** | LangChain、FAISS、自研中英文 Okapi BM25 + RRF 融合 | 兼顾语义理解与精确词/SKU/数值召回 |
| **持久化** | 磁盘 FAISS + JSON、Python 标准库 `sqlite3` | 无需部署 Redis / PostgreSQL，单机与 Docker 开箱即用 |

---

## 3. 核心模块技术实现

### 3.1 多格式文档解析与语种隔离
- **源码位置**：`backend/app/services/pdf_processor.py`、`backend/app/services/vector_store.py`
- **多格式解析**：
  - `.pdf`：基于 `PyPDFLoader` 按页提取，统一转为 1-based 页码。
  - `.docx`：基于 `python-docx` 提取正文段落与表格行（单元格以 ` | ` 拼接），按 2500 字符聚合为逻辑页。
  - `.md` / `.txt`：自动按 `utf-8-sig → utf-8 → gb18030 → latin-1` 解码，按段落切分。
  - `.csv`：基于标准库 `csv.DictReader` 逐行解析为 `Key: Value` 语义块，并写入 `page: "Row N"`。
- **语种自动识别与检索隔离**：
  - `PDFProcessor.detect_language()` 根据文件名后缀（`_zh` / `_en`）与正文 CJK 字符占比自动打标 `metadata["lang"] = "zh" | "en"`。
  - `VectorStoreService.hybrid_search()` 检测到当前候选文档同时包含中文与英文独立文档时，自动识别提问语种并将检索范围收缩至同语种文档，确保中文提问仅溯源纯中文原文、英文提问仅溯源纯英文原文。

### 3.2 混合检索引擎与三级 Embedding 容灾链
- **源码位置**：`backend/app/services/hybrid_retriever.py`、`backend/app/services/embedding_clients.py`、`backend/app/services/vector_store.py`
- **中英文混合分词**：`tokenize_multilingual()` 对英文/数字提取完整词元（保留 SKU 与版本号如 `AURA-PRO-X1`、`v3.2`），对中文汉字提取单字 + 相邻双字（Bigram），无需重型分词依赖即可精准计算 Okapi BM25 得分。
- **RRF 融合**：`fuse_rrf()` 采用倒数排名融合公式 $\text{score}(d) = \sum \frac{1}{k + \text{rank}(d)}$（$k=60$），并为每个分块标注 `retrieval_source`（`hybrid` / `vector` / `bm25`）及各通道得分。
- **三级 Embedding 容灾链**：
  1. **云端优先**：按配置优先级尝试 OpenRouter / Groq / Gemini / HuggingFace / OpenAI；
  2. **本地离线 MiniLM 缓存**：优先以 `local_files_only=True` 从本地 HuggingFace 缓存秒级加载 `all-MiniLM-L6-v2`，并保存在进程级 `_LOCAL_HF_EMBEDDINGS_CACHE` 单例中，避免每次启动联网检查更新导致超时；
  3. **零联网兜底**：新增 `LocalHashEmbeddings`（384 维确定性 BLAKE2b 哈希词袋向量 + L2 归一化），在完全断网环境下仍可毫秒级完成建索引并与 BM25 协同检索。

### 3.3 7-Agent RAG 流水线、防幻觉守门与溯源剪枝
- **源码位置**：`backend/app/agents/`（`pipeline.py`、`extractor.py`、`analyzer.py`、`preprocessor.py`、`optimizer.py`、`synthesizer.py`、`validator.py`、`assembler.py`）
- **流水线执行顺序**：
  1. **Extractor**：按 `retrieval_mode`（`hybrid` / `vector` / `bm25`）与 `doc_ids` 召回分块，记录 `retrieval_ms`。
  2. **Analyzer**：过滤过短与重复片段。
  3. **Preprocessor**：规范化空白与文本格式。
  4. **Optimizer**：通过 `_parse_page_number()` 兼容数字页码与 CSV 的 `"Row N"`，按 `rrf_score` 优先排序并在 Token 预算内裁剪。
  5. **防幻觉相似度守门**（`evaluate_retrieval_confidence`）：在进入 LLM 之前，检查最高向量相似度是否低于 `MIN_SIMILARITY_THRESHOLD`（默认 `0.25`，且无强 BM25 命中）。若低于阈值，**直接短路跳过 LLM 调用（零幻觉、零 Token 费用）**，返回安全兜底回复并标记 `low_confidence=True, needs_human_handoff=True`。
  6. **Synthesizer**：调用 `LLMService` 执行多厂商容灾流式/同步生成。
  7. **Validator**：检测长度与中英文不确定短语，标记 `is_uncertain_answer` 与 `needs_human_handoff`。
  8. **Assembler**：计算回答与候选分块的词元重合度，执行**溯源相关性剪枝**（剔除跨文档低分凑数噪音），同时下发摘要 `snippet` 与保留换行的完整原文 `full_content`。

### 3.4 多厂商 LLM 容灾、分语种 Prompt 与成本统计
- **源码位置**：`backend/app/services/llm_service.py`、`backend/app/services/cost_tracker.py`、`backend/app/config.py`
- **多厂商统一接入**：通过 LangChain `ChatOpenAI` 统一接入 OpenRouter、DeepSeek（`api.deepseek.com/v1`）、Claude（`api.anthropic.com/v1`）、Groq、Gemini、HuggingFace、OpenAI，按 `PROVIDER_PRIORITY` 自动故障转移。
- **纯净分语种 Prompt 隔离**：`_select_prompt_template()` 根据提问是否含汉字，分别选用 100% 纯英文 `RAG_PROMPT_TEMPLATE_EN`（不含任何汉字，杜绝 DeepSeek 等模型在英文提问时误输出中文）或纯中文 `RAG_PROMPT_TEMPLATE_ZH`，并内置通用/上位政策适用规则，避免合理泛化被误判为拒答。
- **Token 与费用监控**：`cost_tracker.py` 优先提取 LLM 响应中的真实 `usage_metadata`，流式模式未返回时自动启用中英文混合估算器，并结合主流模型百万 Token 价格表计算 `estimated_cost_usd`（免费 `:free` 模型计为 `$0`）。

### 3.5 1 行代码嵌入式悬浮挂件
- **源码位置**：`frontend/public/widget.js`、`frontend/src/pages/widget.tsx`、`frontend/src/pages/home.tsx`
- **通信与生命周期**：
  - `widget.js` 读取 `<script>` 上的 `data-brand`、`data-accent`、`data-greeting`、`data-auto-demo` 与 `localStorage` 语言配置，注入右下角悬浮按钮与 iframe（加载 `/widget`）。
  - 暴露全局接口 `window.DocMindWidget.{open, close, toggle, show, hide, setLocale, ask}`，首页离开时自动调用 `hide()` 防止遮挡 `/chat` 与 `/dashboard`。
  - `/widget` 监听 `window.addEventListener("message")` 响应宿主页面发来的快捷提问（`docmind:ask`）与语言同步（`docmind:locale`）。

### 3.6 SQLite 会话隔离存储与多平台安全通知引擎
- **源码位置**：`backend/app/services/support_store.py`、`backend/app/services/webhook_notifier.py`、`backend/app/routes/support.py`
- **SQLite 数据表**（`backend/data/docmind.db`，支持幂等建表与 `ALTER TABLE` 平滑迁移）：
  - `chat_logs`：记录每次问答的 `session_id`、问题、回答摘要、模型、检索耗时、Token、估算费用、最高相似度、是否 AI 解决。
  - `handoff_tickets`：记录工单编号 `ticket_code`、客户邮箱/姓名、问题、触发原因、来源渠道、状态（`open` / `resolved`）、Webhook 投递结果。
  - `session_webhooks`：按 `session_id` 主键严格隔离存储各访客的通知渠道配置，应用启动时自动按 `FAISS_SESSION_MAX_AGE_DAYS` 清理过期记录。
- **多平台协议适配与业务码校验**：
  - 支持 **飞书**（富文本 `post` + HMAC-SHA256 签名）、**企业微信**（Markdown）、**Slack**（Block Kit）、**Telegram Bot API**（HTML 安全转义）、**WhatsApp Business Cloud API**（Bearer Token 文本消息）。
  - `_post_json()` 不仅校验 HTTP 状态码，还深度解析各平台 JSON 业务码（飞书 `code / StatusCode`、企微 `errcode`、Telegram `ok`、WhatsApp `error`），杜绝“HTTP 200 假成功”。
- **三层安全防线**：
  1. **防 SSRF 白名单**：`validate_webhook_url()` 强制 `https://` 与官方域名白名单，拒绝内网 IP 与非法域名；
  2. **只写脱敏回显**：`GET /webhooks/config` 仅返回 `mask_secret_value()` 脱敏掩码，绝不明文回显密钥或服务端 `.env`；
  3. **不落盘临时测试**：`POST /webhooks/test` 支持 `ephemeral_config` 参数，内存中转发一次即销毁，不写库。

---

## 4. 核心 API 契约清单

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `POST` | `/upload` | 增量上传并索引 PDF / DOCX / MD / TXT / CSV（需 `X-Chat-Session-Id`） |
| `GET` | `/documents` | 获取当前会话文档清单（含状态、页数、分块数） |
| `DELETE` | `/documents/{doc_id}` / `/documents` | 删除单份文档或清空当前会话全部文档 |
| `POST` | `/documents/reindex` | 一键重建当前会话的 FAISS + BM25 索引 |
| `POST` | `/documents/load-demo?lang=zh\|en\|all` | 加载预置多格式演示文档（英文 3 份 PDF/MD/CSV，中文 CSV） |
| `POST` | `/ask` / `/ask/stream` | 同步 / SSE 流式 7-Agent 问答（返回溯源全文、追踪、Token、费用、转人工标识） |
| `POST` | `/tickets` | 创建转人工工单并触发当前会话生效的通知渠道 |
| `GET` / `PATCH` | `/tickets` / `/tickets/{id}` | 查询工单（支持 `scope=session\|all`）与更新状态 |
| `GET` | `/analytics/summary` | 获取 AI 解决率、平均检索耗时、Token/费用与会话日志 |
| `GET` / `PUT` / `DELETE` | `/webhooks/config` | 脱敏读取、保存（含白名单校验）、清空当前会话通知渠道配置 |
| `GET` / `POST` | `/webhooks/status` / `/webhooks/test` | 查询渠道状态与连通性测试（支持不落盘 `ephemeral_config`） |
| `GET` | `/models` / `/health` / `/runtime-summary` | 可用模型目录、存活检查与运行状态摘要 |

---

## 5. 验证与质量保障

- **后端自动化单测**（`backend/tests/`，共 **13 项**）：
  - `test_chat_stream_sse.py`：SSE 流式事件与元数据输出验证
  - `test_hybrid_and_multidoc.py`：中英文混合分词、BM25、`doc_ids` 过滤、RRF 融合、DOCX/MD 解析、中文溯源
  - `test_commercial_features.py`：Token 与多模型费用估算、CSV FAQ 解析与 `OptimizerAgent` 排序、防幻觉阈值守门、SQLite 工单/日志/会话级 Webhook 隔离、跨文档溯源噪音剪枝、多平台载荷构造、SSRF 白名单校验与脱敏、语种自动识别
- **前端静态检查与构建**：
  - `npm run check:frontend`：`tsc --noEmit` + `eslint src/ --max-warnings 0`
  - `npm run build`：`tsc -b && vite build` 生产构建验证
