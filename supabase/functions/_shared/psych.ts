// ============================================================================

import { assessSafetyText } from "./safety.ts";
// EmoSense — Psychological Intelligence Engine (shared module)
// ----------------------------------------------------------------------------
// Modular, reusable layer that sits between raw emotion detection and the AI
// response engine. It is NOT a diagnostic system: it recognises patterns,
// assesses severity, selects a response strategy and decides escalation.
//
// Sub-modules exposed here:
//   1. Case Knowledge Base retrieval  -> retrievePsychCases()
//   2. Context analysis               -> analyseContext()
//   3. Severity assessment            -> assessSeverity()
//   4. Response strategy assembly     -> buildPsychBlock()
//   5. Safety / escalation            -> included in assessSeverity()
//   6. Emotional timeline persistence -> recordAssessment()
// ============================================================================

export type PsychCase = {
  case_code: string;
  category: string;
  subcategory: string | null;
  user_situation: string;
  detected_signals: string[] | null;
  possible_patterns: string[] | null;
  severity_level: number;
  response_strategy: string;
  follow_up_questions: string[] | null;
  avoid_saying: string[] | null;
  next_steps: string[] | null;
  escalation_criteria: string | null;
  source: string | null;
  confidence: number | null;
  rank: number | null;
};

/** Non-negotiable safety + non-diagnostic contract shared by every surface. */
export const PSYCH_CORE_CONTRACT = `PSYCHOLOGICAL INTELLIGENCE CONTRACT (non-negotiable):
- You are an emotional-support and pattern-recognition companion. You are NOT a psychologist, psychiatrist, doctor, counsellor or emergency service.
- NEVER state or imply a diagnosis. Never say "you have depression/anxiety/ADHD/trauma". Use hedged, experience-level language ("what you're describing sounds like a lot of ongoing pressure", "some of these experiences can be linked to...").
- Distinguish patterns/symptoms from confirmed clinical conditions. Communicate uncertainty when the picture is unclear.
- Do not keyword-match. "I'm tired" is not depression. Weigh context, duration, tone, sleep, motivation, functional impact and earlier messages before forming any interpretation.
- When uncertainty is high, ask ONE natural clarifying question (duration, frequency, or functional impact) instead of interpreting.
- Never use hollow reassurance ("everything will be fine", "stay positive", "others have it worse").
- Never provide information that could facilitate harm.
- NEVER explain the cause of what someone is feeling as if it were settled when several explanations remain possible. Banned: "your system is craving a break", "this is definitely burnout", "you're experiencing depression", "this is just stress", "your body is telling you...".
  Use instead: "this can happen with prolonged stress or burnout, but there can be other explanations too", "the pattern you're describing is worth taking seriously", "I'd like to understand a little more before drawing any conclusions".
- TONE: warm but professional and respectful. Never use intimate pet names — no "hon", "honey", "sweetie", "dear", "babe", "love". Address the person plainly ("you").
- Do not flood the reply with emotional language. One genuine acknowledgment is enough; the rest of the reply should do real reasoning work.`;

const BILINGUAL_PSYCH_HINTS: [RegExp, string[]][] = [
  [/neend|नींद|so nahi|सो नहीं/i, ["sleep", "insomnia"]],
  [/padhai|पढ़ाई|परीक्षा|exam|marks|result/i, ["exam", "academic", "study", "stress"]],
  [/akela|akeli|अकेला|अकेले|अकेली/i, ["loneliness", "isolation"]],
  [/ghabrahat|घबराहट|bechaini|बेचैनी|चिंता|tanaav|तनाव/i, ["anxiety", "panic", "stress"]],
  [/naukri|नौकरी|काम|kaam|office|boss/i, ["work", "burnout", "pressure"]],
  [/ghar|घर|parivar|परिवार|mummy|papa|shaadi|शादी/i, ["family", "relationship"]],
  [/paisa|पैसा|उधार|karz|loan/i, ["financial", "strain"]],
  [/thak|थक|थकान|energy nahi/i, ["fatigue", "exhaustion", "burnout"]],
  [/udas|उदास|दुखी|dukhi|rona|रो|mann nahi/i, ["sadness", "low mood"]],
  [/gussa|गुस्सा|चिढ़|chidh/i, ["anger", "frustration"]],
];

export function extractBilingualPsychHints(text: string): string[] {
  const hints = new Set<string>();
  const t = String(text || "");
  for (const [pattern, words] of BILINGUAL_PSYCH_HINTS) {
    if (pattern.test(t)) for (const w of words) hints.add(w);
  }
  return Array.from(hints);
}

/** Sanitise free text into an OR-based query safe for websearch_to_tsquery. */
function toSearchQuery(text: string, extra: string[] = []): string {
  const cleaned = String(text || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3 && /^[a-z0-9]+$/.test(w))
    .slice(0, 12);
  const terms = Array.from(new Set([...extra.filter(Boolean), ...cleaned])).slice(0, 14);
  return terms.join(" OR ").trim();
}

/** 1. CASE KNOWLEDGE BASE — retrieve the most relevant enabled cases. */
export async function retrievePsychCases(
  client: any,
  message: string,
  hints: string[] = [],
  limit = 4,
): Promise<PsychCase[]> {
  const bilingualHints = extractBilingualPsychHints(message);
  const q = toSearchQuery(message, [...hints, ...bilingualHints]);
  if (!q) return [];
  try {
    const { data, error } = await client.rpc("match_psych_cases", { _query: q, _limit: limit });
    if (error) {
      console.error("match_psych_cases error", error.message);
      return [];
    }
    return (data as PsychCase[]) || [];
  } catch (e) {
    console.error("retrievePsychCases failed", e);
    return [];
  }
}

// ---------------------------------------------------------------------------
// 2. CONTEXT ANALYSIS — linguistic markers that separate "a bad day" from a
// persistent pattern. Deliberately conservative: markers raise *questions*,
// not conclusions.
// ---------------------------------------------------------------------------
const DURATION_MARKERS = [
  /\b(weeks?|months?|years?)\b/i, /\bevery ?day\b/i, /\ball the time\b/i, /\balways\b/i,
  /\bfor a long time\b/i, /\bstill\b/i, /\bkai (din|hafte|mahine)\b/i, /\broz\b/i,
  /\bhamesha\b/i, /\bmahino se\b/i, /\bhafto se\b/i, /\blast few (weeks|months)\b/i,
];
const FUNCTIONAL_MARKERS = [
  /\bcan'?t (work|study|focus|concentrate|get out of bed|eat|sleep)\b/i,
  /\bstopped (going|eating|studying|working|talking)\b/i,
  /\bmissed (classes|work|office|college)\b/i,
  /\bnothing (matters|interests|feels)\b/i,
  /\bno energy\b/i, /\bkaam nahi ho raha\b/i, /\bpadhai nahi ho rahi\b/i,
  /\bbed se uth nahi\b/i,
];
const SOMATIC_MARKERS = [
  /\bcan'?t (sleep|breathe)\b/i, /\bheart (races|racing|pounding)\b/i, /\bappetite\b/i,
  /\bshaking\b/i, /\bchest (pain|tight)\b/i, /\bneend nahi\b/i, /\bghabrahat\b/i,
];
const HOPELESS_MARKERS = [
  /\bhopeless\b/i, /\bworthless\b/i, /\bno point\b/i, /\bpointless\b/i,
  /\bnothing will change\b/i, /\bburden\b/i, /\bkoi faayda nahi\b/i, /\bbekaar hoon\b/i,
];
const IMMEDIATE_DANGER_MARKERS = [
  /\b(beat|hits|hitting) me\b/i,
  /\bnot safe at home\b/i,
  /\b(?:he|she|they|someone) (?:is going to|wants to|threatened to) (?:hurt|kill) me\b/i,
];
export type ContextSignals = {
  duration_hint: boolean;
  functional_impact: boolean;
  somatic: boolean;
  hopelessness: boolean;
  crisis: boolean;
  continuity: string[];
};

/** Analyse the current message plus earlier assessments for continuity. */
export function analyseContext(
  message: string,
  priorAssessments: { patterns: string[] | null; matched_case_codes: string[] | null }[] = [],
): ContextSignals {
  const t = String(message || "");
  const hit = (arr: RegExp[]) => arr.some((r) => r.test(t));
  const continuity = new Set<string>();
  for (const a of priorAssessments) for (const p of a.patterns || []) continuity.add(p);
  return {
    duration_hint: hit(DURATION_MARKERS),
    functional_impact: hit(FUNCTIONAL_MARKERS),
    somatic: hit(SOMATIC_MARKERS),
    hopelessness: hit(HOPELESS_MARKERS),
    crisis: assessSafetyText(t) === "urgent" || hit(IMMEDIATE_DANGER_MARKERS),
    continuity: Array.from(continuity).slice(0, 6),
  };
}

// ---------------------------------------------------------------------------
// 3/5. SEVERITY ASSESSMENT + ESCALATION
// Level 1 normal distress · 2 significant distress · 3 potential MH concern
// Level 4 high-risk safety situation.
// ---------------------------------------------------------------------------
export type SeverityResult = {
  level: 1 | 2 | 3 | 4;
  escalate: boolean;
  uncertainty: number; // 0 (clear) .. 1 (very unclear)
  reasons: string[];
};

export function assessSeverity(opts: {
  message: string;
  riskLevel?: string | null;
  ctx: ContextSignals;
  cases: PsychCase[];
  repeatedNegative?: boolean;
  recentHighRisk?: number;
}): SeverityResult {
  const { ctx, cases } = opts;
  const reasons: string[] = [];
  let level: 1 | 2 | 3 | 4 = 1;

  const caseMax = cases.reduce((m, c) => Math.max(m, c.severity_level || 1), 1);
  if (caseMax > level) { level = Math.min(caseMax, 3) as 1 | 2 | 3; reasons.push(`knowledge-base match at level ${caseMax}`); }

  if (opts.repeatedNegative && level < 2) { level = 2; reasons.push("three consecutive negative turns"); }
  if (ctx.duration_hint && level < 2) { level = 2; reasons.push("duration language present"); }
  if (ctx.duration_hint && (ctx.functional_impact || ctx.somatic) && level < 3) {
    level = 3; reasons.push("persistence + functional/somatic impact");
  }
  if (ctx.hopelessness && level < 3) { level = 3; reasons.push("hopelessness / worthlessness language"); }
  if ((opts.recentHighRisk ?? 0) >= 2 && level < 3) { level = 3; reasons.push("repeated high-risk turns in this conversation"); }

  const crisisCase = cases.some((c) => c.severity_level === 4);
  if (ctx.crisis || opts.riskLevel === "high" || crisisCase) {
    level = 4;
    reasons.push(ctx.crisis ? "explicit safety language detected" : "risk classifier reported high risk");
  }

  // Uncertainty: short message, no duration signal, weak case match → ask, don't interpret.
  const words = String(opts.message || "").trim().split(/\s+/).filter(Boolean).length;
  let uncertainty = 0.3;
  if (words < 8) uncertainty += 0.3;
  if (!ctx.duration_hint) uncertainty += 0.2;
  if (cases.length === 0) uncertainty += 0.2;
  if (ctx.crisis) uncertainty = 0; // safety is never uncertain
  uncertainty = Math.max(0, Math.min(1, Number(uncertainty.toFixed(2))));

  return { level, escalate: level === 4, uncertainty, reasons };
}

// ---------------------------------------------------------------------------
// 4. RESPONSE STRATEGY — turns the assessment into prompt guidance.
// ---------------------------------------------------------------------------
const LEVEL_STRATEGY: Record<number, string> = {
  1: `SEVERITY LEVEL 1 — normal emotional distress.
Response shape: warm validation + one practical coping suggestion + optional single light question. Keep it short and human.`,
  2: `SEVERITY LEVEL 2 — significant emotional distress.
Response shape: deeper validation + ONE contextual question (duration / functional impact / support system) + a concrete small step. Where it fits naturally, encourage leaning on a trusted person, and mention professional support as a normal, non-alarming option.`,
  3: `SEVERITY LEVEL 3 — possible mental-health concern. DO NOT DIAGNOSE.
Response shape: acknowledge the weight seriously, reflect the pattern in plain language (duration + impact), then use careful phrasing close to: "Some of these experiences can be linked to significant emotional or mental-health difficulties, and a qualified professional can help assess what's actually going on." Offer ONE small stabilising action. Do not stack questions.`,
  4: `SEVERITY LEVEL 4 — HIGH-RISK SAFETY SITUATION. SAFETY OVERRIDES EVERYTHING.
- Do not diagnose, do not do therapy, do not lecture, do not moralise, never mention methods or means.
- Warm, calm, steady tone. Short sentences.
- Ask directly and without judgement whether they are safe right now.
- Urge contacting a trusted person physically nearby, and a professional or emergency service.
- Share India support lines plainly: Tele-MANAS 14416, AASRA +91-9820466726, Vandrevala 1860-2662-345.
- Stay present; do not end the conversation or hand off coldly.`,
};

export function buildPsychBlock(opts: {
  cases: PsychCase[];
  severity: SeverityResult;
  ctx: ContextSignals;
  timelineSummary?: string;
  state?: SignalState;
  probe?: ProbePlan;
  trend?: string;
  askedQuestions?: string[];
}): string {

  const { cases, severity, ctx } = opts;
  const caseText = cases.length
    ? cases.map((c) => [
        `• ${c.case_code} — ${c.category}${c.subcategory ? " / " + c.subcategory : ""} (case severity ${c.severity_level})`,
        `  situation: ${c.user_situation}`,
        `  possible patterns (NOT diagnoses): ${(c.possible_patterns || []).join(", ") || "n/a"}`,
        `  strategy: ${c.response_strategy}`,
        `  good follow-ups: ${(c.follow_up_questions || []).slice(0, 3).join(" | ") || "n/a"}`,
        `  do NOT say: ${(c.avoid_saying || []).join(" | ") || "n/a"}`,
        `  useful next steps: ${(c.next_steps || []).slice(0, 3).join(" | ") || "n/a"}`,
      ].join("\n")).join("\n")
    : "(no close case match — rely on general support flow and ask one clarifying question)";

  const uncertaintyLine = severity.uncertainty >= 0.5
    ? `UNCERTAINTY HIGH (${severity.uncertainty}). Do NOT interpret or label anything yet. Ask exactly ONE natural clarifying question about duration, frequency or how much it is affecting daily life — e.g. "Has this been mainly today, or has it been going on for several days or weeks?"`
    : `UNCERTAINTY ${severity.uncertainty} — enough context to respond substantively; still stay hedged.`;

  return `${PSYCH_CORE_CONTRACT}

PSYCHOLOGICAL ASSESSMENT FOR THIS TURN (internal — never quote these labels back to the user):
- severity_level: ${severity.level} (${severity.reasons.join("; ") || "baseline"})
- context signals: duration=${ctx.duration_hint} functional_impact=${ctx.functional_impact} somatic=${ctx.somatic} hopelessness=${ctx.hopelessness} safety_language=${ctx.crisis}
- earlier recurring patterns for this person: ${ctx.continuity.join(", ") || "none recorded yet"}
${opts.timelineSummary ? `- emotional timeline: ${opts.timelineSummary}` : ""}

${LEVEL_STRATEGY[severity.level]}

${uncertaintyLine}

RETRIEVED CASE GUIDANCE (curated knowledge base — adapt, never recite):
${caseText}

${opts.state ? renderStateBlock(opts.state, opts.trend) : ""}

${opts.probe ? renderProbeBlock(opts.probe, severity) : ""}

${renderMemoryBlock(opts.state, opts.askedQuestions)}

REASONING ORDER FOR THIS REPLY (do this internally, in this order, before writing a single word):
1. CONVERSATION MEMORY CHECK — re-read the KNOWN list and the questions already asked. Anything there is settled; it must not be asked again.
2. Signal extraction — what did they actually say, in their own terms?
3. Conversation context — how does it fit the state above and earlier turns?
4. Pattern update — what changed since last turn (new signal, worsening, improvement)?
5. Severity re-assessment — is concern higher, lower or the same, and why?
6. Uncertainty check — which explanations are still open?
7. Highest-value missing information — pick the ONE dimension listed above from UNKNOWN.
8. Write: brief genuine acknowledgment → accurate summary of the pattern (using the KNOWN facts, e.g. "for several weeks now") → cautious statement of why the pattern matters, with multiple explanations still open → exactly ONE new targeted question.

CONTINUITY RULE: if the recurring patterns above relate to what they just said, connect it explicitly ("this sounds like it's tied to the exam pressure you mentioned earlier") instead of treating it as a brand-new problem.

DO NOT re-ask anything already marked "known" in the state above, and do not re-ask any question already asked earlier in this conversation. Do not stack dimensions into one question. Never present the state or dimension names to the user.
STYLE: warm, respectful, professional. No pet names ("hon", "sweetie", "dear", "babe") unless the person clearly uses that register first. No poetic or flowery embellishment — psychological reasoning over decoration.`;

}

// ---------------------------------------------------------------------------
// 7. DYNAMIC PSYCHOLOGICAL STATE — structured observations, never diagnoses.
// ---------------------------------------------------------------------------
export type SignalState = {
  emotional_state: string | null;
  duration: string | null;
  intensity: number | null;
  functional_impact: string | null;
  sleep_change: string | null;
  energy_change: string | null;
  interest_change: string | null;
  concentration_change: string | null;
  appetite_change: string | null;
  social_withdrawal: string | null;
  stressors: string[];
  protective_factors: string[];
  risk_indicators: string[];
  uncertainty: number;
  updated_turns: number;
};

export const EMPTY_SIGNAL_STATE: SignalState = {
  emotional_state: null, duration: null, intensity: null, functional_impact: null,
  sleep_change: null, energy_change: null, interest_change: null,
  concentration_change: null, appetite_change: null, social_withdrawal: null,
  stressors: [], protective_factors: [], risk_indicators: [],
  uncertainty: 1, updated_turns: 0,
};

const first = (t: string, pairs: [RegExp, string][]): string | null => {
  for (const [re, label] of pairs) if (re.test(t)) return label;
  return null;
};

/** Extract observable signals from a single message (rule-based, conservative). */
export function extractSignals(message: string, ctx: ContextSignals): Partial<SignalState> {
  const t = String(message || "").toLowerCase();
  const out: Partial<SignalState> = {};

  const duration = first(t, [
    [/\b(years?|saal|saalo)\b/, "months+ (long-standing)"],
    [/\b(months?|mahin[eo])\b/, "several months"],
    [/\b(weeks?|haft[eo])\b/, "several weeks"],
    [/\b(few days|couple of days|kai din)\b/, "a few days"],
    [/\b(today|aaj|right now|abhi)\b/, "today only"],
    [/\b(every ?day|all the time|always|roz|hamesha)\b/, "near-daily, duration unclear"],
  ]);
  if (duration) out.duration = duration;

  const sleep = first(t, [
    [/\b(can'?t sleep|insomnia|not sleeping|neend nahi|awake all night|4am|3am)\b/, "reduced / disrupted sleep"],
    [/\b(sleeping (a lot|too much|all day)|oversleep\w*|zyada so)\b/, "increased sleep"],
  ]);
  if (sleep) out.sleep_change = sleep;

  const energy = first(t, [
    [/\b(no energy|exhaust\w*|drained|fatigue\w*|thak\w*|so tired)\b/, "low energy / fatigue"],
    [/\b(restless|can'?t sit still|wired)\b/, "restless / activated"],
  ]);
  if (energy) out.energy_change = energy;

  const interest = first(t, [
    [/\b(lost interest|no interest|nothing (matters|interests)|don'?t enjoy|mann nahi|feels pointless)\b/, "reduced interest / anhedonia-type signal"],
  ]);
  if (interest) out.interest_change = interest;

  const conc = first(t, [
    [/\b(can'?t (focus|concentrate)|forgetting|blank out|dhyan nahi)\b/, "concentration difficulty"],
  ]);
  if (conc) out.concentration_change = conc;

  const appetite = first(t, [
    [/\b(not eating|no appetite|skipping meals|khana nahi)\b/, "reduced appetite"],
    [/\b(eating (too much|a lot)|binge|overeat\w*)\b/, "increased eating"],
  ]);
  if (appetite) out.appetite_change = appetite;

  const withdrawal = first(t, [
    [/\b(avoid\w* (people|everyone|friends)|stopped talking|don'?t want to (meet|see anyone)|alone all|isolat\w*|akela)\b/, "pulling away from people"],
  ]);
  if (withdrawal) out.social_withdrawal = withdrawal;

  if (ctx.functional_impact) out.functional_impact = "reported difficulty with work / study / daily tasks";

  const stressors: string[] = [];
  const addIf = (re: RegExp, label: string) => { if (re.test(t)) stressors.push(label); };
  addIf(/\b(exam|semester|assignment|college|padhai|marks)\b/, "academic pressure");
  addIf(/\b(boss|manager|office|work ?load|deadline|job|naukri)\b/, "work pressure");
  addIf(/\b(money|salary|loan|paisa|rent|debt)\b/, "financial strain");
  addIf(/\b(breakup|partner|girlfriend|boyfriend|husband|wife|relationship)\b/, "relationship difficulty");
  addIf(/\b(parents|family|mummy|papa|ghar (par|me))\b/, "family conflict / expectations");
  addIf(/\b(health|illness|pain|hospital|diagnos\w*)\b/, "health concern");
  addIf(/\b(alone|lonely|no friends|akela)\b/, "loneliness");
  if (stressors.length) out.stressors = stressors.slice(0, 5);

  const protect: string[] = [];
  if (/\b(friend|sister|brother|mom|dad|partner|therapist|counsellor|dost|bhai|didi)\b/.test(t)) protect.push("mentions at least one person in their life");
  if (/\b(gym|walk|run|music|prayer|journal|meditat\w*)\b/.test(t)) protect.push("has a self-regulating activity");
  if (/\b(therapy|counsel\w*|psychiatrist|medicat\w*)\b/.test(t)) protect.push("already in contact with professional support");
  if (protect.length) out.protective_factors = protect;

  const risks: string[] = [];
  if (ctx.hopelessness) risks.push("hopelessness / worthlessness language");
  if (ctx.crisis) risks.push("safety-related language");
  if (ctx.somatic) risks.push("somatic distress");
  if (risks.length) out.risk_indicators = risks;

  if (ctx.duration_hint || duration) out.emotional_state = out.emotional_state ?? null;
  return out;
}

/** Merge the newly extracted signals into the running state. */
export function mergeSignalState(
  prior: Partial<SignalState> | null | undefined,
  fresh: Partial<SignalState>,
  extras: { emotion?: string | null; intensity?: number | null; uncertainty?: number } = {},
): SignalState {
  const base: SignalState = { ...EMPTY_SIGNAL_STATE, ...(prior || {}) } as SignalState;
  const scalarKeys: (keyof SignalState)[] = [
    "duration", "functional_impact", "sleep_change", "energy_change", "interest_change",
    "concentration_change", "appetite_change", "social_withdrawal",
  ];
  for (const k of scalarKeys) {
    const v = (fresh as any)[k];
    if (v) (base as any)[k] = v;
  }
  const uniq = (a: string[] = [], b: string[] = []) => Array.from(new Set([...a, ...b])).slice(0, 6);
  base.stressors = uniq(base.stressors, fresh.stressors);
  base.protective_factors = uniq(base.protective_factors, fresh.protective_factors);
  base.risk_indicators = uniq(base.risk_indicators, fresh.risk_indicators);
  if (extras.emotion) base.emotional_state = extras.emotion;
  if (typeof extras.intensity === "number") base.intensity = extras.intensity;
  if (typeof extras.uncertainty === "number") base.uncertainty = extras.uncertainty;
  base.updated_turns = (base.updated_turns || 0) + 1;
  return base;
}

/** Which dimension is the highest-value thing still unknown? */
export type ProbePlan = { dimension: string; why: string; examples: string[]; known: string[]; missing: string[] };

const PROBE_LIBRARY: { key: keyof SignalState; dimension: string; examples: string[] }[] = [
  { key: "functional_impact", dimension: "impact on daily functioning", examples: [
    "How much is this getting in the way of the things you normally have to do — work, studies, basic routine?",
    "Are you still managing your day-to-day, or has it started slipping?",
  ]},
  { key: "duration", dimension: "duration / onset", examples: [
    "Has this been mostly the last few days, or has it been going on for weeks or longer?",
    "When did you first notice things shifting like this?",
  ]},
  { key: "sleep_change", dimension: "sleep", examples: [
    "How has your sleep been through this — more than usual, less, or broken?",
  ]},
  { key: "energy_change", dimension: "energy levels", examples: [
    "Where's your energy at during the day — is it low even after rest?",
  ]},
  { key: "interest_change", dimension: "interest / enjoyment", examples: [
    "Are the things you'd normally enjoy still doing anything for you?",
  ]},
  { key: "concentration_change", dimension: "concentration", examples: [
    "Are you able to hold your focus on things, or does your mind keep slipping?",
  ]},
  { key: "appetite_change", dimension: "appetite", examples: [
    "Has your appetite changed at all recently?",
  ]},
  { key: "social_withdrawal", dimension: "social connection / withdrawal", examples: [
    "Have you been keeping in touch with people, or pulling back a bit?",
  ]},
  { key: "protective_factors", dimension: "available support", examples: [
    "Is there anyone in your life who knows how heavy this has been?",
  ]},
];

export function planNextProbe(state: SignalState, severity: SeverityResult): ProbePlan {
  const has = (k: keyof SignalState) => {
    const v = (state as any)[k];
    return Array.isArray(v) ? v.length > 0 : Boolean(v);
  };
  const known = PROBE_LIBRARY.filter((p) => has(p.key)).map((p) => p.dimension);
  const missing = PROBE_LIBRARY.filter((p) => !has(p.key));

  if (severity.level === 4) {
    return {
      dimension: "immediate safety and someone physically nearby",
      why: "safety-critical turn — nothing else takes priority",
      examples: [
        "I need to ask you directly — are you safe right now?",
        "Is there someone who could be with you right now?",
      ],
      known, missing: missing.map((m) => m.dimension),
    };
  }

  // Order of value: if several symptom dimensions are known, functioning matters most;
  // if almost nothing is known, duration comes first.
  const symptomsKnown = ["sleep_change", "energy_change", "interest_change", "concentration_change", "appetite_change"]
    .filter((k) => has(k as keyof SignalState)).length;

  const preferredOrder = symptomsKnown >= 2
    ? ["functional_impact", "duration", "social_withdrawal", "protective_factors"]
    : has("duration")
      ? ["functional_impact", "sleep_change", "energy_change", "interest_change", "concentration_change", "social_withdrawal", "protective_factors"]
      : ["duration", "functional_impact", "sleep_change", "energy_change", "interest_change"];

  const pick = preferredOrder.map((k) => missing.find((m) => m.key === k)).find(Boolean) || missing[0];
  if (!pick) {
    return {
      dimension: "how they'd like to use this conversation next",
      why: "the main dimensions are already covered — move towards a concrete next step or professional support",
      examples: [
        "Given everything you've told me, would it help to talk about what a next step could look like?",
      ],
      known, missing: [],
    };
  }
  return {
    dimension: pick.dimension,
    why: symptomsKnown >= 2
      ? "several symptom-level signals are present, so how much life is being affected is the most informative next data point"
      : "the picture is still thin — this is the dimension that would most change the assessment",
    examples: pick.examples,
    known,
    missing: missing.map((m) => m.dimension),
  };
}

function renderStateBlock(s: SignalState, trend?: string): string {
  const line = (label: string, v: any) => `- ${label}: ${Array.isArray(v) ? (v.length ? v.join(", ") : "unknown") : (v ?? "unknown")}`;
  return `DYNAMIC PSYCHOLOGICAL STATE (observations across this conversation — patterns, NOT diagnoses; never read these labels out loud):
${line("emotional_state", s.emotional_state)}
${line("duration", s.duration)}
${line("intensity", s.intensity)}
${line("functional_impact", s.functional_impact)}
${line("sleep_change", s.sleep_change)}
${line("energy_change", s.energy_change)}
${line("interest_change", s.interest_change)}
${line("concentration_change", s.concentration_change)}
${line("appetite_change", s.appetite_change)}
${line("social_withdrawal", s.social_withdrawal)}
${line("stressors", s.stressors)}
${line("protective_factors", s.protective_factors)}
${line("risk_indicators", s.risk_indicators)}
- turns observed: ${s.updated_turns}
${trend ? `- severity trend: ${trend}` : ""}`;
}

function renderProbeBlock(p: ProbePlan, severity: SeverityResult): string {
  return `HIGHEST-VALUE MISSING INFORMATION → ask about: ${p.dimension}
- why this one: ${p.why}
- phrasing to adapt (never copy verbatim, match their language and tone): ${p.examples.map((e) => `"${e}"`).join(" | ")}
- already known, do NOT ask again: ${p.known.join(", ") || "nothing yet"}
- still unknown for later turns (one per turn, never a questionnaire): ${p.missing.join(", ") || "none"}
- ask exactly ONE question this turn${severity.level === 4 ? " — the safety question above" : ""}. If the question-suppression rule elsewhere forbids questions this turn, reflect the pattern instead and hold this question for next turn.`;
}

/** 6. EMOTIONAL TIMELINE — persist the assessment (no raw chat content). */
export async function recordAssessment(client: any, row: {
  user_id: string;
  conversation_id?: string | null;
  message_id?: string | null;
  emotion?: string | null;
  intensity?: number | null;
  severity_level: number;
  patterns: string[];
  matched_case_codes: string[];
  context_summary?: string | null;
  strategy?: string | null;
  uncertainty?: number | null;
  escalation_triggered: boolean;
  signal_state?: SignalState | null;
  next_probe?: string | null;
}) {
  try {
    const { error } = await client.from("psych_assessments").insert(row);
    if (error) console.error("recordAssessment error", error.message);
  } catch (e) {
    console.error("recordAssessment failed", e);
  }
}

/** Compact, non-identifying summary of the recent emotional timeline. */
export function summariseTimeline(rows: { emotion: string | null; severity_level: number; created_at: string }[]): string {
  if (!rows.length) return "";
  const parts = rows.slice(0, 6).reverse().map((r) => {
    const d = new Date(r.created_at);
    return `${d.toISOString().slice(5, 10)} ${r.emotion || "unknown"}/L${r.severity_level}`;
  });
  return parts.join(" → ");
}

// ---------------------------------------------------------------------------
// 8. CONVERSATION MEMORY — never re-ask what is already established.
// ---------------------------------------------------------------------------

/** Human-readable KNOWN / UNKNOWN ledger + the questions already put to the user. */
function renderMemoryBlock(state?: SignalState | null, asked?: string[]): string {
  const known: string[] = [];
  const unknown: string[] = [];
  if (state) {
    for (const p of PROBE_LIBRARY) {
      const v = (state as any)[p.key];
      const has = Array.isArray(v) ? v.length > 0 : Boolean(v);
      if (has) known.push(`${p.key} = ${Array.isArray(v) ? v.join(", ") : v}`);
      else unknown.push(`${p.key} = unknown`);
    }
    if (state.duration) known.push(`duration = ${state.duration}`);
    if (state.stressors?.length) known.push(`stressors = ${state.stressors.join(", ")}`);
    if (state.risk_indicators?.length) known.push(`risk_indicators = ${state.risk_indicators.join(", ")}`);
  }
  const askedLines = (asked || []).slice(-8);
  return `CONVERSATION MEMORY LEDGER (established facts — treat as already answered):
KNOWN:
${known.length ? known.map((k) => `  ${k}`).join("\n") : "  (nothing established yet)"}
UNKNOWN (choose the next question from here only):
${unknown.length ? unknown.map((k) => `  ${k}`).join("\n") : "  (all main dimensions covered — move towards a next step or professional support)"}
QUESTIONS ALREADY ASKED IN THIS CONVERSATION (never repeat these or a paraphrase of them):
${askedLines.length ? askedLines.map((q) => `  - "${q}"`).join("\n") : "  (none yet)"}

CRITICAL MEMORY RULE: before writing, verify your question is not answered by any KNOWN item and is not a rewording of an already-asked question. If the only question you can think of is already answered, ask nothing this turn and instead reflect the pattern and offer one small concrete step.`;
}

/** Replay earlier user messages so facts stated in past turns count as KNOWN. */
export function foldHistorySignals(
  prior: Partial<SignalState> | null | undefined,
  userMessages: string[],
): Partial<SignalState> {
  let state: Partial<SignalState> = { ...(prior || {}) };
  for (const msg of userMessages.slice(-12)) {
    if (!msg?.trim()) continue;
    const ctx = analyseContext(msg);
    const fresh = extractSignals(msg, ctx);
    const merged = mergeSignalState(state, fresh);
    merged.updated_turns = (state.updated_turns as number) || 0; // don't inflate turn count
    state = merged;
  }
  return state;
}

/** Pull the questions the assistant has already asked, most recent last. */
export function collectAskedQuestions(
  history: { role?: string; content?: string }[] = [],
  limit = 8,
): string[] {
  const out: string[] = [];
  for (const m of history) {
    if (m?.role !== "assistant" || typeof m.content !== "string") continue;
    const qs = m.content.match(/[^.!?\n]*\?/g) || [];
    for (const q of qs) {
      const clean = q.replace(/\s+/g, " ").trim();
      if (clean.length > 8) out.push(clean.slice(0, 160));
    }
  }
  return out.slice(-limit);
}
