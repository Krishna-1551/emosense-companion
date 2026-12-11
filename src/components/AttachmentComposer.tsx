import { ReactNode, useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Image as ImageIcon, Mic, Paperclip, Square } from "lucide-react";
import { toast } from "sonner";
import { AttachmentChip, AttachmentAnalysis } from "./AttachmentChip";
import { cn } from "@/lib/utils";

type Kind = AttachmentAnalysis["kind"];

const fileToBase64 = (file: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      resolve(result.split(",")[1] ?? "");
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });

const AUDIO_EXT = /\.(mp3|wav|m4a|ogg|webm|aac|flac)$/i;

function pickRecorderMime(): string | undefined {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") {
    return undefined;
  }
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/mp4",
    "audio/ogg;codecs=opus",
  ];
  return candidates.find((m) => MediaRecorder.isTypeSupported(m));
}

type PendingAttachment = {
  id: string;
  kind: Kind;
  filename: string;
  mime: string;
  pending: boolean;
  analysis?: AttachmentAnalysis;
};

export const AttachmentComposer = ({
  attachments,
  onChange,
  disabled,
  children,
}: {
  attachments: PendingAttachment[];
  onChange: (next: PendingAttachment[]) => void;
  disabled?: boolean;
  children?: ReactNode;
}) => {
  const imageInput = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [recording, setRecording] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunks = useRef<Blob[]>([]);
  const attachmentsRef = useRef(attachments);
  useEffect(() => { attachmentsRef.current = attachments; }, [attachments]);

  const ingest = async (kind: Kind, file: Blob, filename: string, mime: string) => {
    const id = crypto.randomUUID();
    const placeholder: PendingAttachment = { id, kind, filename, mime, pending: true };
    const updated = [...attachmentsRef.current, placeholder];
    attachmentsRef.current = updated;
    onChange(updated);

    try {
      const base64 = await fileToBase64(file);
      const cleanMime = mime.split(";")[0] || (kind === "audio" ? "audio/webm" : "application/octet-stream");
      const { data, error } = await supabase.functions.invoke("ingest-attachment", {
        body: { kind, filename, mime: cleanMime, base64 },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      const an: AttachmentAnalysis = { kind, filename, mime: cleanMime, ...(data.analysis || {}) };
      const next = attachmentsRef.current.map(a => a.id === id ? { ...a, pending: false, analysis: an } : a);
      attachmentsRef.current = next;
      onChange(next);
    } catch (e: any) {
      toast.error(e.message ?? "Could not analyze attachment");
      const next = attachmentsRef.current.filter(a => a.id !== id);
      attachmentsRef.current = next;
      onChange(next);
    }
  };

  const handleFiles = (files: FileList | null, defaultKind: Kind) => {
    if (!files || !files.length) return;
    const file = files[0];
    const MAX = 8 * 1024 * 1024;
    if (file.size > MAX) {
      toast.error("File too large (max 8MB)");
      return;
    }
    const isAudio = file.type.startsWith("audio/") || AUDIO_EXT.test(file.name);
    const kind: Kind = isAudio ? "audio" : defaultKind;
    const fallbackMime = kind === "image" ? "image/png" : kind === "audio" ? "audio/mpeg" : "application/octet-stream";
    ingest(kind, file, file.name, file.type || fallbackMime);
  };

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const chosenMime = pickRecorderMime();
      const rec = chosenMime ? new MediaRecorder(stream, { mimeType: chosenMime }) : new MediaRecorder(stream);
      const actualMime = (rec.mimeType || chosenMime || "audio/webm").split(";")[0];
      const ext = actualMime.includes("mp4") ? "m4a" : actualMime.includes("ogg") ? "ogg" : "webm";

      recordedChunks.current = [];
      rec.ondataavailable = (e) => { if (e.data.size) recordedChunks.current.push(e.data); };
      rec.onstop = async () => {
        stream.getTracks().forEach(t => t.stop());
        const blob = new Blob(recordedChunks.current, { type: actualMime });
        if (blob.size > 0) {
          await ingest("audio", blob, `voice-${Date.now()}.${ext}`, actualMime);
        }
      };
      mediaRecorderRef.current = rec;
      rec.start();
      setRecording(true);
      setTimeout(() => {
        if (rec.state === "recording") rec.stop();
        setRecording(false);
      }, 60_000);
    } catch {
      toast.error("Microphone access denied");
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current?.state === "recording") mediaRecorderRef.current.stop();
    setRecording(false);
  };

  const remove = (id: string) => onChange(attachments.filter(a => a.id !== id));

  return (
    <div className="flex flex-col gap-2.5 w-full">
      {(attachments.length > 0 || recording) && (
        <div className="flex flex-wrap items-center gap-2 px-1">
          {attachments.map(a => (
            <AttachmentChip
              key={a.id}
              attachment={a.analysis ?? { kind: a.kind, filename: a.filename }}
              pending={a.pending}
              onRemove={() => remove(a.id)}
            />
          ))}
          {recording && (
            <span className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-destructive/15 text-[#F2ACA6] text-xs font-medium">
              <span className="w-2 h-2 rounded-full bg-destructive animate-pulse" />
              Recording… tap stop when done
            </span>
          )}
        </div>
      )}

      <div className="flex items-end gap-2 rounded-[26px] bg-card border border-border/80 px-3 py-2 shadow-lg focus-within:border-primary/60 focus-within:ring-2 focus-within:ring-primary/25 transition-all">
        <div className="flex items-center gap-0.5 pb-0.5 shrink-0">
          <input
            ref={imageInput}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={e => { handleFiles(e.target.files, "image"); e.target.value = ""; }}
          />
          <input
            ref={fileInput}
            type="file"
            accept=".pdf,.docx,.txt,.md,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,audio/*,.mp3,.wav,.m4a,.ogg,.aac"
            className="hidden"
            onChange={e => { handleFiles(e.target.files, "document"); e.target.value = ""; }}
          />

          <button
            type="button"
            onClick={() => imageInput.current?.click()}
            disabled={disabled}
            title="Attach image"
            className="w-9 h-9 rounded-full hover:bg-secondary/80 text-muted-foreground hover:text-foreground flex items-center justify-center transition-colors disabled:opacity-40"
            aria-label="Upload image"
          >
            <ImageIcon className="w-[18px] h-[18px]" />
          </button>
          <button
            type="button"
            onClick={() => fileInput.current?.click()}
            disabled={disabled}
            title="Attach document or voice file (MP3, WAV, M4A, PDF, DOCX)"
            className="w-9 h-9 rounded-full hover:bg-secondary/80 text-muted-foreground hover:text-foreground flex items-center justify-center transition-colors disabled:opacity-40"
            aria-label="Upload document or audio file"
          >
            <Paperclip className="w-[18px] h-[18px]" />
          </button>
          <button
            type="button"
            onClick={recording ? stopRecording : startRecording}
            disabled={disabled}
            title={recording ? "Stop recording" : "Record Hindi or English voice note"}
            className={cn(
              "w-9 h-9 rounded-full flex items-center justify-center transition-colors disabled:opacity-40",
              recording
                ? "bg-destructive/20 text-[#F2ACA6] animate-pulse"
                : "hover:bg-secondary/80 text-muted-foreground hover:text-foreground"
            )}
            aria-label={recording ? "Stop recording" : "Record voice"}
          >
            {recording ? <Square className="w-4 h-4" /> : <Mic className="w-[18px] h-[18px]" />}
          </button>
        </div>

        {children}
      </div>
    </div>
  );
};

export type { PendingAttachment };
