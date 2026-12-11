import { useState } from "react";
import { LifeBuoy, Phone, Heart } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { toast } from "sonner";
import { VERIFIED_HELPLINES, telHref } from "@/lib/careBridge";

export const PanicButton = ({
  trustedContact,
}: {
  trustedContact?: { name?: string | null; email?: string | null; phone?: string | null } | null;
}) => {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);

  const trigger = async () => {
    setOpen(true);
    if (!user) return;
    await supabase.from("panic_events").insert({ user_id: user.id });
    if (trustedContact?.email || trustedContact?.phone) {
      toast.success(`We've noted this. Reach out to ${trustedContact.name ?? "your trusted contact"} now.`);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={trigger}
        className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl bg-destructive/10 hover:bg-destructive/20 border border-destructive/25 text-[#F2ACA6] text-[15px] font-medium transition-colors text-left"
        aria-label="Need help now"
      >
        <LifeBuoy className="w-[18px] h-[18px] shrink-0 text-[#E5928B]" />
        <span className="truncate">Need help now</span>
      </button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="bg-card border-border/70 p-6 max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2.5 text-lg text-foreground">
              <Heart className="w-5 h-5 text-destructive" />
              You're not alone
            </DialogTitle>
            <DialogDescription className="pt-3 space-y-4 text-sm text-foreground/90">
              <p className="leading-relaxed">Take a slow breath. What you're feeling right now is temporary, and real support is available.</p>
              <div className="rounded-xl bg-secondary/70 border border-border/60 p-4 space-y-2.5">
                <p className="font-medium text-sm text-foreground">Immediate verified support:</p>
                {VERIFIED_HELPLINES.map((h) => (
                  <a key={h.id} href={telHref(h.number)} className="flex items-center gap-2.5 text-primary hover:underline text-sm">
                    <Phone className="w-4 h-4 shrink-0" />
                    <span>{h.number} — {h.label} ({h.detail})</span>
                  </a>
                ))}
                <a href="tel:988" className="flex items-center gap-2.5 text-muted-foreground hover:text-primary hover:underline text-xs pt-1">
                  <Phone className="w-3.5 h-3.5 shrink-0" /> 988 — Suicide & Crisis Lifeline (US / Canada)
                </a>
              </div>
              {trustedContact?.name && (
                <div className="rounded-xl bg-primary/10 border border-primary/25 p-4 space-y-1.5">
                  <p className="font-medium text-sm text-foreground">Your trusted contact:</p>
                  <p className="text-sm text-foreground/90">{trustedContact.name}</p>
                  {trustedContact.phone && (
                    <a href={`tel:${trustedContact.phone}`} className="block text-sm text-primary hover:underline">
                      {trustedContact.phone}
                    </a>
                  )}
                  {trustedContact.email && (
                    <a href={`mailto:${trustedContact.email}`} className="block text-sm text-primary hover:underline">
                      {trustedContact.email}
                    </a>
                  )}
                </div>
              )}
            </DialogDescription>
          </DialogHeader>
          <Button
            onClick={() => setOpen(false)}
            className="w-full bg-primary text-primary-foreground hover:bg-primary/90 mt-2"
          >
            I'm safe for now
          </Button>
        </DialogContent>
      </Dialog>
    </>
  );
};
