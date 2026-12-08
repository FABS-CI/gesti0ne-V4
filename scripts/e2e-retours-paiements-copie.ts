/* eslint-disable @typescript-eslint/no-explicit-any -- script d'essai hors build : lignes SQL brutes (pg), non typées */
import { Client } from "pg";
import { randomUUID } from "node:crypto";
import { disposableDatabaseUrl } from "../src/test/disposable-database";
// Parcours complet retours + paiements sur une COPIE INTÉGRALE locale (gesti0ne_test_*), jamais la base réelle.
// GESTI0NE_RUN_DB_TESTS=disposable GESTI0NE_TEST_DATABASE_URL=postgresql://postgres@localhost:55433/gesti0ne_test_full?sslmode=disable \
//   GESTI0NE_TEST_ADMIN_ID=<uuid super admin> bun scripts/e2e-retours-paiements-copie.ts
const URL = disposableDatabaseUrl(process.env) ?? (() => { throw new Error("Base jetable obligatoire"); })();
const ADMIN = process.env.GESTI0NE_TEST_ADMIN_ID ?? (() => { throw new Error("GESTI0NE_TEST_ADMIN_ID obligatoire"); })();
const res: [string, boolean, string][] = [];
const ok = (name: string, cond: boolean, detail = "") => { res.push([name, cond, detail]); };
async function conn() {
  const c = new Client({ connectionString: URL }); await c.connect();
  await c.query(`select set_config('request.jwt.claim.sub',$1,false), set_config('request.jwt.claim.role','authenticated',false), set_config('request.jwt.claims',$2,false)`, [ADMIN, JSON.stringify({ sub: ADMIN, role: "authenticated" })]);
  return c;
}
const num = (v: unknown) => Number(v);
async function one<T = any>(c: Client, sql: string, p: unknown[] = []) { return (await c.query(sql, p)).rows[0] as T; }
async function refused(c: Client, f: () => Promise<unknown>) {
  await c.query("savepoint s");
  try { await f(); await c.query("set constraints all immediate; set constraints all deferred"); await c.query("release savepoint s"); return null; }
  catch (e: any) { await c.query("rollback to savepoint s"); return e.message as string; }
}
async function invariants(c: Client, tag: string) {
  const s = await one(c, "select count(*) n from clients where solde is distinct from solde_client_calcule(client_id)");
  ok(`${tag} : soldes clients = calcul du relevé (1032 clients)`, num(s.n) === 0, `${s.n} écart(s)`);
  const e = await one(c, "select count(*) n from (select ecriture_id from ecriture_lignes group by 1 having round(sum(coalesce(debit,0))-sum(coalesce(credit,0)),2)<>0) x");
  ok(`${tag} : toutes les écritures équilibrées`, num(e.n) === 0, `${e.n} déséquilibrée(s)`);
}
async function main() {
  const db = await conn();
  await invariants(db, "Base copiée");
  // Client réel avec dette et une facture ayant des lignes retournables
  const cand = (await db.query(`select f.facture_id, f.client_id, f.reference, c.nom, c.solde, f.montant_total - coalesce(f.montant_paye,0) reste
     from factures f join clients c on c.client_id=f.client_id
     where f.statut not in ('annulee','brouillon') and c.solde > 100000 and f.montant_total - coalesce(f.montant_paye,0) > 20000
     order by c.solde desc limit 30`)).rows;
  let pick: any = null, ligne: any = null;
  for (const f of cand) {
    const l = (await db.query("select * from get_lignes_retournables($1)", [f.facture_id])).rows.find((r: any) => num(r.qte_disponible ?? 0) >= 1);
    if (l) { pick = f; ligne = l; break; }
  }
  if (!pick) throw new Error("aucune facture réelle retournable");
  console.log("Client:", pick.nom, "facture", pick.reference, "solde", pick.solde, "ligne", JSON.stringify(ligne).slice(0, 300));
  const depot = (await one(db, "select depot_id from commandes co join factures f on f.commande_id=co.commande_id where f.facture_id=$1", [pick.facture_id]))?.depot_id
    ?? (await one(db, "select depot_id from depots limit 1")).depot_id;

  await db.query("begin");
  const solde0 = num((await one(db, "select solde from clients where client_id=$1", [pick.client_id])).solde);
  const dispo0 = await one(db, "select retour_encours_disponible($1) d", [pick.client_id]);
  const prod = ligne.produit_id;
  const stock0 = num((await one(db, "select coalesce(sum(quantite),0) q from stocks_depots where produit_id=$1 and depot_id=$2", [prod, depot])).q);
  const ec0 = num((await one(db, "select count(*) n from ecritures_comptables")).n);

  // 1. Demande de retour d'une unité, au prix de la facture
  const rid = (await one(db, "select retour_creer_demande($1::jsonb) id", [JSON.stringify({ client_id: pick.client_id, depot_id: depot, facture_id: pick.facture_id, type_retour: "physique", motif: "Test E2E copie", lignes: [{ produit_id: prod, designation: ligne.designation ?? "x", quantite: 1 }] })])).id;
  await db.query("set constraints all immediate; set constraints all deferred");
  const r1 = await one(db, "select statut, version_no, _retour_encours_montant(retour_id) montant from retours where retour_id=$1", [rid]);
  const valeur = num(r1.montant);
  const dispo1 = await one(db, "select retour_encours_disponible($1) d", [pick.client_id]);
  ok("Retour : demande créée et réservée sur l'encours", num(dispo1.d.disponible ?? dispo1.d) === num(dispo0.d.disponible ?? dispo0.d) - valeur, `valeur ${valeur}, dispo ${JSON.stringify(dispo0.d)} → ${JSON.stringify(dispo1.d)}`);
  ok("Retour : le solde ne bouge pas tant que non validé", num((await one(db, "select solde from clients where client_id=$1", [pick.client_id])).solde) === solde0);
  // 2. Dépassement refusé
  const over = num(dispo1.d.disponible ?? dispo1.d) + 1;
  const msg = await refused(db, () => db.query("insert into retours(client_id,montant,statut,reference,depot_id) values($1,$2,'demande_creee',$3,$4)", [pick.client_id, over, "RET-E2E-" + randomUUID().slice(0, 6), depot]));
  ok("Retour : dépassement de l'encours refusé", msg !== null, msg ?? "accepté !");
  // 3. Réception magasin
  const lr = await one(db, "select ligne_id from retour_lignes where retour_id=$1", [rid]);
  const v1 = (await one(db, "select version_no from retours where retour_id=$1", [rid])).version_no;
  await db.query("select retour_receptionner($1,$2,$3::jsonb)", [rid, v1, JSON.stringify([{ ligne_id: lr.ligne_id, quantite_recue: 1, etat_reception: "conforme" }])]);
  const stock1 = num((await one(db, "select coalesce(sum(quantite),0) q from stocks_depots where produit_id=$1 and depot_id=$2", [prod, depot])).q);
  ok("Retour : réception remet 1 unité en stock", stock1 === stock0 + 1, `${stock0} → ${stock1}`);
  ok("Retour : réception sans effet sur le solde", num((await one(db, "select solde from clients where client_id=$1", [pick.client_id])).solde) === solde0);
  // 4. Validation comptable
  const r2 = await one(db, "select statut, version_no from retours where retour_id=$1", [rid]);
  await db.query("select retour_valider_compta($1,$2,'diminuer_solde','{}'::jsonb,'E2E')", [rid, r2.version_no]);
  await db.query("set constraints all immediate; set constraints all deferred");
  const solde2 = num((await one(db, "select solde from clients where client_id=$1", [pick.client_id])).solde);
  ok("Retour : validation diminue le solde exactement une fois", Math.round(solde2) === Math.round(solde0 - valeur), `${solde0} → ${solde2} (valeur ${valeur})`);
  const dispo2 = await one(db, "select retour_encours_disponible($1) d", [pick.client_id]);
  ok("Retour : plus de réservation après validation (pas de double déduction)", num(dispo2.d.disponible ?? dispo2.d) === num(dispo1.d.disponible ?? dispo1.d), JSON.stringify(dispo2.d));
  const ecr = num((await one(db, "select count(*) n from ecritures_comptables")).n);
  ok("Retour : écriture comptable générée", ecr > ec0, `${ec0} → ${ecr}`);
  await invariants(db, "Après retour");

  // 5. Paiement réel partiel avec clé d'idempotence
  const fac = await one(db, "select montant_total, coalesce(montant_paye,0) mp, statut from factures where facture_id=$1", [pick.facture_id]);
  const key = randomUUID();
  const payload = { facture_id: pick.facture_id, montant: 1000, mode_paiement: "especes", date_paiement: "2026-11-12", idempotency_key: key, notes: "E2E" };
  const p1 = await one(db, "select enregistrer_paiement($1::jsonb) r", [JSON.stringify(payload)]);
  const p2 = await one(db, "select enregistrer_paiement($1::jsonb) r", [JSON.stringify(payload)]);
  await db.query("set constraints all immediate; set constraints all deferred");
  const pid = p1.r?.paiement_id ?? p1.r?.id ?? p1.r;
  ok("Paiement : double soumission → un seul paiement", JSON.stringify(p1.r) === JSON.stringify(p2.r) && num((await one(db, "select count(*) n from paiements where idempotency_key=$1", [key])).n) === 1, JSON.stringify(p1.r).slice(0, 120));
  const pst = await one(db, "select statut from paiements where idempotency_key=$1", [key]);
  if (pst.statut !== "valide") { await db.query("select valider_paiement((select paiement_id from paiements where idempotency_key=$1),'E2E')", [key]); await db.query("set constraints all immediate; set constraints all deferred"); }
  const solde3 = num((await one(db, "select solde from clients where client_id=$1", [pick.client_id])).solde);
  ok("Paiement : 1 000 FCFA diminue le solde de 1 000", Math.round(solde3) === Math.round(solde2 - 1000), `${solde2} → ${solde3}`);
  const fac2 = await one(db, "select coalesce(montant_paye,0) mp from factures where facture_id=$1", [pick.facture_id]);
  ok("Paiement : la facture enregistre +1 000 payés", num(fac2.mp) === num(fac.mp) + 1000, `${fac.mp} → ${fac2.mp}`);
  // 6. Même clé, autre montant → refus
  const m2 = await refused(db, () => db.query("select enregistrer_paiement($1::jsonb)", [JSON.stringify({ ...payload, montant: 2000 })]));
  ok("Paiement : même clé avec autre montant refusée", m2 !== null, m2 ?? "acceptée !");
  // 7. Dépassement de la dette refusé
  const dd = await one(db, "select paiement_dette_disponible($1) d", [pick.client_id]);
  const m3 = await refused(db, () => db.query("select enregistrer_paiement($1::jsonb)", [JSON.stringify({ ...payload, idempotency_key: randomUUID(), montant: num(fac.montant_total) * 10 })]));
  ok("Paiement : montant supérieur à la dette refusé", m3 !== null, m3 ?? "accepté !");
  // 8. Annulation
  const realPid = (await one(db, "select paiement_id from paiements where idempotency_key=$1", [key])).paiement_id;
  await db.query("select annuler_paiement($1,'erreur_saisie','E2E')", [realPid]);
  await db.query("set constraints all immediate; set constraints all deferred");
  const solde4 = num((await one(db, "select solde from clients where client_id=$1", [pick.client_id])).solde);
  ok("Paiement : annulation rend les 1 000 FCFA au solde", Math.round(solde4) === Math.round(solde2), `${solde3} → ${solde4}`);
  await invariants(db, "Après paiement");
  await db.query("rollback");
  const after = num((await one(db, "select solde from clients where client_id=$1", [pick.client_id])).solde);
  ok("Rollback : copie remise à l'état initial", after === solde0);

  // 9. Concurrence : deux demandes simultanées dépassant l'encours ensemble
  const d = num((await one(db, "select (retour_encours_disponible($1)) d", [pick.client_id])).d.disponible ?? 0);
  const a = await conn(), b = await conn();
  const half = Math.floor(d * 0.6);
  await a.query("begin"); await b.query("begin");
  await a.query("insert into retours(client_id,montant,statut,reference,depot_id) values($1,$2,'demande_creee',$3,$4)", [pick.client_id, half, "RET-E2E-A", depot]);
  await a.query("set constraints all immediate");
  const bp = b.query("insert into retours(client_id,montant,statut,reference,depot_id) values($1,$2,'demande_creee',$3,$4)", [pick.client_id, half, "RET-E2E-B", depot]).then(() => b.query("set constraints all immediate")).then(() => null, (e) => e.message);
  await new Promise((r) => setTimeout(r, 500));
  await a.query("commit");
  const bres = await bp; await b.query("rollback");
  ok("Concurrence : 2 × 60 % de l'encours en même temps → le second refusé", bres !== null, bres ?? "accepté !");
  await db.query("set session_replication_role=replica; delete from retours where reference='RET-E2E-A'; set session_replication_role=origin");
  await a.end(); await b.end();
  await invariants(db, "Fin");
  await db.end();
  for (const [n, c, dt] of res) console.log(c ? "OK  " : "ÉCHEC", n, dt ? `— ${dt}` : "");
  console.log(`${res.filter((r) => r[1]).length}/${res.length} contrôles réussis`);
}
main().catch((e) => { for (const [n, c, dt] of res) console.log(c ? "OK  " : "ÉCHEC", n, dt ? `— ${dt}` : ""); console.error("STOP:", e.message); process.exit(1); });
