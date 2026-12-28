/**
 * 对话消息气泡组件（ChatMessage + 可视化溯源卡片 + 7-Agent 调试追踪面板）
 *
 * 核心增强：
 * 1. 可视化原文溯源卡片（`sourceDetails`）：
 *    展示命中文档名、页码、召回通道徽章（混合命中 / 向量命中 / 关键词命中）、
 *    RRF/向量/BM25 得分以及原文摘要片段，增强客户对回答真实性的信任。
 * 2. 7-Agent 检索调试面板（`pipelineTrace`）：
 *    一键展开查看本次问答的检索模式、实际模型、总耗时、分块漏斗（召回→过滤→入模）
 *    以及每个 Agent 的可视化耗时进度条。
 */

import * as React from "react";
import {
  User,
  Bot,
  Copy,
  Check,
  FileText,
  Cpu,
  Activity,
  ChevronDown,
  ChevronUp,
  CheckCircle2,
  AlertTriangle,
  Coins,
  Clock,
  Headphones,
  ShieldAlert,
} from "lucide-react";
import { cn, formatRelativeTime } from "@/lib/utils";
import type { PipelineTrace, SourceDetail } from "@/types";
import { useI18n } from "@/i18n";
import { FormattedMessage } from "./formatted-message";

const assistantBubbleGlowClass = "border border-[#2b3240]";

export interface ChatMessageProps {
  role: "user" | "assistant";
  content: string;
  timestamp?: Date;
  isLatest?: boolean;
  index?: number;
  sources?: string[];
  sourceDetails?: SourceDetail[];
  pipelineTrace?: PipelineTrace;
  modelUsed?: string;
  retrievalMs?: number;
  totalTokens?: number;
  estimatedCostUsd?: number;
  lowConfidence?: boolean;
  needsHumanHandoff?: boolean;
  onContactHuman?: () => void;
}

export function ChatMessage({
  role,
  content,
  timestamp,
  isLatest = false,
  index: _index = 0,
  sources,
  sourceDetails,
  pipelineTrace,
  modelUsed,
  retrievalMs,
  totalTokens,
  estimatedCostUsd,
  lowConfidence = false,
  needsHumanHandoff = false,
  onContactHuman,
}: ChatMessageProps) {
  const { t, locale } = useI18n();
  const isZh = locale === "zh";
  const [copied, setCopied] = React.useState(false);
  // 最新一条带有结构化溯源的回答默认展开溯源卡片，提升直观展示效果
  const [sourcesOpen, setSourcesOpen] = React.useState(
    () => isLatest && Boolean(sourceDetails && sourceDetails.length > 0),
  );
  const [expandedFullSources, setExpandedFullSources] = React.useState<
    Record<number, boolean>
  >({});
  const [traceOpen, setTraceOpen] = React.useState(false);
  const isUser = role === "user";

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error("Failed to copy:", err);
    }
  };

  const formattedLegacySources = React.useMemo(() => {
    if (!sources) return [];
    return sources.map((src) => {
      const raw = String(src).trim();
      if (/^\d+$/.test(raw)) {
        return t.chat.pageLabel.replace("{page}", String(Number.parseInt(raw, 10) + 1));
      }
      return raw;
    });
  }, [sources, t.chat.pageLabel]);

  const hasRichSources = Boolean(sourceDetails && sourceDetails.length > 0);
  const hasAnySources = hasRichSources || formattedLegacySources.length > 0;
  const sourceCount = hasRichSources
    ? sourceDetails!.length
    : formattedLegacySources.length;

  /** 根据召回通道返回中英文标签与徽章颜色 */
  const renderChannelBadge = (channel: string) => {
    if (channel === "hybrid") {
      return (
        <span className="rounded-md border border-purple-400/35 bg-purple-500/20 px-1.5 py-0.5 text-[10px] font-medium text-purple-200">
          {t.chat.channelHybrid}
        </span>
      );
    }
    if (channel === "bm25") {
      return (
        <span className="rounded-md border border-amber-400/35 bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-medium text-amber-200">
          {t.chat.channelBm25}
        </span>
      );
    }
    return (
      <span className="rounded-md border border-sky-400/35 bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-medium text-sky-200">
        {t.chat.channelVector}
      </span>
    );
  };

  const maxStepMs = React.useMemo(() => {
    if (!pipelineTrace?.steps?.length) return 1;
    return Math.max(
      1,
      ...pipelineTrace.steps.map((s) => s.duration_ms || 0),
    );
  }, [pipelineTrace]);

  return (
    <div
      className={cn(
        "flex gap-3 group",
        isUser ? "flex-row-reverse" : "flex-row",
      )}
    >
      {/* 头像 */}
      <div
        className={cn(
          "shrink-0 w-8 h-8 rounded-full flex items-center justify-center",
          isUser
            ? "bg-gradient-to-br from-blue-500 to-purple-500"
            : "bg-white/10 border border-white/20",
        )}
      >
        {isUser ? (
          <User className="w-4 h-4 text-white" />
        ) : (
          <Bot className="w-4 h-4 text-purple-400" />
        )}
      </div>

      {/* 消息正文与扩展面板 */}
      <div
        className={cn(
          "relative max-w-[85%] sm:max-w-[78%]",
          isUser ? "items-end" : "items-start",
        )}
      >
        <div
          className={cn(
            "px-4 py-3 rounded-2xl",
            isUser
              ? "message-user rounded-br-sm"
              : "message-assistant rounded-bl-sm",
          )}
        >
          {isUser ? (
            <p className="text-sm sm:text-base whitespace-pre-wrap break-words">
              {content}
            </p>
          ) : (
            <FormattedMessage
              content={content}
              className="text-sm sm:text-base text-slate-100"
            />
          )}
        </div>

        {/* 溯源与调试追踪触发栏 */}
        {!isUser && (hasAnySources || pipelineTrace) && (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {hasAnySources && (
              <button
                type="button"
                onClick={() => setSourcesOpen((p) => !p)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs transition-colors",
                  sourcesOpen
                    ? "border-purple-400/40 bg-purple-500/20 text-purple-200"
                    : "border-white/10 bg-white/5 text-purple-300 hover:bg-white/10",
                )}
              >
                <FileText className="w-3.5 h-3.5" />
                <span>
                  {t.chat.sourcesCardTitle} ({sourceCount})
                </span>
                {sourcesOpen ? (
                  <ChevronUp className="w-3 h-3" />
                ) : (
                  <ChevronDown className="w-3 h-3" />
                )}
              </button>
            )}

            {pipelineTrace && (
              <button
                type="button"
                onClick={() => setTraceOpen((p) => !p)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs transition-colors",
                  traceOpen
                    ? "border-sky-400/40 bg-sky-500/20 text-sky-200"
                    : "border-white/10 bg-white/5 text-sky-300 hover:bg-white/10",
                )}
              >
                <Activity className="w-3.5 h-3.5" />
                <span>
                  {t.chat.traceToggle} ({Math.round(pipelineTrace.total_ms)}ms)
                </span>
                {traceOpen ? (
                  <ChevronUp className="w-3 h-3" />
                ) : (
                  <ChevronDown className="w-3 h-3" />
                )}
              </button>
            )}
          </div>
        )}

        {/* 可视化原文溯源卡片区域 */}
        {!isUser && sourcesOpen && hasAnySources && (
          <div className="mt-2 space-y-2">
            {hasRichSources ? (
              sourceDetails!.map((detail, idx) => (
                <div
                  key={`${detail.doc_id}-${detail.page}-${idx}`}
                  className="rounded-xl border border-purple-400/25 bg-slate-950/75 p-3 text-xs backdrop-blur-sm"
                >
                  <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-purple-500/25 text-[10px] font-bold text-purple-200">
                        {idx + 1}
                      </span>
                      <span className="truncate font-semibold text-white">
                        {detail.file_name}
                      </span>
                      <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-slate-200">
                        {/^\d+$/.test(detail.page.trim())
                          ? t.chat.pageLabel.replace("{page}", detail.page)
                          : detail.page}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {renderChannelBadge(detail.retrieval_source)}
                      {detail.rrf_score != null && (
                        <span className="rounded bg-white/5 px-1.5 py-0.5 text-[10px] text-slate-300 tabular-nums">
                          {t.chat.scoreRrf}: {detail.rrf_score.toFixed(4)}
                        </span>
                      )}
                      {detail.vector_score != null && (
                        <span className="rounded bg-white/5 px-1.5 py-0.5 text-[10px] text-sky-300 tabular-nums">
                          {t.chat.scoreVec}: {detail.vector_score.toFixed(2)}
                        </span>
                      )}
                      {detail.bm25_score != null && (
                        <span className="rounded bg-white/5 px-1.5 py-0.5 text-[10px] text-amber-300 tabular-nums">
                          {t.chat.scoreBm25}: {detail.bm25_score.toFixed(2)}
                        </span>
                      )}
                    </div>
                  </div>
                  {(() => {
                    const isFull = Boolean(expandedFullSources[idx]);
                    const fullText = detail.full_content || detail.snippet;
                    const canExpand =
                      fullText.length > detail.snippet.length ||
                      fullText.includes("\n") ||
                      detail.snippet.endsWith("…");
                    return (
                      <div className="space-y-1.5">
                        <p className="border-l-2 border-blue-500/60 pl-2.5 text-[11px] leading-relaxed text-slate-200/95 whitespace-pre-wrap">
                          {isFull ? fullText : detail.snippet}
                        </p>
                        {canExpand && (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedFullSources((prev) => ({
                                ...prev,
                                [idx]: !prev[idx],
                              }))
                            }
                            className="pl-2.5 text-[11px] font-medium text-blue-400 hover:text-blue-300"
                          >
                            {isFull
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
                  })()}
                </div>
              ))
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {formattedLegacySources.map((src, i) => (
                  <div
                    key={i}
                    className="inline-flex items-center text-xs text-white/90 bg-white/5 rounded-full px-2.5 py-1 border border-white/10"
                  >
                    {src}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* 7-Agent 检索调试面板（Pipeline Trace） */}
        {!isUser && traceOpen && pipelineTrace && (
          <div className="mt-2 rounded-xl border border-sky-400/25 bg-slate-950/80 p-3 text-xs backdrop-blur-sm">
            <div className="mb-2.5 flex items-center justify-between border-b border-white/10 pb-2">
              <span className="font-semibold text-sky-200 flex items-center gap-1.5">
                <Activity className="w-3.5 h-3.5" />
                {t.chat.traceTitle}
              </span>
              <span className="inline-flex items-center gap-1 text-[11px]">
                {pipelineTrace.is_uncertain ? (
                  <span className="inline-flex items-center gap-1 text-amber-300">
                    <AlertTriangle className="w-3 h-3" />
                    {t.chat.traceUncertain}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-emerald-300">
                    <CheckCircle2 className="w-3 h-3" />
                    {t.chat.tracePassed}
                  </span>
                )}
              </span>
            </div>

            {/* 顶部关键指标网格 */}
            <div className="mb-3 grid grid-cols-2 sm:grid-cols-4 gap-2">
              <div className="rounded-lg bg-white/5 p-2">
                <div className="text-[10px] text-slate-400">
                  {t.chat.traceMode}
                </div>
                <div className="font-semibold text-white uppercase">
                  {pipelineTrace.retrieval_mode}
                </div>
              </div>
              <div className="rounded-lg bg-white/5 p-2">
                <div className="text-[10px] text-slate-400">
                  {t.chat.traceTotalTime}
                </div>
                <div className="font-semibold text-sky-300 tabular-nums">
                  {pipelineTrace.total_ms.toFixed(1)} ms
                </div>
              </div>
              <div className="rounded-lg bg-white/5 p-2 col-span-2">
                <div className="text-[10px] text-slate-400">
                  {t.chat.traceChunksFlow}
                </div>
                <div className="font-semibold text-emerald-300 tabular-nums">
                  {pipelineTrace.retrieved_chunks} →{" "}
                  {pipelineTrace.filtered_chunks} →{" "}
                  {pipelineTrace.optimized_chunks}
                </div>
              </div>
            </div>

            {/* 7-Agent 各阶段耗时柱状条 */}
            <div className="space-y-1.5">
              {pipelineTrace.steps.map((step, i) => {
                const widthPct = Math.max(
                  4,
                  Math.min(100, (step.duration_ms / maxStepMs) * 100),
                );
                return (
                  <div
                    key={`${step.agent}-${i}`}
                    className="grid grid-cols-12 items-center gap-2 text-[11px]"
                  >
                    <span className="col-span-3 truncate font-mono text-slate-200 capitalize">
                      {step.agent}
                    </span>
                    <div className="col-span-5 h-2 rounded-full bg-white/10 overflow-hidden">
                      <div
                        className={cn(
                          "h-full rounded-full",
                          step.agent === "synthesizer"
                            ? "bg-gradient-to-r from-purple-500 to-sky-400"
                            : "bg-emerald-400/80",
                        )}
                        style={{ width: `${widthPct}%` }}
                      />
                    </div>
                    <span className="col-span-2 text-right tabular-nums text-slate-300">
                      {step.duration_ms.toFixed(1)}ms
                    </span>
                    <span className="col-span-2 truncate text-right text-[10px] text-slate-400">
                      {step.summary}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* 防幻觉低置信度兜底卡片：自动引导转人工客服 */}
        {!isUser && (needsHumanHandoff || lowConfidence) && onContactHuman && (
          <div className="mt-2.5 rounded-xl border border-amber-400/35 bg-amber-500/10 px-3.5 py-2.5 flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-2 text-xs text-amber-200">
              <ShieldAlert className="h-4 w-4 shrink-0 text-amber-300" />
              <span>{t.chat.guardrailNotice}</span>
            </div>
            <button
              type="button"
              onClick={onContactHuman}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 px-3 py-1.5 text-xs font-semibold text-slate-950 transition-colors"
            >
              <Headphones className="h-3.5 w-3.5" />
              {t.chat.contactHuman}
            </button>
          </div>
        )}

        {/* 底部元信息：时间、模型、检索耗时、Token/费用监控、转人工与复制按钮 */}
        <div
          className={cn(
            "flex items-center gap-2 mt-1.5 px-1 flex-wrap",
            isUser ? "justify-end" : "justify-start",
          )}
        >
          {timestamp && (
            <span className="text-xs text-slate-300">
              {formatRelativeTime(timestamp)}
            </span>
          )}

          {!isUser && modelUsed && (
            <span className="inline-flex items-center gap-1 text-[10px] text-slate-300 bg-white/5 rounded-full px-2 py-0.5">
              <Cpu className="w-2.5 h-2.5" />
              {modelUsed.split("/").pop()}
            </span>
          )}

          {!isUser &&
            typeof (retrievalMs ?? pipelineTrace?.retrieval_ms) === "number" && (
              <span className="inline-flex items-center gap-1 text-[10px] text-sky-200 bg-sky-500/10 border border-sky-400/20 rounded-full px-2 py-0.5 tabular-nums">
                <Clock className="w-2.5 h-2.5" />
                {t.chat.retrievalLabel}{" "}
                {(retrievalMs ?? pipelineTrace?.retrieval_ms ?? 0).toFixed(0)}ms
              </span>
            )}

          {!isUser &&
            ((totalTokens ?? pipelineTrace?.total_tokens ?? 0) > 0 ||
              typeof (estimatedCostUsd ?? pipelineTrace?.estimated_cost_usd) ===
                "number") && (
              <span className="inline-flex items-center gap-1 text-[10px] text-emerald-200 bg-emerald-500/10 border border-emerald-400/20 rounded-full px-2 py-0.5 tabular-nums">
                <Coins className="w-2.5 h-2.5" />
                {totalTokens ?? pipelineTrace?.total_tokens ?? 0} tok · $
                {(
                  estimatedCostUsd ??
                  pipelineTrace?.estimated_cost_usd ??
                  0
                ).toFixed(5)}
              </span>
            )}

          {!isUser && onContactHuman && !(needsHumanHandoff || lowConfidence) && (
            <button
              type="button"
              onClick={onContactHuman}
              className="inline-flex items-center gap-1 text-[10px] text-amber-200/90 hover:text-amber-200 bg-amber-500/10 hover:bg-amber-500/20 border border-amber-400/20 rounded-full px-2 py-0.5 transition-colors"
            >
              <Headphones className="w-2.5 h-2.5" />
              {t.chat.contactHuman}
            </button>
          )}

          {!isUser && (
            <button
              onClick={handleCopy}
              className="opacity-0 group-hover:opacity-100 p-1 rounded hover:bg-white/10 transition-all"
              aria-label="Copy message"
            >
              {copied ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5 text-slate-300 hover:text-white" />
              )}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * 流式输出指示器（纯 CSS 动画，避免 Framer Motion 在 SSE 高频更新下触发 DOM 竞态）
 */
export const TypingIndicator = React.forwardRef<
  HTMLDivElement,
  { streamingText?: string | null }
>(function TypingIndicator({ streamingText }, ref) {
  const hasTokens = streamingText != null && streamingText.length > 0;

  return (
    <div ref={ref} className="flex gap-3">
      <div className="shrink-0 w-8 h-8 rounded-full flex items-center justify-center bg-white/10 border border-white/20">
        <Bot className="w-4 h-4 text-purple-400" />
      </div>

      <div
        className={cn(
          "message-assistant rounded-2xl rounded-bl-md px-4 py-3 max-w-[80%] sm:max-w-[70%]",
          assistantBubbleGlowClass,
        )}
      >
        <p className="text-sm sm:text-base whitespace-pre-wrap break-words min-h-[1.25rem]">
          {hasTokens ? streamingText : null}
          {!hasTokens && (
            <span
              className="inline-flex items-center gap-1 align-middle"
              aria-hidden
            >
              {[0, 1, 2].map((i) => (
                <span
                  key={i}
                  className="w-2 h-2 bg-purple-400 rounded-full animate-bounce"
                  style={{ animationDelay: `${i * 0.15}s` }}
                />
              ))}
            </span>
          )}
          {hasTokens && (
            <span
              className="inline-block w-2 h-4 ml-0.5 align-middle bg-purple-400 rounded-sm animate-pulse"
              aria-hidden
            />
          )}
        </p>
      </div>
    </div>
  );
});
TypingIndicator.displayName = "TypingIndicator";
