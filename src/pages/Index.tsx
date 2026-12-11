import { useEffect, useRef, useState } from "react";
import { Navigate, Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { MessageBubble } from "@/components/MessageBubble";
import { PanicButton } from "@/components/PanicButton";
import { TrustedSupportContactsDialog } from "@/components/TrustedSupportContactsDialog";
import { MyInsightsDialog } from "@/components/MyInsightsDialog";
import { OnboardingForm } from "@/components/OnboardingForm";
import { ConnectInbox } from "@/components/ConnectInbox";
import { ConversationSidebar } from "@/components/ConversationSidebar";
import { MemoryPrivacyDialog } from "@/components/MemoryPrivacyDialog";
import { CareBridge } from "@/components/care/CareBridge";
import { decideIntelligentFollowUp } from "@/lib/followUpEngine";
import { SafetyPlanDialog } from "@/components/care/SafetyPlanDialog";
import { useSpeech, VOICE_PERSONAS } from "@/lib/speech";
import { AttachmentComposer, PendingAttachment } from "@/components/AttachmentComposer";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTrigger } from "@/components/ui/sheet";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  Send,
  LogOut,
  Shield,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Settings2,
  BarChart3,
  NotebookPen,
  Volume2,
  VolumeX,
  Lock,
  Info,
  Leaf,
} from "lucide-react";
import { toast } from "sonner";
import emosenseLogo from "@/assets/emosense-logo.png";

type Msg = {
  id?: string;
  role: "user" | "assistant";
  content: string;
  emotion?: string | null;
  risk_level?: string | null;
  language?: string | null;
  created_at?: string;
  memory_id?: string | null;
  feedback?: "up" | "down" | null;
  isAutoFollowUp?: boolean;
};

const WELCOME: Msg = {
  role: "assistant",
  content: "Hi, I'm EmoSense 🌙 A calm, safe space for whatever you're feeling. How are you doing today?",
  emotion: "neutral",
};

const Index = () => {
  const { user, loading, isAdmin, signOut } = useAuth();
  const voice = useSpeech();
  const speakReply = (
    text: string,
    opts?: boolean | { slow?: boolean; emotion?: string | null; language?: string | null },
  ) => {
    const resolved = typeof opts === "boolean" ? { slow: opts } : opts;
    voice.speak(text, resolved).catch(e => toast.error(e?.message ?? "Voice unavailable right now"));
  };
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [memoryEnabled, setMemoryEnabled] = useState(() => localStorage.getItem("emosense_adaptive_memory") !== "0");
  const setMemoryPreference = (enabled: boolean) => {
    localStorage.setItem("emosense_adaptive_memory", enabled ? "1" : "0");
    setMemoryEnabled(enabled);
  };

  const [contact, setContact] = useState<{ name?: string | null; email?: string | null; phone?: string | null } | null>(null);
  const [lastActivity, setLastActivity] = useState<Date>(new Date());
  const [profileChecked, setProfileChecked] = useState(false);
  const [needsOnboarding, setNeedsOnboarding] = useState(false);
  const [autoFollowUpsSent, setAutoFollowUpsSent] = useState(0);
  const [sessionSendCount, setSessionSendCount] = useState(0);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [sidebarRefresh, setSidebarRefresh] = useState(0);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [insightsOpen, setInsightsOpen] = useState(false);
  const [safetyPlanOpen, setSafetyPlanOpen] = useState(false);
  const [desktopSidebarCollapsed, setDesktopSidebarCollapsed] = useState(() => {
    if (typeof window === "undefined") return false;
    return localStorage.getItem("emosense_sidebar_collapsed") === "1";
  });
  const toggleDesktopSidebar = () => {
    setDesktopSidebarCollapsed(v => {
      const next = !v;
      localStorage.setItem("emosense_sidebar_collapsed", next ? "1" : "0");
      return next;
    });
  };
  const [pendingAttachments, setPendingAttachments] = useState<PendingAttachment[]>([]);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Auto-resize textarea up to ~144px
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 144)}px`;
  }, [input]);

  // On login: pick most recent conversation (or start a fresh one implicitly on first send)
  useEffect(() => {
    if (!user) return;
    (async () => {
      const { data } = await supabase
        .from("conversations")
        .select("id")
        .eq("user_id", user.id)
        .order("updated_at", { ascending: false })
        .limit(1);
      if (data && data.length) {
        setActiveConversationId(data[0].id);
      } else {
        setActiveConversationId(null);
        setMessages([WELCOME]);
      }
      refreshContact();
    })();
  }, [user]);

  // Load messages whenever active conversation changes
  useEffect(() => {
    if (!user) return;
    if (!activeConversationId) { setMessages([WELCOME]); return; }
    setLoadingMessages(true);
    (async () => {
      const [{ data }, { data: mem }] = await Promise.all([
        supabase.from("messages")
          .select("id, role, content, emotion, risk_level, created_at")
          .eq("user_id", user.id)
          .eq("conversation_id", activeConversationId)
          .order("created_at", { ascending: true })
          .limit(500),
        supabase.from("response_memory")
          .select("id, message_id, feedback")
          .eq("user_id", user.id)
          .eq("conversation_id", activeConversationId),
      ]);
      const byMsg = new Map((mem ?? []).filter(r => r.message_id).map(r => [r.message_id as string, r]));
      setMessages(data && data.length
        ? (data as Msg[]).map(m => {
            const rec = m.id ? byMsg.get(m.id) : undefined;
            return rec ? { ...m, memory_id: rec.id, feedback: (rec.feedback as "up" | "down" | null) ?? null } : m;
          })
        : [WELCOME]);
      setLoadingMessages(false);
    })();
  }, [user, activeConversationId]);

  const refreshContact = async () => {
    if (!user) return;
    const { data } = await supabase.from("profiles")
      .select("trusted_contact_name, trusted_contact_email, trusted_contact_phone, profile_completed_at")
      .eq("id", user.id).maybeSingle();
    setContact(data ? {
      name: data.trusted_contact_name, email: data.trusted_contact_email, phone: data.trusted_contact_phone
    } : null);
    const localDone = user && localStorage.getItem(`emosense_onboarded_${user.id}`) === "1";
    const done = !!data?.profile_completed_at || !!localDone;
    setNeedsOnboarding(!done);
    setProfileChecked(true);
  };

  useEffect(() => {
    scrollerRef.current?.scrollTo({ top: scrollerRef.current.scrollHeight, behavior: "smooth" });
  }, [messages]);

  const [speechEndedAt, setSpeechEndedAt] = useState(0);
  useEffect(() => {
    if (!voice.speaking) setSpeechEndedAt(Date.now());
  }, [voice.speaking]);

  // Selective, non-intrusive intelligent follow-up (never on casual/closed/typing states; max 1 per session)
  useEffect(() => {
    const isComposing = input.trim().length > 0 || pendingAttachments.length > 0;
    const idleStart = Math.max(lastActivity.getTime(), speechEndedAt);
    const idleMs = Math.max(0, Date.now() - idleStart);

    const probe = decideIntelligentFollowUp({
      messages,
      idleMs,
      isComposing,
      isSending: sending,
      isSpeaking: voice.speaking,
      autoFollowUpsSentInSession: autoFollowUpsSent,
    });

    if (probe.shouldSend) {
      const langTag = probe.lang === "hi" ? "hindi-devanagari" : probe.lang === "hg" ? "hinglish" : "english";
      setMessages(m => [...m, { role: "assistant", content: probe.content, emotion: probe.emotion, language: langTag, isAutoFollowUp: true }]);
      if (voice.enabled) speakReply(probe.content, { emotion: probe.emotion, language: langTag });
      setAutoFollowUpsSent(n => n + 1);
      setLastActivity(new Date());
      return;
    }

    if (probe.reason !== "waiting_for_threshold" || !probe.nextCheckInMs) return;

    const t = setTimeout(() => {
      const nowIdleMs = Math.max(0, Date.now() - Math.max(lastActivity.getTime(), speechEndedAt));
      const decision = decideIntelligentFollowUp({
        messages,
        idleMs: nowIdleMs,
        isComposing: input.trim().length > 0 || pendingAttachments.length > 0,
        isSending: sending,
        isSpeaking: voice.speaking,
        autoFollowUpsSentInSession: autoFollowUpsSent,
      });
      if (!decision.shouldSend) return;
      const langTag = decision.lang === "hi" ? "hindi-devanagari" : decision.lang === "hg" ? "hinglish" : "english";
      setMessages(m => [...m, { role: "assistant", content: decision.content, emotion: decision.emotion, language: langTag, isAutoFollowUp: true }]);
      if (voice.enabled) speakReply(decision.content, { emotion: decision.emotion, language: langTag });
      setAutoFollowUpsSent(n => n + 1);
      setLastActivity(new Date());
    }, Math.max(1000, probe.nextCheckInMs));

    return () => clearTimeout(t);
  }, [lastActivity, messages, autoFollowUpsSent, voice.speaking, speechEndedAt, input, pendingAttachments.length, sending, voice.enabled]);

  const send = async (override?: string) => {
    const text = (override ?? input).trim();
    const ready = pendingAttachments.filter(a => !a.pending && a.analysis);
    const stillPending = pendingAttachments.some(a => a.pending);
    if (stillPending) { toast.message("Still analyzing attachment…"); return; }
    if (!text && ready.length === 0) return;
    if (sending) return;
    if (!override) setInput("");
    setSending(true);
    setLastActivity(new Date());
    setSessionSendCount(n => n + 1);

    const optimisticContent = text + (ready.length
      ? `\n\n[[emosense-attachments:${JSON.stringify(ready.map(a => ({
          kind: a.kind, filename: a.filename, mime: a.mime, ...a.analysis,
        })))}]]`
      : "");
    setMessages(m => [...m, { role: "user", content: optimisticContent }]);
    setPendingAttachments([]);

    try {
      const priorMessages = messages.filter(m => m.id || m.role === "user");
      const { data, error } = await supabase.functions.invoke("chat", {
        body: {
          message: text,
          history: priorMessages.slice(-10),
          conversation_id: activeConversationId,
          attachments: ready.map(a => ({
            kind: a.kind, filename: a.filename, mime: a.mime, analysis: a.analysis,
          })),
          memory_enabled: memoryEnabled,
          local_hour: new Date().getHours(),
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      if (data.conversation_id && data.conversation_id !== activeConversationId) {
        setActiveConversationId(data.conversation_id);
      }
      setSidebarRefresh(n => n + 1);
      setMessages(m => {
        const copy = [...m];
        const lastUserIdx = copy.map(x => x.role).lastIndexOf("user");
        if (lastUserIdx >= 0) copy[lastUserIdx] = { ...copy[lastUserIdx], emotion: data.emotion, risk_level: data.risk_level };
        copy.push({
          id: data.assistant_message_id ?? undefined,
          role: "assistant",
          content: data.reply,
          emotion: data.emotion ?? null,
          language: data.detected_language ?? null,
          created_at: new Date().toISOString(),
          memory_id: data.memory_id ?? null,
          feedback: null,
        });
        return copy;
      });
      if (voice.enabled && data.reply) {
        speakReply(data.reply, {
          slow: data.risk_level === "high",
          emotion: data.emotion,
          language: data.detected_language,
        });
      }
    } catch (e: any) {
      toast.error(e.message ?? "Something went wrong");
      setMessages(m => [...m, { role: "assistant", content: "I'm having trouble responding right now. Please try again in a moment." }]);
    } finally {
      setSending(false);
    }
  };

  if (loading) return <div className="min-h-screen flex items-center justify-center text-base text-muted-foreground">Loading…</div>;
  if (!user) return <Navigate to="/auth" replace />;
  if (!profileChecked) return <div className="min-h-screen flex items-center justify-center text-base text-muted-foreground">Loading…</div>;
  if (needsOnboarding) return <OnboardingForm onDone={() => {
    if (user) localStorage.setItem(`emosense_onboarded_${user.id}`, "1");
    setNeedsOnboarding(false);
  }} />;

  const handleNewChat = () => {
    setActiveConversationId(null);
    setMessages([WELCOME]);
    setSessionSendCount(0);
    setAutoFollowUpsSent(0);
    setMobileSidebarOpen(false);
  };

  const handleSelectConversation = (id: string) => {
    setActiveConversationId(id);
    setSessionSendCount(0);
    setAutoFollowUpsSent(0);
    setMobileSidebarOpen(false);
  };

  const profileMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="h-9 w-9 shrink-0 rounded-xl text-muted-foreground hover:text-foreground hover:bg-secondary/70"
          aria-label="Preferences and insights"
          title="Preferences & insights"
        >
          <Settings2 className="w-[18px] h-[18px]" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56 bg-card border-border/80 p-1.5">
        <DropdownMenuItem
          onClick={() => { setMobileSidebarOpen(false); setInsightsOpen(true); }}
          className="gap-2.5 py-2.5 px-3 text-[14px] rounded-lg cursor-pointer"
        >
          <BarChart3 className="w-4 h-4 text-primary" />
          <span>My Insights</span>
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() => { setMobileSidebarOpen(false); setSafetyPlanOpen(true); }}
          className="gap-2.5 py-2.5 px-3 text-[14px] rounded-lg cursor-pointer"
        >
          <NotebookPen className="w-4 h-4 text-muted-foreground" />
          <span>Safety Plan</span>
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() => (voice.speaking ? voice.stop() : voice.toggle())}
          className="gap-2.5 py-2.5 px-3 text-[14px] rounded-lg cursor-pointer"
        >
          {voice.enabled ? (
            <Volume2 className="w-4 h-4 text-primary" />
          ) : (
            <VolumeX className="w-4 h-4 text-muted-foreground" />
          )}
          <span>{voice.speaking ? "Stop voice playback" : voice.enabled ? "Auto-voice: On" : "Auto-voice: Off"}</span>
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() => {
            const idx = VOICE_PERSONAS.findIndex(v => v.id === voice.persona);
            const next = VOICE_PERSONAS[(idx + 1) % VOICE_PERSONAS.length];
            voice.setPersona(next.id);
            toast.success(`Voice changed to ${next.label}`);
          }}
          className="gap-2.5 py-2.5 px-3 text-[14px] rounded-lg cursor-pointer"
        >
          <Volume2 className="w-4 h-4 text-accent" />
          <span className="truncate">
            Voice: {VOICE_PERSONAS.find(v => v.id === voice.persona)?.label ?? "Shimmer"}
          </span>
        </DropdownMenuItem>
        {isAdmin && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild className="gap-2.5 py-2.5 px-3 text-[14px] rounded-lg cursor-pointer">
              <Link to="/admin">
                <Shield className="w-4 h-4 text-primary" />
                <span>Admin dashboard</span>
              </Link>
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const sidebarContent = (
    <div className="flex flex-col h-full w-full min-w-0 min-h-0 gap-5 overflow-x-hidden">
      {/* 1. App Logo & Name */}
      <div className="flex items-center gap-3 min-w-0">
        <div className="w-10 h-10 rounded-xl overflow-hidden border border-border/70 bg-secondary shrink-0">
          <img src={emosenseLogo} alt="EmoSense AI" className="w-full h-full object-cover" />
        </div>
        <div className="flex-1 min-w-0">
          <h1 className="text-xl font-semibold leading-tight tracking-tight gradient-text truncate">
            EmoSense AI
          </h1>
          <p className="text-[13px] text-muted-foreground truncate">Your calm space</p>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {profileMenu}
          <Button
            variant="ghost"
            size="icon"
            onClick={toggleDesktopSidebar}
            className="hidden lg:inline-flex h-9 w-9 shrink-0 rounded-xl text-muted-foreground hover:text-foreground hover:bg-secondary/70"
            aria-label="Collapse sidebar"
            title="Focus mode (hide sidebar)"
          >
            <PanelLeftClose className="w-[18px] h-[18px]" />
          </Button>
        </div>
      </div>

      {/* 2 & 3. Prominent + New Chat & Clean Past Conversations */}
      <div className="flex-1 min-h-0 min-w-0">
        <ConversationSidebar
          userId={user.id}
          activeId={activeConversationId}
          onSelect={handleSelectConversation}
          onNew={handleNewChat}
          refreshKey={sidebarRefresh}
        />
      </div>

      {/* 4. Essential Calming Bottom Section */}
      <div className="pt-3.5 border-t border-sidebar-border/80 space-y-1.5 shrink-0 min-w-0">
        <PanicButton trustedContact={contact} />
        <TrustedSupportContactsDialog userId={user.id} onSaved={refreshContact} />
        <MemoryPrivacyDialog userId={user.id} enabled={memoryEnabled} onEnabledChange={setMemoryPreference} />
        <button
          type="button"
          onClick={signOut}
          className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-[15px] text-muted-foreground hover:text-foreground hover:bg-secondary/70 transition-colors text-left"
        >
          <LogOut className="w-[18px] h-[18px] shrink-0" />
          <span className="truncate">Sign Out</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex flex-col lg:flex-row text-foreground">
      {/* Modals housed outside sidebar to prevent clutter & clipping */}
      <MyInsightsDialog open={insightsOpen} onOpenChange={setInsightsOpen} />
      <SafetyPlanDialog userId={user.id} open={safetyPlanOpen} onOpenChange={setSafetyPlanOpen} />

      {/* Desktop sidebar */}
      {!desktopSidebarCollapsed && (
        <aside className="hidden lg:flex lg:w-80 lg:shrink-0 lg:h-screen lg:sticky lg:top-0 p-5 border-r border-sidebar-border/80 bg-sidebar/95 backdrop-blur-md z-10 overflow-hidden">
          {sidebarContent}
        </aside>
      )}

      {/* Desktop expand toggle when collapsed (focus mode) */}
      {desktopSidebarCollapsed && (
        <button
          type="button"
          onClick={toggleDesktopSidebar}
          className="hidden lg:flex fixed top-5 left-5 z-30 items-center justify-center w-10 h-10 rounded-xl bg-card/90 backdrop-blur border border-border/70 text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors shadow-md"
          aria-label="Open sidebar"
          title="Open sidebar"
        >
          <PanelLeftOpen className="w-[18px] h-[18px]" />
        </button>
      )}

      {/* Mobile top bar */}
      <header className="lg:hidden flex items-center justify-between gap-3 px-4 py-3 border-b border-border/60 bg-sidebar/95 backdrop-blur sticky top-0 z-20">
        <div className="flex items-center gap-3 min-w-0">
          <Sheet open={mobileSidebarOpen} onOpenChange={setMobileSidebarOpen}>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon" className="h-10 w-10 rounded-xl shrink-0" aria-label="Open sidebar">
                <Menu className="w-5 h-5" />
              </Button>
            </SheetTrigger>
            <SheetContent side="left" className="w-[86vw] max-w-[330px] p-5 bg-sidebar border-sidebar-border">
              {sidebarContent}
            </SheetContent>
          </Sheet>
          <div className="flex items-center gap-2.5 min-w-0">
            <img src={emosenseLogo} alt="" className="w-7 h-7 rounded-lg object-cover shrink-0" />
            <span className="text-lg font-semibold text-foreground truncate">EmoSense AI</span>
          </div>
        </div>
        {profileMenu}
      </header>

      {/* Main Chat Area */}
      <main className="flex-1 flex flex-col h-[calc(100dvh-65px)] lg:h-screen min-w-0">
        <div ref={scrollerRef} className="flex-1 overflow-y-auto px-4 sm:px-8 py-8 sm:py-10">
          <div className="max-w-[720px] mx-auto space-y-6">
            {loadingMessages ? (
              <div className="space-y-4 py-4">
                <div className="h-24 rounded-3xl bg-card/60 animate-pulse" />
                <div className="h-20 w-3/4 ml-auto rounded-3xl bg-secondary/40 animate-pulse" />
              </div>
            ) : (
              messages.map((m, i) => (
                <MessageBubble
                  key={m.id ?? i}
                  role={m.role}
                  content={m.content}
                  emotion={m.emotion}
                  risk={m.risk_level}
                  time={m.created_at ? new Date(m.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : undefined}
                  onSpeak={m.role === "assistant" ? (t) => speakReply(t, { emotion: m.emotion, language: m.language }) : undefined}
                  memoryId={m.memory_id}
                  feedback={m.feedback}
                />
              ))
            )}

            {sending && (
              <div className="flex items-center gap-3.5 animate-float-up">
                <div className="shrink-0 w-9 h-9 rounded-full bg-gradient-to-br from-primary/25 to-accent/20 border border-primary/35 flex items-center justify-center shadow-[0_2px_12px_hsl(var(--primary)/0.18)]">
                  <Leaf className="w-4 h-4 text-primary" />
                </div>
                <div className="rounded-3xl rounded-tl-md bg-card border border-border/70 px-6 py-4 flex items-center gap-3 soft-shadow">
                  <span className="text-[15px] text-muted-foreground">EmoSense is listening</span>
                  <span className="flex gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-primary/75 animate-pulse" />
                    <span className="w-1.5 h-1.5 rounded-full bg-primary/75 animate-pulse" style={{ animationDelay: "0.2s" }} />
                    <span className="w-1.5 h-1.5 rounded-full bg-primary/75 animate-pulse" style={{ animationDelay: "0.4s" }} />
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Streamlined Bottom Composer */}
        <footer className="px-4 sm:px-8 pt-3 pb-5 bg-background/80 backdrop-blur-md border-t border-border/50">
          <div className="max-w-[760px] mx-auto space-y-3">
            <CareBridge
              userId={user.id}
              conversationId={activeConversationId}
              messages={messages.map(m => ({ role: m.role, content: m.content, emotion: m.emotion, risk_level: m.risk_level }))}
              sessionSendCount={sessionSendCount}
              onStopVoice={voice.stop}
              onContinueTalking={() => setLastActivity(new Date())}
            />

            <ConnectInbox userId={user.id} />

            <AttachmentComposer
              attachments={pendingAttachments}
              onChange={setPendingAttachments}
              disabled={sending}
            >
              <textarea
                ref={textareaRef}
                rows={1}
                value={input}
                onChange={e => setInput(e.target.value)}
                onKeyDown={e => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    send();
                  }
                }}
                placeholder="Share what's on your mind…"
                className="flex-1 bg-transparent border-0 resize-none py-2 px-1 text-[16px] leading-[1.5] text-foreground placeholder:text-[16px] placeholder:text-muted-foreground/70 focus:outline-none max-h-36 min-h-[40px]"
                disabled={sending}
                maxLength={2000}
              />
              <button
                type="button"
                onClick={() => send()}
                disabled={sending || (!input.trim() && pendingAttachments.length === 0) || pendingAttachments.some(a => a.pending)}
                className="w-10 h-10 rounded-full bg-primary text-primary-foreground hover:bg-primary/90 glow flex items-center justify-center disabled:opacity-35 disabled:shadow-none disabled:hover:scale-100 active:scale-95 transition-all shrink-0 mb-0.5"
                aria-label="Send message"
              >
                <Send className="w-[18px] h-[18px]" />
              </button>
            </AttachmentComposer>

            <div className="flex items-center justify-center gap-1.5 text-xs text-muted-foreground/80 text-center px-2">
              <Lock className="w-3 h-3 shrink-0 text-primary/80" aria-hidden="true" />
              <span>Your space is private · EmoSense offers emotional support, not medical or crisis care.</span>
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    aria-label="Privacy details"
                    className="inline-flex items-center text-muted-foreground hover:text-foreground transition-colors"
                  >
                    <Info className="w-3.5 h-3.5" />
                  </button>
                </TooltipTrigger>
                <TooltipContent side="top" className="max-w-xs text-xs bg-card border-border/80 text-foreground p-3">
                  Your conversations stay private to your account. You can export or delete adaptive memory anytime under Memory & Privacy.
                </TooltipContent>
              </Tooltip>
            </div>
          </div>
        </footer>
      </main>
    </div>
  );
};

export default Index;
