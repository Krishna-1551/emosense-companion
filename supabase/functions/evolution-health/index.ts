// EmoSense — Evolution Health snapshot
// Computes health + evolution score + aggregated quality/feedback/language/follow-up telemetry. Admin-only.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } });

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } }
    );
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    const { data: isAdmin } = await supabase.rpc("has_role", { _user_id: user.id, _role: "admin" });
    if (!isAdmin) return new Response(JSON.stringify({ error: "Forbidden" }), { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } });

    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const reader = serviceKey
      ? createClient(Deno.env.get("SUPABASE_URL")!, serviceKey)
      : supabase;

    const since = new Date(Date.now() - 7 * 86400_000).toISOString();
    const [{ data: overview }, { data: analytics }, { data: recs }, { data: decisions }, { data: obs }, { data: msgs7 }, { data: feedbackRows }, { data: followUpRows }] = await Promise.all([
      supabase.rpc("admin_overview"),
      reader.from("reply_analytics").select("repetition_score, question_count, solution_mode, language, emotion, reply_length, created_at").gte("created_at", since).limit(5000),
      supabase.from("evolution_recommendations").select("status"),
      supabase.from("evolution_decisions").select("new_status, created_at").gte("created_at", since),
      supabase.from("evolution_observations").select("bucket_start, active_users, message_count, avg_repetition, avg_questions, high_risk_count, solution_mode_pct").gte("bucket_start", since).order("bucket_start", { ascending: true }),
      reader.from("messages").select("user_id, role, risk_level, content, created_at").gte("created_at", since).limit(5000),
      reader.from("response_memory").select("feedback, feedback_reason, outcome_signal").gte("created_at", since).limit(2000),
      reader.from("care_follow_ups").select("status, outcome").gte("created_at", since).limit(1000),
    ]);

    const a = analytics || [];

    // If no pre-aggregated observations, compute daily buckets on the fly
    let observations = obs || [];
    if (observations.length === 0) {
      const buckets: Record<string, any> = {};
      const dayKey = (iso: string) => {
        const d = new Date(iso);
        return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())).toISOString();
      };
      for (const m of (msgs7 || []) as any[]) {
        const k = dayKey(m.created_at);
        const b = buckets[k] ||= { bucket_start: k, users: new Set(), message_count: 0, high_risk_count: 0, _rep: [], _q: [], _sol: 0, _solTotal: 0 };
        b.users.add(m.user_id);
        b.message_count++;
        if (m.risk_level === "high") b.high_risk_count++;
      }
      for (const r of a as any[]) {
        const k = dayKey(r.created_at);
        const b = buckets[k] ||= { bucket_start: k, users: new Set(), message_count: 0, high_risk_count: 0, _rep: [], _q: [], _sol: 0, _solTotal: 0 };
        b._rep.push(Number(r.repetition_score) || 0);
        b._q.push(Number(r.question_count) || 0);
        b._solTotal++;
        if (r.solution_mode) b._sol++;
      }
      observations = Object.values(buckets)
        .map((b: any) => ({
          bucket_start: b.bucket_start,
          active_users: b.users.size,
          message_count: b.message_count,
          avg_repetition: b._rep.length ? b._rep.reduce((s: number, x: number) => s + x, 0) / b._rep.length : 0,
          avg_questions: b._q.length ? b._q.reduce((s: number, x: number) => s + x, 0) / b._q.length : 0,
          high_risk_count: b.high_risk_count,
          solution_mode_pct: b._solTotal ? (b._sol / b._solTotal) * 100 : 0,
        }))
        .sort((a: any, b: any) => a.bucket_start.localeCompare(b.bucket_start));
    }

    const avg = (arr: number[]) => arr.length ? arr.reduce((s, x) => s + x, 0) / arr.length : 0;
    const repAvg = avg(a.map((r: any) => Number(r.repetition_score) || 0));
    const qAvg = avg(a.map((r: any) => Number(r.question_count) || 0));
    const solutionModePct = a.length ? Number(((a.filter((r: any) => r.solution_mode).length / a.length) * 100).toFixed(1)) : 0;

    // Language & multimodal attachment telemetry (anonymized aggregates)
    const languageDist: Record<string, number> = {};
    for (const r of a as any[]) {
      const lang = r.language || "unknown";
      languageDist[lang] = (languageDist[lang] || 0) + 1;
    }

    let voiceUploads = 0;
    let imageUploads = 0;
    let docUploads = 0;
    for (const m of (msgs7 || []) as any[]) {
      const txt = String(m.content || "");
      if (txt.includes("[[emosense-attachments:")) {
        if (txt.includes('"kind":"audio"')) voiceUploads++;
        if (txt.includes('"kind":"image"')) imageUploads++;
        if (txt.includes('"kind":"document"')) docUploads++;
      }
    }

    // Feedback & outcome breakdown
    const fb = { up: 0, down: 0, helped: 0, corrected: 0, repeated: 0, reasons: {} as Record<string, number> };
    for (const r of (feedbackRows || []) as any[]) {
      if (r.feedback === "up") fb.up++;
      if (r.feedback === "down") fb.down++;
      if (r.feedback_reason) fb.reasons[r.feedback_reason] = (fb.reasons[r.feedback_reason] || 0) + 1;
      if (r.outcome_signal === "helped") fb.helped++;
      if (r.outcome_signal === "corrected") fb.corrected++;
      if (r.outcome_signal === "repeated_concern") fb.repeated++;
    }

    // Follow-up check-in outcomes
    const followUps = { pending: 0, better: 0, same: 0, worse: 0, human: 0 };
    for (const f of (followUpRows || []) as any[]) {
      if (f.status === "pending") followUps.pending++;
      if (f.outcome && (followUps as any)[f.outcome] !== undefined) (followUps as any)[f.outcome]++;
    }

    // Health score (0-100): quality (rep low + questions balanced) 60 + activity 40
    const qualityScore = Math.max(0, Math.round((1 - Math.min(repAvg, 1)) * 40 + (qAvg <= 1.2 ? 20 : Math.max(0, 20 - (qAvg - 1.2) * 10))));
    const activityScore = Math.min(40, Math.round(((overview?.[0]?.active_today ?? 0) / 20) * 40));
    const healthScore = Math.min(100, qualityScore + activityScore);

    const totalRecs = (recs || []).length;
    const approved = (recs || []).filter((r: any) => r.status === "approved" || r.status === "implemented").length;
    const implemented = (recs || []).filter((r: any) => r.status === "implemented").length;
    const evolutionScore = totalRecs === 0 ? 0 : Math.round(((approved * 0.6 + implemented * 0.4) / totalRecs) * 100);

    const kpis = {
      avg_repetition: Number(repAvg.toFixed(3)),
      avg_questions: Number(qAvg.toFixed(2)),
      solution_mode_pct: solutionModePct,
      total_users: overview?.[0]?.total_users ?? 0,
      total_messages: overview?.[0]?.total_messages ?? 0,
      active_today: overview?.[0]?.active_today ?? 0,
      high_risk_today: overview?.[0]?.high_risk_today ?? 0,
      language_distribution: languageDist,
      attachments_7d: { audio: voiceUploads, image: imageUploads, document: docUploads },
      feedback_7d: fb,
      follow_ups_7d: followUps,
      recommendations: {
        total: totalRecs,
        pending: (recs || []).filter((r: any) => r.status === "pending").length,
        approved,
        rejected: (recs || []).filter((r: any) => r.status === "rejected").length,
        archived: (recs || []).filter((r: any) => r.status === "archived").length,
        implemented,
      },
      recent_decisions: (decisions || []).length,
    };

    return new Response(JSON.stringify({
      generated_at: new Date().toISOString(),
      health_score: healthScore,
      evolution_score: evolutionScore,
      kpis,
      observations,
    }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
  } catch (e) {
    console.error("evolution-health error", e);
    return new Response(JSON.stringify({ error: e instanceof Error ? e.message : "Unknown" }), {
      status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
