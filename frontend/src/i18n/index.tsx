/**
 * 中英双语国际化模块（i18n）
 *
 * 设计特点：
 * - 零第三方重依赖，基于 React Context + TypeScript 强类型字典实现。
 * - 自动检测浏览器语言（中文环境默认 `zh`，海外环境默认 `en`），并持久化到 localStorage。
 * - 提供 `useI18n()` Hook 供导航栏、首页、知识库对话页、溯源卡片与调试面板复用。
 */

import * as React from "react";

export type Locale = "zh" | "en";

const STORAGE_KEY = "docmind_locale";

/**
 * 中英双语完整词典（按页面与功能模块分组）
 */
const dictionaries = {
  zh: {
    brand: {
      name: "DocMind AI",
      subName: "智析知识库",
      fullName: "DocMind AI · 智析知识库",
      tagline: "企业级多文档混合检索 RAG 知识库与可观测推理平台",
      description:
        "支持 PDF、Word、Markdown、TXT 多文档知识库管理，融合 BM25 + FAISS 混合检索、原文可视化溯源与 7-Agent 实时调试追踪。",
    },
    nav: {
      home: "快速体验",
      chat: "知识库问答",
      dashboard: "运营与嵌入",
      about: "架构介绍",
      apiDocs: "API 文档",
      apiStatus: "运行状态",
      online: "在线",
      offline: "离线",
      loading: "检测中",
      startChatting: "立即体验",
      switchLang: "EN",
      switchLangLabel: "Switch to English",
    },
    hero: {
      badge: "多文档混合检索 · 可视化溯源 · 7-Agent 推理追踪",
      titleLine1: "与你的多格式知识库",
      titleHighlight: "智能对话",
      titleLine2: "精准溯源每一句回答",
      subtitle1:
        "上传 PDF、Word、Markdown 或 TXT 文档，自动构建会话级 FAISS 向量 + BM25 混合索引。",
      subtitle2:
        "支持多文档范围勾选、中英文 RRF 融合检索、可视化原文引用卡片与多厂商模型自动容灾。",
      pill1: "多格式文档库",
      pill2: "BM25 + 向量混合检索",
      pill3: "可视化溯源与调试",
      ctaShort: "开始体验",
      ctaFull: "立即进入智析知识库 — 上传文档并体验混合检索",
      stat1Label: "文档格式支持",
      stat2Label: "检索融合引擎",
      stat3Label: "单文件上限",
      stat4Label: "Agent 协同流水线",
    },
    footer: {
      navigation: "导航",
      builtWith: "核心技术栈",
      copyright: "DocMind AI / 智析知识库 · 基于 MIT 开源协议构建与演进",
    },
    about: {
      badge: "技术架构深潜",
      titlePrefix: "关于",
      subtitle:
        "面向企业私域文档问答与知识库落地的全栈 RAG 架构，融合多文档管理、中英文 BM25 + FAISS RRF 混合检索、可解释原文溯源与 7-Agent 耗时追踪。",
      openSourceTitle: "开源仓库与二次开发",
      openSourceDesc:
        "欢迎访问 GitHub 查看完整源码、架构设计与部署方案，或直接用于企业知识库定制交付。",
      viewOnGithub: "访问 GitHub 仓库",
      highlights: [
        {
          title: "多文档多格式知识库",
          description:
            "支持增量上传 PDF、DOCX、Markdown 与 TXT 文档，支持按会话管理文档清单、单文档删除与指定文档范围检索。",
        },
        {
          title: "BM25 + FAISS 混合检索",
          description:
            "内置中英文混合分词 BM25 稀疏检索与 FAISS 稠密向量检索，经 RRF 倒数排名融合，兼顾语义理解与专有名词/数值精确命中。",
        },
        {
          title: "可视化原文溯源卡片",
          description:
            "每条回答下方展示结构化来源卡片：文件名、页码、RRF 综合分、向量/BM25 通道标签与命中原文摘要，彻底抑制大模型幻觉。",
        },
        {
          title: "7-Agent 检索调试面板",
          description:
            "完整暴露 Extractor → Analyzer → Preprocessor → Optimizer → Synthesizer → Validator → Assembler 各阶段耗时与分块流转，工程可观测性一目了然。",
        },
        {
          title: "5 厂商自动故障转移",
          description:
            "支持 OpenRouter、Groq、Gemini、HuggingFace、OpenAI 自动容灾与本地 CPU Embedding 兜底，保障高可用在线体验。",
        },
        {
          title: "TypeScript + FastAPI + Docker",
          description:
            "端到端类型安全、SSE 真实流式输出与中断保护，支持 Docker 容器化与前后端分离部署。",
        },
      ],
    },
    chat: {
      title: "智析知识库对话",
      subtitle: "上传多份文档（PDF / DOCX / MD / TXT），支持混合检索与原文溯源",
      kbReady: "知识库就绪",
      docsCount: "份文档",
      pipelineBadge: "7-Agent 流水线",
      sessions: "历史会话",
      sources: "原文溯源",
      stream: "流式输出",
      retrievalMode: "检索模式",
      modeHybrid: "混合检索 (RRF)",
      modeVector: "纯向量 (FAISS)",
      modeBm25: "纯关键词 (BM25)",
      kbPanelTitle: "多文档知识库管理",
      kbPanelHint: "支持拖拽或点击增量上传 PDF / DOCX / MD / TXT / 商品 FAQ CSV（单文件最大 50MB）",
      kbUploadBtn: "添加文档",
      kbUploading: "正在解析并构建混合索引…",
      kbReindex: "重建索引",
      kbReindexing: "重建中…",
      kbDemoFaq: "载入电商 FAQ",
      kbEmpty: "当前会话暂无文档，请先上传至少一份文档或点击「载入电商 FAQ」开启问答。",
      kbScopeAll: "全部文档",
      kbScopeSelected: "已勾选",
      kbSelectAll: "全选",
      kbClearAll: "清空知识库",
      kbDeleteDoc: "删除文档",
      kbChunks: "分块",
      kbPages: "页",
      guardrailNotice: "已触发防幻觉低置信度保护 — 需要人工专员核实解答？",
      contactHuman: "转人工客服",
      retrievalLabel: "检索",
      sessionCostLabel: "本会话累计",
      bannerTitle: "数据仅保存在本地设备与匿名会话中",
      bannerDesc:
        "对话记录与界面偏好保存在浏览器本地（IndexedDB / localStorage）。服务端通过匿名会话 ID（X-Chat-Session-Id）为每位访客隔离独立的 FAISS + BM25 索引，互不干扰。",
      askPlaceholder: "针对已勾选的知识库文档提问…",
      askPlaceholderEmpty: "请先在上方上传至少一份文档…",
      stopGenerating: "停止生成",
      exportChat: "导出",
      clearChat: "清空对话",
      resetKb: "重置知识库",
      sourcesCardTitle: "原文溯源依据",
      traceToggle: "检索调试追踪",
      traceTitle: "7-Agent 检索与推理链路追踪",
      traceMode: "检索模式",
      traceModel: "实际模型",
      traceTotalTime: "总耗时",
      traceChunksFlow: "分块漏斗（召回 → 过滤 → 入模）",
      traceValidation: "质量校验",
      tracePassed: "通过",
      traceUncertain: "存在不确定性提示",
      channelHybrid: "混合命中",
      channelVector: "向量命中",
      channelBm25: "关键词命中",
      pageLabel: "第 {page} 页",
      scoreRrf: "RRF",
      scoreVec: "向量",
      scoreBm25: "BM25",
    },
    handoff: {
      title: "转人工客服",
      subtitle: "创建支持工单并实时推送至 Slack / 飞书 / 企业微信",
      emailLabel: "联系邮箱 *",
      nameLabel: "您的称呼（选填）",
      questionLabel: "请描述您的问题 *",
      questionPlaceholder: "请输入订单号、具体疑问或需要人工核实的内容…",
      cancel: "取消",
      submit: "提交工单",
      createdTitle: "工单已创建",
      createdDesc: "人工客服专员将尽快回复至您的邮箱",
      webhookSent: "已通过 Webhook 推送至：",
      webhookLocal: "已保存至运营后台（在后端 .env 配置 Webhook 后即可实时推送至 IM 群）",
      done: "完成",
    },
    dashboard: {
      badge: "商业运营与监控控制台",
      title: "成本监控、转人工工单与 1 行代码挂件",
      subtitle: "实时掌握 AI 自动解决率、Token 费用消耗、转人工工单（Slack / 飞书 / 企微）与一键嵌入脚本。",
      refresh: "刷新数据",
      kpiResolution: "AI 自动解决率",
      kpiLatency: "平均检索耗时",
      kpiTokens: "累计 Token 用量",
      kpiCost: "累计估算费用",
      kpiTickets: "转人工工单",
      tabOverview: "会话日志与解决率",
      tabTickets: "工单与 Webhook",
      tabWidget: "1 行代码挂件工坊",
      filterAll: "全部",
      filterAiResolved: "AI 已解决",
      filterHandoff: "触发转人工",
      filterOpen: "待处理",
      filterResolved: "已解决",
      copyScript: "复制代码",
      copied: "已复制",
      previewWidget: "新窗口预览",
      previewEmbedDemo: "嵌入示例页",
      livePreviewTitle: "实时挂件外观预览（所见即所得）",
      markResolved: "标记已解决",
      reopen: "重新打开",
    },
  },
  en: {
    brand: {
      name: "DocMind AI",
      subName: "Smart Knowledge Base",
      fullName: "DocMind AI · Knowledge Base",
      tagline: "Enterprise Multi-Document Hybrid RAG & Observable Reasoning Platform",
      description:
        "Manage multi-format knowledge bases (PDF, DOCX, Markdown, TXT, CSV) with BM25 + FAISS hybrid retrieval, visual source citations, and 7-agent pipeline tracing.",
    },
    nav: {
      home: "Demo",
      chat: "Knowledge Chat",
      dashboard: "Console",
      about: "Architecture",
      apiDocs: "API Docs",
      apiStatus: "API Status",
      online: "Online",
      offline: "Offline",
      loading: "Checking",
      startChatting: "Try Live Chat",
      switchLang: "中文",
      switchLangLabel: "切换到中文",
    },
    hero: {
      badge: "Multi-Doc Hybrid RAG · Visual Citations · 7-Agent Trace",
      titleLine1: "Chat with Your Multi-Format",
      titleHighlight: "Knowledge Base",
      titleLine2: "With Grounded Traceability",
      subtitle1:
        "Upload PDF, Word, Markdown, or TXT files to build isolated session FAISS + BM25 hybrid indexes.",
      subtitle2:
        "Filter by selected documents, inspect RRF retrieval scores and source snippets, and rely on automatic multi-provider failover.",
      pill1: "Multi-Format Docs",
      pill2: "BM25 + FAISS Hybrid",
      pill3: "Visual Citations & Trace",
      ctaShort: "Get Started",
      ctaFull: "Launch DocMind AI — Upload Docs & Try Hybrid Retrieval",
      stat1Label: "File Formats",
      stat2Label: "Hybrid Fusion",
      stat3Label: "Max File Size",
      stat4Label: "Agent Pipeline",
    },
    footer: {
      navigation: "Navigation",
      builtWith: "Built With",
      copyright: "DocMind AI · Built & extended under the MIT License",
    },
    about: {
      badge: "Architecture Deep Dive",
      titlePrefix: "About",
      subtitle:
        "A production-oriented full-stack RAG knowledge base featuring multi-document management, multilingual BM25 + FAISS RRF hybrid search, visual citation cards, and 7-agent execution tracing.",
      openSourceTitle: "Open Source & Customization",
      openSourceDesc:
        "Explore the full source code, architecture, and deployment guides on GitHub — ready for enterprise customization.",
      viewOnGithub: "View on GitHub",
      highlights: [
        {
          title: "Multi-Format Knowledge Base",
          description:
            "Incrementally upload PDF, DOCX, Markdown, and TXT files per session with document listing, single-file deletion, and scoped retrieval.",
        },
        {
          title: "BM25 + FAISS Hybrid Search",
          description:
            "Combines multilingual BM25 lexical matching with FAISS semantic search via Reciprocal Rank Fusion (RRF) for both semantic recall and exact-term accuracy.",
        },
        {
          title: "Visual Source Citations",
          description:
            "Every answer surfaces structured citation cards showing file name, page number, RRF/vector/BM25 scores, and grounded text snippets.",
        },
        {
          title: "7-Agent Pipeline Trace",
          description:
            "Inspect per-agent latency (Extractor → Analyzer → Preprocessor → Optimizer → Synthesizer → Validator → Assembler) and chunk funnel metrics right inside the chat UI.",
        },
        {
          title: "5-Provider Auto Failover",
          description:
            "Automatic failover across OpenRouter, Groq, Gemini, HuggingFace, and OpenAI with local CPU embedding fallback for high uptime.",
        },
        {
          title: "TypeScript + FastAPI + Docker",
          description:
            "End-to-end type safety, cancellable SSE token streaming, and containerized deployment ready for cloud VPS or Vercel.",
        },
      ],
    },
    chat: {
      title: "DocMind Knowledge Chat",
      subtitle: "Upload multiple docs (PDF / DOCX / MD / TXT) with hybrid search & citations",
      kbReady: "KB Ready",
      docsCount: "docs",
      pipelineBadge: "7-Agent Pipeline",
      sessions: "Sessions",
      sources: "Sources",
      stream: "Stream",
      retrievalMode: "Retrieval",
      modeHybrid: "Hybrid (RRF)",
      modeVector: "Vector (FAISS)",
      modeBm25: "Keyword (BM25)",
      kbPanelTitle: "Multi-Document Knowledge Base",
      kbPanelHint: "Drag & drop or click to add PDF / DOCX / MD / TXT / FAQ CSV files (max 50MB each)",
      kbUploadBtn: "Add Document",
      kbUploading: "Parsing & building hybrid index…",
      kbReindex: "Reindex",
      kbReindexing: "Reindexing…",
      kbDemoFaq: "Demo FAQ CSV",
      kbEmpty: "No documents in this session yet. Upload a document or click 'Demo FAQ CSV' to start.",
      kbScopeAll: "All docs",
      kbScopeSelected: "Selected",
      kbSelectAll: "Select all",
      kbClearAll: "Clear KB",
      kbDeleteDoc: "Delete document",
      kbChunks: "chunks",
      kbPages: "pages",
      guardrailNotice: "Anti-hallucination guardrail active — need verified help from a specialist?",
      contactHuman: "Contact Human",
      retrievalLabel: "Retrieval",
      sessionCostLabel: "Session total",
      bannerTitle: "Stored locally on this device & isolated by session",
      bannerDesc:
        "Chat history and UI preferences live in browser storage (IndexedDB / localStorage). The API isolates each browser's FAISS + BM25 index via anonymous X-Chat-Session-Id.",
      askPlaceholder: "Ask a question across your selected documents…",
      askPlaceholderEmpty: "Upload at least one document above to start chatting…",
      stopGenerating: "Stop generating",
      exportChat: "Export",
      clearChat: "Clear",
      resetKb: "Reset KB",
      sourcesCardTitle: "Grounded Citations",
      traceToggle: "Pipeline Trace",
      traceTitle: "7-Agent Retrieval & Reasoning Trace",
      traceMode: "Retrieval Mode",
      traceModel: "Model Used",
      traceTotalTime: "Total Time",
      traceChunksFlow: "Chunk Funnel (Retrieved → Filtered → Context)",
      traceValidation: "Validation",
      tracePassed: "Passed",
      traceUncertain: "Uncertain Flag",
      channelHybrid: "Hybrid Hit",
      channelVector: "Vector Hit",
      channelBm25: "BM25 Hit",
      pageLabel: "Page {page}",
      scoreRrf: "RRF",
      scoreVec: "Vec",
      scoreBm25: "BM25",
    },
    handoff: {
      title: "Contact Human Support",
      subtitle: "Creates a ticket & notifies Slack / Feishu / WeCom via Webhook",
      emailLabel: "Work / Contact Email *",
      nameLabel: "Your Name (Optional)",
      questionLabel: "How can our team help? *",
      questionPlaceholder: "Describe your order number, question, or issue…",
      cancel: "Cancel",
      submit: "Submit Ticket",
      createdTitle: "Ticket Created",
      createdDesc: "Our support specialist will reply shortly to",
      webhookSent: "Webhook dispatched to:",
      webhookLocal: "Saved to Admin Ops Console (configure Webhook URL in backend .env for live IM alerts).",
      done: "Done",
    },
    dashboard: {
      badge: "Commercial Operations Console",
      title: "Cost Analytics, Human Handoff & 1-Line Widget",
      subtitle: "Monitor AI resolution rate, transparent token billing, human handoff tickets, and your 1-line embed script.",
      refresh: "Refresh Metrics",
      kpiResolution: "AI Resolution Rate",
      kpiLatency: "Avg Retrieval Latency",
      kpiTokens: "Total Token Usage",
      kpiCost: "Estimated Cost",
      kpiTickets: "Human Tickets",
      tabOverview: "Logs & Resolution",
      tabTickets: "Tickets & Webhooks",
      tabWidget: "1-Line Widget Studio",
      filterAll: "All",
      filterAiResolved: "AI Resolved",
      filterHandoff: "Handoff Triggered",
      filterOpen: "Open",
      filterResolved: "Resolved",
      copyScript: "Copy Script",
      copied: "Copied",
      previewWidget: "Open /widget",
      previewEmbedDemo: "Embed Demo Page",
      livePreviewTitle: "Live Widget Appearance Preview (WYSIWYG)",
      markResolved: "Mark Resolved",
      reopen: "Reopen",
    },
  },
} as const;

export type I18nDictionary = (typeof dictionaries)[Locale];

interface LanguageContextValue {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  toggleLocale: () => void;
  t: I18nDictionary;
}

const LanguageContext = React.createContext<LanguageContextValue | null>(null);

/** 检测初始语言：优先读取 localStorage，其次按浏览器语言判断 */
function detectInitialLocale(): Locale {
  if (typeof window === "undefined") return "zh";
  const saved = window.localStorage.getItem(STORAGE_KEY);
  if (saved === "zh" || saved === "en") return saved;
  const navLang = (window.navigator.language || "").toLowerCase();
  return navLang.startsWith("zh") ? "zh" : "en";
}

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const [locale, setLocaleState] = React.useState<Locale>(detectInitialLocale);

  const setLocale = React.useCallback((next: Locale) => {
    setLocaleState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
      document.documentElement.lang = next === "zh" ? "zh-CN" : "en";
    } catch {
      /* 忽略隐私模式下的 storage 异常 */
    }
  }, []);

  const toggleLocale = React.useCallback(() => {
    setLocale(locale === "zh" ? "en" : "zh");
  }, [locale, setLocale]);

  React.useEffect(() => {
    document.documentElement.lang = locale === "zh" ? "zh-CN" : "en";
  }, [locale]);

  const value = React.useMemo<LanguageContextValue>(
    () => ({
      locale,
      setLocale,
      toggleLocale,
      t: dictionaries[locale],
    }),
    [locale, setLocale, toggleLocale],
  );

  return (
    <LanguageContext.Provider value={value}>
      {children}
    </LanguageContext.Provider>
  );
}

/** 获取当前语言状态、切换方法及强类型文案字典 */
// eslint-disable-next-line react-refresh/only-export-components
export function useI18n(): LanguageContextValue {
  const ctx = React.useContext(LanguageContext);
  if (!ctx) {
    throw new Error("useI18n must be used within a LanguageProvider");
  }
  return ctx;
}
