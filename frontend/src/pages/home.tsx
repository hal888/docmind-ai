/**
 * 极简首页与在线试用页（HomePage）
 *
 * 优化目标：
 * 1. 风格简洁朴素：移除花哨渐变与复杂装饰，用清晰层次让用户 3 秒看懂产品能力。
 * 2. 快速试用：顶部直达「上传文档问答」与「右下角 AI 客服」，下方提供 3 步使用说明 + 一键试用场景。
 * 3. 100% 中英双语：切换中文时整页零英文残留，并同步右下角悬浮客服语言。
 */

import * as React from "react";
import { Link } from "react-router-dom";
import {
  Upload,
  SearchCheck,
  Code2,
  MessageCircle,
  ArrowRight,
  AlertTriangle,
  Headphones,
  RotateCcw,
  Truck,
  Award,
} from "lucide-react";
import { PageWrapper, SectionWrapper } from "@/components/layout/page-wrapper";
import { GlassCard } from "@/components/ui/glass-card";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n";

declare global {
  interface Window {
    DocMindWidget?: {
      open: () => void;
      close: () => void;
      toggle: () => void;
      show: () => void;
      hide: () => void;
      setLocale: (lang: "zh" | "en") => void;
      ask: (question: string) => void;
    };
  }
}

export function HomePage() {
  const { locale } = useI18n();
  const isZh = locale === "zh";
  const [activeScenario, setActiveScenario] = React.useState<string | null>(null);

  // 仅在首页挂载悬浮客服；离开首页自动隐藏，语言切换时同步更新挂件语言
  React.useEffect(() => {
    const existing = document.querySelector('script[src*="/widget.js"]');
    if (existing) {
      window.DocMindWidget?.show();
      window.DocMindWidget?.setLocale(locale);
    } else {
      const script = document.createElement("script");
      script.src = "/widget.js";
      script.async = true;
      script.setAttribute("data-accent", "#2563eb");
      script.setAttribute("data-auto-demo", "true");
      document.body.appendChild(script);
    }
    return () => {
      window.DocMindWidget?.hide();
    };
  }, [locale]);

  const triggerWidgetAsk = (question: string) => {
    setActiveScenario(question);
    window.DocMindWidget?.ask(question);
    setTimeout(() => setActiveScenario(null), 1500);
  };

  const steps = isZh
    ? [
        {
          icon: Upload,
          title: "1. 上传多源文档",
          desc: "支持 PDF、Word、Markdown、TXT 与商品 FAQ CSV，自动切片并构建混合索引。",
        },
        {
          icon: SearchCheck,
          title: "2. 溯源问答与防幻觉",
          desc: "BM25 + 向量混合检索，回答附带原文出处与费用统计；低相关度自动拒绝胡编。",
        },
        {
          icon: Code2,
          title: "3. 1 行代码嵌入与转人工",
          desc: "复制一行 script 嵌入任意网站，疑难问题一键转人工并推送 Slack / 飞书 / 企微。",
        },
      ]
    : [
        {
          icon: Upload,
          title: "1. Upload Knowledge Docs",
          desc: "Upload PDF, Word, Markdown, TXT, or Product FAQ CSV to build hybrid indexes.",
        },
        {
          icon: SearchCheck,
          title: "2. Grounded Answers & Guardrail",
          desc: "BM25 + vector search with source citations and token cost tracking. Blocks hallucinations.",
        },
        {
          icon: Code2,
          title: "3. 1-Line Widget & Handoff",
          desc: "Embed with 1 script tag on any site. Escalate tough tickets to Slack, Feishu, or WeCom.",
        },
      ];

  const scenarios = isZh
    ? [
        {
          q: "你们的 30 天退换货和退款政策是什么？",
          label: "查询退换货政策（展示原文溯源）",
          icon: RotateCcw,
          guardrail: false,
        },
        {
          q: "美国和国际物流大概需要几天？满多少免运费？",
          label: "查询物流时效与免运费门槛",
          icon: Truck,
          guardrail: false,
        },
        {
          q: "企业批量采购 50 件以上有什么折扣？",
          label: "查询企业 B2B 批量采购折扣",
          icon: Award,
          guardrail: false,
        },
        {
          q: "支持使用狗狗币支付并赠送终身免费换新吗？",
          label: "测试防幻觉兜底：提问文档未提及的内容",
          icon: AlertTriangle,
          guardrail: true,
        },
      ]
    : [
        {
          q: "What is your 30-day return and refund policy?",
          label: "Ask about 30-day return & refund policy",
          icon: RotateCcw,
          guardrail: false,
        },
        {
          q: "How fast is US and international shipping?",
          label: "Ask about shipping times & free delivery",
          icon: Truck,
          guardrail: false,
        },
        {
          q: "Do you offer corporate B2B discounts for 50+ units?",
          label: "Ask about corporate B2B bulk pricing",
          icon: Award,
          guardrail: false,
        },
        {
          q: "Can I pay with Dogecoin and get a free lifetime titanium upgrade?",
          label: "Test Anti-Hallucination: out-of-scope policy question",
          icon: AlertTriangle,
          guardrail: true,
        },
      ];

  const demoProducts = isZh
    ? [
        {
          sku: "AURA-PRO-X1",
          name: "AURA Studio Pro X1 降噪耳机",
          price: "$299",
          spec: "48 小时降噪续航 · -46dB 降噪 · 24 个月质保",
          q: "AURA Studio Pro X1 的电池续航、降噪性能和质保政策是什么？",
        },
        {
          sku: "AURA-BUDS-S2",
          name: "AURA Pulse Buds S2 运动耳塞",
          price: "$149",
          spec: "IPX7 级防水防汗 · 36 小时总续航 · 空间音频",
          q: "AURA Pulse Buds S2 适合运动佩戴吗？防水等级是多少？",
        },
        {
          sku: "AURA-DOCK-M1",
          name: "AURA MagCharge 三合一充电座",
          price: "$89",
          spec: "Qi2 15W 磁吸快充 · 手机/耳机/手表同时充",
          q: "AURA MagCharge 充电座支持哪些设备同时充电？",
        },
      ]
    : [
        {
          sku: "AURA-PRO-X1",
          name: "AURA Studio Pro X1 Headphones",
          price: "$299",
          spec: "48h ANC battery · -46dB ANC · 24-month warranty",
          q: "What is the battery life, ANC, and warranty of AURA Studio Pro X1?",
        },
        {
          sku: "AURA-BUDS-S2",
          name: "AURA Pulse Buds S2 Earbuds",
          price: "$149",
          spec: "IPX7 waterproof · 36h battery · Spatial audio",
          q: "Are AURA Pulse Buds S2 waterproof for workouts?",
        },
        {
          sku: "AURA-DOCK-M1",
          name: "AURA MagCharge 3-in-1 Dock",
          price: "$89",
          spec: "Qi2 15W fast charge · Phone, buds & watch",
          q: "What devices work with the AURA MagCharge Studio Dock?",
        },
      ];

  return (
    <PageWrapper showBackground showFooter className="w-full overflow-x-clip">
      <SectionWrapper className="w-full max-w-5xl mx-auto space-y-8 py-6 sm:py-10">
        {/* 1. 极简首屏说明与快速入口 */}
        <div className="space-y-4">
          <h1 className="text-2xl sm:text-4xl font-bold tracking-tight text-white">
            {isZh
              ? "企业级多文档知识库与可嵌入 AI 客服"
              : "Multi-Document Knowledge Base & Embeddable AI Support"}
          </h1>
          <p className="text-sm sm:text-base text-slate-400 max-w-2xl leading-relaxed">
            {isZh
              ? "上传自己的业务文档即可立即问答，支持原文溯源、防幻觉转人工、成本透明监控与 1 行代码网站嵌入。"
              : "Upload your docs to launch grounded Q&A with citations, anti-hallucination human handoff, cost tracking, and a 1-line website widget."}
          </p>
          <div className="flex items-center gap-3 flex-wrap pt-1">
            <Link to="/chat">
              <Button variant="default" icon={<Upload className="h-4 w-4" />}>
                {isZh ? "上传文档立即试用" : "Upload Docs & Try Now"}
              </Button>
            </Link>
            <Button
              variant="secondary"
              onClick={() => window.DocMindWidget?.open()}
              icon={<MessageCircle className="h-4 w-4" />}
            >
              {isZh ? "打开右下角客服挂件" : "Open Support Widget"}
            </Button>
            <Link to="/dashboard">
              <Button variant="outline" icon={<Code2 className="h-4 w-4" />}>
                {isZh ? "获取 1 行嵌入代码" : "Get 1-Line Embed Code"}
              </Button>
            </Link>
          </div>
        </div>

        {/* 2. 3 步快速了解核心功能 */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {steps.map((step) => {
            const Icon = step.icon;
            return (
              <GlassCard key={step.title} padding="sm">
                <div className="flex items-start gap-3">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#222836] border border-[#323a4b] text-blue-400">
                    <Icon className="h-4 w-4" />
                  </div>
                  <div className="space-y-1">
                    <h2 className="text-sm font-semibold text-white">{step.title}</h2>
                    <p className="text-xs text-slate-400 leading-relaxed">{step.desc}</p>
                  </div>
                </div>
              </GlassCard>
            );
          })}
        </div>

        {/* 3. 在线场景试用区（模拟品牌站 + 一键唤起右下角 AI 客服） */}
        <GlassCard padding="default" className="space-y-5">
          <div className="flex items-center justify-between gap-2 flex-wrap border-b border-[#262d3b] pb-3.5">
            <div>
              <h2 className="text-base font-semibold text-white">
                {isZh
                  ? "在线试用：模拟品牌站 AI 客服（已预置商品 FAQ 知识库）"
                  : "Live Demo: Embedded Storefront AI Support (Preloaded FAQ CSV)"}
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                {isZh
                  ? "点击下方任意问题或商品，即可自动展开右下角挂件进行真实检索问答与防幻觉测试。"
                  : "Click any question or product below to test grounded citations and anti-hallucination directly in the widget."}
              </p>
            </div>
          </div>

          {/* 快捷测试问题 */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {scenarios.map((item) => {
              const Icon = item.icon;
              const justSent = activeScenario === item.q;
              return (
                <button
                  key={item.q}
                  type="button"
                  onClick={() => triggerWidgetAsk(item.q)}
                  className={
                    item.guardrail
                      ? "w-full text-left rounded-lg border border-amber-500/30 bg-amber-500/5 hover:bg-amber-500/15 px-3.5 py-2.5 text-xs text-amber-200 transition-colors flex items-center justify-between gap-2"
                      : "w-full text-left rounded-lg border border-[#2b3240] bg-[#141820] hover:bg-[#1e2430] px-3.5 py-2.5 text-xs text-slate-200 transition-colors flex items-center justify-between gap-2"
                  }
                >
                  <span className="flex items-center gap-2">
                    <Icon className="h-3.5 w-3.5 shrink-0 opacity-80" />
                    <span>{item.label}</span>
                  </span>
                  <span className="text-[11px] text-blue-400 shrink-0">
                    {justSent ? (
                      isZh ? "已发送" : "Sent"
                    ) : (
                      <ArrowRight className="h-3.5 w-3.5 text-slate-500" />
                    )}
                  </span>
                </button>
              );
            })}
          </div>

          {/* 精简模拟商品列表 */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5 pt-1">
            {demoProducts.map((p) => (
              <div
                key={p.sku}
                className="rounded-lg border border-[#2b3240] bg-[#141820] p-3.5 flex flex-col justify-between gap-3"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-mono text-slate-400">{p.sku}</span>
                    <span className="text-sm font-semibold text-emerald-400">{p.price}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Headphones className="h-4 w-4 text-slate-400 shrink-0" />
                    <h3 className="text-sm font-medium text-white">{p.name}</h3>
                  </div>
                  <p className="text-xs text-slate-400">{p.spec}</p>
                </div>
                <button
                  type="button"
                  onClick={() => triggerWidgetAsk(p.q)}
                  className="w-full rounded-md border border-[#323a4b] bg-[#1c222e] hover:bg-[#252d3d] py-1.5 text-xs font-medium text-slate-200 transition-colors"
                >
                  {isZh ? "向 AI 客服询问该商品" : "Ask AI about this product"}
                </button>
              </div>
            ))}
          </div>
        </GlassCard>
      </SectionWrapper>
    </PageWrapper>
  );
}

export default HomePage;
