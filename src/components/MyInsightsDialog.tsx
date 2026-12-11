import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { MoodDashboard } from "@/components/MoodDashboard";
import { Sparkles } from "lucide-react";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

export function MyInsightsDialog({ open, onOpenChange }: Props) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="bg-card border-border/70 max-w-xl max-h-[85vh] overflow-y-auto p-6">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-lg font-semibold text-foreground">
            <Sparkles className="w-4 h-4 text-primary" />
            My Insights
          </DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">
            A quiet look at your recent emotional patterns and mood over time.
          </DialogDescription>
        </DialogHeader>
        <div className="pt-2">
          <MoodDashboard />
        </div>
      </DialogContent>
    </Dialog>
  );
}
