/**
 * TypeScript Type Definitions
 *
 * Central location for all shared types and interfaces used throughout the application.
 * This ensures type safety and provides clear contracts for data structures.
 */

// ============================================================================
// Chat & Message Types
// ============================================================================

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  timestamp: Date;
}

export type RetrievalMode = "hybrid" | "vector" | "bm25";

export interface SourceDetail {
  doc_id: string;
  file_name: string;
  page: string;
  snippet: string;
  full_content?: string;
  rrf_score?: number | null;
  vector_score?: number | null;
  bm25_score?: number | null;
  retrieval_source: string;
}

export interface PipelineTraceStep {
  agent: string;
  success: boolean;
  duration_ms: number;
  summary: string;
}

export interface PipelineTrace {
  retrieval_mode: string;
  model_used?: string | null;
  total_ms: number;
  retrieval_ms?: number;
  retrieved_chunks: number;
  filtered_chunks: number;
  optimized_chunks: number;
  validation_passed: boolean;
  is_uncertain: boolean;
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
  estimated_cost_usd?: number;
  max_similarity?: number | null;
  low_confidence?: boolean;
  needs_human_handoff?: boolean;
  handoff_reason?: string | null;
  steps: PipelineTraceStep[];
}

export interface DocumentItem {
  doc_id: string;
  file_name: string;
  file_type: string;
  file_size: number;
  total_pages: number;
  chunks_count: number;
  status?: string;
  uploaded_at: string;
}

export interface DocumentsListResponse {
  documents: DocumentItem[];
  total_documents: number;
  total_chunks: number;
}

export interface ChatEntry {
  /** Stable id for React keys and session export; optional on legacy IndexedDB rows */
  id?: string;
  question: string;
  answer: string;
  timestamp?: Date;
  sources?: string[];
  sourceDetails?: SourceDetail[];
  pipelineTrace?: PipelineTrace;
  modelUsed?: string;
  retrievalMs?: number;
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  estimatedCostUsd?: number;
  maxSimilarity?: number | null;
  lowConfidence?: boolean;
  needsHumanHandoff?: boolean;
  handoffReason?: string | null;
}

export interface ChatState {
  messages: ChatMessage[];
  isLoading: boolean;
  error: string | null;
}

// ============================================================================
// PDF & Document Types
// ============================================================================

export interface PDFDocument {
  id: string;
  fileName: string;
  fileSize: number;
  uploadedAt: Date;
  chunksCreated?: number;
}

export interface PDFUploadState {
  isUploading: boolean;
  isLoaded: boolean;
  document: PDFDocument | null;
  error: string | null;
}

// ============================================================================
// API Types
// ============================================================================

export interface AskQuestionRequest {
  question: string;
  model?: string;
  include_sources?: boolean;
  retrieval_mode?: RetrievalMode;
  doc_ids?: string[];
}

export interface AskQuestionResponse {
  answer: string;
  sources?: string[];
  source_details?: SourceDetail[];
  pipeline_trace?: PipelineTrace;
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
}

export interface HandoffTicketCreate {
  customer_email: string;
  customer_name?: string;
  question: string;
  ai_answer?: string;
  reason?: string;
  source_channel?: string;
}

export interface HandoffTicketItem {
  id: number;
  ticket_code: string;
  session_id: string;
  customer_email: string;
  customer_name?: string | null;
  question: string;
  ai_answer?: string | null;
  reason: string;
  source_channel: string;
  status: "open" | "resolved";
  webhook_delivered: boolean;
  webhook_channels: string[];
  created_at: string;
}

export interface ChatLogItem {
  id: number;
  session_id: string;
  question: string;
  answer_preview: string;
  model_used?: string | null;
  retrieval_mode: string;
  retrieval_ms: number;
  total_ms: number;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  estimated_cost_usd: number;
  max_similarity?: number | null;
  resolved_by_ai: boolean;
  handoff_reason?: string | null;
  created_at: string;
}

export interface AnalyticsSummary {
  total_conversations: number;
  ai_resolved_count: number;
  handoff_triggered_count: number;
  ai_resolution_rate: number;
  total_tickets: number;
  open_tickets: number;
  total_tokens: number;
  total_cost_usd: number;
  avg_retrieval_ms: number;
  recent_logs: ChatLogItem[];
}

export interface WebhookStatus {
  slack_configured: boolean;
  discord_configured: boolean;
  teams_configured: boolean;
  telegram_configured: boolean;
  whatsapp_configured: boolean;
  custom_configured: boolean;
  feishu_configured: boolean;
  wecom_configured: boolean;
  active_channels: string[];
}

export interface WebhookConfig {
  slack_webhook_url: string;
  discord_webhook_url: string;
  teams_webhook_url: string;
  custom_webhook_url: string;
  telegram_bot_token: string;
  telegram_chat_id: string;
  whatsapp_phone_number_id: string;
  whatsapp_access_token: string;
  whatsapp_to_number: string;
  feishu_webhook_url: string;
  feishu_webhook_secret: string;
  wecom_webhook_url: string;
}

export interface UploadResponse {
  message: string;
  chunks_created: number;
  file_name?: string;
  doc_id?: string;
  doc_ids?: string[];
  file_type?: string;
  total_pages?: number;
  total_documents?: number;
}

export interface StatusResponse {
  status: string;
  message: string;
  pdf_loaded?: boolean;
  documents_count?: number;
}

export interface RuntimeProviderRow {
  id: string;
  display_name: string;
  llm_ready: boolean;
  embedding_ready: boolean;
  status: string;
}

export interface RuntimeSummary {
  status: string;
  providers: number;
  working: number;
  app_version: string;
  default_model: string;
  providers_detail: RuntimeProviderRow[];
  pipeline_agents?: number;
  embedding_chain_steps?: number;
  llm_providers_ready?: number;
  rate_limit_upload_per_minute?: number;
  rate_limit_ask_per_minute?: number;
  max_vector_sessions?: number;
  faiss_session_max_age_days?: number;
  total_pdf_uploads?: number;
  total_chat_completions?: number;
}

export interface APIError {
  detail: string;
  status_code?: number;
}

// ============================================================================
// AI Model Types
// ============================================================================

export type AIProvider =
  | "openrouter"
  | "deepseek"
  | "claude"
  | "groq"
  | "gemini"
  | "openai"
  | "huggingface";

export interface AIModel {
  id: string;
  name: string;
  provider: AIProvider;
  description?: string;
  maxTokens?: number;
  isDefault?: boolean;
}

/**
 * Static model catalogue used as a client-side fallback before the backend
 * /models endpoint responds.  The ModelSelector also fetches live models.
 */
/** Aligned with `backend/app/config.py` `AI_PROVIDERS` model IDs (free-tier first, 2026-08-08). */
export const AI_MODELS: AIModel[] = [
  {
    id: "openrouter/free",
    name: "OpenRouter Free Router",
    provider: "openrouter",
    description: "Auto-picks an available :free model",
  },
  {
    id: "openai/gpt-oss-20b:free",
    name: "GPT-OSS 20B (free)",
    provider: "openrouter",
    description: "Free OpenRouter model for RAG chat",
  },
  {
    id: "google/gemma-4-26b-a4b-it:free",
    name: "Gemma 4 26B (free)",
    provider: "openrouter",
    description: "Google Gemma 4 via OpenRouter free tier",
  },
  {
    id: "nvidia/nemotron-3-nano-30b-a3b:free",
    name: "Nemotron 3 Nano 30B (free)",
    provider: "openrouter",
    description: "Efficient NVIDIA free model",
  },
  {
    id: "nvidia/nemotron-3-super-120b-a12b:free",
    name: "Nemotron 3 Super 120B (free)",
    provider: "openrouter",
    description: "Larger NVIDIA free model",
  },
  {
    id: "deepseek-chat",
    name: "DeepSeek Chat (V3)",
    provider: "deepseek",
    description: "Default high-value DeepSeek V3 via api.deepseek.com",
    isDefault: true,
  },
  {
    id: "deepseek-reasoner",
    name: "DeepSeek Reasoner (R1)",
    provider: "deepseek",
    description: "DeepSeek R1 reasoning model",
  },
  {
    id: "claude-3-7-sonnet-20250219",
    name: "Claude 3.7 Sonnet",
    provider: "claude",
    description: "Anthropic Claude 3.7 Sonnet",
  },
  {
    id: "openai/gpt-oss-120b",
    name: "GPT-OSS 120B (Groq)",
    provider: "groq",
    description: "Fast Groq LPU — primary Groq fallback",
  },
  {
    id: "openai/gpt-oss-20b",
    name: "GPT-OSS 20B (Groq)",
    provider: "groq",
    description: "Faster Groq gpt-oss for simple Q&A",
  },
  {
    id: "qwen/qwen3.6-27b",
    name: "Qwen 3.6 27B (Groq)",
    provider: "groq",
    description: "Groq Qwen replacement for deprecated Llama IDs",
  },
  {
    id: "gpt-4o-mini",
    name: "GPT-4o Mini (direct)",
    provider: "openai",
    description: "Direct OpenAI API (paid optional)",
  },
  {
    id: "gpt-4o",
    name: "GPT-4o (direct)",
    provider: "openai",
    description: "Direct OpenAI API (paid optional)",
  },
  {
    id: "gpt-4-turbo",
    name: "GPT-4 Turbo (direct)",
    provider: "openai",
    description: "Direct OpenAI API (paid optional)",
  },
  {
    id: "gemini-2.5-flash",
    name: "Gemini 2.5 Flash",
    provider: "gemini",
    description: "Free-tier Flash — best price-performance",
  },
  {
    id: "gemini-2.5-flash-lite",
    name: "Gemini 2.5 Flash-Lite",
    provider: "gemini",
    description: "Free-tier Flash-Lite — fastest Gemini",
  },
  {
    id: "gemini-flash-latest",
    name: "Gemini Flash (latest)",
    provider: "gemini",
    description: "Rolling latest Flash",
  },
  {
    id: "gemini-2.0-flash",
    name: "Gemini 2.0 Flash",
    provider: "gemini",
    description: "Stable 2.0 generation",
  },
  {
    id: "mistralai/Mistral-7B-Instruct-v0.3",
    name: "Mistral 7B (HF)",
    provider: "huggingface",
    description: "Open-weight Mistral via HuggingFace",
  },
  {
    id: "HuggingFaceH4/zephyr-7b-beta",
    name: "Zephyr 7B (HF)",
    provider: "huggingface",
    description: "HuggingFace fine-tuned assistant",
  },
  {
    id: "meta-llama/Meta-Llama-3-8B-Instruct",
    name: "Llama 3 8B Instruct (HF)",
    provider: "huggingface",
    description: "Meta Llama 3 via HuggingFace router",
  },
];

// ============================================================================
// UI Component Types
// ============================================================================

export type ButtonVariant =
  | "default"
  | "destructive"
  | "outline"
  | "secondary"
  | "ghost"
  | "link";

export type ButtonSize = "default" | "sm" | "lg" | "icon";

export type BadgeVariant =
  | "default"
  | "secondary"
  | "destructive"
  | "outline"
  | "success"
  | "warning";

export type AnimationDirection = "up" | "down" | "left" | "right" | "none";

export interface ScrollRevealProps {
  children: React.ReactNode;
  direction?: AnimationDirection;
  delay?: number;
  duration?: number;
  className?: string;
}

// ============================================================================
// Feature & Section Types
// ============================================================================

export interface Feature {
  icon: React.ReactNode;
  title: string;
  description: string;
}

export interface HowItWorksStep {
  step: number;
  title: string;
  description: string;
  icon: React.ReactNode;
}

export interface TechStackItem {
  name: string;
  icon: React.ReactNode;
  category: "frontend" | "backend" | "ai" | "database";
  description?: string;
}
