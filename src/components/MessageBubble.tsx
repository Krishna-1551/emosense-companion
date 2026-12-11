import { cn } from "@/lib/utils";
import { AttachmentChip, AttachmentAnalysis } from "./AttachmentChip";
import { Leaf, Volume2 } from "lucide-react";
import { ResponseFeedback } from "./ResponseFeedback";

const emotionEmoji: Record<string, string> = {
  joy: "😊", sadness: "💙", anxiety: "🫧", stress: "🌊",
  anger: "🔥", fear: "🌫️", loneliness: "🌙", neutral: "✨",
};

type Props = {
  role: "user" | "assistant";
  content: string;
  emotion?: string | null;
  risk?: string | null;
  time?: string;
  onSpeak?: (text: string) => void;
  memoryId?: string | null;
  feedback?: "up" | "down" | null;
};

const ATTACHMENT_TAG = /\n*\[\[emosense-attachments:([\s\S]+?)\]\]\s*$/;
const parseAttachments = (content: string): { text: string; attachments: AttachmentAnalysis[] } => {
  const m = content.match(ATTACHMENT_TAG);
  if (!m) return { text: content, attachments: [] };
  try {
    const parsed = JSON.parse(m[1]);
    return { text: content.replace(ATTACHMENT_TAG, "").trim(), attachments: parsed };
  } catch {
    return { text: content, attachments: [] };
  }
};

// Lightweight inline formatter: **bold**, *italic*, `code`, and line breaks.
// Safe because we only wrap already-escaped React text.
const renderInline = (text: string) => {
  const lines = text.split("\n");
  return lines.map((line, li) => {
    const parts: React.ReactNode[] = [];
    const regex = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g;
    let last = 0;
    let m: RegExpExecArray | null;
    let key = 0;
    while ((m = regex.exec(line)) !== null) {
      if (m.index > last) parts.push(line.slice(last, m.index));
      const tok = m[0];
      if (tok.startsWith("**")) parts.push(<strong key={`b${li}-${key++}`} className="font-semibold text-foreground">{tok.slice(2, -2)}</strong>);
      else if (tok.startsWith("`")) parts.push(<code key={`c${li}-${key++}`} className="px-1.5 py-0.5 rounded-md bg-secondary/90 text-[0.85em] font-mono">{tok.slice(1, -1)}</code>);
      else parts.push(<em key={`i${li}-${key++}`} className="italic">{tok.slice(1, -1)}</em>);
      last = m.index + tok.length;
    }
    if (last < line.length) parts.push(line.slice(last));

    const isBullet = /^\s*[-•]\s+/.test(line);
    if (isBullet) {
      return (
        <div key={li} className="flex gap-2.5">
          <span className="text-primary/75 select-none">•</span>
          <span className="flex-1">{parts.length ? parts : line.replace(/^\s*[-•]\s+/, "")}</span>
        </div>
      );
    }
    return <div key={li}>{parts.length ? parts : line || <span className="block h-2" />}</div>;
  });
};

export const MessageBubble = ({ role, content, emotion, risk, time, onSpeak, memoryId, feedback }: Props) => {
  const isUser = role === "user";
  const { text, attachments } = parseAttachments(content);

  const showFooter = Boolean(
    emotion ||
    (risk && risk !== "low") ||
    (!isUser && onSpeak && text) ||
    time
  );

  return (
    <div className={cn("flex w-full gap-3.5 animate-float-up", isUser ? "justify-end" : "justify-start")}>
      {!isUser && (
        <div
          className="shrink-0 w-9 h-9 rounded-full bg-gradient-to-br from-primary/25 to-accent/20 border border-primary/35 flex items-center justify-center mt-1 shadow-[0_2px_12px_hsl(var(--primary)/0.18)]"
          aria-hidden="true"
        >
          <Leaf className="w-4 h-4 text-primary" />
        </div>
      )}

      <div
        className={cn(
          "rounded-3xl transition-colors soft-shadow",
          isUser
            ? "max-w-[85%] bubble-user text-foreground border border-primary/25 rounded-br-md px-6 py-5 sm:px-7 sm:py-5"
            : "flex-1 max-w-[720px] bubble-ai text-foreground border border-white/[0.08] hover:border-primary/20 rounded-tl-md p-6 sm:p-8"
        )}
      >
        {attachments.length > 0 && (
          <div className="flex flex-wrap gap-2 mb-3.5">
            {attachments.map((a, i) => <AttachmentChip key={i} attachment={a} />)}
          </div>
        )}

        {text && (
          <div className="text-[18px] leading-[1.65] tracking-[-0.005em] text-foreground space-y-2.5 break-words">
            {renderInline(text)}
          </div>
        )}

        {showFooter && (
          <div
            className={cn(
              "flex items-center justify-between gap-4 text-[13px] text-muted-foreground",
              isUser ? "mt-3 pt-2 border-t border-white/[0.06]" : "mt-5 pt-3.5 border-t border-white/[0.06]"
            )}
          >
            <div className="flex items-center gap-3 flex-wrap">
              {emotion && (
                <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                  <span aria-hidden="true">{emotionEmoji[emotion] ?? "✨"}</span>
                  <span className="capitalize">{emotion}</span>
                </span>
              )}
              {risk && risk !== "low" && (
                <span
                  className={cn(
                    "px-2 py-0.5 rounded-full text-xs font-medium capitalize",
                    risk === "high"
                      ? "bg-destructive/15 text-destructive"
                      : "bg-warning/15 text-[hsl(var(--warning))]"
                  )}
                >
                  {risk} risk
                </span>
              )}
              {!isUser && onSpeak && text && (
                <button
                  type="button"
                  onClick={() => onSpeak(text)}
                  aria-label="Play this reply aloud"
                  title="Listen to reply"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg hover:bg-secondary text-muted-foreground hover:text-foreground transition-colors"
                >
                  <Volume2 className="w-4 h-4" />
                  <span>Listen</span>
                </button>
              )}
            </div>

            {time && <span className="ml-auto tabular-nums text-muted-foreground/85">{time}</span>}
          </div>
        )}

        {!isUser && memoryId && <ResponseFeedback memoryId={memoryId} initial={feedback ?? null} />}
      </div>
    </div>
  );
};
