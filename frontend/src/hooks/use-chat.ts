/**
 * useChat Hook（多文档混合检索 + 可视化溯源 + 7-Agent 调试追踪）
 *
 * 职责：
 * - 统一管理对话历史、加载态、流式缓存与中断控制（AbortController + streamGenerationRef）。
 * - 透传 `retrievalMode`（hybrid / vector / bm25）与 `docIds` 文档过滤参数。
 * - 将后端返回的 `source_details` 与 `pipeline_trace` 持久化至 ChatEntry。
 */

import * as React from "react";
import { api, ApiError, streamQuestion } from "@/lib/api";
import { createChatEntry } from "@/lib/chat-history";
import type { ChatEntry, RetrievalMode } from "@/types";

interface ChatState {
  chatHistory: ChatEntry[];
  isLoading: boolean;
  error: string | null;
  /** 流式接收中的实时文本缓冲 */
  streamingAnswer: string | null;
}

interface UseChatReturn extends ChatState {
  sendMessage: (
    message: string,
    model?: string,
    includeSources?: boolean,
    retrievalMode?: RetrievalMode,
    docIds?: string[],
  ) => Promise<void>;
  sendMessageStreaming: (
    message: string,
    model?: string,
    includeSources?: boolean,
    retrievalMode?: RetrievalMode,
    docIds?: string[],
  ) => void;
  clearHistory: () => void;
  cancelStream: () => void;
  setChatHistory: (entries: ChatEntry[]) => void;
}

const initialState: ChatState = {
  chatHistory: [],
  isLoading: false,
  error: null,
  streamingAnswer: null,
};

export function useChat(): UseChatReturn {
  const [state, setState] = React.useState<ChatState>(initialState);
  const abortRef = React.useRef<AbortController | null>(null);
  /** 防止旧流取消后残留回调覆盖最新对话 */
  const streamGenerationRef = React.useRef(0);

  /** 标准 JSON 问答请求 */
  const sendMessage = React.useCallback(
    async (
      message: string,
      model?: string,
      includeSources?: boolean,
      retrievalMode: RetrievalMode = "hybrid",
      docIds?: string[],
    ) => {
      setState((prev) => ({ ...prev, isLoading: true, error: null }));

      try {
        const response = await api.askQuestion(
          message,
          model,
          includeSources,
          retrievalMode,
          docIds,
        );

        const newEntry = createChatEntry({
          question: message,
          answer: response.answer,
          sources: response.sources,
          sourceDetails: response.source_details,
          pipelineTrace: response.pipeline_trace,
          modelUsed: response.model_used,
          retrievalMs: response.retrieval_ms,
          promptTokens: response.prompt_tokens,
          completionTokens: response.completion_tokens,
          totalTokens: response.total_tokens,
          estimatedCostUsd: response.estimated_cost_usd,
          maxSimilarity: response.max_similarity,
          lowConfidence: response.low_confidence,
          needsHumanHandoff: response.needs_human_handoff,
          handoffReason: response.handoff_reason,
        });

        setState((prev) => ({
          ...prev,
          chatHistory: [...prev.chatHistory, newEntry],
          isLoading: false,
          error: null,
        }));
      } catch (error) {
        const errorMessage =
          error instanceof ApiError
            ? error.detail
            : "Failed to get response. Please try again.";

        setState((prev) => ({ ...prev, isLoading: false, error: errorMessage }));
      }
    },
    [],
  );

  /** SSE 流式问答请求 */
  const sendMessageStreaming = React.useCallback(
    (
      message: string,
      model?: string,
      includeSources?: boolean,
      retrievalMode: RetrievalMode = "hybrid",
      docIds?: string[],
    ) => {
      abortRef.current?.abort();
      const streamId = ++streamGenerationRef.current;

      setState((prev) => ({
        ...prev,
        isLoading: true,
        error: null,
        streamingAnswer: "",
      }));

      const questionRef = message;
      let accumulated = "";

      const controller = streamQuestion(
        {
          question: message,
          model,
          include_sources: includeSources,
          retrieval_mode: retrievalMode,
          doc_ids: docIds && docIds.length > 0 ? docIds : undefined,
        },
        {
          onToken(text) {
            if (streamId !== streamGenerationRef.current) return;
            accumulated += text;
            setState((prev) => ({ ...prev, streamingAnswer: accumulated }));
          },
          onDone(meta) {
            if (streamId !== streamGenerationRef.current) return;
            const entry = createChatEntry({
              question: questionRef,
              answer: accumulated,
              sources: meta.sources,
              sourceDetails: meta.source_details,
              pipelineTrace: meta.pipeline_trace,
              modelUsed: meta.model_used,
              retrievalMs: meta.retrieval_ms,
              promptTokens: meta.prompt_tokens,
              completionTokens: meta.completion_tokens,
              totalTokens: meta.total_tokens,
              estimatedCostUsd: meta.estimated_cost_usd,
              maxSimilarity: meta.max_similarity,
              lowConfidence: meta.low_confidence,
              needsHumanHandoff: meta.needs_human_handoff,
              handoffReason: meta.handoff_reason,
            });
            setState((prev) => ({
              ...prev,
              chatHistory: [...prev.chatHistory, entry],
              isLoading: false,
              streamingAnswer: null,
            }));
          },
          onError(msg) {
            if (streamId !== streamGenerationRef.current) return;
            setState((prev) => ({
              ...prev,
              isLoading: false,
              error: msg,
              streamingAnswer: null,
            }));
          },
        },
      );

      abortRef.current = controller;
    },
    [],
  );

  const cancelStream = React.useCallback(() => {
    abortRef.current?.abort();
    streamGenerationRef.current += 1;
    setState((prev) => ({
      ...prev,
      isLoading: false,
      streamingAnswer: null,
    }));
  }, []);

  const clearHistory = React.useCallback(() => {
    abortRef.current?.abort();
    streamGenerationRef.current += 1;
    setState(initialState);
  }, []);

  const setChatHistory = React.useCallback((entries: ChatEntry[]) => {
    setState((prev) => ({ ...prev, chatHistory: entries }));
  }, []);

  return {
    ...state,
    sendMessage,
    sendMessageStreaming,
    clearHistory,
    cancelStream,
    setChatHistory,
  };
}
