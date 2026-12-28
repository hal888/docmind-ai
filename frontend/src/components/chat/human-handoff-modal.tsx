/**
 * 转人工工单弹窗组件（HumanHandoffModal）
 *
 * 复用范围：主工作台 `/chat` 与 嵌入式客服挂件 `/widget`。
 * 功能：
 * 1. 当用户主动点击「Contact Human」或 AI 触发防幻觉低相似度兜底时弹出。
 * 2. 收集客户邮箱、可选姓名与问题描述，并附带当前问答上下文提交至 `POST /tickets`。
 * 3. 提交后展示工单编号（TK-XXXXXX）以及 Slack / 飞书 / 企微 Webhook 实时推送结果。
 */

import * as React from "react";
import { X, Headphones, CheckCircle2, Send, Loader2, BellRing } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import type { HandoffTicketItem } from "@/types";
import { useI18n } from "@/i18n";

export interface HumanHandoffModalProps {
  open: boolean;
  onClose: () => void;
  defaultQuestion?: string;
  aiAnswer?: string;
  reason?: string;
  sourceChannel?: "web" | "widget";
}

export function HumanHandoffModal({
  open,
  onClose,
  defaultQuestion = "",
  aiAnswer,
  reason = "user_requested",
  sourceChannel = "web",
}: HumanHandoffModalProps) {
  const { t } = useI18n();
  const [email, setEmail] = React.useState("");
  const [name, setName] = React.useState("");
  const [question, setQuestion] = React.useState(defaultQuestion);
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [createdTicket, setCreatedTicket] = React.useState<HandoffTicketItem | null>(null);

  React.useEffect(() => {
    if (open) {
      setQuestion(defaultQuestion);
      setError(null);
      setCreatedTicket(null);
    }
  }, [open, defaultQuestion]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!email.trim() || !email.includes("@")) {
      setError("Please enter a valid email address / 请输入有效的联系邮箱。");
      return;
    }
    if (!question.trim()) {
      setError("Please describe your issue / 请简述您遇到的问题。");
      return;
    }

    setSubmitting(true);
    try {
      const ticket = await api.createTicket({
        customer_email: email.trim(),
        customer_name: name.trim() || undefined,
        question: question.trim(),
        ai_answer: aiAnswer,
        reason,
        source_channel: sourceChannel,
      });
      setCreatedTicket(ticket);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.detail
          : "Failed to create support ticket. Please try again.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="relative w-full max-w-md rounded-2xl border border-white/15 bg-slate-900/95 p-5 text-white shadow-2xl">
        <button
          type="button"
          onClick={onClose}
          className="absolute right-3.5 top-3.5 rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white transition-colors"
          aria-label="Close"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="flex items-center gap-2.5 mb-4">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-500/20 border border-amber-400/30">
            <Headphones className="h-5 w-5 text-amber-300" />
          </div>
          <div>
            <h3 className="text-base font-semibold text-white">
              {t.handoff.title}
            </h3>
            <p className="text-xs text-slate-300">{t.handoff.subtitle}</p>
          </div>
        </div>

        {createdTicket ? (
          <div className="space-y-4 py-2">
            <div className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 p-4 space-y-2">
              <div className="flex items-center gap-2 text-emerald-300 font-medium text-sm">
                <CheckCircle2 className="h-4 w-4" />
                {t.handoff.createdTitle}:{" "}
                <span className="font-mono">{createdTicket.ticket_code}</span>
              </div>
              <p className="text-xs text-slate-200 leading-relaxed">
                {t.handoff.createdDesc}{" "}
                <span className="font-semibold text-white">
                  {createdTicket.customer_email}
                </span>
              </p>
              <div className="flex items-center gap-1.5 text-[11px] text-slate-300 pt-1">
                <BellRing className="h-3.5 w-3.5 text-sky-300 shrink-0" />
                {createdTicket.webhook_delivered ? (
                  <span>
                    {t.handoff.webhookSent}{" "}
                    <strong className="text-sky-200">
                      {createdTicket.webhook_channels.join(", ")}
                    </strong>
                  </span>
                ) : (
                  <span>{t.handoff.webhookLocal}</span>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-full rounded-xl bg-purple-600 hover:bg-purple-500 py-2.5 text-sm font-medium text-white transition-colors"
            >
              {t.handoff.done}
            </button>
          </div>
        ) : (
          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5">
            <div>
              <label className="block text-xs font-medium text-slate-200 mb-1">
                {t.handoff.emailLabel}
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@company.com"
                className="w-full rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-sm text-white placeholder:text-slate-400 focus:border-purple-400 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-200 mb-1">
                {t.handoff.nameLabel}
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Alex Chen"
                className="w-full rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-sm text-white placeholder:text-slate-400 focus:border-purple-400 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-200 mb-1">
                {t.handoff.questionLabel}
              </label>
              <textarea
                rows={3}
                required
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder={t.handoff.questionPlaceholder}
                className="w-full rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-sm text-white placeholder:text-slate-400 focus:border-purple-400 focus:outline-none resize-none"
              />
            </div>

            {error && (
              <p className="rounded-lg border border-rose-500/30 bg-rose-950/40 px-3 py-2 text-xs text-rose-200">
                {error}
              </p>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-white/15 px-4 py-2 text-xs font-medium text-slate-300 hover:bg-white/10 transition-colors"
              >
                {t.handoff.cancel}
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 px-4 py-2 text-xs font-semibold text-slate-950 transition-all disabled:opacity-60"
              >
                {submitting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
                {t.handoff.submit}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
