/**
 * 路由级动态 SEO / GEO Meta 管理 Hook
 *
 * 职责：
 * 1. 根据当前路由路径与界面语言（zh / en），动态同步 `<title>`、`<html lang>`、
 *    `meta[name="description"]`、`link[rel="canonical"]`、`og:*` 与 `twitter:*` 标签。
 * 2. 对非落地页路由（`/widget` 嵌入式 iframe、`/api-status` 接口状态页）自动设置
 *    `noindex, nofollow`，防止污染搜索引擎收录结果。
 */

import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { useI18n } from "@/i18n";

const SITE_ORIGIN = "https://docmind.ailongdev.cn";

interface RouteMetaConfig {
  path: string;
  noindex?: boolean;
  zh: {
    title: string;
    description: string;
  };
  en: {
    title: string;
    description: string;
  };
}

const ROUTE_META_MAP: Record<string, RouteMetaConfig> = {
  "/": {
    path: "/",
    zh: {
      title: "DocMind AI · 智析知识库 | 可嵌入防幻觉企业 AI 客服 & 多文档 RAG",
      description:
        "DocMind AI（智析知识库）是企业级多文档混合检索 RAG 知识库与 1 行代码可嵌入 AI 客服平台，支持原文溯源、防幻觉转人工、成本透明监控与飞书/企微/Slack/Telegram/WhatsApp 通知。",
    },
    en: {
      title: "DocMind AI | Embeddable Anti-Hallucination RAG AI Customer Support",
      description:
        "Deploy a verifiable, source-cited AI customer support widget on Shopify or any website with 1 line of code. Powered by BM25 + FAISS hybrid RAG, anti-hallucination guardrails, and multi-model cost tracking.",
    },
  },
  "/chat": {
    path: "/chat",
    zh: {
      title: "多文档知识库问答 | DocMind AI · 智析知识库",
      description:
        "上传 PDF、DOCX、Markdown、TXT 与商品 FAQ CSV，在线体验 BM25 + FAISS 混合检索、可展开原文溯源依据与 7-Agent 调试追踪。",
    },
    en: {
      title: "Multi-Document RAG Knowledge Base Chat | DocMind AI",
      description:
        "Upload PDF, DOCX, Markdown, TXT, and FAQ CSV documents to test BM25 + FAISS RRF hybrid search, expandable page/row citations, and real-time token/USD cost tracking.",
    },
  },
  "/dashboard": {
    path: "/dashboard",
    zh: {
      title: "运营监控与挂件嵌入台 | DocMind AI · 智析知识库",
      description:
        "实时查看 AI 解决率、Token 费用统计与转人工工单，配置飞书/企微/Slack/Telegram/WhatsApp 通知，并一键复制 1 行代码嵌入式悬浮客服挂件。",
    },
    en: {
      title: "Ops Console & 1-Line Widget Studio | DocMind AI",
      description:
        "Monitor AI resolution rates, token spend, and human handoff tickets; configure Slack, Telegram, WhatsApp, Feishu, and WeCom webhooks; generate your 1-line embed script.",
    },
  },
  "/about": {
    path: "/about",
    zh: {
      title: "技术架构与防幻觉原理 | DocMind AI · 智析知识库",
      description:
        "深入了解 DocMind AI 的 7-Agent 混合检索流水线、相似度阈值防幻觉守门、会话级索引隔离与多模型故障转移架构。",
    },
    en: {
      title: "Architecture & Anti-Hallucination RAG Pipeline | DocMind AI",
      description:
        "Explore DocMind AI's 7-agent hybrid retrieval architecture, retrieval similarity guardrails, session-isolated FAISS + BM25 storage, and multi-provider LLM failover.",
    },
  },
  "/widget": {
    path: "/widget",
    noindex: true,
    zh: {
      title: "AI 客服挂件 | DocMind AI",
      description: "DocMind AI 嵌入式悬浮智能客服挂件。",
    },
    en: {
      title: "AI Support Widget | DocMind AI",
      description: "DocMind AI embeddable floating support widget.",
    },
  },
  "/api-status": {
    path: "/api-status",
    noindex: true,
    zh: {
      title: "服务运行状态 | DocMind AI",
      description: "DocMind AI 后端 API 与多模型运行状态监控。",
    },
    en: {
      title: "API Runtime Status | DocMind AI",
      description: "DocMind AI backend API and multi-provider runtime telemetry.",
    },
  },
};

function upsertMetaTag(
  attrName: "name" | "property",
  attrValue: string,
  content: string,
): void {
  let el = document.querySelector<HTMLMetaElement>(
    `meta[${attrName}="${attrValue}"]`,
  );
  if (!el) {
    el = document.createElement("meta");
    el.setAttribute(attrName, attrValue);
    document.head.appendChild(el);
  }
  el.setAttribute("content", content);
}

function upsertCanonical(href: string): void {
  let link = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (!link) {
    link = document.createElement("link");
    link.setAttribute("rel", "canonical");
    document.head.appendChild(link);
  }
  link.setAttribute("href", href);
}

/**
 * 监听路由与语言变化，自动同步页面级 SEO / GEO 元信息。
 */
export function usePageMeta(): void {
  const { pathname } = useLocation();
  const { locale } = useI18n();

  useEffect(() => {
    const normalized = pathname.replace(/\/+$/, "") || "/";
    const config = ROUTE_META_MAP[normalized] ?? ROUTE_META_MAP["/"];
    const copy = locale === "en" ? config.en : config.zh;
    const canonicalUrl =
      config.path === "/" ? `${SITE_ORIGIN}/` : `${SITE_ORIGIN}${config.path}`;

    // 更新标题与文档语种
    document.title = copy.title;
    document.documentElement.lang = locale === "en" ? "en" : "zh-CN";

    // 更新标准 SEO 与防重复收录 Canonical
    upsertMetaTag("name", "description", copy.description);
    upsertMetaTag(
      "name",
      "robots",
      config.noindex ? "noindex, nofollow" : "index, follow",
    );
    upsertCanonical(canonicalUrl);

    // 同步 Open Graph 与 Twitter Card
    upsertMetaTag("property", "og:title", copy.title);
    upsertMetaTag("property", "og:description", copy.description);
    upsertMetaTag("property", "og:url", canonicalUrl);
    upsertMetaTag("name", "twitter:title", copy.title);
    upsertMetaTag("name", "twitter:description", copy.description);
  }, [pathname, locale]);
}
