# DocMind AI · 智析知识库

> **Commercial-Grade Multi-Document Hybrid RAG Knowledge Base & Embeddable AI Support Platform**  
> **商业级多文档混合检索（BM25 + FAISS RRF）知识库与 1 行代码可嵌入 AI 客服平台**

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![React](https://img.shields.io/badge/React-18-blue?logo=react)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.4+-3178C6?logo=typescript)](https://www.typescriptlang.org/)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.109+-009688?logo=fastapi)](https://fastapi.tiangolo.com/)
[![Python](https://img.shields.io/badge/Python-3.11+-3776AB?logo=python&logoColor=white)](https://www.python.org/)
[![Search](https://img.shields.io/badge/Search-FAISS%20%2B%20BM25%20RRF-0055FF)](https://github.com/facebookresearch/faiss)

---

## 项目简介 / Overview

**DocMind AI（智析知识库）** 是一套面向企业客服、海外独立站（Shopify / DTC）与团队知识管理场景的全栈 RAG 问答与 AI 客服系统。系统提供极简朴素的现代界面与完整的中英双语体验，打通了从**多源文档入库、混合检索与完整原文溯源、防幻觉兜底、成本透明监控、1 行代码网站嵌入到转人工工单与多渠道通知**的完整商业闭环。

---

## 核心功能亮点 / Key Capabilities

| 模块 | 核心能力 | 工程与商业价值 |
| --- | --- | --- |
| **1. 多模型切换 + 成本监控** | OpenAI 兼容统一接入 **DeepSeek / Claude / OpenAI / Gemini / OpenRouter / Groq / HuggingFace**，实时统计每次问答的**检索耗时、Token 用量与估算费用（USD）**。 | 账单完全透明，多厂商自动容灾；分语种纯净 Prompt 杜绝中英文回复跑偏。 |
| **2. 多源知识库管理** | 支持增量上传 **PDF / DOCX / Markdown / TXT / 商品 FAQ CSV**，展示索引状态与分块数，支持单文档删除、范围勾选与**一键重建索引**；内置 3 份英文演示文档（PDF + MD + CSV）与中文 FAQ。 | 自动按文档语种隔离检索（中文问溯源中文文档，英文问溯源英文文档），内置三级 Embedding 离线兜底。 |
| **3. 可信溯源 + 防幻觉兜底** | 回答附带结构化原文出处卡片（文件名、页码/行号、RRF/向量/BM25 得分），支持**一键展开查看完整原文**并自动过滤跨文档噪音；低相似度自动熔断拒绝胡编并引导转人工。 | 消除大模型“乱承诺退换货政策”的核心顾虑，大幅提升客户信任度。 |
| **4. 1 行代码嵌入式悬浮挂件** | 封装零依赖独立 `widget.js`（iframe 悬浮气泡）与 `/widget` 独立客服页，后台提供所见即所得外观预览与一键复制 `<script>` 代码；聊天框下方常驻 3 个快捷体验按钮。 | 客户 3 秒体验流式输出、原文溯源与转人工闭环，1 行代码即可部署到任意网站 / Shopify。 |
| **5. 转人工工单 + 安全通知闭环** | SQLite 持久化记录工单与会话日志，统计 **AI 自动解决率**；按语言智能展示通知渠道（中文：**飞书 / 企业微信**；英文：**WhatsApp / Telegram / Slack**），提供**零配置模拟群聊预览**、**不落盘临时测试**、**密钥脱敏回显**、**会话级隔离**与 **SSRF 白名单防护**。 | 形成“AI 自动接待常见问题 + 疑难一键转人工”的商业闭环，兼顾多访客体验与凭证安全。 |

---

## 系统架构 / Architecture

```mermaid
flowchart LR
    U["Web UI / 1-Line widget.js (中/EN)"] -->|"X-Chat-Session-Id"| API["FastAPI Backend"]
    API -->|"POST /upload (PDF/DOCX/MD/TXT/CSV)"| PROC["Multi-Format Parser & Lang Tagger"]
    PROC --> VS["Session Store (FAISS + BM25 + chunks.json)"]

    API -->|"POST /ask & /ask/stream"| P1["Extractor → Analyzer → Preprocessor → Optimizer"]
    VS --> P1
    P1 --> G{"Anti-Hallucination Guardrail"}
    G -->|"Low Confidence"| H["Safe Fallback + Human Handoff Prompt"]
    G -->|"Pass"| P2["Synthesizer (Failover + Cost Tracker) → Validator → Assembler"]
    P2 -->|"SSE Stream + Full Citations + Cost"| U

    API -->|"POST /tickets"| DB["SQLite (Tickets + Chat Logs + Session Webhooks)"]
    DB --> WH["Notification Dispatcher (Feishu / WeCom / WhatsApp / Telegram / Slack)"]
```

---

## 文档导航 / Documentation

- **产品需求文档（PRD）**：[docs/PRD.md](docs/PRD.md)
- **产品技术实现文档**：[docs/TECHNICAL_DESIGN.md](docs/TECHNICAL_DESIGN.md)
- **运维与排障命令手册**：[docs/OPERATIONS_COMMANDS.md](docs/OPERATIONS_COMMANDS.md)

---

## 本地快速启动 / Quick Start

### 1. 启动后端（`backend/`，默认端口 `8000`）

```powershell
# Windows PowerShell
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

```powershell
cd frontend
npm install --legacy-peer-deps
Copy-Item .env.example .env
npm run dev
```

- **快速体验页（含右下角悬浮 AI 客服）**：`http://localhost:5173/`
- **多源知识库问答工作台**：`http://localhost:5173/chat`
- **商业运营监控、通知配置与 1 行代码挂件工坊**：`http://localhost:5173/dashboard`

---

## 质量检查与测试 / Validation

```powershell
# 前端类型检查 + ESLint（零警告）+ 生产构建
npm run check:frontend
npm run build

# 后端语法检查 + 全部 13 项单元测试
cd backend
.\.venv\Scripts\python.exe -m compileall -q app
.\.venv\Scripts\python.exe -m unittest discover -s tests -p "test_*.py" -v
```

---

## 开源协议 / License

本项目基于 **MIT License** 发布（详见 [LICENSE](LICENSE)），在 MIT 开源基础架构之上完成了商业级多文档混合检索、成本监控、防幻觉兜底、嵌入式悬浮挂件与多渠道工单闭环的深度重构与扩展。
