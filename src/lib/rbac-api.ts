import { supabase } from "@/integrations/supabase/client";

// ---------- Types ----------

export type RbacRole = {
  role_id: string;
  code: string;
  libelle: string;
  description: string | null;
  actif: boolean;
  systeme: boolean;
  hierite_de: string | null;
  created_at: string;
  updated_at: string;
};

export type RbacPermission = {
  code: string;
  module: string;
  sous_module: string | null;
  action: string;
  libelle: string;
  description: string | null;
};

export type RbacRolePermission = {
  role_id: string;
  permission_code: string;
  accorde: boolean;
};

export type RbacAuditRow = {
  id: string;
  created_at: string;
  user_id: string | null;
  user_email: string | null;
  role_id: string | null;
  role_code: string | null;
  action: string;
  details: Record<string, unknown> | null;
  ip?: string | null;
  user_agent?: string | null;
  avant?: Record<string, unknown> | null;
  apres?: Record<string, unknown> | null;
};

export type UserProfile = {
  id: string;
  email: string | null;
  nom_complet: string | null;
  actif: boolean;
  prenom?: string | null;
  telephone?: string | null;
  fonction?: string | null;
  departement?: string | null;
  avatar_url?: string | null;
};

export type UserRoleAssignment = {
  user_id: string;
  role_id: string;
};

// ---------- Rôles ----------

export async function listRoles(): Promise<RbacRole[]> {
  const { data, error } = await supabase
    .from("rbac_roles")
    .select("*")
    .order("systeme", { ascending: false })
    .order("libelle");
  if (error) throw error;
  return (data ?? []) as RbacRole[];
}

// ---------- Permissions ----------

// (Ancien helper orderPermissionsForGrant retiré : le RPC atomique
// `rbac_bulk_set_permissions` ne dépend plus d'un ordre d'insertion,
// et aucun trigger de cohérence "voir requis" n'est actif en base.)

// ---------- Utilisateurs ----------

export async function listUserProfiles(): Promise<UserProfile[]> {
  const { data, error } = await supabase
    .from("profiles")
    .select("id, email, nom_complet, actif, prenom, telephone, fonction, departement, avatar_url")
    .order("nom_complet", { nullsFirst: false });
  if (error) throw error;
  return (data ?? []) as UserProfile[];
}

export async function listUserRoleAssignments(): Promise<UserRoleAssignment[]> {
  const { data, error } = await supabase.from("rbac_user_roles").select("user_id, role_id");
  if (error) throw error;
  return (data ?? []) as UserRoleAssignment[];
}

// ---------- Audit ----------

// ---------- Enforcement (pré-check client) ----------

/**
 * Pré-check RBAC v2 avant une mutation sensible.
 *
 * Appelle la fonction SQL `assert_permission(_perm)` qui lève une erreur
 * si l'utilisateur courant n'a pas la permission. À combiner avec RLS
 * côté DB pour un enforcement complet — ici on donne un feedback immédiat
 * à l'UI plutôt qu'un 42501 opaque.
 */
export async function assertPermission(perm: string): Promise<void> {
  const { error } = await supabase.rpc("assert_permission", { _perm: perm });
  if (error) {
    const err = new Error(`Permission refusée : ${perm}`);
    (err as Error & { kind?: string; permission?: string }).kind = "rbac";
    (err as Error & { kind?: string; permission?: string }).permission = perm;
    throw err;
  }
}

/**
 * Classifie une erreur remontée par une RPC / mutation Supabase afin
 * d'afficher un message clair distinguant :
 *  - `rbac`     → l'utilisateur n'a pas la permission (Matrice RBAC)
 *  - `business` → l'action est refusée par une règle métier (ex. inventaire déjà validé)
 *  - `auth`     → l'utilisateur n'est pas authentifié
 *  - `unknown`  → tout le reste (réseau, timeout, bug…)
 *
 * À utiliser dans les handlers de toast pour préfixer le message :
 *   const d = describeSupabaseError(err);
 *   toast.error(d.title, { description: d.message });
 */
export type SupabaseErrorKind = "rbac" | "business" | "auth" | "unknown";

export function describeSupabaseError(error: unknown): {
  kind: SupabaseErrorKind;
  title: string;
  message: string;
} {
  const raw =
    (error as { message?: string })?.message ??
    (typeof error === "string" ? error : "") ??
    "";
  const code = (error as { code?: string })?.code;

  // 1) Auth
  if (code === "28000" || /non authentifi[ée]/i.test(raw)) {
    return { kind: "auth", title: "Non authentifié", message: raw || "Session expirée." };
  }

  // 2) RBAC — assert_permission côté SQL (ERRCODE 42501) ou message client
  if (
    code === "42501" ||
    /permission refus[ée]e/i.test(raw) ||
    (error as { kind?: string })?.kind === "rbac"
  ) {
    const perm =
      (error as { permission?: string })?.permission ??
      raw.match(/permission refus[ée]e\s*:\s*([\w.]+)/i)?.[1];
    return {
      kind: "rbac",
      title: "Permission refusée",
      message: perm
        ? `Vous n'avez pas la permission « ${perm} ». Contactez un administrateur.`
        : raw || "Vous n'avez pas les droits nécessaires.",
    };
  }

  // 3) Règle métier — messages levés par RAISE EXCEPTION dans les RPC
  //    (interdit, déjà, impossible, non autorisé…)
  if (/(interdit|d[ée]j[àa]\s|impossible|non\s+autoris[ée]|invalide|verrouill[ée])/i.test(raw)) {
    return { kind: "business", title: "Règle métier", message: raw };
  }

  return { kind: "unknown", title: "Erreur", message: raw || "La demande a été refusée sans cause précise. Réessayez, puis contactez un administrateur si le problème persiste." };
}

/**
 * Enregistre un refus détecté côté client (RouteGuard) dans le journal RBAC.
 * Fire-and-forget : ne bloque jamais la navigation même en cas d'erreur réseau.
 */
export async function logPermissionDenied(
  perm: string,
  context: Record<string, unknown> = {},
): Promise<void> {
  try {
    await supabase.rpc("log_permission_denied", {
      _perm: perm,
      _context: context as never,
    });
  } catch {
    /* silencieux — l'audit ne doit pas casser l'UX */
  }
}
