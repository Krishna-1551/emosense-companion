import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { createClient } from 'npm:@supabase/supabase-js@2';

type SpeechLang = "hindi-devanagari" | "hinglish" | "english";

const ALLOWED_VOICES = new Set(["shimmer", "nova", "ballad", "alloy", "sage"]);

function detectSpeechLang(text: string, hint?: string): SpeechLang {
  if (/[\u0900-\u097F]/.test(text)) return "hindi-devanagari";
  if (hint === "hindi-devanagari" || hint === "hindi-roman" || hint === "hinglish") return "hinglish";
  const romanHindi = /\b(hai|hain|nahi|nahin|kya|kyun|kyu|mujhe|mera|meri|aap|aapko|kaise|theek|thik|accha|achha|bahut|bohot|kaafi|thoda|yaar|hoon|haan|samajh|chahiye|baat|kuch|abhi|raha|rahi|rahe|dil|mann|dost)\b/i;
  return romanHindi.test(text) ? "hinglish" : "english";
}

function buildVoiceInstructions(lang: SpeechLang, emotion?: string, slow?: boolean): string {
  const base = [
    "Speak like a warm, caring, emotionally present human friend having an intimate, real conversation — never robotic, never flat, never like reading from a script or GPS.",
    "Use natural human pitch melody, soft conversational inflection, and gentle emphasis on meaningful words so every sentence feels alive and genuine.",
    "Keep vocal tone smooth, warm, and clear (avoid robotic monotone, harsh staccato, or exaggerated theatrical drama).",
  ];

  if (lang === "hindi-devanagari") {
    base.push("Language: natural conversational Hindi. Speak with authentic, warm Indian Hindi intonation, smooth vowel flow, and gentle everyday cadence.");
  } else if (lang === "hinglish") {
    base.push("Language: natural Indian Hinglish. Pronounce Hindi words smoothly in authentic everyday Indian Hindi phonetics blended seamlessly with warm Indian English.");
  } else {
    base.push("Language: warm conversational English. Use natural phrasing, soft rises on questions, and relaxed human rhythm.");
  }

  const emo = (emotion ?? "").toLowerCase();
  if (slow || ["sadness", "loneliness", "fear", "grief"].includes(emo)) {
    base.push("Mood: deeply tender, gentle, and reassuring — a quiet, comforting warmth that makes the listener feel safe.");
  } else if (["anxiety", "stress"].includes(emo)) {
    base.push("Mood: calm, grounding, and unhurried — soothing warmth that helps tension soften.");
  } else if (emo === "anger") {
    base.push("Mood: steady, respectful, and empathetically grounded — calm validation without sounding cold.");
  } else if (emo === "joy") {
    base.push("Mood: lightly smiling, warm, and genuinely encouraging without sounding overly perky.");
  }

  return base.join(" ");
}

// Strip markdown/emoji cleanly without creating punctuation collisions like "?," or ".,"
const cleanForSpeech = (raw: string): string =>
  raw
    .replace(/\n*\[\[emosense-attachments:[\s\S]*?\]\]\s*$/g, "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/^\s*[-•]\s+/gm, "")
    .replace(/https?:\/\/\S+/g, "a link")
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{2B00}-\u{2BFF}]/gu, "")
    .replace(/…+/g, ", ")
    .replace(/\s*[—–]\s*/g, ", ")
    .replace(/([.!?।,:;])\s*\n+/g, "$1 ")
    .replace(/\n+/g, ". ")
    .replace(/[ \t]+/g, " ")
    .trim();

const chunkText = (text: string, maxChars = 850): string[] => {
  if (text.length <= maxChars) return [text];
  const sentences = text.match(/[^.!?।\n]+[.!?।]*\s*/g) ?? [text];
  const chunks: string[] = [];
  let current = "";
  const flush = () => { if (current.trim()) chunks.push(current.trim()); current = ""; };
  for (const s of sentences) {
    if (s.length > maxChars) {
      flush();
      const words = s.match(/\S+/g) ?? [];
      let buf = "";
      for (const w of words) {
        if (buf && (buf.length + 1 + w.length) > maxChars) {
          chunks.push(buf);
          buf = w;
        } else {
          buf = buf ? `${buf} ${w}` : w;
        }
      }
      if (buf) chunks.push(buf);
      continue;
    }
    if (current && (current.length + s.length) > maxChars) flush();
    current += s;
  }
  flush();
  return chunks;
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

  try {
    const authHeader = req.headers.get("Authorization") ?? "";
    if (!authHeader.startsWith("Bearer ")) return json({ error: "Unauthorized" }, 401);
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } },
    );
    const { data: userData, error: userErr } = await supabase.auth.getUser();
    if (userErr || !userData?.user) return json({ error: "Unauthorized" }, 401);

    let body: { text?: unknown; slow?: unknown; emotion?: unknown; language?: unknown; voice?: unknown };
    try { body = await req.json(); } catch { return json({ error: "Invalid JSON body" }, 400); }
    if (typeof body.text !== "string" || !body.text.trim()) {
      return json({ error: "text is required" }, 400);
    }
    const cleaned = cleanForSpeech(body.text.slice(0, 6000));
    if (!cleaned) return json({ error: "nothing to speak" }, 400);

    const slow = body.slow === true;
    const emotion = typeof body.emotion === "string" ? body.emotion : undefined;
    const langHint = typeof body.language === "string" ? body.language : undefined;
    const requestedVoice = typeof body.voice === "string" && ALLOWED_VOICES.has(body.voice) ? body.voice : "shimmer";
    const lang = detectSpeechLang(cleaned, langHint);
    const instructions = buildVoiceInstructions(lang, emotion, slow);

    const apiKey = Deno.env.get("LOVABLE_API_KEY");
    if (!apiKey) return json({ error: "Voice is not configured" }, 500);

    const chunks = chunkText(cleaned);
    const buffers: Uint8Array[] = [];

    for (const chunk of chunks) {
      const upstream = await fetch("https://ai.gateway.lovable.dev/v1/audio/speech", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: "openai/gpt-4o-mini-tts",
          input: chunk,
          voice: requestedVoice,
          instructions,
          speed: slow ? 0.95 : 1.0,
          response_format: "mp3",
        }),
      });

      if (!upstream.ok) {
        const detail = await upstream.text().catch(() => "");
        console.error(`TTS failed [${upstream.status}]: ${detail}`);
        if (upstream.status === 429) return json({ error: "Voice is busy right now, please try again shortly." }, 429);
        if (upstream.status === 402) return json({ error: "AI credits exhausted — voice replies are paused." }, 402);
        return json({ error: "Voice generation failed", details: detail.slice(0, 300) }, upstream.status || 500);
      }

      const bytes = new Uint8Array(await upstream.arrayBuffer());
      if (bytes.byteLength === 0) {
        console.error("TTS returned an empty audio body");
        return json({ error: "Voice returned no audio" }, 502);
      }
      buffers.push(bytes);
    }

    const total = buffers.reduce((n, b) => n + b.byteLength, 0);
    const audio = new Uint8Array(total);
    let offset = 0;
    for (const b of buffers) { audio.set(b, offset); offset += b.byteLength; }

    return new Response(audio, {
      headers: {
        ...corsHeaders,
        "Content-Type": "audio/mpeg",
        "Content-Length": String(total),
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    console.error("speak error", e);
    return json({ error: e instanceof Error ? e.message : "Unknown error" }, 500);
  }
});
