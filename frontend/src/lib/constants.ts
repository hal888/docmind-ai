/**
 * 应用全局常量与品牌配置（DocMind AI / 智析知识库）
 *
 * `API_ENDPOINTS` 与后端 `backend/app/routes/` 路由保持严格一致。
 */

export { API_BASE_URL, joinApiUrl } from "./env";

/**
 * 后端 REST & SSE API 路径定义
 */
export const API_ENDPOINTS = {
  HEALTH: "/",
  STATUS: "/status",
  UPLOAD: "/upload",
  DOCUMENTS: "/documents",
  REINDEX: "/documents/reindex",
  LOAD_DEMO: "/documents/load-demo",
  ASK: "/ask",
  ASK_STREAM: "/ask/stream",
  MODELS: "/models",
  RUNTIME_SUMMARY: "/runtime-summary",
  TICKETS: "/tickets",
  ANALYTICS_SUMMARY: "/analytics/summary",
  WEBHOOK_STATUS: "/webhooks/status",
  WEBHOOK_CONFIG: "/webhooks/config",
  WEBHOOK_TEST: "/webhooks/test",
} as const;

/**
 * 应用品牌元数据
 */
export const APP_CONFIG = {
  name: "DocMind AI",
  zhName: "智析知识库",
  description:
    "Multi-document hybrid RAG knowledge base with BM25 + FAISS fusion, visual source citations, and 7-agent pipeline tracing.",
  version: "2.1.0",
} as const;

/**
 * 动画时长（秒）
 */
export const ANIMATION_DURATION = {
  fast: 0.2,
  normal: 0.4,
  slow: 0.6,
  verySlow: 0.8,
} as const;

/**
 * 动画交错延迟（秒）
 */
export const ANIMATION_DELAY = {
  none: 0,
  short: 0.1,
  medium: 0.2,
  long: 0.3,
} as const;

/**
 * Tailwind 响应式断点
 */
export const BREAKPOINTS = {
  sm: 640,
  md: 768,
  lg: 1024,
  xl: 1280,
  "2xl": 1536,
} as const;

/**
 * 单文件上传上限（50MB）
 */
export const MAX_FILE_SIZE = 50 * 1024 * 1024;

/**
 * 支持的知识库文档格式（PDF / DOCX / Markdown / TXT / 商品 FAQ CSV）
 */
export const SUPPORTED_FILE_TYPES = {
  pdf: ["application/pdf", ".pdf"],
  docx: [
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".docx",
  ],
  markdown: ["text/markdown", ".md"],
  text: ["text/plain", ".txt"],
  csv: ["text/csv", "application/vnd.ms-excel", ".csv"],
} as const;

export const SUPPORTED_EXTENSIONS = [".pdf", ".docx", ".md", ".txt", ".csv"] as const;

/**
 * 顶部导航路径
 */
export const NAV_LINKS = [
  { href: "/", label: "Store Demo" },
  { href: "/chat", label: "Knowledge Base" },
  { href: "/dashboard", label: "Ops & Widget" },
  { href: "/about", label: "About" },
] as const;

/**
 * 外部链接占位（网站前台不展示 Git 仓库地址）
 */
export const SOCIAL_LINKS = {
  github: "",
  repository: "",
} as const;

/**
 * 首页核心特性列表
 */
export const FEATURES = [
  {
    title: "Multi-Format Knowledge Base",
    description:
      "Incrementally upload PDF, Word (.docx), Markdown, and TXT documents with per-session isolation and scoped search.",
  },
  {
    title: "BM25 + FAISS Hybrid Search",
    description:
      "Combines multilingual BM25 keyword retrieval and FAISS vector similarity via RRF fusion for high precision.",
  },
  {
    title: "Visual Source Citations",
    description:
      "Inspect file name, page number, RRF/vector/BM25 scores, and grounded text snippets under every answer.",
  },
  {
    title: "7-Agent Pipeline Trace",
    description:
      "Full observability into Extractor, Analyzer, Preprocessor, Optimizer, Synthesizer, Validator, and Assembler latencies.",
  },
  {
    title: "Real-time SSE Streaming",
    description:
      "Token-by-token streaming responses with instant cancellation and race-condition protection.",
  },
  {
    title: "5-Provider Auto Failover",
    description:
      "Automatic failover across OpenRouter, Groq, Gemini, HuggingFace, and OpenAI with local CPU embedding fallback.",
  },
  {
    title: "Bilingual UI (中/EN)",
    description:
      "Seamless Chinese and English interface switching tailored for both domestic and global clients.",
  },
  {
    title: "Docker & Cloud Ready",
    description:
      "Production Dockerfile, health checks, rate limiting, and Vercel-ready frontend configuration.",
  },
] as const;

export const HOW_IT_WORKS_STEPS = [
  {
    step: 1,
    title: "Upload Your Documents",
    description:
      "Drag and drop PDF, DOCX, Markdown, or TXT files into your session knowledge base.",
  },
  {
    step: 2,
    title: "Hybrid Indexing (FAISS + BM25)",
    description:
      "Documents are semantically chunked and indexed for both dense vector similarity and multilingual BM25 search.",
  },
  {
    step: 3,
    title: "Ask, Cite & Trace",
    description:
      "Get grounded streaming answers with expandable source cards and 7-agent pipeline latency tracing.",
  },
] as const;

export const TECH_STACK = [
  { name: "React 18", category: "frontend" },
  { name: "TypeScript", category: "frontend" },
  { name: "Tailwind CSS", category: "frontend" },
  { name: "FastAPI", category: "backend" },
  { name: "LangChain", category: "ai" },
  { name: "FAISS + BM25", category: "database" },
  { name: "OpenRouter", category: "ai" },
  { name: "Docker", category: "backend" },
] as const;
