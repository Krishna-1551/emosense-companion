import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";

const STORAGE_KEY = "emosense_voice_enabled";
const VOICE_STORAGE_KEY = "emosense_voice_persona";

export type VoicePersona = "shimmer" | "nova" | "ballad";

export const VOICE_PERSONAS: { id: VoicePersona; label: string }[] = [
  { id: "shimmer", label: "Shimmer · Soft & Soothing" },
  { id: "nova", label: "Nova · Warm & Clear" },
  { id: "ballad", label: "Ballad · Gentle & Expressive" },
];

export type SpeakOptions = {
  slow?: boolean;
  emotion?: string | null;
  language?: string | null;
  voice?: VoicePersona;
  signal?: AbortSignal;
};

// One shared <audio> element: created on first use, reused for every utterance.
// Reusing a single element keeps mobile browsers happy with autoplay policies.
let el: HTMLAudioElement | null = null;
const getEl = () => {
  if (!el) {
    el = new Audio();
    el.preload = "auto";
  }
  return el;
};

// In-memory LRU cache (last 15 replies) so re-listening is instant with zero lag.
const audioCache = new Map<string, Blob>();
function cacheSet(key: string, blob: Blob) {
  if (audioCache.has(key)) audioCache.delete(key);
  audioCache.set(key, blob);
  if (audioCache.size > 15) {
    const oldest = audioCache.keys().next().value;
    if (oldest !== undefined) audioCache.delete(oldest);
  }
}

/**
 * Splits only unusually long replies (>850 chars) cleanly on English and Hindi (।)
 * sentence boundaries. Normal 2-5 sentence replies stay in a single smooth clip
 * so there are zero mid-reply pauses or voice pitch jumps.
 */
function segment(text: string, maxChars = 850): string[] {
  const clean = text.trim();
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];

  const sentences = clean.match(/[^.!?।\n]+[.!?।]*\s*/g) ?? [clean];
  const out: string[] = [];
  let current = "";
  for (const s of sentences) {
    if (current && (current + s).length > maxChars) {
      out.push(current.trim());
      current = "";
    }
    current += s;
  }
  if (current.trim()) out.push(current.trim());
  return out.filter(Boolean);
}

/** Requests one audio segment as a blob, returning from cache if available. */
async function fetchSegment(
  text: string,
  opts: { slow: boolean; emotion?: string | null; language?: string | null; voice: VoicePersona; signal?: AbortSignal },
): Promise<Blob> {
  const cacheKey = `${opts.voice}:${opts.slow ? "1" : "0"}:${opts.emotion ?? ""}:${opts.language ?? ""}:${text}`;
  const cached = audioCache.get(cacheKey);
  if (cached) return cached;

  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData.session?.access_token;
  if (!token) throw new Error("Please sign in to use voice replies.");

  const url = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/speak`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string,
    },
    body: JSON.stringify({
      text,
      slow: opts.slow,
      emotion: opts.emotion ?? undefined,
      language: opts.language ?? undefined,
      voice: opts.voice,
    }),
    signal: opts.signal,
  });

  if (!res.ok) {
    let message = `Voice failed (${res.status})`;
    try {
      const body = await res.json();
      if (body?.error) message = body.error;
    } catch { /* keep default */ }
    throw new Error(message);
  }

  const blob = await res.blob();
  if (!blob.size) throw new Error("Voice returned no audio.");
  cacheSet(cacheKey, blob);
  return blob;
}

function playBlob(blob: Blob, signal?: AbortSignal): Promise<void> {
  const objectUrl = URL.createObjectURL(blob);
  const audio = getEl();
  audio.pause();
  audio.src = objectUrl;
  audio.currentTime = 0;
  audio.playbackRate = 1.0;

  return new Promise<void>((resolve, reject) => {
    const done = () => { detach(); URL.revokeObjectURL(objectUrl); resolve(); };
    const fail = () => { detach(); URL.revokeObjectURL(objectUrl); reject(new Error("Audio playback was blocked by the browser.")); };
    const onAbort = () => { audio.pause(); done(); };
    const detach = () => {
      audio.removeEventListener("ended", done);
      audio.removeEventListener("error", fail);
      signal?.removeEventListener("abort", onAbort);
    };
    audio.addEventListener("ended", done);
    audio.addEventListener("error", fail);
    signal?.addEventListener("abort", onAbort, { once: true });

    audio.play().catch(err => {
      detach();
      URL.revokeObjectURL(objectUrl);
      reject(err instanceof Error ? err : new Error("Audio playback failed."));
    });
  });
}

/**
 * Speaks a reply smoothly: normal replies play as a single unbroken audio clip
 * with natural human inflection in Hindi and English.
 */
export async function speakText(text: string, opts: SpeakOptions = {}): Promise<void> {
  const slow = opts.slow ?? false;
  const voice: VoicePersona = opts.voice ?? "shimmer";
  const parts = segment(text);
  if (!parts.length) return;

  const prefetch = (t: string) => {
    const p = fetchSegment(t, { slow, emotion: opts.emotion, language: opts.language, voice, signal: opts.signal });
    p.catch(() => {});
    return p;
  };

  let next: Promise<Blob> | null = prefetch(parts[0]);

  for (let i = 0; i < parts.length; i++) {
    const current = next!;
    next = i + 1 < parts.length ? prefetch(parts[i + 1]) : null;
    const blob = await current;
    if (opts.signal?.aborted) return;
    await playBlob(blob, opts.signal);
    if (opts.signal?.aborted) return;
  }
}

export function useSpeech() {
  const [enabled, setEnabled] = useState(() => {
    try { return localStorage.getItem(STORAGE_KEY) === "1"; } catch { return false; }
  });
  const [persona, setPersonaState] = useState<VoicePersona>(() => {
    try {
      const saved = localStorage.getItem(VOICE_STORAGE_KEY) as VoicePersona | null;
      return saved && VOICE_PERSONAS.some(v => v.id === saved) ? saved : "shimmer";
    } catch { return "shimmer"; }
  });
  const [speaking, setSpeaking] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const stop = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    try { el?.pause(); } catch { /* noop */ }
    setSpeaking(false);
  }, []);

  const setPersona = useCallback((next: VoicePersona) => {
    setPersonaState(next);
    try { localStorage.setItem(VOICE_STORAGE_KEY, next); } catch { /* noop */ }
    stop();
  }, [stop]);

  const speak = useCallback(async (text: string, options?: { slow?: boolean; emotion?: string | null; language?: string | null }) => {
    if (!text?.trim()) return;
    abortRef.current?.abort();
    try { el?.pause(); } catch { /* noop */ }
    const controller = new AbortController();
    abortRef.current = controller;
    setSpeaking(true);
    try {
      await speakText(text, {
        slow: options?.slow,
        emotion: options?.emotion,
        language: options?.language,
        voice: persona,
        signal: controller.signal,
      });
    } catch (e) {
      if (!controller.signal.aborted) throw e;
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setSpeaking(false);
    }
  }, [persona]);

  const toggle = useCallback(() => {
    setEnabled(prev => {
      const next = !prev;
      try { localStorage.setItem(STORAGE_KEY, next ? "1" : "0"); } catch { /* noop */ }
      if (!next) stop();
      return next;
    });
  }, [stop]);

  useEffect(() => () => { abortRef.current?.abort(); }, []);

  return { enabled, toggle, speaking, speak, stop, persona, setPersona };
}
