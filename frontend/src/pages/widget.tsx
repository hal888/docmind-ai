/**
 * 独立嵌入式 AI 客服挂件页（/widget）
 *
 * 优化：
 * 1. 简洁朴素哑光风格，与主站保持统一。
 * 2. 100% 完整中英双语（同步宿主语言或 URL `lang` 参数），切换中文后无英文残留。
 */

import * as React from "react";
import { useSearchParams } from "react-router-dom";
import {
  Bot,
  Send,
  X,
  Headphones,
  Loader2,
  FileText,
  ChevronDown,
  ChevronUp,
  Coins,
  Clock,
  ShieldAlert,
} from "lucide-react";
import { api } from "@/lib/api";
import { useChat } from "@/hooks/use-chat";
import { useI18n } from "@/i18n";
import { HumanHandoffModal } from "@/components/chat/human-handoff-modal";
import { FormattedMessage } from "@/components/chat/formatted-message";
import type { ChatEntry } from "@/types";

const QUICK_PROMPTS_ZH = [
  "你们的 30 天退换货政策是什么？",
  "国内和国际物流大概几天送达？",
  "AURA Studio Pro X1 续航和降噪参数是多少？",
  "支持用狗狗币支付吗？（测试防幻觉）",
];

const QUICK_PROMPTS_EN = [
  "What is your 30-day return policy?",
  "How fast is US & international shipping?",
  "What is the battery life of AURA Studio Pro X1?",
  "Do you accept Dogecoin? (Test guardrail)",
];

export function WidgetPage() {
  const [searchParams] = useSearchParams();
  const { locale, setLocale } = useI18n();

  // 同步 URL 中的 lang 参数或宿主通过 postMessage 传来的语言切换
  React.useEffect(() => {
    const langParam = searchParams.get("lang");
    if (langParam === "zh" || langParam === "en") {
      setLocale(langParam);
    }
  }, [searchParams, setLocale]);

  const isZh = locale === "zh";
  const brand =
    searchParams.get("brand") || (isZh ? "AURA 智能客服" : "AURA AI Support");
  const accent = searchParams.get("accent") || "#2563eb";
  const greeting =
    searchParams.get("greeting") ||
    (isZh
      ? "您好！我是基于官方知识库的 AI 客服，您可以直接询问物流、退换货政策、产品参数或质保问题。"
      : "Hi! I'm your AI support specialist grounded in verified store policies. Ask me anything!");
  const autoDemo = searchParams.get("autoDemo") !== "0";
  const quickPrompts = isZh ? QUICK_PROMPTS_ZH : QUICK_PROMPTS_EN;

  const [input, setInput] = React.useState("");
  const [kbReady, setKbReady] = React.useState(false);
  const [kbLoading, setKbLoading] = React.useState(true);
  const [demoDocIds, setDemoDocIds] = React.useState<string[]>([]);
  const [expandedSources, setExpandedSources] = React.useState<Record<string, boolean>>({});
  const [expandedFullItems, setExpandedFullItems] = React.useState<Record<string, boolean>>({});
  const [handoffState, setHandoffState] = React.useState<{
    open: boolean;
    question: string;
    aiAnswer?: string;
    reason: string;
  }>({ open: false, question: "", reason: "user_requested" });

  const bottomRef = React.useRef<HTMLDivElement>(null);
  const { chatHistory, isLoading, error, streamingAnswer, sendMessageStreaming } =
    useChat();

  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        if (autoDemo) {
          // 方案 2：英文加载 3 份独立多格式文档（PDF + MD + CSV），中文加载纯中文 FAQ
          const demoRes = await api.loadDemoEcommerceKB(locale);
          if (!cancelled) {
            const ids =
              demoRes.doc_ids && demoRes.doc_ids.length > 0
                ? demoRes.doc_ids
                : demoRes.doc_id
                  ? [demoRes.doc_id]
                  : [];
            setDemoDocIds(ids);
            setKbReady(true);
          }
        } else {
          const docs = await api.listDocuments();
          if (!cancelled && docs.total_documents > 0) {
            setKbReady(true);
          }
        }
      } catch {
        /* ignore */
      } finally {
        if (!cancelled) {
          setKbLoading(false);
          window.parent?.postMessage({ type: "docmind:ready" }, "*");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [autoDemo, locale]);

  const askQuestion = React.useCallback(
    (q: string) => {
      const trimmed = q.trim();
      if (!trimmed || isLoading) return;
      // 示例客服模式下限定仅检索演示文档，避免被用户上传的其他个人文档干扰
      const scopedDocIds = autoDemo && demoDocIds.length > 0 ? demoDocIds : undefined;
      sendMessageStreaming(trimmed, undefined, true, "hybrid", scopedDocIds);
      setInput("");
    },
    [isLoading, sendMessageStreaming, autoDemo, demoDocIds],
  );

  React.useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type === "docmind:ask" && typeof event.data.question === "string") {
        askQuestion(event.data.question);
      } else if (
        event.data?.type === "docmind:locale" &&
        (event.data.locale === "zh" || event.data.locale === "en")
      ) {
        setLocale(event.data.locale);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [askQuestion, setLocale]);

  React.useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [chatHistory, streamingAnswer]);

  return (
    <div className="flex h-screen w-screen flex-col bg-[#11141a] text-slate-100 overflow-hidden">
      {/* 顶部栏 */}
      <header
        className="flex items-center justify-between px-4 py-3 border-b border-white/10 shrink-0"
        style={{ backgroundColor: accent }}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-7 w-7 items-center justify-center rounded-full bg-white/15 shrink-0">
            <Bot className="h-4 w-4 text-white" />
          </div>
          <div className="min-w-0">
            <h1 className="text-sm font-semibold text-white truncate">{brand}</h1>
            <p className="text-[11px] text-white/85 flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-300" />
              {kbLoading
                ? isZh
                  ? "正在加载知识库…"
                  : "Loading knowledge base..."
                : kbReady
                  ? isZh
                    ? "已开启原文溯源与防幻觉保护"
                    : "Verified RAG · Anti-Hallucination On"
                  : isZh
                    ? "知识库暂未连接"
                    : "Knowledge base offline"}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() =>
              setHandoffState({
                open: true,
                question: chatHistory[chatHistory.length - 1]?.question || "",
                aiAnswer: chatHistory[chatHistory.length - 1]?.answer,
                reason: "user_requested",
              })
            }
            className="inline-flex items-center gap-1 rounded-md bg-white/15 hover:bg-white/25 px-2 py-1 text-[11px] font-medium text-white transition-colors"
          >
            <Headphones className="h-3.5 w-3.5" />
            {isZh ? "转人工" : "Human"}
          </button>
          <button
            type="button"
            onClick={() => window.parent?.postMessage({ type: "docmind:close" }, "*")}
            className="rounded-md p-1 text-white/80 hover:bg-white/15 hover:text-white transition-colors"
            aria-label={isZh ? "关闭窗口" : "Close widget"}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* 对话滚动区 */}
      <main className="flex-1 overflow-y-auto p-3.5 space-y-3.5">
        <div className="rounded-xl bg-[#181c25] border border-[#2b3240] p-3 text-xs text-slate-200 leading-relaxed">
          <p>{greeting}</p>
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {quickPrompts.map((q) => (
              <button
                key={q}
                type="button"
                disabled={isLoading || !kbReady}
                onClick={() => askQuestion(q)}
                className="text-left rounded-lg border border-[#2f3747] bg-[#1f2532] hover:bg-[#272f40] px-2.5 py-1.5 text-[11px] text-slate-200 transition-colors disabled:opacity-50"
              >
                {q}
              </button>
            ))}
          </div>
        </div>

        {chatHistory.map((entry: ChatEntry, idx: number) => {
          const entryKey = entry.id || String(idx);
          const sourcesOpen = Boolean(expandedSources[entryKey]);
          const hasSources = Boolean(entry.sourceDetails && entry.sourceDetails.length > 0);
          return (
            <div key={entryKey} className="space-y-2">
              <div className="flex justify-end">
                <div className="max-w-[85%] rounded-xl rounded-tr-sm bg-[#2563eb] px-3 py-2 text-xs text-white leading-relaxed">
                  {entry.question}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="max-w-[92%] rounded-xl rounded-tl-sm bg-[#181c25] border border-[#2b3240] px-3 py-2.5 text-xs text-slate-100 leading-relaxed">
                  <FormattedMessage content={entry.answer} />
                </div>

                {(entry.needsHumanHandoff || entry.lowConfidence) && (
                  <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-[11px] text-amber-200">
                      <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                      {isZh ? "置信度较低，建议转人工核实" : "Low confidence — talk to a specialist"}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setHandoffState({
                          open: true,
                          question: entry.question,
                          aiAnswer: entry.answer,
                          reason: entry.handoffReason || "low_similarity",
                        })
                      }
                      className="rounded-md bg-amber-400 hover:bg-amber-300 px-2.5 py-1 text-[11px] font-semibold text-slate-950 shrink-0"
                    >
                      {isZh ? "转人工客服" : "Contact Human"}
                    </button>
                  </div>
                )}

                <div className="flex items-center gap-1.5 flex-wrap px-0.5">
                  {hasSources && (
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedSources((prev) => ({
                          ...prev,
                          [entryKey]: !prev[entryKey],
                        }))
                      }
                      className="inline-flex items-center gap-1 rounded-md border border-[#2f3747] bg-[#181c25] px-2 py-0.5 text-[10px] text-sky-300 hover:bg-[#222836]"
                    >
                      <FileText className="h-2.5 w-2.5" />
                      {isZh
                        ? `原文出处 (${entry.sourceDetails!.length})`
                        : `${entry.sourceDetails!.length} Sources`}
                      {sourcesOpen ? (
                        <ChevronUp className="h-2.5 w-2.5" />
                      ) : (
                        <ChevronDown className="h-2.5 w-2.5" />
                      )}
                    </button>
                  )}
                  {typeof entry.retrievalMs === "number" && (
                    <span className="inline-flex items-center gap-1 rounded-md bg-[#181c25] px-2 py-0.5 text-[10px] text-slate-400 tabular-nums">
                      <Clock className="h-2.5 w-2.5" />
                      {entry.retrievalMs.toFixed(0)}ms
                    </span>
                  )}
                  {typeof entry.totalTokens === "number" && (
                    <span className="inline-flex items-center gap-1 rounded-md bg-[#181c25] px-2 py-0.5 text-[10px] text-emerald-300 tabular-nums">
                      <Coins className="h-2.5 w-2.5" />
                      {entry.totalTokens} tok · ${(entry.estimatedCostUsd ?? 0).toFixed(5)}
                    </span>
                  )}
                </div>

                {sourcesOpen && hasSources && (
                  <div className="space-y-1.5 rounded-lg border border-[#2b3240] bg-[#141820] p-2.5">
                    {entry.sourceDetails!.map((src, sIdx) => {
                      const itemKey = `${entryKey}-${sIdx}`;
                      const showFull = Boolean(expandedFullItems[itemKey]);
                      const fullText = src.full_content || src.snippet;
                      const canExpand =
                        fullText.length > src.snippet.length ||
                        fullText.includes("\n") ||
                        src.snippet.endsWith("…");
                      return (
                        <div
                          key={sIdx}
                          className="rounded bg-[#1a1f29] border border-[#262d3b] p-2.5 text-[11px] space-y-1.5"
                        >
                          <div className="flex items-center justify-between text-sky-300 font-medium">
                            <span className="truncate">{src.file_name}</span>
                            <span className="text-[10px] text-slate-400 shrink-0 ml-2">
                              {src.page}
                            </span>
                          </div>
                          <p
                            className={
                              showFull
                                ? "text-slate-200 whitespace-pre-wrap leading-relaxed"
                                : "text-slate-300 line-clamp-3 leading-relaxed"
                            }
                          >
                            {showFull ? fullText : src.snippet}
                          </p>
                          {canExpand && (
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedFullItems((prev) => ({
                                  ...prev,
                                  [itemKey]: !prev[itemKey],
                                }))
                              }
                              className="text-[10px] font-medium text-blue-400 hover:text-blue-300"
                            >
                              {showFull
                                ? isZh
                                  ? "收起原文"
                                  : "Show less"
                                : isZh
                                  ? "查看完整原文"
                                  : "View full source"}
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          );
        })}

        {isLoading && (
          <div className="max-w-[92%] rounded-xl rounded-tl-sm bg-[#181c25] border border-[#2b3240] px-3 py-2.5 text-xs text-slate-100 whitespace-pre-wrap">
            {streamingAnswer || (
              <span className="inline-flex items-center gap-1.5 text-slate-300">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-400" />
                {isZh ? "正在检索知识库…" : "Searching verified knowledge base..."}
              </span>
            )}
          </div>
        )}

        {error && (
          <div className="rounded-lg border border-rose-500/30 bg-rose-950/40 px-3 py-2 text-[11px] text-rose-200">
            {error}
          </div>
        )}

        <div ref={bottomRef} />
      </main>

      {/* 底部输入栏 */}
      <div className="border-t border-[#242a36] bg-[#141820] shrink-0">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            askQuestion(input);
          }}
          className="flex items-center gap-2 px-3 pt-2.5 pb-1.5"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={isLoading || !kbReady}
            placeholder={
              kbReady
                ? isZh
                  ? "输入您的问题（退换货、物流、参数等）…"
                  : "Ask about returns, shipping, specs..."
                : isZh
                  ? "正在连接知识库…"
                  : "Connecting to knowledge base..."
            }
            className="flex-1 rounded-lg border border-[#2d3545] bg-[#181c25] px-3 py-2 text-xs text-white placeholder:text-slate-400 focus:border-blue-500 focus:outline-none disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={isLoading || !kbReady || !input.trim()}
            className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#2563eb] hover:bg-[#1d4ed8] text-white transition-colors disabled:opacity-50"
            aria-label={isZh ? "发送" : "Send"}
          >
            <Send className="h-3.5 w-3.5" />
          </button>
        </form>
        {/* 聊天框下方 3 个一键快捷体验按钮（3 秒走通流式回答、原文溯源与转人工闭环） */}
        <div className="px-3 pb-2 flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            disabled={isLoading || !kbReady}
            onClick={() =>
              askQuestion(
                isZh
                  ? "你们的 30 天退换货政策是什么？"
                  : "What is your 30-day return policy?",
              )
            }
            className="rounded-md border border-[#2d3545] bg-[#181c25] hover:bg-[#222836] px-2 py-1 text-[10px] text-slate-300 hover:text-white transition-colors disabled:opacity-50"
          >
            {isZh ? "30 天退换货政策？" : "30-day return policy?"}
          </button>
          <button
            type="button"
            disabled={isLoading || !kbReady}
            onClick={() =>
              askQuestion(
                isZh
                  ? "寄到美国的物流需要几天？"
                  : "How long does shipping to the US take?",
              )
            }
            className="rounded-md border border-[#2d3545] bg-[#181c25] hover:bg-[#222836] px-2 py-1 text-[10px] text-slate-300 hover:text-white transition-colors disabled:opacity-50"
          >
            {isZh ? "美国物流几天到？" : "Shipping to the US?"}
          </button>
          <button
            type="button"
            onClick={() =>
              setHandoffState({
                open: true,
                question: isZh
                  ? "我想转人工客服咨询订单与售后问题"
                  : "I want to talk to a human agent",
                reason: "user_requested",
              })
            }
            className="rounded-md border border-amber-500/35 bg-amber-500/10 hover:bg-amber-500/20 px-2 py-1 text-[10px] text-amber-200 transition-colors"
          >
            {isZh ? "我想转人工客服" : "Talk to a human agent"}
          </button>
        </div>
        <div className="pb-1.5 text-center text-[10px] text-slate-500">
          {isZh ? "由 DocMind AI 智析知识库提供支持" : "Powered by DocMind AI · Grounded RAG"}
        </div>
      </div>

      <HumanHandoffModal
        open={handoffState.open}
        onClose={() => setHandoffState((prev) => ({ ...prev, open: false }))}
        defaultQuestion={handoffState.question}
        aiAnswer={handoffState.aiAnswer}
        reason={handoffState.reason}
        sourceChannel="widget"
      />
    </div>
  );
}

export default WidgetPage;
