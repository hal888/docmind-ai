/**
 * 多文档知识库管理面板（KnowledgeBasePanel）
 *
 * 功能：
 * 1. 支持拖拽或点击选择多份文档（PDF / DOCX / Markdown / TXT）增量上传至当前会话。
 * 2. 展示当前知识库中所有文档的列表（文件类型徽章、页数、分块数、文件大小）。
 * 3. 支持按文档复选框精确勾选参与检索的文档范围，并支持单文档删除与一键清空。
 * 4. 完整接入中英双语 i18n，支持折叠/展开节省对话区空间。
 */

import * as React from "react";
import {
  Upload,
  FileText,
  Trash2,
  CheckSquare,
  Square,
  ChevronDown,
  ChevronUp,
  FolderOpen,
  Loader2,
  AlertCircle,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import { GlassCard } from "@/components/ui/glass-card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { SUPPORTED_EXTENSIONS, MAX_FILE_SIZE } from "@/lib/constants";
import { formatFileSize, cn } from "@/lib/utils";
import type { DocumentItem } from "@/types";
import { useI18n } from "@/i18n";

export interface KnowledgeBasePanelProps {
  documents: DocumentItem[];
  selectedDocIds: string[];
  isUploading: boolean;
  isReindexing?: boolean;
  uploadError: string | null;
  isExpanded: boolean;
  onToggleExpand: () => void;
  onUploadFiles: (files: File[]) => Promise<void>;
  onToggleDocSelection: (docId: string) => void;
  onSelectAllDocs: () => void;
  onDeleteDoc: (docId: string) => Promise<void>;
  onClearAllDocs: () => Promise<void>;
  onReindexDocs?: () => Promise<void>;
  onLoadDemoKB?: () => Promise<void>;
}

/** 根据文件扩展名返回对应的高对比度类型标签样式 */
function getFileTypeBadgeClass(fileType: string): string {
  switch (fileType.toLowerCase()) {
    case "pdf":
      return "bg-rose-500/20 text-rose-200 border-rose-400/30";
    case "docx":
      return "bg-sky-500/20 text-sky-200 border-sky-400/30";
    case "md":
      return "bg-purple-500/20 text-purple-200 border-purple-400/30";
    case "csv":
      return "bg-amber-500/20 text-amber-200 border-amber-400/30";
    default:
      return "bg-emerald-500/20 text-emerald-200 border-emerald-400/30";
  }
}

export function KnowledgeBasePanel({
  documents,
  selectedDocIds,
  isUploading,
  isReindexing = false,
  uploadError,
  isExpanded,
  onToggleExpand,
  onUploadFiles,
  onToggleDocSelection,
  onSelectAllDocs,
  onDeleteDoc,
  onClearAllDocs,
  onReindexDocs,
  onLoadDemoKB,
}: KnowledgeBasePanelProps) {
  const { t, locale } = useI18n();
  const isZh = locale === "zh";
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = React.useState(false);
  const [localError, setLocalError] = React.useState<string | null>(null);
  const [deletingId, setDeletingId] = React.useState<string | null>(null);

  const totalChunks = React.useMemo(
    () => documents.reduce((acc, d) => acc + (d.chunks_count || 0), 0),
    [documents],
  );

  /** 校验并触发上传队列 */
  const handleFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setLocalError(null);

    const validFiles: File[] = [];
    for (const file of Array.from(fileList)) {
      const lower = file.name.toLowerCase();
      const supported = SUPPORTED_EXTENSIONS.some((ext) => lower.endsWith(ext));
      if (!supported) {
        setLocalError(`Unsupported file: ${file.name} (PDF/DOCX/MD/TXT/CSV)`);
        continue;
      }
      if (file.size > MAX_FILE_SIZE) {
        setLocalError(`File too large (>50MB): ${file.name}`);
        continue;
      }
      validFiles.push(file);
    }

    if (validFiles.length > 0) {
      await onUploadFiles(validFiles);
    }
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (!isUploading) {
      void handleFiles(e.dataTransfer.files);
    }
  };

  const handleDeleteClick = async (docId: string) => {
    setDeletingId(docId);
    try {
      await onDeleteDoc(docId);
    } finally {
      setDeletingId(null);
    }
  };

  const allSelected =
    documents.length > 0 && selectedDocIds.length === documents.length;
  const displayError = localError || uploadError;

  return (
    <GlassCard variant="default" padding="sm" className="border-white/15">
      {/* 顶部标题与折叠栏 */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <button
          type="button"
          onClick={onToggleExpand}
          className="flex items-center gap-2.5 text-left group"
        >
          <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-sky-400/30 bg-sky-500/15">
            <FolderOpen className="h-4 w-4 text-sky-300" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-white">
                {t.chat.kbPanelTitle}
              </span>
              <Badge variant={documents.length > 0 ? "success" : "secondary"}>
                {documents.length} {t.chat.docsCount} · {totalChunks}{" "}
                {t.chat.kbChunks}
              </Badge>
            </div>
            {documents.length > 0 && (
              <p className="text-[11px] text-slate-300">
                {allSelected
                  ? t.chat.kbScopeAll
                  : `${t.chat.kbScopeSelected}: ${selectedDocIds.length} / ${documents.length}`}
              </p>
            )}
          </div>
          {isExpanded ? (
            <ChevronUp className="h-4 w-4 text-slate-300 group-hover:text-white" />
          ) : (
            <ChevronDown className="h-4 w-4 text-slate-300 group-hover:text-white" />
          )}
        </button>

        <div className="flex items-center gap-2 flex-wrap">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".pdf,.docx,.md,.txt,.csv"
            className="hidden"
            onChange={(e) => void handleFiles(e.target.files)}
          />
          {onLoadDemoKB && (
            <Button
              variant="ghost"
              size="sm"
              disabled={isUploading || isReindexing}
              onClick={() => void onLoadDemoKB()}
              className="text-xs border border-amber-400/30 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20"
              icon={<Sparkles className="w-3.5 h-3.5" />}
            >
              {t.chat.kbDemoFaq}
            </Button>
          )}
          <Button
            variant="default"
            size="sm"
            disabled={isUploading || isReindexing}
            onClick={() => fileInputRef.current?.click()}
            icon={
              isUploading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Upload className="w-3.5 h-3.5" />
              )
            }
          >
            {isUploading ? t.chat.kbUploading : t.chat.kbUploadBtn}
          </Button>
          {documents.length > 0 && onReindexDocs && (
            <Button
              variant="ghost"
              size="sm"
              disabled={isUploading || isReindexing}
              onClick={() => void onReindexDocs()}
              className="text-xs text-sky-300 hover:text-sky-200 hover:bg-sky-500/10"
              icon={
                <RefreshCw
                  className={cn("w-3.5 h-3.5", isReindexing && "animate-spin")}
                />
              }
            >
              {isReindexing ? t.chat.kbReindexing : t.chat.kbReindex}
            </Button>
          )}
          {documents.length > 0 && (
            <Button
              variant="ghost"
              size="sm"
              disabled={isUploading || isReindexing}
              onClick={() => void onClearAllDocs()}
              className="text-xs text-rose-300 hover:text-rose-200 hover:bg-rose-500/10"
              icon={<Trash2 className="w-3.5 h-3.5" />}
            >
              {t.chat.kbClearAll}
            </Button>
          )}
        </div>
      </div>

      {/* 展开区：拖拽上传区 + 多文档勾选清单 */}
      {isExpanded && (
        <div className="mt-3 space-y-3">
          {/* 拖拽上传区域 */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            onClick={() => !isUploading && fileInputRef.current?.click()}
            className={cn(
              "cursor-pointer rounded-xl border border-dashed px-4 py-3 text-center transition-all",
              isDragging
                ? "border-sky-400 bg-sky-500/15"
                : "border-white/20 bg-white/[0.03] hover:border-purple-400/50 hover:bg-white/[0.06]",
              isUploading && "pointer-events-none opacity-60",
            )}
          >
            <p className="text-xs text-slate-200">{t.chat.kbPanelHint}</p>
          </div>

          {displayError && (
            <div className="flex items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-950/40 px-3 py-2 text-xs text-rose-200">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{displayError}</span>
            </div>
          )}

          {/* 文档列表 */}
          {documents.length === 0 ? (
            <p className="py-1 text-center text-xs text-slate-300">
              {t.chat.kbEmpty}
            </p>
          ) : (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between px-1 text-[11px] text-slate-300">
                <span>
                  {t.chat.kbScopeSelected}: {selectedDocIds.length} /{" "}
                  {documents.length}
                </span>
                {!allSelected && (
                  <button
                    type="button"
                    onClick={onSelectAllDocs}
                    className="text-sky-300 hover:text-sky-200 underline underline-offset-2"
                  >
                    {t.chat.kbSelectAll}
                  </button>
                )}
              </div>

              <div className="max-h-44 space-y-1.5 overflow-y-auto pr-1">
                {documents.map((doc) => {
                  const isChecked = selectedDocIds.includes(doc.doc_id);
                  return (
                    <div
                      key={doc.doc_id}
                      className={cn(
                        "flex items-center justify-between gap-2 rounded-xl border px-3 py-2 transition-colors",
                        isChecked
                          ? "border-purple-400/35 bg-purple-500/10"
                          : "border-white/10 bg-white/[0.03] opacity-75 hover:opacity-100",
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => onToggleDocSelection(doc.doc_id)}
                        className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                      >
                        {isChecked ? (
                          <CheckSquare className="h-4 w-4 shrink-0 text-purple-300" />
                        ) : (
                          <Square className="h-4 w-4 shrink-0 text-slate-400" />
                        )}
                        <FileText className="h-4 w-4 shrink-0 text-slate-300" />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-medium text-white">
                            {doc.file_name}
                          </p>
                          <p className="text-[11px] text-slate-300">
                            {doc.total_pages} {t.chat.kbPages} ·{" "}
                            {doc.chunks_count} {t.chat.kbChunks}
                            {doc.file_size > 0
                              ? ` · ${formatFileSize(doc.file_size)}`
                              : ""}
                          </p>
                        </div>
                      </button>

                      <div className="flex shrink-0 items-center gap-2">
                        <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/25 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] text-emerald-300">
                          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                          {(doc.status || "indexed") === "indexed"
                            ? isZh
                              ? "已索引"
                              : "Indexed"
                            : doc.status}
                        </span>
                        <span
                          className={cn(
                            "rounded-md border px-1.5 py-0.5 text-[10px] font-semibold uppercase",
                            getFileTypeBadgeClass(doc.file_type),
                          )}
                        >
                          {doc.file_type}
                        </span>
                        <button
                          type="button"
                          disabled={deletingId === doc.doc_id}
                          onClick={() => void handleDeleteClick(doc.doc_id)}
                          className="rounded-lg p-1 text-slate-300 transition-colors hover:bg-rose-500/15 hover:text-rose-300 disabled:opacity-50"
                          title={t.chat.kbDeleteDoc}
                          aria-label={t.chat.kbDeleteDoc}
                        >
                          {deletingId === doc.doc_id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </GlassCard>
  );
}
