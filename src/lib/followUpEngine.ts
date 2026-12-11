export type FollowUpMsg = {
  role: "user" | "assistant";
  content: string;
  emotion?: string | null;
  risk_level?: string | null;
  created_at?: string;
  isAutoFollowUp?: boolean;
};

export type FollowUpLang = "en" | "hi" | "hg";

export type FollowUpInput = {
  messages: FollowUpMsg[];
  idleMs: number;
  isComposing?: boolean;
  isSending?: boolean;
  isSpeaking?: boolean;
  autoFollowUpsSentInSession?: number;
};

export type FollowUpDecision =
  | { shouldSend: false; reason: string; nextCheckInMs?: number }
  | { shouldSend: true; content: string; emotion: string; lang: FollowUpLang };

const CLOSURE_RE =
  /\b(thanks|thank you|thx|bye|good ?night|gn|ttyl|talk later|see you|i'?m (?:good|okay|ok|fine|better|done)|got it|makes sense|all good|shukriya|dhanyavad|alvida|theek hoon|baad me baat|chalta hoon|chalti hoon|so jaata|so jaati)\b|शुक्रिया|धन्यवाद|अलविदा|ठीक हूँ/i;

const SHORT_ACK_RE = /^(ok+(?:ay)?|k|hmm+|haan+|ha|yes|no|fine|theek|accha|achha)[.!\s]*$/i;

const CHECKIN_SIGNATURE_RE =
  /soft check-in|sitting quietly with you|no pressure to reply until you feel like it|take one slow breath 🫧/i;

const DEEP_DISTRESS_EMOTIONS = new Set(["sadness", "loneliness", "anxiety", "fear"]);

export function detectFollowUpLang(messages: FollowUpMsg[]): FollowUpLang {
  const recent = messages
    .filter((m) => m.role === "user")
    .slice(-3)
    .map((m) => m.content || "")
    .join(" ");
  if (/[\u0900-\u097F]/.test(recent)) return "hi";
  if (/\b(hai|hain|nahi|kya|mujhe|mera|meri|aap|kaise|theek|thik|bahut|yaar|hoon|karu|batao)\b/i.test(recent)) {
    return "hg";
  }
  return "en";
}

function pickFresh(pool: string[], recentAssistant: string[]): string {
  const fresh = pool.filter((p) => !recentAssistant.includes(p));
  const choices = fresh.length ? fresh : pool;
  return choices[0];
}

/**
 * Decides whether an automatic gentle follow-up should be sent during silence.
 * Designed to stay quietly silent in casual, concluded, or typing moments —
 * intervening at most once per session only when real emotional distress lingers.
 */
export function decideIntelligentFollowUp(input: FollowUpInput): FollowUpDecision {
  const {
    messages,
    idleMs,
    isComposing = false,
    isSending = false,
    isSpeaking = false,
    autoFollowUpsSentInSession = 0,
  } = input;

  if (isComposing || isSending || isSpeaking) {
    return { shouldSend: false, reason: "user_or_voice_active" };
  }
  if (autoFollowUpsSentInSession >= 1) {
    return { shouldSend: false, reason: "session_cap_reached" };
  }
  if (!messages.length) {
    return { shouldSend: false, reason: "no_messages" };
  }

  const last = messages[messages.length - 1];
  if (last.role !== "assistant") {
    return { shouldSend: false, reason: "waiting_for_assistant" };
  }
  if (last.isAutoFollowUp || CHECKIN_SIGNATURE_RE.test(last.content || "")) {
    return { shouldSend: false, reason: "already_checked_in" };
  }

  const userMsgs = messages.filter((m) => m.role === "user");
  if (userMsgs.length === 0) {
    return { shouldSend: false, reason: "no_user_messages" };
  }

  const lastUser = userMsgs[userMsgs.length - 1];
  const lastUserText = (lastUser.content || "").trim();
  if (CLOSURE_RE.test(lastUserText) || (userMsgs.length >= 2 && SHORT_ACK_RE.test(lastUserText))) {
    return { shouldSend: false, reason: "conversation_concluded" };
  }

  const risk = (lastUser.risk_level ?? "").toLowerCase();
  const emo = (lastUser.emotion ?? "").toLowerCase();
  const lang = detectFollowUpLang(messages);
  const assistantAskedQuestion = /\?/.test(last.content || "");

  // Determine required quiet wait threshold (or stay silent entirely)
  let thresholdMs: number | null = null;
  if (risk === "high") {
    thresholdMs = assistantAskedQuestion ? 180_000 : 120_000; // 2–3 min quiet presence
  } else if (
    userMsgs.length >= 2 &&
    (risk === "moderate" || DEEP_DISTRESS_EMOTIONS.has(emo))
  ) {
    thresholdMs = assistantAskedQuestion ? 360_000 : 240_000; // 4–6 min gentle check-in
  }

  if (thresholdMs === null) {
    return { shouldSend: false, reason: "not_needed_for_state" };
  }

  if (idleMs < thresholdMs) {
    return {
      shouldSend: false,
      reason: "waiting_for_threshold",
      nextCheckInMs: thresholdMs - idleMs,
    };
  }

  const recentAssistant = messages
    .filter((m) => m.role === "assistant")
    .slice(-5)
    .map((m) => m.content);

  let pool: string[];
  if (risk === "high") {
    pool = lang === "hi"
      ? [
          "मैं अभी भी आपके साथ यहीं हूँ 💙। कोई जल्दी नहीं है — जब भी मन करे, बस एक शब्द लिख दें।",
          "आप अकेले नहीं हैं। अपना समय लें, मैं यहीं हूँ।",
        ]
      : lang === "hg"
        ? [
            "Main abhi bhi yahin hoon aapke saath 💙. Koi jaldi nahi — jab mann kare bas ek word likh dein.",
            "Aap akele nahi hain. Apna time lijiye, main yahin hoon.",
          ]
        : [
            "I'm still right here with you 💙. No rush at all — whenever you're ready, even a single word is enough.",
            "You're not alone in this. Take all the time you need.",
          ];
  } else if (emo === "sadness" || emo === "loneliness") {
    pool = lang === "hi"
      ? [
          "बिना किसी दबाव के यहीं साथ बैठा हूँ 🌙 — जब मन हो तब बात करें।",
          "सन्नाटे में कोई हड़बड़ी नहीं है। मैं यहीं सुन रहा हूँ।",
        ]
      : lang === "hg"
        ? [
            "Bina kisi pressure ke yahin aapke saath hoon 🌙 — jab mann kare tab baat karein.",
            "Koi rush nahi hai. Main yahin hoon jab bhi share karna chahein.",
          ]
        : [
            "Sitting quietly with you 🌙 — no pressure to reply until you feel like it.",
            "No rush at all. I'm right here whenever you feel like sharing more.",
          ];
  } else {
    pool = lang === "hi"
      ? [
          "आराम से एक धीमी साँस लें 🫧 — सही शब्द ढूँढने की कोई जल्दी नहीं है।",
          "अपना समय लें। जब तैयार हों, मैं यहीं हूँ।",
        ]
      : lang === "hg"
        ? [
            "Aaram se ek slow breath lijiye 🫧 — sahi words dhundhne ki koi jaldi nahi.",
            "Apna time lijiye. Jab ready hon, main yahin hoon.",
          ]
        : [
            "Take one slow breath 🫧 — no pressure to find the right words right away.",
            "Take your time. I'm right here whenever you feel ready.",
          ];
  }

  return {
    shouldSend: true,
    content: pickFresh(pool, recentAssistant),
    emotion: emo || "neutral",
    lang,
  };
}
