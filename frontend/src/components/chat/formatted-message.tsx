/**
 * 轻量安全 Markdown 渲染组件（FormattedMessage）
 *
 * 复用范围：主对话页（ChatMessage）与嵌入式悬浮挂件（WidgetPage）。
 * 设计目标：
 * - 零第三方重依赖，纯 React 节点渲染（不使用 dangerouslySetInnerHTML，无 XSS 风险）。
 * - 优雅呈现 AI 回答中的 **加粗重点**、`行内代码`、有序/无序列表与小标题，
 *   彻底消除气泡中裸露的 `**` 等原始 Markdown 符号。
 */

import * as React from "react";
import { cn } from "@/lib/utils";

/** 解析单行内的 **bold** 与 `inline code` 片段 */
function renderInline(text: string): React.ReactNode[] {
  const tokens = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return tokens.map((token, i) => {
    if (token.startsWith("**") && token.endsWith("**") && token.length > 4) {
      return (
        <strong key={i} className="font-semibold text-white">
          {token.slice(2, -2)}
        </strong>
      );
    }
    if (token.startsWith("`") && token.endsWith("`") && token.length > 2) {
      return (
        <code
          key={i}
          className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[0.88em] text-sky-200"
        >
          {token.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={i}>{token}</React.Fragment>;
  });
}

export interface FormattedMessageProps {
  content: string;
  className?: string;
}

export function FormattedMessage({ content, className }: FormattedMessageProps) {
  const lines = React.useMemo(() => (content || "").split(/\r?\n/), [content]);

  const blocks: React.ReactNode[] = [];
  let listItems: { ordered: boolean; text: string }[] = [];

  const flushList = (keyPrefix: string) => {
    if (listItems.length === 0) return;
    const isOrdered = listItems[0].ordered;
    const Tag = isOrdered ? "ol" : "ul";
    blocks.push(
      <Tag
        key={`${keyPrefix}-list`}
        className={cn(
          "my-1.5 space-y-1 pl-5",
          isOrdered ? "list-decimal" : "list-disc",
        )}
      >
        {listItems.map((item, idx) => (
          <li key={idx} className="leading-relaxed">
            {renderInline(item.text)}
          </li>
        ))}
      </Tag>,
    );
    listItems = [];
  };

  lines.forEach((rawLine, idx) => {
    const trimmed = rawLine.trim();

    if (!trimmed) {
      flushList(`empty-${idx}`);
      return;
    }

    // 无序列表（- / * / •）
    const ulMatch = trimmed.match(/^[-*•]\s+(.*)$/);
    if (ulMatch) {
      if (listItems.length > 0 && listItems[0].ordered) flushList(`ol-${idx}`);
      listItems.push({ ordered: false, text: ulMatch[1] });
      return;
    }

    // 有序列表（1. / 2.）
    const olMatch = trimmed.match(/^\d+\.\s+(.*)$/);
    if (olMatch) {
      if (listItems.length > 0 && !listItems[0].ordered) flushList(`ul-${idx}`);
      listItems.push({ ordered: true, text: olMatch[1] });
      return;
    }

    flushList(`line-${idx}`);

    // 三级/二级小标题
    const headingMatch = trimmed.match(/^#{1,4}\s+(.*)$/);
    if (headingMatch) {
      blocks.push(
        <p key={`h-${idx}`} className="mt-2 mb-1 font-semibold text-white">
          {renderInline(headingMatch[1])}
        </p>,
      );
      return;
    }

    blocks.push(
      <p key={`p-${idx}`} className="leading-relaxed">
        {renderInline(trimmed)}
      </p>,
    );
  });

  flushList("end");

  return <div className={cn("space-y-1.5 break-words", className)}>{blocks}</div>;
}
