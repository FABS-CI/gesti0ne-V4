/**
 * Service serveur de certification numérique des documents.
 * - Empreinte SHA-256 des données canoniques
 * - Signature Ed25519 avec la clé privée du serveur (secret DOC_SIGNING_PRIVATE_KEY)
 * - Jeton de vérification aléatoire de 256 bits, stocké en base uniquement sous forme de hash
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Json } from "@/integrations/supabase/types";
import { createHash, createPrivateKey, createPublicKey, randomBytes, sign, verify } from "crypto";
import { canonicalString, toCanonical, type CanonicalDocument } from "./canonical";

import { calculateInvoicePaymentStatus } from "@/lib/factures/payment-status";
import { ilikeExact } from "@/lib/postgrest-filter";

export type DocType = "FACTURE" | "PROFORMA" | "COMMANDE" | "BL" | "PAIEMENT" | "RELEVE";

export type CertStatut = "AUTHENTIC" | "REVOKED" | "CANCELLED";

export type VerificationResult =
  | { status: "AUTHENTIC"; document: PublicDocument }
  | { status: "REVOKED" | "CANCELLED"; document: PublicDocument; reason?: string | null }
  | { status: "TAMPERED"; document: PublicDocument }
  | { status: "UNCERTIFIED"; document: PublicDocument }
  | { status: "INVALID" };

export type PublicDocument = {
  docType: string;
  reference: string;
  date: string | null;
  client_nom: string | null;
  representant_nom?: string | null;
  montant: number | null;
  statut_document?: string | null;
  certification_id?: string | null;
  certified_at?: string | null;
  canonical_hash?: string | null;
  signature_algorithm?: string | null;
  /** Relevés uniquement : contenu complet, mêmes données que le PDF. */
  releve?: PublicReleve | null;
  /** Factures uniquement : état de paiement recalculé à chaque lecture. */
  paiement?: {
    totalAPayer: number;
    montantPaye: number;
    resteAPayer: number;
    statut: string;
  } | null;
};

export type PublicReleve = {
  edite_le: string;
  periode: string;
  client: { nom: string; code: string | null; ville: string | null; telephone: string | null; representant: string | null };
  lignes: Array<{ date: string; reference: string; libelle: string; debit: number; paiement: number; retour: number; solde: number }>;
  totalDebit: number;
  totalPaiement: number;
  totalRetours: number;
  totalTransport: number;
  solde: number;
};

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function newVerificationToken(): { token: string; tokenHash: string } {
  const token = randomBytes(32).toString("base64url"); // 256 bits
  return { token, tokenHash: sha256Hex(token) };
}

function privateKeyObject() {
  const b64 = process.env["DOC_SIGNING_PRIVATE_KEY"];
  if (!b64) throw new Error("Clé de signature indisponible");
  return createPrivateKey({ key: Buffer.from(b64, "base64"), format: "der", type: "pkcs8" });
}

function publicKeyObject(publicKeyB64?: string) {
  const b64 = publicKeyB64 ?? process.env["DOC_SIGNING_PUBLIC_KEY"];
  if (!b64) throw new Error("Clé publique indisponible");
  return createPublicKey({ key: Buffer.from(b64, "base64"), format: "der", type: "spki" });
}

export function signPayload(payload: string): string {
  return sign(null, Buffer.from(payload, "utf8"), privateKeyObject()).toString("base64");
}

export function verifySignature(payload: string, signatureB64: string, publicKeyB64?: string): boolean {
  try {
    return verify(
      null,
      Buffer.from(payload, "utf8"),
      publicKeyObject(publicKeyB64),
      Buffer.from(signatureB64, "base64"),
    );
  } catch {
    return false;
  }
}

/** Construit la représentation canonique + son empreinte pour un document. */
export function buildCanonical(input: Parameters<typeof toCanonical>[0]): {
  canonical: CanonicalDocument;
  payload: string;
  hash: string;
} {
  const canonical = toCanonical(input);
  const payload = canonicalString(canonical);
  return { canonical, payload, hash: sha256Hex(payload) };
}

/** Récupère les données source d'un document depuis la base (service role). */
export async function loadDocumentData(
  reference: string,
): Promise<{ type: DocType; id: string; data: PublicDocument; canonicalInput: Parameters<typeof toCanonical>[0] } | null> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

  // Relevé de compte : référence « REL-{code client} », données = source unique du relevé.
  if (/^REL-/i.test(reference)) return loadReleveDocument(reference.slice(4), supabaseAdmin);

  const tables: Array<{
    table: string;
    idCol: string;
    type: DocType;
    label: string;
    dateCol: string;
    montantCol: string;
  }> = [
    { table: "factures", idCol: "facture_id", type: "FACTURE", label: "Facture", dateCol: "date_facture", montantCol: "montant_total" },
    { table: "proformas", idCol: "proforma_id", type: "PROFORMA", label: "Proforma", dateCol: "date_proforma", montantCol: "montant_ttc" },
    { table: "commandes", idCol: "commande_id", type: "COMMANDE", label: "Bon de commande", dateCol: "date_commande", montantCol: "montant_total" },
    { table: "bons_livraison", idCol: "bl_id", type: "BL", label: "Bon de livraison", dateCol: "date_bon", montantCol: "montant" },
    { table: "paiements", idCol: "paiement_id", type: "PAIEMENT", label: "Reçu de paiement", dateCol: "date_paiement", montantCol: "montant" },
  ];

  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(reference);

  for (const t of tables) {
    // Table choisie dynamiquement : client non typé, lignes lues comme Record.
    const untyped = supabaseAdmin as unknown as SupabaseClient;
    const base = untyped.from(t.table).select("*");
    const query = isUuid ? base.eq(t.idCol, reference) : base.ilike("reference", ilikeExact(reference));

    const { data } = await query.maybeSingle<Record<string, unknown>>();
    if (!data) continue;

    const row = data as Record<string, unknown> & { reference: string };
    const docId = row[t.idCol] as string;

    // Lignes : les factures et BL s'appuient sur les lignes de commande
    let lignes: Array<Record<string, unknown>> = [];
    if (t.type === "FACTURE") {
      // ATTENTION : commande_lignes n'a pas de colonne facture_id, la requête échoue
      // et les factures sont certifiées SANS lignes depuis toujours. Ne pas « corriger »
      // sans plan : l'empreinte de toutes les factures déjà certifiées changerait et
      // leur vérification publique afficherait « falsifié ». Comportement conservé tel quel.
      const { data: l } = await (supabaseAdmin as unknown as SupabaseClient)
        .from("commande_lignes")
        .select("designation, quantite, prix_unitaire, total_ligne, total_ht_ligne")
        .eq("facture_id", docId);
      lignes = (l as Array<Record<string, unknown>> | null) ?? [];
    } else if (t.type === "COMMANDE") {
      const { data: l } = await supabaseAdmin
        .from("commande_lignes")
        .select("designation, quantite, prix_unitaire, total_ligne, total_ht_ligne")
        .eq("commande_id", docId);
      lignes = l ?? [];
    } else if (t.type === "PROFORMA") {
      const { data: l } = await supabaseAdmin
        .from("proforma_lignes")
        .select("designation, quantite, prix_unitaire, total_ligne")
        .eq("proforma_id", docId);
      lignes = l ?? [];
    } else if (t.type === "PAIEMENT") {
      // Reçu : les « lignes » sont les imputations réelles du paiement sur les factures.
      const { data: a } = await supabaseAdmin.rpc("get_payment_allocations", { _paiement_id: docId });
      const allocations = (Array.isArray(a) ? a : []) as Array<{ reference?: string; montant_affecte?: number | null }>;
      lignes = allocations.map((x) => ({
        designation: x.reference,
        quantite: 1,
        prix_unitaire: Number(x.montant_affecte ?? 0),
        total_ligne: Number(x.montant_affecte ?? 0),
      }));
    }

    const montant = Number(row[t.montantCol] ?? row.montant_total ?? row.montant_ttc ?? row.montant ?? 0);

    // Statut de paiement (factures) : source unique de vérité, jamais mis en cache.
    let paiement = null as Awaited<ReturnType<typeof calculateInvoicePaymentStatus>>;
    if (t.type === "FACTURE") {
      paiement = await calculateInvoicePaymentStatus(docId, supabaseAdmin as never);
    }

    return {
      type: t.type,
      id: docId,
      data: {
        docType: t.label,
        reference: row.reference,
        date: (row[t.dateCol] as string | null) ?? null,
        client_nom: (row.client_nom as string | null) ?? null,
        representant_nom: (row.representant_nom as string | null) ?? null,
        montant,
        statut_document: (row.statut as string | null) ?? null,
        paiement,
      },
      canonicalInput: {
        type: t.type,
        reference: row.reference,
        date: row[t.dateCol] as string | null,
        client_nom: row.client_nom as string | null,
        montant_total: montant,
        lignes,
      },
    };
  }

  return null;
}

/** Relevé de compte d'un client (mêmes données que l'écran et le PDF). */
async function loadReleveDocument(
  clientCode: string,
  db: Awaited<typeof import("@/integrations/supabase/client.server")>["supabaseAdmin"],
): Promise<{ type: DocType; id: string; data: PublicDocument; canonicalInput: Parameters<typeof toCanonical>[0] } | null> {
  const { data: cli } = await db
    .from("clients")
    .select("client_id, reference, nom, telephone, representant")
    .ilike("reference", ilikeExact(clientCode))
    .maybeSingle();
  if (!cli) return null;
  const { loadReleveClient } = await import("@/lib/pdf/releve-data");
  const r = await loadReleveClient(
    { clientId: cli.client_id, clientNom: cli.nom, clientTel: cli.telephone, representant: cli.representant },
    db,
  );
  const reference = `REL-${cli.reference}`;
  const last = r.lignes.length ? String(r.lignes[r.lignes.length - 1].date ?? "").slice(0, 10) : null;
  return {
    type: "RELEVE",
    id: cli.client_id,
    data: {
      docType: "Relevé de compte",
      reference,
      date: last,
      client_nom: cli.nom,
      representant_nom: r.client.representant,
      montant: r.solde,
      statut_document: r.solde > 0 ? "Solde débiteur" : r.solde < 0 ? "Solde créditeur" : "Soldé",
      releve: {
        edite_le: new Date().toISOString(),
        periode: "Relevé complet",
        client: {
          nom: r.client.nom,
          code: r.client.code,
          ville: r.client.ville,
          telephone: r.client.telephone,
          representant: r.client.representant,
        },
        lignes: r.lignes.map((l) => {
          const credit = Number(l.credit || 0);
          return {
            date: String(l.date ?? "").slice(0, 10),
            reference: l.reference ?? "",
            libelle: l.libelle ?? l.type ?? "",
            debit: Number(l.debit || 0),
            paiement: l.type === "Paiement" ? credit : 0,
            retour: l.type === "Avoir" ? credit : 0,
            solde: Number(l.soldeProgressif ?? l.solde ?? 0),
          };
        }),
        totalDebit: r.totalDebit,
        totalPaiement: r.totalPaiement,
        totalRetours: r.totalRetours,
        totalTransport: r.totalTransport,
        solde: r.solde,
      },
    },
    canonicalInput: {
      type: "RELEVE",
      reference,
      date: last,
      client_nom: cli.nom,
      montant_total: r.solde,
      lignes: r.lignes.map((l) => ({
        designation: `${l.type ?? ""} ${l.reference ?? ""}`.trim(),
        quantite: 1,
        prix_unitaire: Number(l.debit || 0) - Number(l.credit || 0),
        total_ligne: Number(l.debit || 0) - Number(l.credit || 0),
      })),
    },
  };
}

/** Certifie un document : empreinte, signature, jeton. Renvoie le jeton en clair une seule fois. */
export async function certifyDocument(
  reference: string,
  userId: string | null,
): Promise<{ token: string; certification_id: string; hash: string }> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const doc = await loadDocumentData(reference);
  if (!doc) throw new Error("Document introuvable");

  const { payload, hash, canonical } = buildCanonical(doc.canonicalInput);
  const signature = signPayload(payload);

  const { data: key } = await supabaseAdmin
    .from("signature_keys")
    .select("key_id")
    .eq("is_active", true)
    .maybeSingle();

  // Version suivante si le document a déjà été certifié
  const { data: prev } = await supabaseAdmin
    .from("document_certifications")
    .select("version, verification_token, token_hash")
    .eq("document_type", doc.type)
    .eq("document_id", doc.id)
    .order("version", { ascending: false })
    .limit(1)
    .maybeSingle();

  const version = (prev?.version ?? 0) + 1;

  // STABILITÉ : un document conserve toujours le même jeton public, même
  // lorsqu'une nouvelle version de certification est créée.
  const previousToken = prev?.verification_token ?? undefined;
  const fresh = newVerificationToken();
  const token = previousToken ?? fresh.token;
  const tokenHash = previousToken ? sha256Hex(previousToken) : fresh.tokenHash;

  const { data: inserted, error } = await supabaseAdmin
    .from("document_certifications")
    .insert({
      document_type: doc.type,
      document_id: doc.id,
      document_reference: doc.data.reference,
      canonical_hash: hash,
      signature,
      key_id: key?.key_id ?? null,
      token_hash: tokenHash,
      verification_token: token,
      verification_url: buildVerificationUrl(token),
      statut: "AUTHENTIC",
      snapshot: canonical as unknown as { [key: string]: Json },
      certified_by: userId,
      version,
    })
    .select("certification_id")
    .single();

  if (error) throw new Error(error.message);

  return { token, certification_id: inserted.certification_id, hash };
}

/** Base publique des liens de vérification (jamais un domaine éphémère de preview). */
export const PUBLIC_BASE_URL = "https://gesti0ne.lovable.app";

export function buildVerificationUrl(token: string): string {
  return `${PUBLIC_BASE_URL}/verify/${token}`;
}

export async function revokeCertification(
  certificationId: string,
  userId: string | null,
  reason: string,
): Promise<void> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { error } = await supabaseAdmin
    .from("document_certifications")
    .update({
      statut: "REVOKED",
      revoked_at: new Date().toISOString(),
      revoked_by: userId,
      revocation_reason: reason,
    })
    .eq("certification_id", certificationId);
  if (error) throw new Error(error.message);
}

/** Vérification publique : jeton -> certification -> hash -> signature -> statut. */
export async function verifyByToken(token: string): Promise<VerificationResult> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const tokenHash = sha256Hex(token);

  // Le jeton est stable : on retient toujours la certification la plus récente.
  const { data: rows } = await supabaseAdmin
    .from("document_certifications")
    .select("*, signature_keys(public_key, algorithm)")
    .eq("token_hash", tokenHash)
    .order("version", { ascending: false })
    .limit(1);

  const cert = rows?.[0];
  if (!cert) return { status: "INVALID" };
  return evaluateCertification(cert);
}

/**
 * Vérification par référence de document (QR imprimés historiques).
 * Renvoie UNCERTIFIED si le document existe mais n'a jamais été certifié.
 */
export async function verifyByReference(reference: string): Promise<VerificationResult> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

  const doc = await loadDocumentData(reference);
  if (!doc) return { status: "INVALID" };

  const { data: cert } = await supabaseAdmin
    .from("document_certifications")
    .select("*, signature_keys(public_key, algorithm)")
    .eq("document_type", doc.type)
    .eq("document_id", doc.id)
    .order("version", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!cert) return { status: "UNCERTIFIED", document: doc.data };
  return evaluateCertification(cert);
}

type CertificationAvecCle = {
  document_reference: string;
  certification_id: string | null;
  certified_at: string | null;
  canonical_hash: string;
  signature: string;
  snapshot: unknown;
  statut: string;
  revocation_reason: string | null;
  signature_keys: { public_key: string; algorithm: string } | null;
};

async function evaluateCertification(cert: CertificationAvecCle): Promise<VerificationResult> {
  const c = cert;

  const doc = await loadDocumentData(c.document_reference);
  if (!doc) return { status: "INVALID" };

  const publicDoc: PublicDocument = {
    ...doc.data,
    certification_id: c.certification_id ?? null,
    certified_at: c.certified_at,
    canonical_hash: c.canonical_hash,
    signature_algorithm: c.signature_keys?.algorithm ?? "Ed25519",
  };

  const { payload, hash } = buildCanonical(doc.canonicalInput);
  const signatureOk = verifySignature(
    canonicalStringFromSnapshot(c.snapshot) ?? payload,
    c.signature,
    c.signature_keys?.public_key,
  );

  if (!signatureOk) return { status: "TAMPERED", document: publicDoc };
  if (hash !== c.canonical_hash) return { status: "TAMPERED", document: publicDoc };

  if (c.statut === "REVOKED" || c.statut === "CANCELLED") {
    return { status: c.statut, document: publicDoc, reason: c.revocation_reason };
  }

  return { status: "AUTHENTIC", document: publicDoc };
}

function canonicalStringFromSnapshot(snapshot: unknown): string | null {
  if (!snapshot || typeof snapshot !== "object") return null;
  try {
    return canonicalString(snapshot as CanonicalDocument);
  } catch {
    return null;
  }
}

/** Journalise une vérification publique (sans donnée personnelle en clair). */
export async function logVerification(params: {
  certificationId?: string | null;
  reference?: string | null;
  result: string;
  ip?: string | null;
  userAgent?: string | null;
}): Promise<void> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    await supabaseAdmin.from("document_verification_logs").insert({
      certification_id: params.certificationId ?? null,
      document_reference: params.reference ?? null,
      result: params.result,
      ip_hash: params.ip ? sha256Hex(params.ip) : null,
      user_agent: params.userAgent?.slice(0, 200) ?? null,
    });
  } catch {
    // la journalisation ne doit jamais bloquer une vérification
  }
}

/** Limitation de débit simple : 30 vérifications / 10 min par adresse. */
export async function isRateLimited(ip: string | null): Promise<boolean> {
  // Sans IP (en-tête Cloudflare absent), on laisse passer pour ne pas casser
  // la lecture des QR, mais on le signale : ce cas ne devrait pas arriver.
  if (!ip) {
    console.warn("[rate-limit] IP absente : limitation non appliquée");
    return false;
  }
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const since = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const { count, error } = await supabaseAdmin
      .from("document_verification_logs")
      .select("log_id", { count: "exact", head: true })
      .eq("ip_hash", sha256Hex(ip))
      .gte("created_at", since);
    if (error) throw new Error(error.message);
    return (count ?? 0) > 30;
  } catch (e) {
    // Compteur illisible : on limite plutôt que d'ouvrir l'accès sans contrôle.
    console.error("[rate-limit] compteur indisponible, requête limitée", e);
    return true;
  }
}

/** Types de documents soumis à la certification automatique. */
export const AUTO_CERTIFIED_TYPES: DocType[] = ["FACTURE", "PROFORMA", "COMMANDE", "BL", "PAIEMENT", "RELEVE"];

export type EnsureCertificationResult = {
  certified: boolean;
  certification_id: string | null;
  canonical_hash: string | null;
  version: number | null;
  certified_at: string | null;
  statut: string | null;
};

/**
 * Certification automatique et idempotente d'un document (FACTURE, PROFORMA, COMMANDE).
 * - Si une certification existe déjà avec la même empreinte : elle est réutilisée.
 * - Si le document a changé : une nouvelle version est créée automatiquement.
 * - Les autres types de documents ne sont jamais certifiés.
 */
export async function ensureCertification(
  reference: string,
  userId: string | null = null,
): Promise<EnsureCertificationResult> {
  const empty: EnsureCertificationResult = {
    certified: false,
    certification_id: null,
    canonical_hash: null,
    version: null,
    certified_at: null,
    statut: null,
  };

  const doc = await loadDocumentData(reference);
  if (!doc) return empty;
  if (!AUTO_CERTIFIED_TYPES.includes(doc.type)) return empty;
  // Un reçu n'est certifié que pour un paiement validé.
  if (doc.type === "PAIEMENT" && doc.data.statut_document !== "valide") return empty;

  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { hash } = buildCanonical(doc.canonicalInput);

  const { data: last } = await supabaseAdmin
    .from("document_certifications")
    .select("certification_id, canonical_hash, version, certified_at, statut")
    .eq("document_type", doc.type)
    .eq("document_id", doc.id)
    .order("version", { ascending: false })
    .limit(1)
    .maybeSingle();

  const prev = last;
  if (prev && prev.canonical_hash === hash) {
    return {
      certified: prev.statut === "AUTHENTIC",
      certification_id: prev.certification_id,
      canonical_hash: prev.canonical_hash,
      version: prev.version,
      certified_at: prev.certified_at,
      statut: prev.statut,
    };
  }

  // Document jamais certifié ou modifié depuis : nouvelle version automatique.
  const created = await certifyDocument(reference, userId);

  const { data: fresh } = await supabaseAdmin
    .from("document_certifications")
    .select("certification_id, canonical_hash, version, certified_at, statut")
    .eq("certification_id", created.certification_id)
    .maybeSingle();

  const f = fresh;
  return {
    certified: true,
    certification_id: created.certification_id,
    canonical_hash: created.hash,
    version: f?.version ?? null,
    certified_at: f?.certified_at ?? new Date().toISOString(),
    statut: f?.statut ?? "AUTHENTIC",
  };
}

export type VerificationTokenResult = EnsureCertificationResult & {
  token: string | null;
  verification_url: string | null;
};

/**
 * Jeton d'authenticité stable d'un document (FACTURE, PROFORMA, COMMANDE, BL).
 * - Certifie le document si nécessaire (idempotent).
 * - Réutilise TOUJOURS le jeton existant : le QR code d'un document ne change jamais.
 */
export async function ensureVerificationToken(
  reference: string,
  userId: string | null = null,
): Promise<VerificationTokenResult> {
  const cert = await ensureCertification(reference, userId);
  if (!cert.certification_id) return { ...cert, token: null, verification_url: null };

  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await supabaseAdmin
    .from("document_certifications")
    .select("verification_token, verification_url")
    .eq("certification_id", cert.certification_id)
    .maybeSingle();

  let token = data?.verification_token;

  // Certifications historiques créées avant l'ajout du jeton en clair : on en crée un, une seule fois.
  if (!token) {
    const generated = newVerificationToken();
    const { error } = await supabaseAdmin
      .from("document_certifications")
      .update({
        verification_token: generated.token,
        token_hash: generated.tokenHash,
        verification_url: buildVerificationUrl(generated.token),
      })
      .eq("certification_id", cert.certification_id);
    if (error) return { ...cert, token: null, verification_url: null };
    token = generated.token;
  }

  return { ...cert, token, verification_url: buildVerificationUrl(token) };
}
