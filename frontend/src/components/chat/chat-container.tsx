/**
 * 主对话容器组件（ChatContainer — DocMind AI / 智析知识库）
 *
 * 核心编排职责：
 * 1. 多文档知识库管理（拉取 GET /documents、多文件增量上传、勾选检索范围、单文档删除与清空）。
 * 2. 检索模式切换（Hybrid BM25+FAISS RRF / Vector FAISS / BM25 Keyword）。
 * 3. 可视化原文溯源（默认开启）与 7-Agent 调试追踪面板数据透传。
 * 4. SSE 流式问答 / JSON 问答、IndexedDB 本地会话记录、中英双语 i18n。
 */

import * as React from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  MessageSquare,
  FileText,
  Zap,
  Trash2,
  RotateCcw,
  Download,
  BookOpen,
  Radio,
  StopCircle,
  History,
  SlidersHorizontal,
} from "lucide-react";
import { GlassCard } from "@/components/ui/glass-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ScrollReveal } from "@/components/ui/scroll-reveal";
import { KnowledgeBasePanel } from "./knowledge-base-panel";
import { ChatMessage, TypingIndicator } from "./chat-message";
import { ChatInput } from "./chat-input";
import { ModelSelector } from "./model-selector";
import { HumanHandoffModal } from "./human-handoff-modal";
import { useChat } from "@/hooks/use-chat";
import { api, ApiError } from "@/lib/api";
import {
  AI_MODELS,
  type AIModel,
  type ChatEntry,
  type DocumentItem,
  type RetrievalMode,
} from "@/types";
import {
  loadPreference,
  savePreference,
  prefKeys,
  saveChatSession,
  listChatSessions,
  deleteChatSession,
  clearAllSessions,
  type ChatSession,
} from "@/lib/storage";
import { getChatEntryReactKey } from "@/lib/chat-history";
import { appToast } from "@/lib/app-toast";
import { toast } from "sonner";
import { ConfirmAlertDialog } from "@/components/ui/confirm-alert-dialog";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { useI18n } from "@/i18n";

const DEFAULT_CHAT_MODEL_ID = "deepseek-chat";

export function ChatContainer() {
  const { t, locale } = useI18n();
  const messagesEndRef = React.useRef<HTMLDivElement>(null);
  const messagesScrollRef = React.useRef<HTMLDivElement>(null);
  const shouldAutoScrollRef = React.useRef(true);

  // 持久化偏好（模型、原文溯源默认开启、流式开关、混合检索模式）
  const [selectedModel, setSelectedModel] = React.useState(() => {
    const id = loadPreference<string>(
      prefKeys.SELECTED_MODEL,
      DEFAULT_CHAT_MODEL_ID,
    );
    return AI_MODELS.some((m) => m.id === id) ? id : DEFAULT_CHAT_MODEL_ID;
  });
  const hasExplicitModelPrefRef = React.useRef(
    (() => {
      const saved = loadPreference<string>(prefKeys.SELECTED_MODEL, "");
      return Boolean(saved && saved !== "openai/gpt-oss-20b:free");
    })(),
  );
  const [includeSources, setIncludeSources] = React.useState(() =>
    loadPreference<boolean>(prefKeys.INCLUDE_SOURCES, true),
  );
  const [useStreaming, setUseStreaming] = React.useState(() =>
    loadPreference<boolean>(prefKeys.STREAMING_ENABLED, true),
  );
  const [retrievalMode, setRetrievalMode] = React.useState<RetrievalMode>(() =>
    loadPreference<RetrievalMode>(prefKeys.RETRIEVAL_MODE, "hybrid"),
  );

  // 多文档知识库状态
  const [documents, setDocuments] = React.useState<DocumentItem[]>([]);
  const [selectedDocIds, setSelectedDocIds] = React.useState<string[]>([]);
  const [isUploading, setIsUploading] = React.useState(false);
  const [isReindexing, setIsReindexing] = React.useState(false);
  const [uploadError, setUploadError] = React.useState<string | null>(null);
  const [isKbExpanded, setIsKbExpanded] = React.useState(true);

  // 转人工工单弹窗状态
  const [handoffModal, setHandoffModal] = React.useState<{
    open: boolean;
    question: string;
    aiAnswer?: string;
    reason: string;
  }>({ open: false, question: "", reason: "user_requested" });

  // 本地历史会话状态
  const [sessions, setSessions] = React.useState<ChatSession[]>([]);
  const [showSessions, setShowSessions] = React.useState(false);
  const [clearAllOpen, setClearAllOpen] = React.useState(false);
  const [sessionToDelete, setSessionToDelete] = React.useState<string | null>(
    null,
  );
  const [activeSessionName, setActiveSessionName] = React.useState<
    string | null
  >(null);

  const prevChatLoading = React.useRef(false);
  const chatLenWhenRequestStarted = React.useRef(0);

  const {
    chatHistory,
    isLoading,
    error: chatError,
    streamingAnswer,
    sendMessage,
    sendMessageStreaming,
    clearHistory,
    cancelStream,
    setChatHistory,
  } = useChat();

  const isLoaded = documents.length > 0;
  const primarySessionKey = React.useMemo(() => {
    if (activeSessionName) return activeSessionName;
    if (documents.length === 1) return documents[0].file_name;
    if (documents.length > 1) return `${documents[0].file_name} (+${documents.length - 1})`;
    return null;
  }, [activeSessionName, documents]);

  // -- 初始加载当前会话已上传的文档清单 --
  const refreshDocuments = React.useCallback(async (autoSelectNew = true) => {
    try {
      const res = await api.listDocuments();
      setDocuments(res.documents);
      if (autoSelectNew) {
        setSelectedDocIds((prev) => {
          const validPrev = prev.filter((id) =>
            res.documents.some((d) => d.doc_id === id),
          );
          // 若此前为空或所有新上传文档应默认加入检索范围
          const added = res.documents
            .map((d) => d.doc_id)
            .filter((id) => !prev.includes(id));
          return validPrev.length === 0
            ? res.documents.map((d) => d.doc_id)
            : [...validPrev, ...added];
        });
      }
    } catch {
      /* 后端离线或未启动时静默忽略 */
    }
  }, []);

  React.useEffect(() => {
    void refreshDocuments(true);
  }, [refreshDocuments]);

  const handleModelsLoaded = React.useCallback(
    (liveModels: AIModel[], backendDefault?: string) => {
      setSelectedModel((prev) => {
        const isPrevAvailable = liveModels.some((m) => m.id === prev);
        if (hasExplicitModelPrefRef.current && isPrevAvailable) {
          return prev;
        }
        if (
          backendDefault &&
          liveModels.some((m) => m.id === backendDefault)
        ) {
          return backendDefault;
        }
        if (liveModels.some((m) => m.id === DEFAULT_CHAT_MODEL_ID)) {
          return DEFAULT_CHAT_MODEL_ID;
        }
        return isPrevAvailable ? prev : liveModels[0]?.id ?? prev;
      });
    },
    [],
  );

  // -- 持久化用户偏好 --
  React.useEffect(() => {
    if (hasExplicitModelPrefRef.current) {
      savePreference(prefKeys.SELECTED_MODEL, selectedModel);
    }
  }, [selectedModel]);
  React.useEffect(() => {
    savePreference(prefKeys.INCLUDE_SOURCES, includeSources);
  }, [includeSources]);
  React.useEffect(() => {
    savePreference(prefKeys.STREAMING_ENABLED, useStreaming);
  }, [useStreaming]);
  React.useEffect(() => {
    savePreference(prefKeys.RETRIEVAL_MODE, retrievalMode);
  }, [retrievalMode]);

  // -- 保存对话记录至 IndexedDB --
  React.useEffect(() => {
    if (primarySessionKey && chatHistory.length > 0) {
      saveChatSession(primarySessionKey, chatHistory);
    }
  }, [chatHistory, primarySessionKey]);

  // -- 同步历史会话列表 --
  React.useEffect(() => {
    listChatSessions().then(setSessions);
  }, [chatHistory, documents.length, showSessions]);

  // -- 对话完成/报错 Toast 提示 --
  React.useEffect(() => {
    const was = prevChatLoading.current;
    if (isLoading && !was) {
      chatLenWhenRequestStarted.current = chatHistory.length;
    }
    if (!isLoading && was) {
      if (chatError) {
        appToast.chatError(chatError);
      } else if (chatHistory.length > chatLenWhenRequestStarted.current) {
        const last = chatHistory[chatHistory.length - 1];
        const preview =
          last.question.length > 72
            ? `${last.question.slice(0, 72)}…`
            : last.question;
        appToast.replyReady(preview, last.modelUsed);
      } else {
        appToast.generationStopped();
      }
    }
    prevChatLoading.current = isLoading;
  }, [isLoading, chatError, chatHistory]);

  // -- 自动滚动至最新消息 --
  React.useEffect(() => {
    const scroller = messagesScrollRef.current;
    if (!scroller || !shouldAutoScrollRef.current) return;
    scroller.scrollTo({ top: scroller.scrollHeight, behavior: "auto" });
  }, [chatHistory, isLoading, streamingAnswer]);

  const handleMessagesScroll = React.useCallback(() => {
    const scroller = messagesScrollRef.current;
    if (!scroller) return;
    const distanceFromBottom =
      scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
    shouldAutoScrollRef.current = distanceFromBottom < 80;
  }, []);

  /** 增量上传一份或多份文档 */
  const handleUploadFiles = React.useCallback(
    async (files: File[]) => {
      setIsUploading(true);
      setUploadError(null);
      appToast.pdfUploading();

      try {
        let lastFileName = "";
        let totalNewChunks = 0;
        for (const file of files) {
          const res = await api.uploadPDF(file);
          lastFileName = res.file_name || file.name;
          totalNewChunks += res.chunks_created;
        }
        await refreshDocuments(true);
        appToast.pdfReady(lastFileName, totalNewChunks, false);
      } catch (err) {
        const msg =
          err instanceof ApiError ? err.detail : "Failed to upload document.";
        setUploadError(msg);
        appToast.pdfError(msg);
      } finally {
        setIsUploading(false);
      }
    },
    [refreshDocuments],
  );

  /** 勾选或取消勾选单份文档的检索范围 */
  const handleToggleDocSelection = React.useCallback((docId: string) => {
    setSelectedDocIds((prev) =>
      prev.includes(docId) ? prev.filter((id) => id !== docId) : [...prev, docId],
    );
  }, []);

  const handleSelectAllDocs = React.useCallback(() => {
    setSelectedDocIds(documents.map((d) => d.doc_id));
  }, [documents]);

  /** 删除单份文档 */
  const handleDeleteDoc = React.useCallback(
    async (docId: string) => {
      try {
        await api.deleteDocument(docId);
        setSelectedDocIds((prev) => prev.filter((id) => id !== docId));
        await refreshDocuments(false);
      } catch (err) {
        const msg =
          err instanceof ApiError ? err.detail : "Failed to delete document.";
        setUploadError(msg);
      }
    },
    [refreshDocuments],
  );

  /** 清空整个知识库 */
  const handleClearAllDocs = React.useCallback(async () => {
    try {
      await api.clearDocuments();
      setDocuments([]);
      setSelectedDocIds([]);
      clearHistory();
      setActiveSessionName(null);
      appToast.uploadReset();
    } catch (err) {
      const msg =
        err instanceof ApiError ? err.detail : "Failed to clear knowledge base.";
      setUploadError(msg);
    }
  }, [clearHistory]);

  /** 一键重建当前会话的向量与 BM25 索引 */
  const handleReindexDocs = React.useCallback(async () => {
    setIsReindexing(true);
    setUploadError(null);
    try {
      const res = await api.reindexDocuments();
      await refreshDocuments(false);
      toast.success(
        locale === "zh"
          ? `索引重建完成（${res.reindexed_documents} 份文档 / ${res.reindexed_chunks} 分块）`
          : `Reindexed ${res.reindexed_documents} docs (${res.reindexed_chunks} chunks)`,
      );
    } catch (err) {
      const msg =
        err instanceof ApiError ? err.detail : "Failed to reindex knowledge base.";
      setUploadError(msg);
      toast.error(msg);
    } finally {
      setIsReindexing(false);
    }
  }, [refreshDocuments, locale]);

  /** 一键载入内置英文电商 FAQ CSV 示例知识库 */
  const handleLoadDemoKB = React.useCallback(async () => {
    setIsUploading(true);
    setUploadError(null);
    try {
      const res = await api.loadDemoEcommerceKB();
      await refreshDocuments(true);
      toast.success(
        locale === "zh"
          ? `已载入电商 FAQ 示例（${res.chunks_created} 分块）`
          : `Loaded AURA Audio Demo FAQ (${res.chunks_created} chunks)`,
      );
    } catch (err) {
      const msg =
        err instanceof ApiError ? err.detail : "Failed to load demo FAQ CSV.";
      setUploadError(msg);
      toast.error(msg);
    } finally {
      setIsUploading(false);
    }
  }, [refreshDocuments, locale]);

  /** 计算本会话累计 Token 与估算费用 */
  const sessionTotals = React.useMemo(() => {
    let tokens = 0;
    let cost = 0;
    for (const e of chatHistory) {
      tokens += e.totalTokens ?? e.pipelineTrace?.total_tokens ?? 0;
      cost += e.estimatedCostUsd ?? e.pipelineTrace?.estimated_cost_usd ?? 0;
    }
    return { tokens, cost };
  }, [chatHistory]);

  /** 发送问题（自动携带当前检索模式与已勾选文档范围；开始问答时自动折叠知识库面板以释放空间） */
  const handleSend = React.useCallback(
    (message: string) => {
      if (isLoading || !isLoaded) return;
      shouldAutoScrollRef.current = true;
      setIsKbExpanded(false);

      // 当用户只勾选了部分文档时传递 doc_ids；全选或未勾选时检索全库
      const scopedDocIds =
        selectedDocIds.length > 0 && selectedDocIds.length < documents.length
          ? selectedDocIds
          : undefined;

      if (useStreaming) {
        sendMessageStreaming(
          message,
          selectedModel,
          includeSources,
          retrievalMode,
          scopedDocIds,
        );
      } else {
        void sendMessage(
          message,
          selectedModel,
          includeSources,
          retrievalMode,
          scopedDocIds,
        );
      }
    },
    [
      isLoading,
      isLoaded,
      selectedDocIds,
      documents.length,
      useStreaming,
      sendMessageStreaming,
      sendMessage,
      selectedModel,
      includeSources,
      retrievalMode,
    ],
  );

  const handleExport = React.useCallback(() => {
    if (chatHistory.length === 0) return;
    const lines = chatHistory.flatMap((e: ChatEntry) => [
      `Q: ${e.question}`,
      `A: ${e.answer}`,
      e.modelUsed ? `Model: ${e.modelUsed}` : "",
      e.sources?.length ? `Sources: ${e.sources.join(", ")}` : "",
      "---",
    ]);
    const blob = new Blob([lines.join("\n")], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `docmind-export-${Date.now()}.txt`;
    a.click();
    URL.revokeObjectURL(url);
    appToast.chatExported();
  }, [chatHistory]);

  const handleRestoreSession = React.useCallback(
    (session: ChatSession) => {
      setChatHistory(session.entries);
      setActiveSessionName(session.pdfName);
      setShowSessions(false);
      appToast.sessionRestored(session.pdfName, session.entries.length);
    },
    [setChatHistory],
  );

  const handleDeleteSession = React.useCallback(async (pdfName: string) => {
    await deleteChatSession(pdfName);
    setSessions((prev) => prev.filter((s) => s.pdfName !== pdfName));
    appToast.sessionDeleted(pdfName);
  }, []);

  const handleClearAllConfirmed = React.useCallback(async () => {
    const n = sessions.length;
    if (n === 0) return;
    await clearAllSessions();
    setSessions([]);
    appToast.allSessionsCleared(n);
  }, [sessions.length]);

  const suggestions =
    locale === "zh"
      ? [
          "总结当前知识库的核心要点",
          "对比文档中的关键数值与参数",
          "列出需要注意的风险或常见故障排查方法",
          "请带原文依据回答文档的主要章节内容",
        ]
      : [
          "Summarize the key takeaways across my documents",
          "Extract the most important numbers and parameters",
          "List common troubleshooting steps or risks mentioned",
          "Outline the main sections with grounded citations",
        ];

  return (
    <div className="flex w-full min-w-0 min-h-0 flex-col overflow-x-visible">
      {/* 顶部标题与控制工具栏 */}
      <ScrollReveal direction="down" once={false} className="mb-5">
        <div className="flex items-center justify-between flex-wrap gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-purple-400/30 bg-purple-500/15">
              <MessageSquare className="w-6 h-6 text-purple-400" />
            </div>
            <div>
              <h1 className="text-2xl font-semibold text-white">
                {t.chat.title}
              </h1>
              <p className="text-sm text-white/90">{t.chat.subtitle}</p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {isLoaded && (
              <Badge variant="success" icon={<FileText className="w-3 h-3" />}>
                {t.chat.kbReady} ({documents.length})
              </Badge>
            )}
            <Badge variant="info" icon={<Zap className="w-3 h-3" />}>
              {t.chat.pipelineBadge}
            </Badge>

            {/* 检索模式切换器（Hybrid / Vector / BM25） */}
            <div
              className="flex items-center gap-1 rounded-xl border border-white/15 bg-white/5 px-2 py-1 text-xs"
              title={t.chat.retrievalMode}
            >
              <SlidersHorizontal className="w-3 h-3 text-sky-300 shrink-0" />
              <select
                value={retrievalMode}
                onChange={(e) =>
                  setRetrievalMode(e.target.value as RetrievalMode)
                }
                disabled={isLoading}
                className="bg-transparent text-xs text-white focus:outline-none cursor-pointer"
                aria-label={t.chat.retrievalMode}
              >
                <option value="hybrid" className="bg-slate-900 text-white">
                  {t.chat.modeHybrid}
                </option>
                <option value="vector" className="bg-slate-900 text-white">
                  {t.chat.modeVector}
                </option>
                <option value="bm25" className="bg-slate-900 text-white">
                  {t.chat.modeBm25}
                </option>
              </select>
            </div>

            {/* 历史会话按钮 */}
            <button
              type="button"
              onClick={() => setShowSessions((p) => !p)}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs border bg-white/5 border-white/10 text-white/90 hover:bg-white/10 transition-all"
            >
              <History className="w-3 h-3" />
              <span className="hidden sm:inline">{t.chat.sessions}</span>
              <span className="min-w-[1.25rem] rounded-md bg-white/15 px-1 py-0.5 text-center text-[10px] font-semibold tabular-nums text-white/95">
                {sessions.length}
              </span>
            </button>

            {/* 原文溯源开关 */}
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={() => {
                    const next = !includeSources;
                    setIncludeSources(next);
                    if (next) appToast.sourcesEnabled();
                    else appToast.sourcesDisabled();
                  }}
                  className={cn(
                    "flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs border transition-all",
                    includeSources
                      ? "bg-purple-500/20 border-purple-500/40 text-purple-200"
                      : "bg-white/5 border-white/10 text-white/90 hover:bg-white/10",
                  )}
                >
                  <BookOpen className="w-3 h-3" />
                  <span className="hidden sm:inline">{t.chat.sources}</span>
                </button>
              </TooltipTrigger>
              <TooltipContent side="bottom">
                {t.chat.sourcesCardTitle}
              </TooltipContent>
            </Tooltip>

            {/* 流式输出开关 */}
            <button
              type="button"
              onClick={() => {
                const next = !useStreaming;
                setUseStreaming(next);
                if (next) appToast.streamingEnabled();
                else appToast.streamingDisabled();
              }}
              className={cn(
                "flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs border transition-all",
                useStreaming
                  ? "bg-emerald-500/20 border-emerald-500/40 text-emerald-200"
                  : "bg-white/5 border-white/10 text-white/90 hover:bg-white/10",
              )}
            >
              <Radio className="w-3 h-3" />
              <span className="hidden sm:inline">{t.chat.stream}</span>
            </button>

            <ModelSelector
              value={selectedModel}
              onChange={(model: AIModel) => {
                hasExplicitModelPrefRef.current = true;
                setSelectedModel(model.id);
                appToast.modelSelected(model);
              }}
              onModelsLoaded={handleModelsLoaded}
              disabled={isLoading}
            />
          </div>
        </div>
      </ScrollReveal>

      {/* 历史会话抽屉 */}
      <AnimatePresence>
        {showSessions && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            className="mb-4"
          >
            <GlassCard variant="default" padding="sm">
              <div className="mb-2 flex items-center justify-between">
                <h3 className="flex items-center gap-2 text-sm font-medium text-white">
                  <History className="h-4 w-4 text-purple-400" />
                  {t.chat.sessions} ({sessions.length})
                </h3>
                <div className="flex items-center gap-3 text-xs">
                  {sessions.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setClearAllOpen(true)}
                      className="text-rose-300 hover:underline"
                    >
                      {t.chat.clearChat}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowSessions(false)}
                    className="text-slate-300 hover:text-white"
                  >
                    ✕
                  </button>
                </div>
              </div>
              {sessions.length === 0 ? (
                <p className="text-xs text-slate-300">—</p>
              ) : (
                <div className="max-h-52 space-y-1.5 overflow-y-auto">
                  {sessions.map((s) => (
                    <div
                      key={s.pdfName}
                      className="flex items-center justify-between gap-2 rounded-lg bg-white/5 px-3 py-2 hover:bg-white/10"
                    >
                      <button
                        type="button"
                        onClick={() => handleRestoreSession(s)}
                        className="flex-1 text-left min-w-0"
                      >
                        <p className="truncate text-sm text-white">
                          {s.pdfName}
                        </p>
                        <p className="text-[11px] text-slate-300">
                          {s.entries.length} msgs ·{" "}
                          {new Date(s.updatedAt).toLocaleString()}
                        </p>
                      </button>
                      <button
                        type="button"
                        onClick={() => setSessionToDelete(s.pdfName)}
                        className="p-1 text-slate-300 hover:text-rose-400"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </GlassCard>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 多文档知识库面板 */}
      <div className="mb-5 w-full min-w-0">
        <KnowledgeBasePanel
          documents={documents}
          selectedDocIds={selectedDocIds}
          isUploading={isUploading}
          isReindexing={isReindexing}
          uploadError={uploadError}
          isExpanded={isKbExpanded}
          onToggleExpand={() => setIsKbExpanded((v) => !v)}
          onUploadFiles={handleUploadFiles}
          onToggleDocSelection={handleToggleDocSelection}
          onSelectAllDocs={handleSelectAllDocs}
          onDeleteDoc={handleDeleteDoc}
          onClearAllDocs={handleClearAllDocs}
          onReindexDocs={handleReindexDocs}
          onLoadDemoKB={handleLoadDemoKB}
        />
      </div>

      {/* 对话主区域 */}
      <div className="w-full min-w-0 min-h-0">
        <GlassCard
          variant="default"
          padding="none"
          className="flex min-w-0 flex-col border-emerald-600/40"
        >
          {chatHistory.length > 0 && (
            <div className="flex items-center justify-between gap-2 px-3 sm:px-6 py-2 border-b border-white/10 flex-wrap">
              <div className="min-w-0 flex items-center gap-2.5 flex-wrap">
                <p className="text-xs text-slate-200 truncate">
                  {primarySessionKey ?? t.brand.fullName}
                </p>
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/25 bg-emerald-500/10 px-2 py-0.5 text-[11px] text-emerald-200 tabular-nums">
                  {t.chat.sessionCostLabel}: {sessionTotals.tokens.toLocaleString()} tok · $
                  {sessionTotals.cost.toFixed(5)}
                </span>
              </div>
              <div className="flex items-center gap-1">
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-xs text-white/90 hover:text-white h-7 px-2"
                  onClick={handleExport}
                  icon={<Download className="w-3 h-3" />}
                >
                  {t.chat.exportChat}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-xs text-white/90 hover:text-white h-7 px-2"
                  onClick={() => {
                    clearHistory();
                    appToast.chatCleared();
                  }}
                  icon={<Trash2 className="w-3 h-3" />}
                >
                  {t.chat.clearChat}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-xs text-white/90 hover:text-white h-7 px-2"
                  onClick={() => void handleClearAllDocs()}
                  icon={<RotateCcw className="w-3 h-3" />}
                >
                  {t.chat.resetKb}
                </Button>
              </div>
            </div>
          )}

          {/* 消息滚动列表 */}
          <div
            ref={messagesScrollRef}
            onScroll={handleMessagesScroll}
            className={cn(
              "p-4 sm:p-6 space-y-4",
              chatHistory.length === 0 && !streamingAnswer
                ? "overflow-y-hidden"
                : "max-h-[min(32rem,62dvh)] overflow-y-auto",
            )}
          >
            {chatHistory.length === 0 && !streamingAnswer ? (
              <div className="flex flex-col items-center justify-center text-center py-6">
                <div className="p-3.5 rounded-2xl bg-gradient-to-br from-purple-500/10 to-white/5 border border-white/15 mb-4">
                  <MessageSquare className="w-10 h-10 text-purple-300/90" />
                </div>
                <h3 className="text-base sm:text-lg font-semibold text-white/95 mb-2">
                  {isLoaded ? t.chat.kbReady : t.chat.kbEmpty}
                </h3>
                {isLoaded && (
                  <div className="mt-4 flex flex-wrap justify-center gap-2 max-w-4xl">
                    {suggestions.map((suggestion) => (
                      <button
                        type="button"
                        key={suggestion}
                        onClick={() => handleSend(suggestion)}
                        className="px-3 py-2 rounded-2xl bg-white/[0.06] border border-purple-500/20 text-xs text-white/90 hover:bg-white/10 hover:border-purple-400/35 transition-colors"
                      >
                        {suggestion}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              chatHistory.map((entry: ChatEntry, index: number) => (
                <React.Fragment key={getChatEntryReactKey(entry, index)}>
                  <ChatMessage
                    role="user"
                    content={entry.question}
                    timestamp={entry.timestamp}
                    index={index * 2}
                  />
                  <ChatMessage
                    role="assistant"
                    content={entry.answer}
                    timestamp={entry.timestamp}
                    index={index * 2 + 1}
                    isLatest={index === chatHistory.length - 1 && !isLoading}
                    sources={entry.sources}
                    sourceDetails={entry.sourceDetails}
                    pipelineTrace={entry.pipelineTrace}
                    modelUsed={entry.modelUsed}
                    retrievalMs={entry.retrievalMs}
                    totalTokens={entry.totalTokens}
                    estimatedCostUsd={entry.estimatedCostUsd}
                    lowConfidence={entry.lowConfidence}
                    needsHumanHandoff={entry.needsHumanHandoff}
                    onContactHuman={() =>
                      setHandoffModal({
                        open: true,
                        question: entry.question,
                        aiAnswer: entry.answer,
                        reason: entry.handoffReason || "user_requested",
                      })
                    }
                  />
                </React.Fragment>
              ))
            )}

            {isLoading && (
              <TypingIndicator
                key="streaming-indicator"
                streamingText={streamingAnswer}
              />
            )}

            <div ref={messagesEndRef} />
          </div>

          {chatError && (
            <div className="px-3 sm:px-6 pb-3">
              <div className="rounded-xl bg-rose-950/40 border border-rose-500/25 px-3 py-2.5 text-rose-100/90 text-xs sm:text-sm">
                {chatError}
              </div>
            </div>
          )}

          {/* 底部输入框 + 3 个一键快捷体验按钮 */}
          <div className="w-full min-w-0 p-4 sm:p-5 border-t border-white/10 space-y-2.5">
            {isLoading && useStreaming ? (
              <div className="flex w-full justify-center">
                <Button
                  variant="destructive"
                  size="sm"
                  onClick={cancelStream}
                  icon={<StopCircle className="w-4 h-4" />}
                >
                  {t.chat.stopGenerating}
                </Button>
              </div>
            ) : (
              <ChatInput
                onSend={handleSend}
                disabled={!isLoaded}
                isLoading={isLoading}
                placeholder={
                  isLoaded
                    ? t.chat.askPlaceholder
                    : t.chat.askPlaceholderEmpty
                }
              />
            )}

            {/* 聊天框下方 3 个一键快捷体验按钮（3 秒走通流式回答、原文溯源与转人工闭环） */}
            <div className="flex items-center gap-2 flex-wrap pt-0.5">
              <span className="text-[11px] text-slate-400">
                {locale === "zh" ? "一键体验：" : "Quick try:"}
              </span>
              {[
                {
                  q:
                    locale === "zh"
                      ? "你们的 30 天退换货政策是什么？"
                      : "What is your 30-day return policy?",
                  isHandoff: false,
                },
                {
                  q:
                    locale === "zh"
                      ? "寄到美国的物流需要几天？"
                      : "How long does shipping to the US take?",
                  isHandoff: false,
                },
                {
                  q:
                    locale === "zh"
                      ? "我想转人工客服"
                      : "I want to talk to a human agent",
                  isHandoff: true,
                },
              ].map((btn) => (
                <button
                  key={btn.q}
                  type="button"
                  disabled={isLoading || isUploading}
                  onClick={() => {
                    if (btn.isHandoff) {
                      setHandoffModal({
                        open: true,
                        question: btn.q,
                        reason: "user_requested",
                      });
                      return;
                    }
                    void (async () => {
                      if (!isLoaded) {
                        await handleLoadDemoKB();
                      }
                      shouldAutoScrollRef.current = true;
                      setIsKbExpanded(false);
                      if (useStreaming) {
                        sendMessageStreaming(
                          btn.q,
                          selectedModel,
                          includeSources,
                          retrievalMode,
                        );
                      } else {
                        await sendMessage(
                          btn.q,
                          selectedModel,
                          includeSources,
                          retrievalMode,
                        );
                      }
                    })();
                  }}
                  className={cn(
                    "rounded-md border px-2.5 py-1 text-xs transition-colors disabled:opacity-50",
                    btn.isHandoff
                      ? "border-amber-500/35 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20"
                      : "border-[#2d3545] bg-[#141820] text-slate-300 hover:bg-[#1e2430] hover:text-white",
                  )}
                >
                  {btn.q}
                </button>
              ))}
            </div>
          </div>
        </GlassCard>
      </div>

      <ConfirmAlertDialog
        open={clearAllOpen}
        onOpenChange={setClearAllOpen}
        title={t.chat.clearChat}
        description={`${sessions.length} saved session(s) will be permanently deleted from IndexedDB.`}
        confirmLabel={t.chat.clearChat}
        destructive
        onConfirm={handleClearAllConfirmed}
      />
      <ConfirmAlertDialog
        open={!!sessionToDelete}
        onOpenChange={(open) => {
          if (!open) setSessionToDelete(null);
        }}
        title={t.chat.kbDeleteDoc}
        description={sessionToDelete ?? ""}
        confirmLabel={t.chat.kbDeleteDoc}
        destructive
        onConfirm={async () => {
          const key = sessionToDelete;
          if (key) await handleDeleteSession(key);
        }}
      />
      <HumanHandoffModal
        open={handoffModal.open}
        onClose={() => setHandoffModal((prev) => ({ ...prev, open: false }))}
        defaultQuestion={handoffModal.question}
        aiAnswer={handoffModal.aiAnswer}
        reason={handoffModal.reason}
        sourceChannel="web"
      />
    </div>
  );
}
