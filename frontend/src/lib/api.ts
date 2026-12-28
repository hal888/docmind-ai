/**
 * API Client Module
 *
 * Centralized API client for all backend communication.
 * Handles requests, responses, error handling, and SSE streaming.
 *
 * Walkthrough:
 *   1. ``withSessionHeaders`` injects ``X-Chat-Session-Id`` (see ``chat-session.ts``).
 *   2. JSON helpers use ``fetchWithErrorHandling``; streaming uses manual ``fetch`` + ReadableStream.
 *   3. ``api`` object groups REST calls used by hooks and components.
 */

import { API_ENDPOINTS, joinApiUrl } from "./constants";
import { getChatApiSessionId, isValidChatApiSessionId } from "./chat-session";
import { getTurnstileToken } from "./turnstile";
import type {
  AskQuestionRequest,
  AskQuestionResponse,
  UploadResponse,
  StatusResponse,
  APIError,
  RuntimeSummary,
  DocumentsListResponse,
  RetrievalMode,
  SourceDetail,
  PipelineTrace,
  HandoffTicketCreate,
  HandoffTicketItem,
  AnalyticsSummary,
  WebhookStatus,
  WebhookConfig,
} from "@/types";

/**
 * Custom error class for API errors
 */
export class ApiError extends Error {
  status: number;
  detail: string;

  constructor(message: string, status: number, detail?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.detail = detail || message;
  }
}

function withSessionHeaders(init?: RequestInit): RequestInit {
  // Every stateful backend route is partitioned by this session header.
  // If we ever send a malformed value, upload/status/ask routes should fail fast.
  const sid = getChatApiSessionId();
  if (!isValidChatApiSessionId(sid)) {
    throw new ApiError(
      "Chat session id is missing or invalid. Use a modern browser with Web Crypto enabled.",
      400,
      "missing_session_id",
    );
  }
  const merged: Record<string, string> = { "X-Chat-Session-Id": sid };
  const inHeaders = init?.headers;
  if (inHeaders instanceof Headers) {
    inHeaders.forEach((v, k) => {
      if (k.toLowerCase() !== "x-chat-session-id") merged[k] = v;
    });
  } else if (inHeaders && typeof inHeaders === "object") {
    for (const [k, v] of Object.entries(inHeaders as Record<string, string>)) {
      if (k.toLowerCase() !== "x-chat-session-id" && v !== undefined) {
        merged[k] = String(v);
      }
    }
  }
  return { ...init, headers: merged };
}

/**
 * Base fetch wrapper with error handling
 */
async function fetchWithErrorHandling<T>(
  url: string,
  options?: RequestInit,
): Promise<T> {
  try {
    // Single wrapper keeps network error shape consistent for all callers/hooks.
    const response = await fetch(url, withSessionHeaders(options));

    if (!response.ok) {
      const errorData: APIError = await response.json().catch(() => ({
        detail: `HTTP error ${response.status}`,
      }));
      throw new ApiError(errorData.detail, response.status, errorData.detail);
    }

    return await response.json();
  } catch (error) {
    if (error instanceof ApiError) {
      throw error;
    }
    throw new ApiError(
      "Network error. Please check if the backend server is running.",
      0,
      "Connection failed",
    );
  }
}

// ---------------------------------------------------------------------------
// SSE streaming helpers
// ---------------------------------------------------------------------------

export interface StreamCallbacks {
  onToken: (text: string) => void;
  onDone: (meta: {
    model_used?: string;
    processing_time?: number;
    retrieval_ms?: number;
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
    estimated_cost_usd?: number;
    max_similarity?: number | null;
    low_confidence?: boolean;
    needs_human_handoff?: boolean;
    handoff_reason?: string | null;
    sources?: string[];
    source_details?: SourceDetail[];
    pipeline_trace?: PipelineTrace;
  }) => void;
  onError: (message: string) => void;
  onStatus?: (stage: string, message: string) => void;
}

/**
 * Open an SSE connection to the streaming /ask endpoint and dispatch
 * incremental events to the supplied callbacks.
 *
 * Returns an AbortController so the caller can cancel the stream.
 */
export function streamQuestion(
  request: AskQuestionRequest,
  callbacks: StreamCallbacks,
): AbortController {
  const controller = new AbortController();

  (async () => {
    try {
      const response = await fetch(
        joinApiUrl(API_ENDPOINTS.ASK_STREAM),
        withSessionHeaders({
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(request),
          signal: controller.signal,
        }),
      );

      if (!response.ok || !response.body) {
        const err = await response.json().catch(() => ({ detail: "Stream failed" }));
        callbacks.onError(err.detail ?? "Stream failed");
        return;
      }

      // Read low-level stream chunks and parse SSE lines manually so we can
      // support custom events (status/token/done/error) in one place.
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";

        let eventName = "";
        for (const line of lines) {
          if (line.startsWith("event: ")) {
            eventName = line.slice(7).trim();
          } else if (line.startsWith("data: ")) {
            const raw = line.slice(6);
            try {
              const data = JSON.parse(raw);
              switch (eventName) {
                case "token":
                  callbacks.onToken(data.content ?? "");
                  break;
                case "done":
                  callbacks.onDone(data);
                  break;
                case "error":
                  callbacks.onError(data.message ?? "Unknown error");
                  break;
                case "status":
                  callbacks.onStatus?.(data.stage, data.message);
                  break;
              }
            } catch {
              /* skip malformed JSON */
            }
          }
        }
      }
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        callbacks.onError((err as Error).message ?? "Stream failed");
      }
    }
  })();

  return controller;
}

// ---------------------------------------------------------------------------
// REST API Client
// ---------------------------------------------------------------------------
// Grouped methods keep components free of raw URL strings and duplicate header logic.

export const api = {
  async checkHealth(): Promise<StatusResponse> {
    return fetchWithErrorHandling<StatusResponse>(
      joinApiUrl(API_ENDPOINTS.HEALTH),
    );
  },

  async getStatus(): Promise<StatusResponse> {
    return fetchWithErrorHandling<StatusResponse>(
      joinApiUrl(API_ENDPOINTS.STATUS),
    );
  },

  async uploadPDF(file: File): Promise<UploadResponse> {
    const formData = new FormData();
    formData.append("file", file);

    // 若已配置 Cloudflare Turnstile，上传前自动获取无感人机校验令牌
    const turnstileToken = await getTurnstileToken("upload");
    const headers: Record<string, string> = {};
    if (turnstileToken) {
      headers["X-Turnstile-Token"] = turnstileToken;
    }

    return fetchWithErrorHandling<UploadResponse>(
      joinApiUrl(API_ENDPOINTS.UPLOAD),
      {
        method: "POST",
        headers,
        body: formData,
      },
    );
  },

  /** 获取当前会话已上传的多文档知识库清单 */
  async listDocuments(): Promise<DocumentsListResponse> {
    return fetchWithErrorHandling<DocumentsListResponse>(
      joinApiUrl(API_ENDPOINTS.DOCUMENTS),
    );
  },

  /** 删除知识库中的单份文档并触发后端重建索引 */
  async deleteDocument(
    docId: string,
  ): Promise<{ message: string; doc_id: string; remaining_documents: number }> {
    return fetchWithErrorHandling(
      joinApiUrl(`${API_ENDPOINTS.DOCUMENTS}/${encodeURIComponent(docId)}`),
      { method: "DELETE" },
    );
  },

  /** 清空当前会话知识库中的全部文档 */
  async clearDocuments(): Promise<{
    message: string;
    remaining_documents: number;
  }> {
    return fetchWithErrorHandling(joinApiUrl(API_ENDPOINTS.DOCUMENTS), {
      method: "DELETE",
    });
  },

  /** 一键重建当前会话的 FAISS + BM25 向量索引 */
  async reindexDocuments(): Promise<{
    message: string;
    reindexed_documents: number;
    reindexed_chunks: number;
    status: string;
  }> {
    return fetchWithErrorHandling(joinApiUrl(API_ENDPOINTS.REINDEX), {
      method: "POST",
    });
  },

  /** 一键加载方案 2 独立语种电商 FAQ CSV（zh / en / all） */
  async loadDemoEcommerceKB(
    lang: "zh" | "en" | "all" = "all",
  ): Promise<UploadResponse> {
    return fetchWithErrorHandling<UploadResponse>(
      joinApiUrl(`${API_ENDPOINTS.LOAD_DEMO}?lang=${lang}`),
      { method: "POST" },
    );
  },

  /** 提交转人工工单并触发后端 Slack/飞书/企微 Webhook 通知 */
  async createTicket(payload: HandoffTicketCreate): Promise<HandoffTicketItem> {
    // 若已配置 Cloudflare Turnstile，提交工单前自动获取无感人机校验令牌
    const turnstileToken = await getTurnstileToken("ticket");
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (turnstileToken) {
      headers["X-Turnstile-Token"] = turnstileToken;
    }

    return fetchWithErrorHandling<HandoffTicketItem>(
      joinApiUrl(API_ENDPOINTS.TICKETS),
      {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
      },
    );
  },

  /** 获取转人工工单列表（默认仅当前会话，scope="all" 查看全局） */
  async listTickets(
    limit = 50,
    scope: "session" | "all" = "session",
  ): Promise<HandoffTicketItem[]> {
    return fetchWithErrorHandling<HandoffTicketItem[]>(
      joinApiUrl(`${API_ENDPOINTS.TICKETS}?limit=${limit}&scope=${scope}`),
    );
  },

  /** 更新工单状态（open / resolved） */
  async updateTicketStatus(
    ticketId: number,
    status: "open" | "resolved",
  ): Promise<HandoffTicketItem> {
    return fetchWithErrorHandling<HandoffTicketItem>(
      joinApiUrl(`${API_ENDPOINTS.TICKETS}/${ticketId}`),
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      },
    );
  },

  /** 获取后台运营监控汇总（默认仅当前会话，scope="all" 查看全局） */
  async getAnalyticsSummary(
    logLimit = 30,
    scope: "session" | "all" = "session",
  ): Promise<AnalyticsSummary> {
    return fetchWithErrorHandling<AnalyticsSummary>(
      joinApiUrl(
        `${API_ENDPOINTS.ANALYTICS_SUMMARY}?log_limit=${logLimit}&scope=${scope}`,
      ),
    );
  },

  /** 获取已配置的 Webhook 渠道状态 */
  async getWebhookStatus(): Promise<WebhookStatus> {
    return fetchWithErrorHandling<WebhookStatus>(
      joinApiUrl(API_ENDPOINTS.WEBHOOK_STATUS),
    );
  },

  /** 获取页面端可编辑的 Webhook 渠道配置 */
  async getWebhookConfig(): Promise<WebhookConfig> {
    return fetchWithErrorHandling<WebhookConfig>(
      joinApiUrl(API_ENDPOINTS.WEBHOOK_CONFIG),
    );
  },

  /** 保存页面端填写的 Webhook 渠道配置（仅对当前会话生效） */
  async saveWebhookConfig(config: WebhookConfig): Promise<WebhookConfig> {
    return fetchWithErrorHandling<WebhookConfig>(
      joinApiUrl(API_ENDPOINTS.WEBHOOK_CONFIG),
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(config),
      },
    );
  },

  /** 一键清空当前会话保存的 Webhook 配置 */
  async clearWebhookConfig(): Promise<{ message: string }> {
    return fetchWithErrorHandling<{ message: string }>(
      joinApiUrl(API_ENDPOINTS.WEBHOOK_CONFIG),
      { method: "DELETE" },
    );
  },

  /** 测试通知渠道连通性（支持传入 ephemeralConfig 进行不落盘临时测试） */
  async testWebhook(
    webhookUrl?: string,
    channel:
      | "auto"
      | "slack"
      | "discord"
      | "teams"
      | "telegram"
      | "whatsapp"
      | "custom"
      | "feishu"
      | "wecom" = "auto",
    ephemeralConfig?: WebhookConfig,
  ): Promise<{
    delivered: boolean;
    detail?: string;
    channel?: string;
    results?: Array<{ channel: string; delivered: boolean; detail: string }>;
  }> {
    return fetchWithErrorHandling(joinApiUrl(API_ENDPOINTS.WEBHOOK_TEST), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        webhook_url: webhookUrl || undefined,
        channel,
        ephemeral_config: ephemeralConfig || undefined,
      }),
    });
  },

  /**
   * 同步问答接口（支持混合检索模式与指定文档 ID 范围过滤）
   */
  async askQuestion(
    question: string,
    model?: string,
    includeSources?: boolean,
    retrievalMode: RetrievalMode = "hybrid",
    docIds?: string[],
  ): Promise<AskQuestionResponse> {
    const requestBody: AskQuestionRequest = {
      question,
      retrieval_mode: retrievalMode,
    };
    if (model) requestBody.model = model;
    if (includeSources) requestBody.include_sources = true;
    if (docIds && docIds.length > 0) requestBody.doc_ids = docIds;

    return fetchWithErrorHandling<AskQuestionResponse>(
      joinApiUrl(API_ENDPOINTS.ASK),
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(requestBody),
      },
    );
  },
};

/** Public dashboard JSON — no ``X-Chat-Session-Id`` (not used by backend for this route). */
export async function fetchRuntimeSummary(
  options?: { signal?: AbortSignal },
): Promise<RuntimeSummary> {
  const response = await fetch(joinApiUrl(API_ENDPOINTS.RUNTIME_SUMMARY), {
    signal: options?.signal,
  });
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new ApiError(text || `HTTP ${response.status}`, response.status);
  }
  return response.json() as Promise<RuntimeSummary>;
}

export default api;
