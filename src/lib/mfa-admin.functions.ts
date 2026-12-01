import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/**
 * Administration de la double authentification (MFA) — réservé au Super Administrateur
 * (portée globale, comme le reste de l'administration des utilisateurs).
 * - case « MFA obligatoire » par utilisateur (profiles.mfa_required) ;
 * - réinitialisation (téléphone perdu) : suppression des facteurs TOTP de l'utilisateur,
 *   qui devra réactiver le MFA à sa prochaine connexion si la case est cochée.
 */

async function admin() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

async function assertGlobalScope(userId: string) {
  const db = await admin();
  const { data, error } = await db.rpc("is_global_scope", { _user_id: userId });
  if (error) throw new Error(error.message);
  if (!data) throw new Error("Accès réservé au Super Administrateur");
}

async function audit(actorId: string, action: string, targetId: string, after: unknown) {
  const db = await admin();
  await db.from("rbac2_audit").insert({
    actor_id: actorId,
    action,
    target_type: "user",
    target_id: targetId,
    before: null,
    after: (after ?? null) as never,
  });
}

export type LigneMfaAdmin = {
  id: string;
  nom_complet: string | null;
  email: string | null;
  obligatoire: boolean;
  active: boolean;
};

export const mfaAdminListe = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<LigneMfaAdmin[]> => {
    await assertGlobalScope(context.userId);
    const db = await admin();
    const [{ data: profils, error }, { data: comptes, error: authError }] = await Promise.all([
      db.from("profiles").select("id,nom_complet,email,mfa_required").order("nom_complet"),
      db.auth.admin.listUsers({ page: 1, perPage: 1000 }),
    ]);
    if (error) throw new Error(error.message);
    if (authError) throw new Error(authError.message);
    const actifs = new Set(
      (comptes?.users ?? [])
        .filter((u) =>
          (u.factors ?? []).some((f) => f.factor_type === "totp" && f.status === "verified"),
        )
        .map((u) => u.id),
    );
    return (profils ?? []).map((p) => ({
      id: p.id,
      nom_complet: p.nom_complet,
      email: p.email,
      obligatoire: p.mfa_required === true,
      active: actifs.has(p.id),
    }));
  });

export const mfaAdminObligatoire = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ user_id: z.string().uuid(), obligatoire: z.boolean() }).parse(input),
  )
  .handler(async ({ data, context }) => {
    await assertGlobalScope(context.userId);
    const db = await admin();
    const { error } = await db
      .from("profiles")
      .update({ mfa_required: data.obligatoire, updated_at: new Date().toISOString() })
      .eq("id", data.user_id);
    if (error) throw new Error(error.message);
    await audit(context.userId, "user.mfa.obligatoire", data.user_id, {
      obligatoire: data.obligatoire,
    });
    return { ok: true };
  });

export const mfaAdminReinitialiser = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ user_id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    await assertGlobalScope(context.userId);
    const db = await admin();
    const { data: liste, error } = await db.auth.admin.mfa.listFactors({ userId: data.user_id });
    if (error) throw new Error(error.message);
    let supprimes = 0;
    for (const f of liste?.factors ?? []) {
      const { error: delError } = await db.auth.admin.mfa.deleteFactor({
        id: f.id,
        userId: data.user_id,
      });
      if (delError) throw new Error(delError.message);
      supprimes += 1;
    }
    await audit(context.userId, "user.mfa.reinitialiser", data.user_id, {
      facteurs_supprimes: supprimes,
    });
    return { ok: true, supprimes };
  });
