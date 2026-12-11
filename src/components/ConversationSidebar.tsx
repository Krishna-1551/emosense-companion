import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Plus, Search, Pencil, Trash2, MessageSquare, Check, X } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

export type Conversation = {
  id: string;
  title: string | null;
  created_at: string;
  updated_at: string;
};

interface Props {
  userId: string;
  activeId: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;
  refreshKey?: number;
}

function groupConversations(items: Conversation[]) {
  const now = new Date();
  const startToday = new Date(now); startToday.setHours(0, 0, 0, 0);
  const startYesterday = new Date(startToday); startYesterday.setDate(startYesterday.getDate() - 1);
  const start7 = new Date(startToday); start7.setDate(start7.getDate() - 7);

  const groups: { label: string; items: Conversation[] }[] = [
    { label: "Today", items: [] },
    { label: "Yesterday", items: [] },
    { label: "Last 7 Days", items: [] },
    { label: "Older", items: [] },
  ];
  for (const c of items) {
    const t = new Date(c.updated_at).getTime();
    if (t >= startToday.getTime()) groups[0].items.push(c);
    else if (t >= startYesterday.getTime()) groups[1].items.push(c);
    else if (t >= start7.getTime()) groups[2].items.push(c);
    else groups[3].items.push(c);
  }
  return groups.filter(g => g.items.length > 0);
}

export function ConversationSidebar({ userId, activeId, onSelect, onNew, refreshKey }: Props) {
  const [items, setItems] = useState<Conversation[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");

  const load = async () => {
    setLoading(true);
    const { data, error } = await supabase
      .from("conversations")
      .select("id, title, created_at, updated_at")
      .eq("user_id", userId)
      .order("updated_at", { ascending: false });
    if (error) toast.error("Could not load chats");
    setItems((data ?? []) as Conversation[]);
    setLoading(false);
  };

  useEffect(() => { load(); /* eslint-disable-next-line */ }, [userId, refreshKey]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(c => (c.title ?? "Untitled chat").toLowerCase().includes(q));
  }, [items, query]);

  const groups = useMemo(() => groupConversations(filtered), [filtered]);

  const handleRename = async (id: string) => {
    const title = renameValue.trim() || "Untitled chat";
    const { error } = await supabase.from("conversations").update({ title }).eq("id", id);
    if (error) { toast.error("Rename failed"); return; }
    setItems(prev => prev.map(c => (c.id === id ? { ...c, title } : c)));
    setRenamingId(null);
  };

  const handleDelete = async (id: string) => {
    if (!confirm("Delete this chat? This cannot be undone.")) return;
    const { error } = await supabase.from("conversations").delete().eq("id", id);
    if (error) { toast.error("Delete failed"); return; }
    setItems(prev => prev.filter(c => c.id !== id));
    if (activeId === id) onNew();
  };

  return (
    <div className="flex flex-col h-full min-h-0 min-w-0 gap-3.5">
      <Button
        onClick={(e) => { e.currentTarget.blur(); onNew(); }}
        onTouchEnd={(e) => { (e.currentTarget as HTMLButtonElement).blur(); }}
        className="w-full justify-center gap-2.5 h-11 rounded-xl bg-primary text-primary-foreground hover:bg-primary/90 text-[15px] font-semibold glow transition-all"
      >
        <Plus className="w-[18px] h-[18px] shrink-0" />
        <span>New Chat</span>
      </Button>

      {items.length > 0 && (
        <div className="relative">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" />
          <Input
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Search conversations…"
            className="pl-9 h-10 rounded-xl bg-secondary/60 border-border/60 text-[15px] placeholder:text-[15px] placeholder:text-muted-foreground/70"
          />
        </div>
      )}

      <div className="flex-1 overflow-y-auto overflow-x-hidden pr-1 space-y-5 min-w-0">
        {loading ? (
          <div className="space-y-2.5">
            <div className="h-10 rounded-xl bg-secondary/50 animate-pulse" />
            <div className="h-10 rounded-xl bg-secondary/50 animate-pulse" />
            <div className="h-10 rounded-xl bg-secondary/50 animate-pulse" />
          </div>
        ) : filtered.length === 0 ? (
          <div className="text-[15px] text-muted-foreground/80 text-center py-8 px-3 leading-relaxed">
            {query ? "No conversations match your search." : "Your past conversations will appear here."}
          </div>
        ) : (
          groups.map(g => (
            <div key={g.label} className="min-w-0">
              <div className="text-xs font-medium uppercase tracking-wider text-muted-foreground/80 px-3 mb-2">
                {g.label}
              </div>
              <ul className="space-y-1">
                {g.items.map(c => {
                  const active = c.id === activeId;
                  const isRenaming = renamingId === c.id;
                  return (
                    <li key={c.id} className="min-w-0">
                      <div
                        className={cn(
                          "group flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-[15px] cursor-pointer transition-colors min-w-0 border",
                          active
                            ? "bg-primary/15 border-primary/25 text-foreground font-medium"
                            : "border-transparent hover:bg-secondary/75 text-foreground/85 hover:text-foreground"
                        )}
                        onClick={() => !isRenaming && onSelect(c.id)}
                      >
                        <MessageSquare className={cn("w-4 h-4 shrink-0", active ? "text-primary" : "text-muted-foreground")} />
                        {isRenaming ? (
                          <div className="flex items-center gap-1 flex-1 min-w-0">
                            <input
                              autoFocus
                              value={renameValue}
                              onChange={e => setRenameValue(e.target.value)}
                              onKeyDown={e => {
                                if (e.key === "Enter") handleRename(c.id);
                                if (e.key === "Escape") setRenamingId(null);
                              }}
                              onClick={e => e.stopPropagation()}
                              className="flex-1 min-w-0 bg-transparent border-b border-primary/50 outline-none text-[15px] py-0.5 text-foreground"
                            />
                            <button
                              type="button"
                              onClick={e => { e.stopPropagation(); handleRename(c.id); }}
                              className="p-1 text-primary hover:bg-secondary rounded-md shrink-0"
                              aria-label="Save title"
                            >
                              <Check className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={e => { e.stopPropagation(); setRenamingId(null); }}
                              className="p-1 text-muted-foreground hover:text-destructive rounded-md shrink-0"
                              aria-label="Cancel rename"
                            >
                              <X className="w-4 h-4" />
                            </button>
                          </div>
                        ) : (
                          <>
                            <span className="flex-1 min-w-0 truncate">{c.title ?? "New chat"}</span>
                            <div className="flex items-center gap-0.5 shrink-0 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity">
                              <button
                                type="button"
                                onClick={e => { e.stopPropagation(); setRenamingId(c.id); setRenameValue(c.title ?? ""); }}
                                className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-secondary"
                                aria-label="Rename conversation"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={e => { e.stopPropagation(); handleDelete(c.id); }}
                                className="p-1.5 rounded-lg text-muted-foreground hover:text-destructive hover:bg-secondary"
                                aria-label="Delete conversation"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
