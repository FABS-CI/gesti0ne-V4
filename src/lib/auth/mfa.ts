import { supabase } from "@/integrations/supabase/client";

/**
 * Double authentification (MFA) par application — MFA natif Supabase (TOTP).
 *
 * Règle (migration 0139) : le code à 6 chiffres est exigé si l'administrateur a coché
 * « MFA obligatoire » pour l'utilisateur, ou si l'utilisateur a activé le MFA lui-même.
 * La base refuse l'accès aux tables tant que la session n'est pas « aal2 ».
 */

export type StatutMfa = {
  obligatoire: boolean;
  facteur_verifie: boolean;
  exige: boolean;
  aal: string;
};

const DUREE_CACHE_MS = 5 * 60_000;
const cache = new Map<string, { valeur: StatutMfa | null; le: number }>();

/** Oublie le statut mémorisé (après activation, désactivation, déconnexion). */
export function oublierStatutMfa() {
  cache.clear();
}

/**
 * Statut MFA de l'utilisateur connecté. `null` si la fonction n'existe pas encore en
 * base (migration 0139 non appliquée) ou en cas d'erreur réseau : on ne bloque pas
 * l'application dans ce cas (la base reste seule juge de l'accès aux données).
 */
export async function lireStatutMfa(userId: string): Promise<StatutMfa | null> {
  const memo = cache.get(userId);
  if (memo && Date.now() - memo.le < DUREE_CACHE_MS) return memo.valeur;
  const { data, error } = await supabase.rpc("mon_statut_mfa");
  const valeur = error || !data ? null : (data as unknown as StatutMfa);
  if (error) console.warn("[mfa] statut indisponible", error.message);
  cache.set(userId, { valeur, le: Date.now() });
  return valeur;
}

/**
 * Faut-il passer par l'écran /mfa avant d'entrer dans l'application ?
 * - session déjà « aal2 » : non ;
 * - un facteur vérifié existe (nextLevel = aal2) : oui, saisir le code ;
 * - MFA obligatoire sans facteur : oui, l'activer.
 */
export async function etapeMfaRequise(userId: string): Promise<boolean> {
  const { data: aal, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (error) {
    console.warn("[mfa] niveau de session illisible", error.message);
    return false;
  }
  if (aal.currentLevel === "aal2") return false;
  if (aal.nextLevel === "aal2") return true;
  const statut = await lireStatutMfa(userId);
  return statut?.exige === true;
}

/** Facteurs TOTP de l'utilisateur connecté. */
export async function facteursTotp() {
  const { data, error } = await supabase.auth.mfa.listFactors();
  if (error) throw error;
  const tous = data.all.filter((f) => f.factor_type === "totp");
  return {
    verifies: tous.filter((f) => f.status === "verified"),
    nonVerifies: tous.filter((f) => f.status !== "verified"),
  };
}

/** Un code TOTP valide : exactement 6 chiffres. */
export function codeMfaValide(code: string) {
  return /^\d{6}$/.test(code);
}
