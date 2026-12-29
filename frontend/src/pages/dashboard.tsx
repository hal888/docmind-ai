/**
 * 商业运营监控与 1 行代码挂件配置后台（/dashboard）
 *
 * 优化：
 * 1. 简洁朴素哑光卡片风格，无花哨渐变。
 * 2. 100% 完整中英双语（所有 KPI 副标题、表格表头、筛选、Webhook 与挂件配置、预览卡片均无英文残留）。
 */

import * as React from "react";
import {
  Activity,
  CheckCircle2,
  Coins,
  Code2,
  Copy,
  Check,
  Headphones,
  RefreshCw,
  Send,
  BellRing,
  Clock,
  ExternalLink,
  Bot,
  ChevronDown,
  ChevronUp,
  Save,
  Trash2,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { toast } from "sonner";
import { PageWrapper, SectionWrapper } from "@/components/layout/page-wrapper";
import { GlassCard } from "@/components/ui/glass-card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { api } from "@/lib/api";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";
import type {
  AnalyticsSummary,
  HandoffTicketItem,
  WebhookConfig,
  WebhookStatus,
} from "@/types";

type DashboardTab = "overview" | "tickets" | "widget";

const ACCENT_PRESETS = [
  { zh: "沉稳蓝", en: "Blue", color: "#2563eb" },
  { zh: "石板灰", en: "Slate", color: "#334155" },
  { zh: "祖母绿", en: "Emerald", color: "#059669" },
  { zh: "靛青紫", en: "Indigo", color: "#4f46e5" },
  { zh: "琥珀棕", en: "Amber", color: "#b45309" },
];

/** AI 自动解决率环形进度指示器 */
function ResolutionRing({ rate }: { rate: number }) {
  const clamped = Math.max(0, Math.min(100, rate));
  const r = 18;
  const c = 2 * Math.PI * r;
  const dashOffset = c * (1 - clamped / 100);
  return (
    <svg width="44" height="44" viewBox="0 0 44 44" className="shrink-0 -rotate-90">
      <circle
        cx="22"
        cy="22"
        r={r}
        fill="none"
        stroke="rgba(255,255,255,0.1)"
        strokeWidth="4"
      />
      <circle
        cx="22"
        cy="22"
        r={r}
        fill="none"
        stroke="#34d399"
        strokeWidth="4"
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={dashOffset}
      />
    </svg>
  );
}

export function DashboardPage() {
  const { t, locale } = useI18n();
  const isZh = locale === "zh";

  const [activeTab, setActiveTab] = React.useState<DashboardTab>("overview");
  const [dataScope, setDataScope] = React.useState<"session" | "all">("session");
  const [summary, setSummary] = React.useState<AnalyticsSummary | null>(null);
  const [tickets, setTickets] = React.useState<HandoffTicketItem[]>([]);
  const [webhookStatus, setWebhookStatus] = React.useState<WebhookStatus | null>(null);
  const [loading, setLoading] = React.useState(true);

  const [logFilter, setLogFilter] = React.useState<"all" | "ai" | "handoff">("all");
  const [expandedLogId, setExpandedLogId] = React.useState<number | null>(null);
  const [ticketFilter, setTicketFilter] = React.useState<"all" | "open" | "resolved">("all");

  // 1 行代码挂件生成器配置
  const [widgetBrand, setWidgetBrand] = React.useState(() =>
    isZh ? "AI 在线客服" : "AURA AI Support",
  );
  const [widgetAccent, setWidgetAccent] = React.useState("#2563eb");
  const [widgetGreeting, setWidgetGreeting] = React.useState(() =>
    isZh
      ? "您好！请问有什么可以帮您？支持查询物流、退换货政策与商品参数。"
      : "Hi! Ask me about shipping, 30-day returns, warranty, or specs.",
  );
  const [copiedSnippet, setCopiedSnippet] = React.useState(false);

  // Webhook 与 Bot API 在线配置（覆盖 8 大国内外主流通知渠道）
  const [webhookConfig, setWebhookConfig] = React.useState<WebhookConfig>({
    slack_webhook_url: "",
    discord_webhook_url: "",
    teams_webhook_url: "",
    custom_webhook_url: "",
    telegram_bot_token: "",
    telegram_chat_id: "",
    whatsapp_phone_number_id: "",
    whatsapp_access_token: "",
    whatsapp_to_number: "",
    feishu_webhook_url: "",
    feishu_webhook_secret: "",
    wecom_webhook_url: "",
  });
  const [savingWebhook, setSavingWebhook] = React.useState(false);
  const [testingWebhook, setTestingWebhook] = React.useState(false);
  const [testResult, setTestResult] = React.useState<string | null>(null);
  // 安全体验增强：默认「模拟体验」零配置试玩；真实模式默认勾选「仅临时测试不落盘」
  const [notifyMode, setNotifyMode] = React.useState<"sandbox" | "live">("sandbox");
  const [ephemeralOnly, setEphemeralOnly] = React.useState(true);
  const [sandboxChannel, setSandboxChannel] = React.useState<
    "feishu" | "wecom" | "whatsapp" | "telegram" | "slack"
  >(() => (isZh ? "feishu" : "whatsapp"));
  const [sandboxSending, setSandboxSending] = React.useState(false);
  const [sandboxCustomer, setSandboxCustomer] = React.useState("buyer@company.com");
  const [sandboxQuestion, setSandboxQuestion] = React.useState(() =>
    isZh
      ? "请问企业批量采购 100 台支持开具增值税专票和定制 Logo 吗？"
      : "Can we get a formal quote for 100 units with custom laser engraving?",
  );
  const [sandboxMessages, setSandboxMessages] = React.useState<
    Array<{
      id: string;
      ticketCode: string;
      customer: string;
      question: string;
      time: string;
      channel: "feishu" | "wecom" | "whatsapp" | "telegram" | "slack";
    }>
  >([]);
  const [showSandboxPayload, setShowSandboxPayload] = React.useState(false);

  // 语言切换时自动对齐对应地区的默认模拟渠道与示例问题
  React.useEffect(() => {
    setSandboxChannel(isZh ? "feishu" : "whatsapp");
    setSandboxQuestion((prev) => {
      if (isZh && prev.startsWith("Can we get")) {
        return "请问企业批量采购 100 台支持开具增值税专票和定制 Logo 吗？";
      }
      if (!isZh && prev.startsWith("请问企业批量")) {
        return "Can we get a formal quote for 100 units with custom laser engraving?";
      }
      return prev;
    });
  }, [isZh]);

  const handleSimulateSend = () => {
    setSandboxSending(true);
    setTimeout(() => {
      const code = `TK-${Math.random().toString(16).slice(2, 8).toUpperCase()}`;
      const timeStr = new Date().toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      });
      setSandboxMessages((prev) => [
        ...prev.slice(-4),
        {
          id: `${Date.now()}`,
          ticketCode: code,
          customer: sandboxCustomer.trim() || "buyer@company.com",
          question:
            sandboxQuestion.trim() ||
            (isZh ? "需要人工客服协助核实订单问题。" : "Need human specialist help with my order."),
          time: timeStr,
          channel: sandboxChannel,
        },
      ]);
      setSandboxSending(false);
      toast.success(
        isZh
          ? `已模拟推送工单 ${code} 至${sandboxChannel === "feishu" ? "飞书" : "企业微信"}仿真群聊`
          : `Simulated ticket ${code} delivered to ${sandboxChannel.toUpperCase()} preview`,
      );
    }, 320);
  };

  const loadAll = React.useCallback(async () => {
    setLoading(true);
    try {
      const [sum, tks, wh, whCfg] = await Promise.all([
        api.getAnalyticsSummary(50, dataScope),
        api.listTickets(50, dataScope),
        api.getWebhookStatus(),
        api.getWebhookConfig(),
      ]);
      setSummary(sum);
      setTickets(tks);
      setWebhookStatus(wh);
      setWebhookConfig(whCfg);
    } catch {
      /* 后端离线时保持空态 */
    } finally {
      setLoading(false);
    }
  }, [dataScope]);

  React.useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const origin =
    typeof window !== "undefined" ? window.location.origin : "https://your-domain.com";

  const embedSnippet = `<script src="${origin}/widget.js" data-brand="${widgetBrand}" data-accent="${widgetAccent}" data-greeting="${widgetGreeting}"></script>`;

  const handleCopySnippet = async () => {
    try {
      await navigator.clipboard.writeText(embedSnippet);
      setCopiedSnippet(true);
      toast.success(
        isZh
          ? "已复制 1 行嵌入代码，粘贴到任意网站 </body> 前即可生效"
          : "1-line embed script copied to clipboard!",
      );
      setTimeout(() => setCopiedSnippet(false), 2000);
    } catch {
      toast.error(isZh ? "复制失败" : "Copy failed");
    }
  };

  const handleToggleTicket = async (ticket: HandoffTicketItem) => {
    const nextStatus = ticket.status === "open" ? "resolved" : "open";
    try {
      const updated = await api.updateTicketStatus(ticket.id, nextStatus);
      setTickets((prev) => prev.map((tk) => (tk.id === updated.id ? updated : tk)));
      toast.success(
        isZh
          ? nextStatus === "resolved"
            ? `工单 ${ticket.ticket_code} 已标记为已解决`
            : `工单 ${ticket.ticket_code} 已重新打开`
          : nextStatus === "resolved"
            ? `Ticket ${ticket.ticket_code} marked resolved`
            : `Ticket ${ticket.ticket_code} reopened`,
      );
      void loadAll();
    } catch {
      toast.error(isZh ? "更新工单状态失败" : "Failed to update ticket status");
    }
  };

  const handleSaveWebhookConfig = async () => {
    setSavingWebhook(true);
    try {
      const saved = await api.saveWebhookConfig(webhookConfig);
      setWebhookConfig(saved);
      const wh = await api.getWebhookStatus();
      setWebhookStatus(wh);
      toast.success(
        isZh
          ? "Webhook 渠道配置已保存并立即生效"
          : "Webhook configuration saved and active",
      );
    } catch (err) {
      toast.error(
        `${isZh ? "保存失败" : "Save failed"}: ${err instanceof Error ? err.message : "Error"}`,
      );
    } finally {
      setSavingWebhook(false);
    }
  };

  const handleClearWebhookConfig = async () => {
    setSavingWebhook(true);
    try {
      await api.clearWebhookConfig();
      setWebhookConfig({
        slack_webhook_url: "",
        discord_webhook_url: "",
        teams_webhook_url: "",
        custom_webhook_url: "",
        telegram_bot_token: "",
        telegram_chat_id: "",
        whatsapp_phone_number_id: "",
        whatsapp_access_token: "",
        whatsapp_to_number: "",
        feishu_webhook_url: "",
        feishu_webhook_secret: "",
        wecom_webhook_url: "",
      });
      const wh = await api.getWebhookStatus();
      setWebhookStatus(wh);
      setTestResult(null);
      toast.success(
        isZh
          ? "已清空当前会话的 Webhook 配置"
          : "Cleared your session webhook configuration",
      );
    } catch {
      toast.error(isZh ? "清空失败" : "Failed to clear config");
    } finally {
      setSavingWebhook(false);
    }
  };

  const handleTestWebhook = async () => {
    setTestingWebhook(true);
    setTestResult(null);
    try {
      let res;
      if (ephemeralOnly) {
        // 仅内存临时测试：绝不写入服务器 SQLite，发完即销毁
        res = await api.testWebhook(undefined, "auto", webhookConfig);
      } else {
        const saved = await api.saveWebhookConfig(webhookConfig);
        setWebhookConfig(saved);
        const wh = await api.getWebhookStatus();
        setWebhookStatus(wh);
        res = await api.testWebhook();
      }

      let msg = "";
      if (res.results && res.results.length > 0) {
        msg = res.results
          .map(
            (r) =>
              `[${r.channel}] ${r.delivered ? (isZh ? "成功" : "OK") : isZh ? "失败" : "Failed"}: ${r.detail}`,
          )
          .join(" | ");
      } else {
        msg = res.delivered
          ? isZh
            ? `推送成功（${res.detail || "OK"}）`
            : `Delivered (${res.detail || "OK"})`
          : isZh
            ? `未推送成功：${res.detail || "请先填写至少一个通知渠道"}`
            : `Not delivered: ${res.detail || "Please configure at least one channel"}`;
      }
      setTestResult(msg);
      if (res.delivered) {
        toast.success(msg);
      } else {
        toast.error(msg);
      }
    } catch (err) {
      const msg = `${isZh ? "请求异常" : "Error"}: ${err instanceof Error ? err.message : "Failed"}`;
      setTestResult(msg);
      toast.error(msg);
    } finally {
      setTestingWebhook(false);
    }
  };

  const filteredLogs = React.useMemo(() => {
    const logs = summary?.recent_logs ?? [];
    if (logFilter === "ai") return logs.filter((l) => l.resolved_by_ai);
    if (logFilter === "handoff") return logs.filter((l) => !l.resolved_by_ai);
    return logs;
  }, [summary, logFilter]);

  const filteredTickets = React.useMemo(() => {
    if (ticketFilter === "open") return tickets.filter((tk) => tk.status === "open");
    if (ticketFilter === "resolved") return tickets.filter((tk) => tk.status === "resolved");
    return tickets;
  }, [tickets, ticketFilter]);

  const resolutionRate = summary?.ai_resolution_rate ?? 100;

  return (
    <PageWrapper showBackground showFooter className="w-full overflow-x-clip">
      <SectionWrapper className="w-full max-w-6xl mx-auto space-y-6 py-6">
        {/* 顶部标题、会话隔离切换与刷新 */}
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-white">
              {t.dashboard.title}
            </h1>
            <p className="text-xs sm:text-sm text-slate-400 mt-1">{t.dashboard.subtitle}</p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <div className="inline-flex rounded-lg border border-[#2b3240] bg-[#181c25] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setDataScope("session")}
                className={cn(
                  "rounded-md px-2.5 py-1 transition-colors",
                  dataScope === "session"
                    ? "bg-[#2563eb] text-white"
                    : "text-slate-400 hover:text-white",
                )}
              >
                {isZh ? "仅当前会话" : "My Session"}
              </button>
              <button
                type="button"
                onClick={() => setDataScope("all")}
                className={cn(
                  "rounded-md px-2.5 py-1 transition-colors",
                  dataScope === "all"
                    ? "bg-[#2563eb] text-white"
                    : "text-slate-400 hover:text-white",
                )}
              >
                {isZh ? "全局数据" : "All Sessions"}
              </button>
            </div>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void loadAll()}
              disabled={loading}
              icon={<RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />}
            >
              {t.dashboard.refresh}
            </Button>
          </div>
        </div>

        {/* 顶部 5 项核心 KPI */}
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3.5">
          <GlassCard padding="sm">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-xs text-slate-400">{t.dashboard.kpiResolution}</p>
                <p className="text-2xl font-bold text-emerald-400 mt-1 tabular-nums">
                  {resolutionRate.toFixed(1)}%
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {summary?.ai_resolved_count ?? 0} / {summary?.total_conversations ?? 0}
                </p>
              </div>
              <ResolutionRing rate={resolutionRate} />
            </div>
          </GlassCard>

          <GlassCard padding="sm">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>{t.dashboard.kpiLatency}</span>
              <Clock className="h-4 w-4 text-slate-500" />
            </div>
            <p className="text-2xl font-bold text-white mt-2 tabular-nums">
              {(summary?.avg_retrieval_ms ?? 0).toFixed(1)}ms
            </p>
            <p className="text-[11px] text-slate-500 mt-1">
              {isZh ? "混合检索平均耗时" : "BM25 + FAISS RRF"}
            </p>
          </GlassCard>

          <GlassCard padding="sm">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>{t.dashboard.kpiTokens}</span>
              <Activity className="h-4 w-4 text-slate-500" />
            </div>
            <p className="text-2xl font-bold text-white mt-2 tabular-nums">
              {(summary?.total_tokens ?? 0).toLocaleString()}
            </p>
            <p className="text-[11px] text-slate-500 mt-1">
              {isZh ? "输入 + 输出总计" : "Prompt + Completion"}
            </p>
          </GlassCard>

          <GlassCard padding="sm">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>{t.dashboard.kpiCost}</span>
              <Coins className="h-4 w-4 text-slate-500" />
            </div>
            <p className="text-2xl font-bold text-amber-300 mt-2 tabular-nums">
              ${(summary?.total_cost_usd ?? 0).toFixed(5)}
            </p>
            <p className="text-[11px] text-slate-500 mt-1">
              {isZh ? "按模型单价实时估算" : "Estimated USD Billing"}
            </p>
          </GlassCard>

          <GlassCard padding="sm" className="col-span-2 lg:col-span-1">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>{t.dashboard.kpiTickets}</span>
              <Headphones className="h-4 w-4 text-slate-500" />
            </div>
            <p className="text-2xl font-bold text-rose-400 mt-2 tabular-nums">
              {summary?.open_tickets ?? 0}{" "}
              <span className="text-sm font-normal text-slate-500">
                / {summary?.total_tickets ?? 0}
              </span>
            </p>
            <p className="text-[11px] text-slate-500 mt-1">
              {isZh ? "待处理 / 累计工单" : "Open / Total"}
            </p>
          </GlassCard>
        </div>

        {/* 3 大分区 Tab 切换 */}
        <div className="flex items-center gap-2 border-b border-[#242a36] pb-3 flex-wrap">
          {[
            {
              id: "overview" as const,
              label: t.dashboard.tabOverview,
              icon: Activity,
              count: summary?.recent_logs.length ?? 0,
            },
            {
              id: "tickets" as const,
              label: t.dashboard.tabTickets,
              icon: Headphones,
              count: summary?.open_tickets ?? 0,
            },
            {
              id: "widget" as const,
              label: t.dashboard.tabWidget,
              icon: Code2,
              count: null,
            },
          ].map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={cn(
                  "inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs sm:text-sm font-medium transition-colors",
                  isActive
                    ? "bg-[#2563eb] text-white"
                    : "bg-[#181c25] border border-[#2b3240] text-slate-300 hover:bg-[#222836] hover:text-white",
                )}
              >
                <Icon className="h-4 w-4" />
                {tab.label}
                {tab.count !== null && (
                  <span className="rounded bg-black/20 px-1.5 py-0.5 text-[10px] tabular-nums">
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* TAB 1：会话日志与解决率 */}
        {activeTab === "overview" && (
          <GlassCard padding="default" className="space-y-4">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <h2 className="text-sm font-semibold text-white">
                {t.dashboard.tabOverview} ({filteredLogs.length})
              </h2>
              <div className="flex items-center gap-1.5">
                {(
                  [
                    ["all", t.dashboard.filterAll],
                    ["ai", t.dashboard.filterAiResolved],
                    ["handoff", t.dashboard.filterHandoff],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setLogFilter(key)}
                    className={cn(
                      "rounded-md px-2.5 py-1 text-xs transition-colors",
                      logFilter === key
                        ? "bg-[#2563eb]/20 border border-[#3b82f6]/50 text-blue-300"
                        : "bg-[#141820] border border-[#2b3240] text-slate-400 hover:text-white",
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {filteredLogs.length === 0 ? (
              <p className="text-xs text-slate-400 py-8 text-center">
                {isZh
                  ? "暂无符合条件的会话日志，请在首页客服或知识库问答页发问后刷新。"
                  : "No matching conversation logs yet. Ask a question in the Demo widget or Knowledge Chat."}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#262d3b] text-slate-400">
                    <tr>
                      <th className="py-2 pr-3">{isZh ? "用户提问" : "Question"}</th>
                      <th className="py-2 pr-3">{isZh ? "模型" : "Model"}</th>
                      <th className="py-2 pr-3">{isZh ? "检索耗时" : "Retrieval"}</th>
                      <th className="py-2 pr-3">Token</th>
                      <th className="py-2 pr-3">{isZh ? "估算费用" : "Est. Cost"}</th>
                      <th className="py-2 text-right">{isZh ? "处理结果" : "Outcome"}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#242a36]">
                    {filteredLogs.map((log) => {
                      const isExpanded = expandedLogId === log.id;
                      return (
                        <React.Fragment key={log.id}>
                          <tr
                            onClick={() => setExpandedLogId(isExpanded ? null : log.id)}
                            className="cursor-pointer hover:bg-white/[0.03] transition-colors"
                          >
                            <td className="py-2.5 pr-3 max-w-sm">
                              <div className="flex items-center gap-1.5">
                                {isExpanded ? (
                                  <ChevronUp className="h-3.5 w-3.5 text-slate-500 shrink-0" />
                                ) : (
                                  <ChevronDown className="h-3.5 w-3.5 text-slate-500 shrink-0" />
                                )}
                                <p className="text-slate-100 font-medium line-clamp-1">
                                  {log.question}
                                </p>
                              </div>
                            </td>
                            <td className="py-2.5 pr-3 font-mono text-[11px] text-slate-400 whitespace-nowrap">
                              {(log.model_used || "N/A").split("/").pop()}
                            </td>
                            <td className="py-2.5 pr-3 tabular-nums text-sky-300 whitespace-nowrap">
                              {log.retrieval_ms.toFixed(1)}ms
                            </td>
                            <td className="py-2.5 pr-3 tabular-nums text-slate-300 whitespace-nowrap">
                              {log.total_tokens}
                            </td>
                            <td className="py-2.5 pr-3 tabular-nums text-emerald-400 whitespace-nowrap">
                              ${log.estimated_cost_usd.toFixed(5)}
                            </td>
                            <td className="py-2.5 text-right whitespace-nowrap">
                              <Badge variant={log.resolved_by_ai ? "success" : "warning"}>
                                {log.resolved_by_ai
                                  ? t.dashboard.filterAiResolved
                                  : t.dashboard.filterHandoff}
                              </Badge>
                            </td>
                          </tr>
                          {isExpanded && (
                            <tr className="bg-[#131720]">
                              <td colSpan={6} className="px-4 py-3 text-xs text-slate-300 space-y-1.5">
                                <p>
                                  <span className="text-slate-500">
                                    {isZh ? "回答摘要：" : "Answer Preview: "}
                                  </span>
                                  {log.answer_preview}
                                </p>
                                <div className="flex items-center gap-4 text-[11px] text-slate-500 flex-wrap">
                                  <span>
                                    {isZh ? "检索模式" : "Mode"}: {log.retrieval_mode}
                                  </span>
                                  <span>
                                    {isZh ? "总耗时" : "Total Latency"}: {log.total_ms.toFixed(1)}ms
                                  </span>
                                  <span>
                                    {isZh ? "输入/输出 Token" : "Prompt/Completion"}:{" "}
                                    {log.prompt_tokens} / {log.completion_tokens}
                                  </span>
                                  {log.max_similarity != null && (
                                    <span>
                                      {isZh ? "最高相似度" : "Max Similarity"}: {log.max_similarity}
                                    </span>
                                  )}
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </GlassCard>
        )}

        {/* TAB 2：转人工工单管理 & Webhook 测试 */}
        {activeTab === "tickets" && (
          <div className="space-y-5">
            <GlassCard padding="default" className="space-y-4">
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <h2 className="text-sm font-semibold text-white">
                  {t.dashboard.kpiTickets} ({filteredTickets.length})
                </h2>
                <div className="flex items-center gap-1.5">
                  {(
                    [
                      ["all", t.dashboard.filterAll],
                      ["open", t.dashboard.filterOpen],
                      ["resolved", t.dashboard.filterResolved],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setTicketFilter(key)}
                      className={cn(
                        "rounded-md px-2.5 py-1 text-xs transition-colors",
                        ticketFilter === key
                          ? "bg-amber-500/20 border border-amber-500/40 text-amber-200"
                          : "bg-[#141820] border border-[#2b3240] text-slate-400 hover:text-white",
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {filteredTickets.length === 0 ? (
                <p className="text-xs text-slate-400 py-6 text-center">
                  {isZh
                    ? "当前暂无符合条件的转人工工单。"
                    : "No human handoff tickets match this filter."}
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[#262d3b] text-slate-400">
                      <tr>
                        <th className="py-2 pr-3">{isZh ? "工单号" : "Ticket"}</th>
                        <th className="py-2 pr-3">{isZh ? "客户信息" : "Customer"}</th>
                        <th className="py-2 pr-3">{isZh ? "问题描述" : "Question"}</th>
                        <th className="py-2 pr-3">{isZh ? "触发与渠道" : "Trigger / Channel"}</th>
                        <th className="py-2 pr-3">{isZh ? "状态" : "Status"}</th>
                        <th className="py-2 text-right">{isZh ? "操作" : "Action"}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#242a36]">
                      {filteredTickets.map((tk) => (
                        <tr key={tk.id} className="hover:bg-white/[0.02]">
                          <td className="py-2.5 pr-3 font-mono text-sky-400 whitespace-nowrap">
                            {tk.ticket_code}
                          </td>
                          <td className="py-2.5 pr-3">
                            <div className="flex items-center gap-1.5">
                              <span className="font-medium text-white">
                                {tk.customer_email}
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  void navigator.clipboard.writeText(tk.customer_email);
                                  toast.success(isZh ? "已复制邮箱" : "Email copied");
                                }}
                                className="text-slate-500 hover:text-white"
                                title={isZh ? "复制邮箱" : "Copy email"}
                              >
                                <Copy className="h-3 w-3" />
                              </button>
                            </div>
                            {tk.customer_name && (
                              <div className="text-[11px] text-slate-400">
                                {tk.customer_name}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 pr-3 max-w-md text-slate-200">
                            <p className="line-clamp-2">{tk.question}</p>
                          </td>
                          <td className="py-2.5 pr-3 whitespace-nowrap">
                            <span className="rounded bg-[#222836] px-1.5 py-0.5 text-[10px] text-slate-300">
                              {tk.reason} · {tk.source_channel}
                            </span>
                          </td>
                          <td className="py-2.5 pr-3 whitespace-nowrap">
                            <Badge variant={tk.status === "resolved" ? "success" : "warning"}>
                              {tk.status === "resolved"
                                ? t.dashboard.filterResolved
                                : t.dashboard.filterOpen}
                            </Badge>
                          </td>
                          <td className="py-2.5 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => void handleToggleTicket(tk)}
                              className="inline-flex items-center gap-1 rounded-md border border-[#323a4b] bg-[#222836] hover:bg-[#2a3142] px-2.5 py-1 text-[11px] text-white transition-colors"
                            >
                              <CheckCircle2 className="h-3 w-3 text-emerald-400" />
                              {tk.status === "open"
                                ? t.dashboard.markResolved
                                : t.dashboard.reopen}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </GlassCard>

            {/* Webhook 渠道与测试 */}
            <GlassCard padding="default" className="space-y-4">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div className="flex items-center gap-2">
                  <BellRing className="h-4 w-4 text-sky-400" />
                  <h2 className="text-sm font-semibold text-white">
                    {isZh
                      ? "通知渠道配置（飞书 / 企业微信）"
                      : "Notification Channels (WhatsApp / Telegram / Slack)"}
                  </h2>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <div className="inline-flex rounded-lg border border-[#2b3240] bg-[#141820] p-0.5 text-xs">
                    <button
                      type="button"
                      onClick={() => setNotifyMode("sandbox")}
                      className={cn(
                        "rounded-md px-2.5 py-1 transition-colors",
                        notifyMode === "sandbox"
                          ? "bg-[#2563eb] text-white"
                          : "text-slate-400 hover:text-white",
                      )}
                    >
                      {isZh ? "模拟体验（免填密钥）" : "Sandbox Preview (No Keys)"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setNotifyMode("live")}
                      className={cn(
                        "rounded-md px-2.5 py-1 transition-colors",
                        notifyMode === "live"
                          ? "bg-[#2563eb] text-white"
                          : "text-slate-400 hover:text-white",
                      )}
                    >
                      {isZh ? "真实渠道测试" : "Live Credentials"}
                    </button>
                  </div>
                  {isZh ? (
                    <>
                      <Badge variant={webhookStatus?.feishu_configured ? "success" : "secondary"}>
                        飞书: {webhookStatus?.feishu_configured ? "已配置" : "未配置"}
                      </Badge>
                      <Badge variant={webhookStatus?.wecom_configured ? "success" : "secondary"}>
                        企微: {webhookStatus?.wecom_configured ? "已配置" : "未配置"}
                      </Badge>
                    </>
                  ) : (
                    <>
                      <Badge variant={webhookStatus?.whatsapp_configured ? "success" : "secondary"}>
                        WhatsApp: {webhookStatus?.whatsapp_configured ? "On" : "Off"}
                      </Badge>
                      <Badge variant={webhookStatus?.telegram_configured ? "success" : "secondary"}>
                        Telegram: {webhookStatus?.telegram_configured ? "On" : "Off"}
                      </Badge>
                      <Badge variant={webhookStatus?.slack_configured ? "success" : "secondary"}>
                        Slack: {webhookStatus?.slack_configured ? "On" : "Off"}
                      </Badge>
                    </>
                  )}
                </div>
              </div>

              {notifyMode === "sandbox" ? (
                /* 零风险仿真聊天窗口模拟体验：点击发送实时弹出逼真平台工单卡片 */
                <div className="space-y-3">
                  {/* 平台选择器 + 模拟输入 */}
                  <div className="rounded-lg border border-[#2b3240] bg-[#141820] p-3.5 space-y-3">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {(isZh
                          ? ([
                              { id: "feishu", label: "飞书群聊预览" },
                              { id: "wecom", label: "企业微信预览" },
                            ] as const)
                          : ([
                              { id: "whatsapp", label: "WhatsApp Preview" },
                              { id: "telegram", label: "Telegram Preview" },
                              { id: "slack", label: "Slack Preview" },
                            ] as const)
                        ).map((ch) => (
                          <button
                            key={ch.id}
                            type="button"
                            onClick={() => setSandboxChannel(ch.id)}
                            className={cn(
                              "rounded-md px-3 py-1 text-xs font-medium transition-colors",
                              sandboxChannel === ch.id
                                ? "bg-[#2563eb] text-white"
                                : "bg-[#1c222e] border border-[#2d3545] text-slate-300 hover:text-white",
                            )}
                          >
                            {ch.label}
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowSandboxPayload((v) => !v)}
                        className="text-[11px] text-slate-400 hover:text-slate-200 underline underline-offset-2"
                      >
                        {showSandboxPayload
                          ? isZh
                            ? "隐藏 JSON 载荷"
                            : "Hide JSON Payload"
                          : isZh
                            ? "查看真实 JSON 载荷"
                            : "Inspect JSON Payload"}
                      </button>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
                      <div className="md:col-span-4">
                        <label className="block text-[11px] text-slate-400 mb-1">
                          {isZh ? "模拟客户邮箱" : "Sample Customer Email"}
                        </label>
                        <input
                          type="email"
                          value={sandboxCustomer}
                          onChange={(e) => setSandboxCustomer(e.target.value)}
                          className="w-full rounded-lg border border-[#2d3545] bg-[#11141a] px-3 py-1.5 text-xs text-white focus:border-blue-500 focus:outline-none"
                        />
                      </div>
                      <div className="md:col-span-5">
                        <label className="block text-[11px] text-slate-400 mb-1">
                          {isZh ? "模拟工单问题" : "Sample Ticket Question"}
                        </label>
                        <input
                          type="text"
                          value={sandboxQuestion}
                          onChange={(e) => setSandboxQuestion(e.target.value)}
                          className="w-full rounded-lg border border-[#2d3545] bg-[#11141a] px-3 py-1.5 text-xs text-white focus:border-blue-500 focus:outline-none"
                        />
                      </div>
                      <div className="md:col-span-3">
                        <Button
                          variant="default"
                          size="sm"
                          className="w-full"
                          disabled={sandboxSending}
                          onClick={handleSimulateSend}
                          icon={<Sparkles className="h-3.5 w-3.5" />}
                        >
                          {sandboxSending
                            ? isZh
                              ? "模拟推送中…"
                              : "Simulating..."
                            : isZh
                              ? "模拟发送工单通知"
                              : "Simulate Alert"}
                        </Button>
                      </div>
                    </div>
                  </div>

                  {/* 仿真聊天客户端窗口 */}
                  <div className="rounded-xl border border-[#2b3240] bg-[#0e1117] overflow-hidden">
                    {/* 客户端顶栏 */}
                    <div className="flex items-center justify-between px-4 py-2.5 border-b border-[#242a36] bg-[#161b24]">
                      <div className="flex items-center gap-2 text-xs font-semibold text-white">
                        <span
                          className={cn(
                            "h-2.5 w-2.5 rounded-full",
                            sandboxChannel === "feishu" && "bg-sky-400",
                            sandboxChannel === "wecom" && "bg-emerald-400",
                            sandboxChannel === "whatsapp" && "bg-green-500",
                            sandboxChannel === "telegram" && "bg-sky-500",
                            sandboxChannel === "slack" && "bg-purple-400",
                          )}
                        />
                        {sandboxChannel === "feishu" && "飞书群聊 · 客户支持与工单通知群"}
                        {sandboxChannel === "wecom" && "企业微信 · 售后客服工单群"}
                        {sandboxChannel === "whatsapp" && "WhatsApp Business · Support Alerts"}
                        {sandboxChannel === "telegram" && "Telegram · DocMind Support Bot"}
                        {sandboxChannel === "slack" && "Slack · #customer-handoff-alerts"}
                      </div>
                      <span className="text-[11px] text-slate-400">
                        {isZh ? "仿真预览（无需真实密钥）" : "Simulated Client View"}
                      </span>
                    </div>

                    {/* 消息流区域 */}
                    <div className="p-4 space-y-3 max-h-80 overflow-y-auto">
                      {sandboxMessages.filter((m) => m.channel === sandboxChannel).length === 0 ? (
                        <div className="py-8 text-center space-y-2">
                          <p className="text-xs text-slate-400">
                            {isZh
                              ? "点击上方「模拟发送工单通知」，在此实时查看机器人卡片效果"
                              : 'Click "Simulate Alert" above to see a live mock notification card appear here'}
                          </p>
                        </div>
                      ) : (
                        sandboxMessages
                          .filter((m) => m.channel === sandboxChannel)
                          .map((msg) => {
                            if (msg.channel === "feishu") {
                              return (
                                <div key={msg.id} className="flex items-start gap-2.5">
                                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-sky-600 text-xs font-bold text-white">
                                    AI
                                  </div>
                                  <div className="flex-1 max-w-lg space-y-1">
                                    <div className="flex items-center gap-2 text-[11px]">
                                      <span className="font-medium text-slate-200">DocMind 通知机器人</span>
                                      <span className="rounded bg-sky-500/20 px-1.5 py-0.5 text-[10px] text-sky-300">
                                        机器人
                                      </span>
                                      <span className="text-slate-500">{msg.time}</span>
                                    </div>
                                    <div className="rounded-lg border border-[#2b3547] bg-[#181f2c] overflow-hidden text-xs">
                                      <div className="bg-sky-600/90 px-3 py-2 font-semibold text-white">
                                        [DocMind AI 转人工工单] {msg.ticketCode}
                                      </div>
                                      <div className="p-3 space-y-1.5 text-slate-200">
                                        <p>
                                          <span className="text-slate-400">客户邮箱：</span>
                                          {msg.customer}
                                        </p>
                                        <p>
                                          <span className="text-slate-400">来源渠道：</span>
                                          网页悬浮客服（触发原因：低相似度兜底）
                                        </p>
                                        <p>
                                          <span className="text-slate-400">客户问题：</span>
                                          {msg.question}
                                        </p>
                                      </div>
                                    </div>
                                  </div>
                                </div>
                              );
                            }

                            if (msg.channel === "wecom") {
                              return (
                                <div key={msg.id} className="flex items-start gap-2.5">
                                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-emerald-600 text-xs font-bold text-white">
                                    企
                                  </div>
                                  <div className="flex-1 max-w-lg space-y-1">
                                    <div className="flex items-center gap-2 text-[11px]">
                                      <span className="font-medium text-slate-200">企微客服机器人</span>
                                      <span className="text-slate-500">{msg.time}</span>
                                    </div>
                                    <div className="rounded-lg border border-[#27342f] bg-[#161f1c] p-3 text-xs space-y-1.5">
                                      <p className="font-semibold text-white">
                                        🔔 DocMind AI 转人工工单{" "}
                                        <span className="font-mono text-emerald-300">{msg.ticketCode}</span>
                                      </p>
                                      <div className="border-l-2 border-emerald-500 pl-2.5 space-y-1 text-slate-300">
                                        <p>
                                          <strong className="text-slate-100">客户：</strong>
                                          {msg.customer}
                                        </p>
                                        <p>
                                          <strong className="text-slate-100">渠道：</strong>
                                          web | <strong className="text-slate-100">原因：</strong>
                                          user_requested
                                        </p>
                                        <p>
                                          <strong className="text-slate-100">问题：</strong>
                                          {msg.question}
                                        </p>
                                      </div>
                                    </div>
                                  </div>
                                </div>
                              );
                            }

                            if (msg.channel === "whatsapp") {
                              return (
                                <div key={msg.id} className="flex justify-start">
                                  <div className="max-w-md rounded-xl rounded-tl-none bg-[#0b4f3a] border border-emerald-500/30 px-3.5 py-2.5 text-xs text-slate-100 space-y-1">
                                    <p className="font-semibold text-white">
                                      🔔 DocMind AI Human Handoff Ticket: {msg.ticketCode}
                                    </p>
                                    <p>Customer: {msg.customer}</p>
                                    <p>Channel: widget (low_similarity)</p>
                                    <p>Question: {msg.question}</p>
                                    <div className="text-right text-[10px] text-emerald-200/80 pt-0.5">
                                      {msg.time} ✓✓
                                    </div>
                                  </div>
                                </div>
                              );
                            }

                            if (msg.channel === "telegram") {
                              return (
                                <div key={msg.id} className="flex items-start gap-2.5">
                                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-sky-500 text-xs font-bold text-white">
                                    TG
                                  </div>
                                  <div className="max-w-md rounded-xl rounded-tl-none bg-[#182533] border border-sky-500/25 px-3.5 py-2.5 text-xs text-slate-100 space-y-1">
                                    <p className="font-semibold text-sky-300">
                                      🔔 DocMind AI Human Handoff Ticket: {msg.ticketCode}
                                    </p>
                                    <p>
                                      <strong>Customer:</strong> {msg.customer}
                                    </p>
                                    <p>
                                      <strong>Channel / Trigger:</strong> widget / low_similarity
                                    </p>
                                    <p>
                                      <strong>Question:</strong> {msg.question}
                                    </p>
                                    <div className="text-right text-[10px] text-slate-400">
                                      {msg.time}
                                    </div>
                                  </div>
                                </div>
                              );
                            }

                            return (
                              <div key={msg.id} className="flex items-start gap-2.5">
                                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-purple-600 text-xs font-bold text-white">
                                  DM
                                </div>
                                <div className="flex-1 max-w-lg space-y-1.5 text-xs">
                                  <div className="flex items-center gap-2">
                                    <span className="font-semibold text-white">DocMind AI</span>
                                    <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-slate-300">
                                      APP
                                    </span>
                                    <span className="text-[11px] text-slate-500">{msg.time}</span>
                                  </div>
                                  <div className="border-l-4 border-blue-500 pl-3 space-y-1.5 text-slate-200">
                                    <p className="font-semibold text-white">
                                      🔔 Human Handoff Ticket: {msg.ticketCode}
                                    </p>
                                    <div className="grid grid-cols-2 gap-2 text-[11px]">
                                      <div>
                                        <span className="text-slate-400 block">Customer</span>
                                        <span>{msg.customer}</span>
                                      </div>
                                      <div>
                                        <span className="text-slate-400 block">Channel / Trigger</span>
                                        <span>widget / low_similarity</span>
                                      </div>
                                    </div>
                                    <p className="text-slate-300">{msg.question}</p>
                                  </div>
                                </div>
                              </div>
                            );
                          })
                      )}
                    </div>

                    {showSandboxPayload && (
                      <div className="border-t border-[#242a36] bg-[#0b0e14] p-3">
                        <pre className="text-[11px] font-mono text-emerald-300 overflow-x-auto">
                          {JSON.stringify(
                            sandboxChannel === "feishu"
                              ? {
                                  msg_type: "post",
                                  content: {
                                    post: {
                                      zh_cn: {
                                        title: "[DocMind AI 转人工工单] TK-DEMO88",
                                        content: [
                                          [{ tag: "text", text: `客户邮箱：${sandboxCustomer}` }],
                                          [{ tag: "text", text: `客户问题：${sandboxQuestion}` }],
                                        ],
                                      },
                                    },
                                  },
                                }
                              : sandboxChannel === "wecom"
                                ? {
                                    msgtype: "markdown",
                                    markdown: {
                                      content: `### 🔔 DocMind AI 转人工工单 TK-DEMO88\n> **客户**：${sandboxCustomer}\n> **问题**：${sandboxQuestion}`,
                                    },
                                  }
                                : sandboxChannel === "whatsapp"
                                  ? {
                                      messaging_product: "whatsapp",
                                      to: "14155552671",
                                      type: "text",
                                      text: {
                                        body: `🔔 DocMind AI Ticket TK-DEMO88\nCustomer: ${sandboxCustomer}\nQuestion: ${sandboxQuestion}`,
                                      },
                                    }
                                  : sandboxChannel === "telegram"
                                    ? {
                                        chat_id: "-1001234567890",
                                        parse_mode: "HTML",
                                        text: `🔔 <b>DocMind AI Ticket TK-DEMO88</b>\n<b>Customer:</b> ${sandboxCustomer}\n<b>Question:</b> ${sandboxQuestion}`,
                                      }
                                    : {
                                        text: `🔔 Human Handoff Ticket TK-DEMO88`,
                                        blocks: [
                                          { type: "header", text: { type: "plain_text", text: "🔔 Human Handoff Ticket: TK-DEMO88" } },
                                        ],
                                      },
                            null,
                            2,
                          )}
                        </pre>
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                /* 真实渠道测试与安全配置模式 */
                <div className="space-y-3">
                  {/* 透明安全承诺条 */}
                  <div className="flex items-start gap-2 rounded-lg border border-emerald-500/25 bg-emerald-500/5 px-3 py-2 text-[11px] text-emerald-200">
                    <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-400 mt-0.5" />
                    <span>
                      {isZh
                        ? "安全保障：默认「仅本次临时测试不落盘」；若选择保存，按当前会话严格隔离且只脱敏回显（不明文返回密钥），后端强制校验官方 HTTPS 域名白名单。建议优先在测试群使用临时机器人。"
                        : "Security: Ephemeral memory-only testing is enabled by default (never stored). Saved keys are isolated per session, masked on read, and strictly validated against official HTTPS domains."}
                    </span>
                  </div>

                  {isZh ? (
                    /* 中文模式：仅显示飞书与企业微信 */
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-xs text-slate-400 mb-1">
                          飞书机器人 Webhook 地址
                        </label>
                        <input
                          type="url"
                          value={webhookConfig.feishu_webhook_url}
                          onChange={(e) =>
                            setWebhookConfig((prev) => ({
                              ...prev,
                              feishu_webhook_url: e.target.value,
                            }))
                          }
                          placeholder="https://open.feishu.cn/open-apis/bot/v2/hook/..."
                          className="w-full rounded-lg border border-[#2d3545] bg-[#141820] px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
                        />
                      </div>

                      <div>
                        <label className="block text-xs text-slate-400 mb-1">
                          飞书签名密钥（选填）
                        </label>
                        <input
                          type="password"
                          value={webhookConfig.feishu_webhook_secret}
                          onChange={(e) =>
                            setWebhookConfig((prev) => ({
                              ...prev,
                              feishu_webhook_secret: e.target.value,
                            }))
                          }
                          placeholder="如开启签名校验则填写，否则留空"
                          className="w-full rounded-lg border border-[#2d3545] bg-[#141820] px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
                        />
                      </div>

                      <div>
                        <label className="block text-xs text-slate-400 mb-1">
                          企业微信机器人 Webhook 地址
                        </label>
                        <input
                          type="url"
                          value={webhookConfig.wecom_webhook_url}
                          onChange={(e) =>
                            setWebhookConfig((prev) => ({
                              ...prev,
                              wecom_webhook_url: e.target.value,
                            }))
                          }
                          placeholder="https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=..."
                          className="w-full rounded-lg border border-[#2d3545] bg-[#141820] px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
                        />
                      </div>
                    </div>
                  ) : (
                    /* 英文模式：仅显示 WhatsApp、Telegram 与 Slack */
                    <div className="space-y-3">
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                        <div>
                          <label className="block text-xs text-slate-400 mb-1">
                            WhatsApp Phone Number ID
                          </label>
                          <input
                            type="text"
                            value={webhookConfig.whatsapp_phone_number_id}
                            onChange={(e) =>
                              setWebhookConfig((prev) => ({
                                ...prev,
                                whatsapp_phone_number_id: e.target.value,
                              }))
                            }
                            placeholder="123456789012345"
                            className="w-full rounded-lg border border-[#2d3545] bg-[#141820] px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
                          />
                        </div>

                        <div>
                          <label className="block text-xs text-slate-400 mb-1">
                            WhatsApp Access Token
                          </label>
                          <input
                            type="password"
                            value={webhookConfig.whatsapp_access_token}
                            onChange={(e) =>
                              setWebhookConfig((prev) => ({
                                ...prev,
                                whatsapp_access_token: e.target.value,
                              }))
                            }
                            placeholder="EAAG..."
                            className="w-full rounded-lg border border-[#2d3545] bg-[#141820] px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
                          />
                        </div>

                        <div>
                          <label className="block text-xs text-slate-400 mb-1">
                            WhatsApp Recipient Number (E.164 digits)
                          </label>
                          <input
                            type="text"
                            value={webhookConfig.whatsapp_to_number}
                            onChange={(e) =>
                              setWebhookConfig((prev) => ({
                                ...prev,
                                whatsapp_to_number: e.target.value,
                              }))
                            }
                            placeholder="14155552671"
                            className="w-full rounded-lg border border-[#2d3545] bg-[#141820] px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                        <div>
                          <label className="block text-xs text-slate-400 mb-1">
                            Telegram Bot Token
                          </label>
                          <input
                            type="password"
                            value={webhookConfig.telegram_bot_token}
                            onChange={(e) =>
                              setWebhookConfig((prev) => ({
                                ...prev,
                                telegram_bot_token: e.target.value,
                              }))
                            }
                            placeholder="123456:ABC-DEF1234ghIkl-zyx57W2v1u123ew11"
                            className="w-full rounded-lg border border-[#2d3545] bg-[#141820] px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
                          />
                        </div>

                        <div>
                          <label className="block text-xs text-slate-400 mb-1">
                            Telegram Chat ID
                          </label>
                          <input
                            type="text"
                            value={webhookConfig.telegram_chat_id}
                            onChange={(e) =>
                              setWebhookConfig((prev) => ({
                                ...prev,
                                telegram_chat_id: e.target.value,
                              }))
                            }
                            placeholder="-1001234567890"
                            className="w-full rounded-lg border border-[#2d3545] bg-[#141820] px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
                          />
                        </div>

                        <div>
                          <label className="block text-xs text-slate-400 mb-1">
                            Slack Incoming Webhook URL
                          </label>
                          <input
                            type="url"
                            value={webhookConfig.slack_webhook_url}
                            onChange={(e) =>
                              setWebhookConfig((prev) => ({
                                ...prev,
                                slack_webhook_url: e.target.value,
                              }))
                            }
                            placeholder="https://hooks.slack.com/services/..."
                            className="w-full rounded-lg border border-[#2d3545] bg-[#141820] px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
                          />
                        </div>
                      </div>
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-3 flex-wrap pt-1">
                    <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={ephemeralOnly}
                        onChange={(e) => setEphemeralOnly(e.target.checked)}
                        className="rounded border-[#2d3545] bg-[#141820] text-blue-500 focus:ring-blue-500"
                      />
                      <span>
                        {isZh
                          ? "仅本次临时测试（不保存到服务器数据库）"
                          : "Ephemeral test only (do not store on server)"}
                      </span>
                    </label>
                    <div className="flex items-center gap-2 flex-wrap">
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={savingWebhook || testingWebhook}
                        onClick={() => void handleClearWebhookConfig()}
                        className="text-rose-400 hover:text-rose-300"
                        icon={<Trash2 className="h-3.5 w-3.5" />}
                      >
                        {isZh ? "清空配置" : "Clear"}
                      </Button>
                      {!ephemeralOnly && (
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={savingWebhook}
                          onClick={() => void handleSaveWebhookConfig()}
                          icon={<Save className="h-3.5 w-3.5" />}
                        >
                          {savingWebhook
                            ? isZh
                              ? "保存中…"
                              : "Saving..."
                            : isZh
                              ? "保存到当前会话"
                              : "Save to Session"}
                        </Button>
                      )}
                      <Button
                        variant="default"
                        size="sm"
                        disabled={testingWebhook || savingWebhook}
                        onClick={() => void handleTestWebhook()}
                        icon={<Send className="h-3.5 w-3.5" />}
                      >
                        {testingWebhook
                          ? isZh
                            ? "发送中…"
                            : "Sending..."
                          : ephemeralOnly
                            ? isZh
                              ? "发送临时测试（不落盘）"
                              : "Send Ephemeral Test"
                            : isZh
                              ? "保存并发送测试通知"
                              : "Save & Send Test"}
                      </Button>
                    </div>
                  </div>
                  {testResult && (
                    <p className="rounded-lg border border-[#2b3240] bg-[#141820] px-3 py-2 text-xs text-slate-200 break-all">
                      {testResult}
                    </p>
                  )}
                </div>
              )}
            </GlassCard>
          </div>
        )}

        {/* TAB 3：1 行代码挂件工坊 + 实时预览 */}
        {activeTab === "widget" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            <GlassCard padding="default" className="lg:col-span-7 space-y-4">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <h2 className="text-sm font-semibold text-white">
                  {t.dashboard.tabWidget}
                </h2>
                <div className="flex items-center gap-3 flex-wrap">
                  <a
                    href={`/widget-embed-demo.html?${new URLSearchParams({
                      lang: locale,
                      brand: widgetBrand,
                      accent: widgetAccent,
                      greeting: widgetGreeting,
                    }).toString()}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-xs text-emerald-400 hover:text-emerald-300"
                  >
                    {t.dashboard.previewEmbedDemo} <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                  <a
                    href={`/widget?lang=${locale}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-xs text-blue-400 hover:text-blue-300"
                  >
                    {t.dashboard.previewWidget} <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </div>
              </div>

              <div className="space-y-3">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    {isZh ? "挂件品牌标题" : "Brand Title"}
                  </label>
                  <input
                    type="text"
                    value={widgetBrand}
                    onChange={(e) => setWidgetBrand(e.target.value)}
                    className="w-full rounded-lg border border-[#2d3545] bg-[#141820] px-3 py-2 text-xs text-white focus:border-blue-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs text-slate-400 mb-1.5">
                    {isZh ? "主题配色" : "Accent Color"}
                  </label>
                  <div className="flex items-center gap-2 flex-wrap">
                    {ACCENT_PRESETS.map((preset) => (
                      <button
                        key={preset.color}
                        type="button"
                        onClick={() => setWidgetAccent(preset.color)}
                        className={cn(
                          "inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] transition-colors",
                          widgetAccent.toLowerCase() === preset.color
                            ? "border-blue-400 text-white bg-[#222836]"
                            : "border-[#2d3545] text-slate-300 bg-[#141820] hover:bg-[#1e2430]",
                        )}
                      >
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{ backgroundColor: preset.color }}
                        />
                        {isZh ? preset.zh : preset.en}
                      </button>
                    ))}
                    <input
                      type="color"
                      value={widgetAccent}
                      onChange={(e) => setWidgetAccent(e.target.value)}
                      className="h-7 w-9 rounded border border-[#2d3545] bg-transparent cursor-pointer"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    {isZh ? "开场欢迎语" : "Welcome Greeting"}
                  </label>
                  <input
                    type="text"
                    value={widgetGreeting}
                    onChange={(e) => setWidgetGreeting(e.target.value)}
                    className="w-full rounded-lg border border-[#2d3545] bg-[#141820] px-3 py-2 text-xs text-white focus:border-blue-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="rounded-lg border border-[#2b3240] bg-[#11141a] p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-400">
                    {isZh
                      ? "复制下方代码，粘贴到任意网站 </body> 标签前即可生效："
                      : "Paste before </body> on Shopify / WordPress / any website:"}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopySnippet()}
                    className="inline-flex items-center gap-1 rounded-md bg-[#2563eb] hover:bg-[#1d4ed8] px-2.5 py-1 text-xs font-medium text-white transition-colors shrink-0"
                  >
                    {copiedSnippet ? (
                      <>
                        <Check className="h-3.5 w-3.5" /> {t.dashboard.copied}
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" /> {t.dashboard.copyScript}
                      </>
                    )}
                  </button>
                </div>
                <pre className="text-xs font-mono text-emerald-400 overflow-x-auto whitespace-pre-wrap break-all">
                  {embedSnippet}
                </pre>
              </div>
            </GlassCard>

            {/* 右侧：实时外观预览 */}
            <GlassCard padding="default" className="lg:col-span-5 space-y-3">
              <p className="text-xs font-medium text-slate-400">
                {t.dashboard.livePreviewTitle}
              </p>
              <div className="rounded-xl border border-[#2b3240] bg-[#11141a] overflow-hidden">
                <div
                  className="px-4 py-3 flex items-center justify-between"
                  style={{ backgroundColor: widgetAccent }}
                >
                  <div className="flex items-center gap-2">
                    <div className="flex h-7 w-7 items-center justify-center rounded-full bg-white/15">
                      <Bot className="h-4 w-4 text-white" />
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-white">
                        {widgetBrand || (isZh ? "AI 在线客服" : "AI Support")}
                      </p>
                      <p className="text-[10px] text-white/80 flex items-center gap-1">
                        <span className="h-1.5 w-1.5 rounded-full bg-emerald-300" />
                        {isZh ? "原文溯源 · 防幻觉已开启" : "Verified RAG · Guardrail On"}
                      </p>
                    </div>
                  </div>
                  <span className="rounded bg-white/15 px-2 py-0.5 text-[10px] text-white">
                    {isZh ? "转人工" : "Human"}
                  </span>
                </div>
                <div className="p-3.5 space-y-2.5 text-xs">
                  <div className="rounded-lg bg-[#181c25] border border-[#2b3240] p-2.5 text-slate-200 leading-relaxed">
                    {widgetGreeting}
                  </div>
                  <div className="flex justify-end">
                    <div
                      className="rounded-lg px-3 py-1.5 text-white text-[11px]"
                      style={{ backgroundColor: widgetAccent }}
                    >
                      {isZh ? "你们的 30 天退换货政策是什么？" : "What is your 30-day return policy?"}
                    </div>
                  </div>
                  <div className="rounded-lg bg-[#181c25] border border-[#2b3240] p-2.5 text-slate-200 text-[11px] space-y-1.5">
                    <p>
                      {isZh
                        ? "支持签收后 30 天内无理由退换货，验收后 3-5 个工作日原路退款。"
                        : "You can return any product within 30 calendar days for a full refund."}
                    </p>
                    <div className="flex items-center gap-1.5 text-[10px]">
                      <span className="rounded bg-[#222836] text-sky-300 px-2 py-0.5">
                        {isZh ? "原文出处 · 第 2 行" : "1 Source · Row 2"}
                      </span>
                      <span className="rounded bg-[#222836] text-emerald-400 px-2 py-0.5">
                        $0.00004
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex justify-end pt-1">
                <div
                  className="inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold text-white border border-white/15"
                  style={{ backgroundColor: widgetAccent }}
                >
                  <span className="h-2 w-2 rounded-full bg-emerald-300" />
                  {widgetBrand || (isZh ? "AI 在线客服" : "AI Support")}
                </div>
              </div>
            </GlassCard>
          </div>
        )}
      </SectionWrapper>
    </PageWrapper>
  );
}

export default DashboardPage;
