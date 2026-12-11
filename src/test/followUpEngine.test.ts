import { describe, expect, it } from "vitest";
import { decideIntelligentFollowUp, FollowUpMsg } from "@/lib/followUpEngine";

const u = (content: string, emotion?: string, risk?: string): FollowUpMsg => ({
  role: "user",
  content,
  emotion,
  risk_level: risk,
});
const a = (content: string): FollowUpMsg => ({
  role: "assistant",
  content,
});

describe("intelligent follow-up engine", () => {
  it("stays silent when user is typing or voice is active", () => {
    const msgs = [u("I feel really sad", "sadness", "moderate"), u("still down", "sadness", "moderate"), a("I hear you.")];
    expect(decideIntelligentFollowUp({ messages: msgs, idleMs: 600_000, isComposing: true }).shouldSend).toBe(false);
    expect(decideIntelligentFollowUp({ messages: msgs, idleMs: 600_000, isSpeaking: true }).shouldSend).toBe(false);
  });

  it("stays silent on casual, joyful, or concluded conversations", () => {
    expect(
      decideIntelligentFollowUp({
        messages: [u("Had a great morning", "joy", "low"), a("Glad to hear that!")],
        idleMs: 600_000,
      }).shouldSend,
    ).toBe(false);

    expect(
      decideIntelligentFollowUp({
        messages: [u("Thanks, feeling better now, bye", "sadness", "moderate"), a("Take care!")],
        idleMs: 600_000,
      }).shouldSend,
    ).toBe(false);

    expect(
      decideIntelligentFollowUp({
        messages: [u("I'm stressed about one meeting", "stress", "low"), a("That makes sense.")],
        idleMs: 600_000,
      }).shouldSend,
    ).toBe(false);
  });

  it("caps automatic follow-ups to once per session", () => {
    const msgs = [
      u("I feel so alone", "loneliness", "moderate"),
      u("nothing feels right today", "sadness", "moderate"),
      a("I hear how heavy today feels."),
    ];
    expect(
      decideIntelligentFollowUp({
        messages: msgs,
        idleMs: 600_000,
        autoFollowUpsSentInSession: 1,
      }).shouldSend,
    ).toBe(false);
  });

  it("waits calmly instead of nagging after 20 seconds, then sends a language-matched check-in", () => {
    const msgs = [
      u("mujhe bahut akelapan lag raha hai", "loneliness", "moderate"),
      u("kisi se baat karne ka mann nahi", "sadness", "moderate"),
      a("Main yahin hoon aapke saath."),
    ];
    const tooEarly = decideIntelligentFollowUp({ messages: msgs, idleMs: 30_000 });
    expect(tooEarly.shouldSend).toBe(false);
    if (!tooEarly.shouldSend) expect(tooEarly.reason).toBe("waiting_for_threshold");

    const ready = decideIntelligentFollowUp({ messages: msgs, idleMs: 250_000 });
    expect(ready.shouldSend).toBe(true);
    if (ready.shouldSend) {
      expect(ready.lang).toBe("hg");
      expect(ready.content).not.toContain("?");
    }
  });

  it("mirrors Hindi Devanagari on sustained distress after threshold", () => {
    const msgs = [
      u("मैं बहुत उदास हूँ", "sadness", "moderate"),
      u("आज कुछ भी ठीक नहीं लग रहा", "sadness", "moderate"),
      a("मैं आपकी बात समझ रहा हूँ।"),
    ];
    const ready = decideIntelligentFollowUp({ messages: msgs, idleMs: 260_000 });
    expect(ready.shouldSend).toBe(true);
    if (ready.shouldSend) {
      expect(ready.lang).toBe("hi");
      expect(ready.content).toMatch(/[\u0900-\u097F]/);
    }
  });
});
