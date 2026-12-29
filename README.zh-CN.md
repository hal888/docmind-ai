# DocMind AI · 智析知识库

[English](README.md) | **简体中文**

> **商业级多文档混合检索（BM25 + FAISS RRF）知识库与 1 行代码可嵌入 AI 客服平台**

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![React](https://img.shields.io/badge/React-18-blue?logo=react)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.4+-3178C6?logo=typescript)](https://www.typescriptlang.org/)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.109+-009688?logo=fastapi)](https://fastapi.tiangolo.com/)
[![Python](https://img.shields.io/badge/Python-3.11+-3776AB?logo=python&logoColor=white)](https://www.python.org/)
[![Search](https://img.shields.io/badge/Search-FAISS%20%2B%20BM25%20RRF-0055FF)](https://github.com/facebookresearch/faiss)

---

## 项目简介

**DocMind AI（智析知识库）** 是一套面向企业客服、海外独立站（Shopify / DTC）与团队知识管理场景的全栈 RAG 问答与 AI 客服系统。系统提供极简朴素的现代界面与完整的中英双语体验，打通了从**多源文档入库、混合检索与完整原文溯源、防幻觉兜底、成本透明监控、1 行代码网站嵌入到转人工工单与多渠道通知**的完整商业闭环。

---

## 核心功能亮点

| 核心能力 | 功能说明 |
| --- | --- |
| **多格式知识库与语种隔离索引** | 支持增量上传并解析 **PDF、DOCX、Markdown、TXT、商品 FAQ CSV**，保留页码/行号元数据，支持文档范围勾选（`doc_ids`）、单文档删除与一键重建索引。内置文档语种自动识别与隔离检索（中文问溯源中文文档，英文问溯源英文文档），并预置中英双语多格式演示知识库。 |
| **混合检索引擎与三级向量容灾** | 融合稠密向量检索（**FAISS**）与自研中英文 Okapi **BM25**（中文单双字 + 英文/SKU/版本号词元）的 **RRF 倒数排名融合**，支持 `hybrid` / `vector` / `bm25` 模式切换。内置三级 Embedding 兜底链路（云端向量 → 本地离线 MiniLM 缓存 → 零联网确定性哈希向量），断网环境仍可正常建索引。 |
| **7-Agent RAG 编排、SSE 流式问答与可信溯源** | 基于 7 阶段可观测流水线（`Extractor → Analyzer → Preprocessor → Optimizer → Synthesizer → Validator → Assembler`）提供 **SSE 实时流式输出**。每条回答均附带结构化原文出处卡片（文件名、页码/行号、召回通道与 RRF/向量/BM25 得分），支持一键展开完整原文与跨文档噪音剪枝；低置信度问题在进入 LLM 前直接触发防幻觉守门，零额外 Token 消耗并引导转人工。 |
| **多厂商模型自动容灾与实时成本监控** | 通过 OpenAI 兼容协议统一接入 **DeepSeek、Claude、OpenAI、Gemini、OpenRouter、Groq、HuggingFace**，支持按优先级自动故障转移与分语种纯净 Prompt。实时统计单次问答、单会话及全局的检索耗时（ms）、Prompt/Completion Token 用量与估算费用（USD）。 |
| **1 行代码嵌入式悬浮挂件与全站中英双语** | 提供零依赖 `widget.js`（iframe 悬浮气泡 + `postMessage` 通信接口）与独立 `/widget` 页面，配合 `/dashboard` 内的可视化挂件工坊实时预览品牌、配色、欢迎语并一键复制 `<script>` 嵌入代码。全站（`/`、`/chat`、`/dashboard`、`/widget`）支持中英双语无缝切换与 IndexedDB 本地会话历史持久化。 |
| **转人工工单、运营看板与安全多渠道通知** | 基于 SQLite 持久化记录工单（待处理 / 已解决）与会话日志，统计 AI 自动解决率、平均检索耗时及 Token/费用。按界面语言智能匹配通知渠道（中文：**飞书 / 企业微信**；英文：**WhatsApp / Telegram / Slack**），提供零配置模拟群聊预览、不落盘临时测试、密钥脱敏回显与 SSRF 官方 HTTPS 域名白名单防护。 |
| **免中间件轻量部署、多访客隔离与线上防刷熔断** | 无需 Redis 或外部数据库，基于磁盘会话级 FAISS/JSON 与 SQLite 开箱即用，支持过期会话自动清理。通过 `X-Chat-Session-Id`（UUID v4）实现多访客隔离，内置 IP 滑动窗口限流与每日配额、全局日预算熔断与 80% 阈值 Webhook 自动告警，并支持按需接入 Cloudflare Turnstile 无感人机校验与 Sentry 监控。 |

---

## 系统架构

```mermaid
flowchart LR
    U["Web UI / 1 行代码 widget.js (中/EN)"] -->|"X-Chat-Session-Id"| API["FastAPI 后端服务"]
    API -->|"POST /upload (PDF/DOCX/MD/TXT/CSV)"| PROC["多格式解析与语种标记"]
    PROC --> VS["会话索引库 (FAISS + BM25 + chunks.json)"]

    API -->|"POST /ask & /ask/stream"| P1["Extractor → Analyzer → Preprocessor → Optimizer"]
    VS --> P1
    P1 --> G{"防幻觉相似度守门"}
    G -->|"低置信度"| H["安全兜底文案 + 引导转人工"]
    G -->|"通过"| P2["Synthesizer (容灾 + 成本统计) → Validator → Assembler"]
    P2 -->|"SSE 流式输出 + 完整原文溯源 + 费用"| U

    API -->|"POST /tickets"| DB["SQLite (工单 + 会话日志 + 会话级 Webhook)"]
    DB --> WH["多渠道通知分发 (飞书 / 企业微信 / WhatsApp / Telegram / Slack)"]
```

---

## 文档导航

- **产品需求文档（PRD）**：[docs/PRD.md](docs/PRD.md)
- **产品技术实现文档**：[docs/TECHNICAL_DESIGN.md](docs/TECHNICAL_DESIGN.md)
- **线上 Docker 部署指南（腾讯云 OpenCloudOS + 宿主机 Nginx）**：[docs/DEPLOYMENT_DOCKER.md](docs/DEPLOYMENT_DOCKER.md)
- **运维与排障命令手册**：[docs/OPERATIONS_COMMANDS.md](docs/OPERATIONS_COMMANDS.md)
- **独立 HTML 悬浮挂件嵌入示例**：[examples/widget-embed-demo.html](examples/widget-embed-demo.html)

---

## 本地快速启动

### 1. 启动后端（`backend/`，默认端口 `8000`）

**macOS / Linux：**

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
cp .env.example .env
# 编辑 backend/.env，配置至少一个模型 API Key（例如 DEEPSEEK_API_KEY 或 OPENROUTER_API_KEY）
# 国内网络首次下载本地向量模型可添加：HF_ENDPOINT=https://hf-mirror.com
python -m uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

**Windows PowerShell：**

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
Copy-Item .env.example .env
# 编辑 backend/.env，配置至少一个模型 API Key（例如 DEEPSEEK_API_KEY 或 OPENROUTER_API_KEY）
# 国内网络首次下载本地向量模型可添加：HF_ENDPOINT=https://hf-mirror.com
python -m uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

- Swagger 接口文档：`http://127.0.0.1:8000/docs`

### 2. 启动前端（`frontend/`，默认端口 `5173`）

```bash
cd frontend
npm install --legacy-peer-deps
cp .env.example .env   # Windows PowerShell: Copy-Item .env.example .env
npm run dev
```

- **快速体验页（含右下角悬浮 AI 客服）**：`http://localhost:5173/`
- **多源知识库问答工作台**：`http://localhost:5173/chat`
- **商业运营监控、通知配置与 1 行代码挂件工坊**：`http://localhost:5173/dashboard`

---

## 质量检查与测试

```bash
# 前端类型检查 + ESLint（零警告）+ 生产构建
npm run check:frontend
npm run build

# 后端语法检查 + 全部 14 项单元测试（macOS / Linux）
cd backend
.venv/bin/python -m compileall -q app
.venv/bin/python -m unittest discover -s tests -p "test_*.py" -v
```

```powershell
# 后端语法检查 + 全部 14 项单元测试（Windows PowerShell）
cd backend
.\.venv\Scripts\python.exe -m compileall -q app
.\.venv\Scripts\python.exe -m unittest discover -s tests -p "test_*.py" -v
```

---

## 开源协议

本项目基于 **MIT License** 发布（详见 [LICENSE](LICENSE)），在 MIT 开源基础架构之上完成了商业级多文档混合检索、成本监控、防幻觉兜底、嵌入式悬浮挂件与多渠道工单闭环的深度重构与扩展。

