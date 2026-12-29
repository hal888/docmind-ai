# DocMind AI

**English** | [简体中文](README.zh-CN.md)

> **Commercial-Grade Multi-Document Hybrid RAG Knowledge Base & 1-Line Embeddable AI Support Platform**

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![React](https://img.shields.io/badge/React-18-blue?logo=react)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.4+-3178C6?logo=typescript)](https://www.typescriptlang.org/)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.109+-009688?logo=fastapi)](https://fastapi.tiangolo.com/)
[![Python](https://img.shields.io/badge/Python-3.11+-3776AB?logo=python&logoColor=white)](https://www.python.org/)
[![Search](https://img.shields.io/badge/Search-FAISS%20%2B%20BM25%20RRF-0055FF)](https://github.com/facebookresearch/faiss)

---

## Overview

**DocMind AI** is a full-stack RAG Q&A and AI customer support platform built for enterprise support teams, DTC / Shopify storefronts, and internal knowledge management. Featuring a clean minimalist UI and full English/Chinese bilingual support, it delivers an end-to-end commercial loop—from **multi-format document ingestion, hybrid retrieval with full-text citations, anti-hallucination guardrails, and transparent cost tracking, to a 1-line embeddable website widget and human-handoff ticketing with multi-channel notifications**.

---

## Key Capabilities

| Capability | Details |
| --- | --- |
| **Multi-Format Knowledge Base & Language Isolation** | Incremental upload and parsing for **PDF, DOCX, Markdown, TXT, and Product FAQ CSV** with page/row metadata, scoped document filtering (`doc_ids`), single-document deletion, and one-click reindexing. Automatically tags document language so English and Chinese queries retrieve and cite matching-language sources cleanly, backed by built-in bilingual demo datasets. |
| **Hybrid Retrieval (FAISS + BM25 RRF) & 3-Tier Embedding Failover** | Combines dense semantic search (**FAISS**) with custom multilingual Okapi **BM25** (CJK unigram/bigram + English/SKU/version tokens) via **Reciprocal Rank Fusion (RRF)**, supporting `hybrid`, `vector`, and `bm25` modes. Features a 3-tier embedding fallback chain (Cloud API → Local offline MiniLM cache → Zero-network deterministic hash vectors) so indexing works even offline. |
| **7-Agent RAG Pipeline, SSE Streaming & Verifiable Citations** | Executes an observable 7-stage pipeline (`Extractor → Analyzer → Preprocessor → Optimizer → Synthesizer → Validator → Assembler`) with real-time **SSE streaming**. Every answer includes structured citation cards (file, page/row, retrieval channel, RRF/vector/BM25 scores) with one-click full-passage expansion and noise pruning, while an anti-hallucination similarity guardrail short-circuits low-confidence queries before LLM invocation. |
| **Multi-Provider LLM Failover & Real-Time Cost Tracking** | Unified OpenAI-compatible routing across **DeepSeek, Claude, OpenAI, Gemini, OpenRouter, Groq, and HuggingFace** with priority-based automatic failover and language-pure prompts. Tracks per-query retrieval latency (`ms`), prompt/completion tokens, and estimated USD cost at message, session, and global levels. |
| **1-Line Embeddable Floating Widget & Bilingual UX** | Zero-dependency `widget.js` (iframe floating bubble + `postMessage` API) and standalone `/widget` route, paired with a live WYSIWYG Widget Studio in `/dashboard` to customize branding, theme color, and greeting and copy a 1-line `<script>` snippet. Full English/Chinese i18n across `/`, `/chat`, `/dashboard`, and `/widget`, with IndexedDB local conversation history. |
| **Human-Handoff Ticketing, Analytics & Secure Notifications** | SQLite-backed ticket management (`open` / `resolved`), chat logs, and KPI analytics (AI resolution rate, average latency, token & cost totals). Supports locale-aware notifications (**WhatsApp / Telegram / Slack**; **Feishu / WeCom**) with zero-config sandbox preview, ephemeral no-persist testing, write-only masked secrets, and SSRF HTTPS domain allowlist enforcement. |
| **Zero-Middleware Deployment, Session Isolation & Production Guardrails** | Runs out of the box with disk-persisted per-session FAISS/JSON + SQLite (no Redis or external DB required) and automatic expired-session cleanup. Provides UUID v4 `X-Chat-Session-Id` multi-visitor isolation, IP rate limiting & daily quotas, a global daily budget circuit-breaker with 80% threshold alerts, plus optional Cloudflare Turnstile and Sentry integration. |

---

## Architecture

```mermaid
flowchart LR
    U["Web UI / 1-Line widget.js (EN / 中文)"] -->|"X-Chat-Session-Id"| API["FastAPI Backend"]
    API -->|"POST /upload (PDF/DOCX/MD/TXT/CSV)"| PROC["Multi-Format Parser & Lang Tagger"]
    PROC --> VS["Session Store (FAISS + BM25 + chunks.json)"]

    API -->|"POST /ask & /ask/stream"| P1["Extractor → Analyzer → Preprocessor → Optimizer"]
    VS --> P1
    P1 --> G{"Anti-Hallucination Guardrail"}
    G -->|"Low Confidence"| H["Safe Fallback + Human Handoff Prompt"]
    G -->|"Pass"| P2["Synthesizer (Failover + Cost Tracker) → Validator → Assembler"]
    P2 -->|"SSE Stream + Full Citations + Cost"| U

    API -->|"POST /tickets"| DB["SQLite (Tickets + Chat Logs + Session Webhooks)"]
    DB --> WH["Notification Dispatcher (WhatsApp / Telegram / Slack / Feishu / WeCom)"]
```

---

## Documentation

- **Product Requirements Document (PRD)**: [docs/PRD.md](docs/PRD.md)
- **Technical Design Document**: [docs/TECHNICAL_DESIGN.md](docs/TECHNICAL_DESIGN.md)
- **Docker Production Deployment Guide (OpenCloudOS + Host Nginx)**: [docs/DEPLOYMENT_DOCKER.md](docs/DEPLOYMENT_DOCKER.md)
- **Operations & Troubleshooting Commands**: [docs/OPERATIONS_COMMANDS.md](docs/OPERATIONS_COMMANDS.md)
- **Standalone HTML Widget Embed Demo**: [examples/widget-embed-demo.html](examples/widget-embed-demo.html)

---

## Quick Start

### 1. Start the Backend (`backend/`, default port `8000`)

**macOS / Linux:**

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
cp .env.example .env
# Edit backend/.env and configure at least one LLM API key (e.g., DEEPSEEK_API_KEY or OPENROUTER_API_KEY)
# Optional mirror for downloading local embedding models in mainland China: HF_ENDPOINT=https://hf-mirror.com
python -m uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

**Windows PowerShell:**

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
Copy-Item .env.example .env
# Edit backend/.env and configure at least one LLM API key (e.g., DEEPSEEK_API_KEY or OPENROUTER_API_KEY)
# Optional mirror for downloading local embedding models in mainland China: HF_ENDPOINT=https://hf-mirror.com
python -m uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

- Swagger API Docs: `http://127.0.0.1:8000/docs`

### 2. Start the Frontend (`frontend/`, default port `5173`)

```bash
cd frontend
npm install --legacy-peer-deps
cp .env.example .env   # Windows PowerShell: Copy-Item .env.example .env
npm run dev
```

- **Storefront Demo (with Floating AI Widget)**: `http://localhost:5173/`
- **Multi-Source Knowledge Base Q&A Workbench**: `http://localhost:5173/chat`
- **Operations Dashboard, Notifications & 1-Line Widget Studio**: `http://localhost:5173/dashboard`

---

## Validation & Testing

```bash
# Frontend typecheck + ESLint (zero warnings) + production build
npm run check:frontend
npm run build

# Backend syntax check + all 14 unit tests (macOS / Linux)
cd backend
.venv/bin/python -m compileall -q app
.venv/bin/python -m unittest discover -s tests -p "test_*.py" -v
```

```powershell
# Backend syntax check + all 14 unit tests (Windows PowerShell)
cd backend
.\.venv\Scripts\python.exe -m compileall -q app
.\.venv\Scripts\python.exe -m unittest discover -s tests -p "test_*.py" -v
```

---

## License

Released under the **MIT License** (see [LICENSE](LICENSE)). Built on an MIT-licensed foundation and extensively re-architected for commercial-grade multi-document hybrid RAG, cost monitoring, anti-hallucination guardrails, an embeddable support widget, and multi-channel human-handoff workflows.
