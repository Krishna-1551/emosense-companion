import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Loader2, Shield, Trash2, UserPlus, Users } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { toast } from "sonner";
import { z } from "zod";
import { isValidEmail, isValidPhone } from "@/lib/careBridge";
import { useTrustedContacts } from "@/components/care/TrustedContactsDialog";

const primarySchema = z.object({
  name: z.string().trim().max(100).optional(),
  email: z.string().trim().email().max(255).optional().or(z.literal("")),
  phone: z.string().trim().max(30).optional(),
});

const METHODS = ["call", "text", "email"] as const;

type Props = {
  userId: string;
  onSaved?: () => void;
};

export function TrustedSupportContactsDialog({ userId, onSaved }: Props) {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);

  // Primary emergency/trusted contact (stored on profile)
  const [primaryForm, setPrimaryForm] = useState({ name: "", email: "", phone: "" });
  const [savingPrimary, setSavingPrimary] = useState(false);

  // Care Bridge support circle contacts
  const { contacts, loading: loadingCircle, reload } = useTrustedContacts(open ? userId : undefined);
  const [circleForm, setCircleForm] = useState({
    name: "",
    relationship: "",
    phone: "",
    email: "",
    preferred_method: "call",
    consent_urgent: false,
  });
  const [savingCircle, setSavingCircle] = useState(false);

  useEffect(() => {
    if (!user || !open) return;
    supabase
      .from("profiles")
      .select("trusted_contact_name, trusted_contact_email, trusted_contact_phone")
      .eq("id", user.id)
      .maybeSingle()
      .then(({ data }) => {
        setPrimaryForm({
          name: data?.trusted_contact_name ?? "",
          email: data?.trusted_contact_email ?? "",
          phone: data?.trusted_contact_phone ?? "",
        });
      });
  }, [user, open]);

  const savePrimary = async () => {
    if (!user) return;
    const parsed = primarySchema.safeParse(primaryForm);
    if (!parsed.success) {
      toast.error("Please check the contact details.");
      return;
    }
    setSavingPrimary(true);
    const { error } = await supabase
      .from("profiles")
      .update({
        trusted_contact_name: primaryForm.name || null,
        trusted_contact_email: primaryForm.email || null,
        trusted_contact_phone: primaryForm.phone || null,
      })
      .eq("id", user.id);
    setSavingPrimary(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success("Primary trusted contact saved.");
    onSaved?.();
  };

  const addCircleContact = async () => {
    if (savingCircle) return;
    if (!circleForm.name.trim()) {
      toast.error("Please add a name.");
      return;
    }
    if (circleForm.phone.trim() && !isValidPhone(circleForm.phone)) {
      toast.error("Please enter a valid phone number.");
      return;
    }
    if (circleForm.email.trim() && !isValidEmail(circleForm.email)) {
      toast.error("Please enter a valid email address.");
      return;
    }
    if (!circleForm.phone.trim() && !circleForm.email.trim()) {
      toast.error("Add a phone number or an email address.");
      return;
    }
    setSavingCircle(true);
    const { error } = await supabase.from("care_trusted_contacts").insert({
      user_id: userId,
      name: circleForm.name.trim().slice(0, 100),
      relationship: circleForm.relationship.trim().slice(0, 60) || null,
      phone: circleForm.phone.trim().slice(0, 25) || null,
      email: circleForm.email.trim().slice(0, 255) || null,
      preferred_method: circleForm.preferred_method,
      consent_urgent: circleForm.consent_urgent,
    });
    setSavingCircle(false);
    if (error) {
      toast.error("Could not save this contact. Please try again.");
      return;
    }
    setCircleForm({
      name: "",
      relationship: "",
      phone: "",
      email: "",
      preferred_method: "call",
      consent_urgent: false,
    });
    toast.success("Support contact saved.");
    reload();
  };

  const removeCircleContact = async (id: string) => {
    const { error } = await supabase.from("care_trusted_contacts").delete().eq("id", id);
    if (error) {
      toast.error("Could not remove this contact.");
      return;
    }
    reload();
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button
          type="button"
          className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-[15px] text-foreground/85 hover:text-foreground hover:bg-secondary/70 transition-colors text-left"
        >
          <Users className="w-[18px] h-[18px] shrink-0 text-muted-foreground" />
          <span className="truncate">Trusted & Support Contacts</span>
        </button>
      </DialogTrigger>
      <DialogContent className="bg-card border-border/70 max-w-lg max-h-[85vh] overflow-y-auto p-6">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-lg">
            <Shield className="w-4 h-4 text-primary" />
            Trusted & Support Contacts
          </DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">
            Completely optional. EmoSense never reaches out to anyone automatically — you are always in control.
          </DialogDescription>
        </DialogHeader>

        <Tabs defaultValue="primary" className="pt-2">
          <TabsList className="grid w-full grid-cols-2 bg-secondary/60">
            <TabsTrigger value="primary">Primary Contact</TabsTrigger>
            <TabsTrigger value="circle">Support Circle</TabsTrigger>
          </TabsList>

          <TabsContent value="primary" className="space-y-4 pt-3">
            <p className="text-sm text-muted-foreground">
              Shown inside your quick crisis support card so you can call or message someone you trust with one tap.
            </p>
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="primary-contact-name">Name</Label>
                <Input
                  id="primary-contact-name"
                  value={primaryForm.name}
                  onChange={(e) => setPrimaryForm({ ...primaryForm, name: e.target.value })}
                  placeholder="e.g. Alex"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="primary-contact-phone">Phone</Label>
                <Input
                  id="primary-contact-phone"
                  value={primaryForm.phone}
                  onChange={(e) => setPrimaryForm({ ...primaryForm, phone: e.target.value })}
                  placeholder="+1 555 012 3456"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="primary-contact-email">Email</Label>
                <Input
                  id="primary-contact-email"
                  type="email"
                  value={primaryForm.email}
                  onChange={(e) => setPrimaryForm({ ...primaryForm, email: e.target.value })}
                  placeholder="alex@example.com"
                />
              </div>
              <Button
                onClick={savePrimary}
                disabled={savingPrimary}
                className="w-full bg-primary text-primary-foreground hover:bg-primary/90"
              >
                {savingPrimary ? "Saving…" : "Save primary contact"}
              </Button>
            </div>
          </TabsContent>

          <TabsContent value="circle" className="space-y-4 pt-3">
            {loadingCircle ? (
              <div className="flex items-center gap-2 text-sm text-muted-foreground py-4 justify-center">
                <Loader2 className="w-4 h-4 animate-spin" /> Loading…
              </div>
            ) : contacts.length === 0 ? (
              <p className="text-sm text-muted-foreground rounded-xl border border-border/60 bg-secondary/30 p-3.5">
                No support circle contacts yet. You can add people here whenever it feels helpful.
              </p>
            ) : (
              <div className="space-y-2">
                {contacts.map((c) => (
                  <div key={c.id} className="flex items-center gap-2 rounded-xl border border-border/60 bg-secondary/30 p-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium truncate">
                        {c.name} {c.relationship && <span className="text-muted-foreground font-normal">• {c.relationship}</span>}
                      </p>
                      <p className="text-xs text-muted-foreground truncate">
                        Prefers {c.preferred_method}
                        {c.consent_urgent ? " • consented for urgent moments" : " • not consented for urgent moments"}
                      </p>
                    </div>
                    <Button variant="ghost" size="icon" onClick={() => removeCircleContact(c.id)} aria-label={`Remove ${c.name}`}>
                      <Trash2 className="w-4 h-4 text-destructive" />
                    </Button>
                  </div>
                ))}
              </div>
            )}

            <div className="space-y-3 rounded-xl border border-border/60 p-3.5">
              <p className="text-sm font-medium flex items-center gap-1.5">
                <UserPlus className="w-4 h-4 text-primary" /> Add a support contact
              </p>
              <div className="grid gap-2.5 sm:grid-cols-2">
                <div>
                  <Label className="text-xs">Name</Label>
                  <Input
                    value={circleForm.name}
                    onChange={(e) => setCircleForm({ ...circleForm, name: e.target.value })}
                    maxLength={100}
                  />
                </div>
                <div>
                  <Label className="text-xs">Relationship</Label>
                  <Input
                    value={circleForm.relationship}
                    onChange={(e) => setCircleForm({ ...circleForm, relationship: e.target.value })}
                    placeholder="Sister, friend, mentor…"
                    maxLength={60}
                  />
                </div>
                <div>
                  <Label className="text-xs">Phone</Label>
                  <Input
                    value={circleForm.phone}
                    onChange={(e) => setCircleForm({ ...circleForm, phone: e.target.value })}
                    inputMode="tel"
                    maxLength={25}
                  />
                </div>
                <div>
                  <Label className="text-xs">Email (optional)</Label>
                  <Input
                    type="email"
                    value={circleForm.email}
                    onChange={(e) => setCircleForm({ ...circleForm, email: e.target.value })}
                    maxLength={255}
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Preferred contact method</Label>
                <div className="flex gap-2">
                  {METHODS.map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setCircleForm({ ...circleForm, preferred_method: m })}
                      className={`px-3 py-1.5 rounded-full text-xs border transition capitalize ${
                        circleForm.preferred_method === m
                          ? "bg-primary/15 border-primary/50 text-primary"
                          : "bg-secondary/50 border-border/60 text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              </div>
              <label className="flex items-start gap-2.5 pt-1 cursor-pointer">
                <Checkbox
                  checked={circleForm.consent_urgent}
                  onCheckedChange={(v) => setCircleForm({ ...circleForm, consent_urgent: !!v })}
                />
                <span className="text-xs text-muted-foreground leading-snug">
                  I consent to EmoSense showing me this contact during an urgent support moment. Only a neutral request for help is ever shared — never my conversations or files.
                </span>
              </label>
              <Button
                onClick={addCircleContact}
                disabled={savingCircle}
                className="w-full bg-primary text-primary-foreground hover:bg-primary/90"
              >
                {savingCircle ? <Loader2 className="w-4 h-4 animate-spin" /> : "Save support contact"}
              </Button>
            </div>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
