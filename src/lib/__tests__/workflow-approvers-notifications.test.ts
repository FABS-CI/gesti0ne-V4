// @vitest-environment node
import { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { fonctionMigration, migration } from "@/test/pg-migrations";

let db: PGlite;
const requester = "00000000-0000-0000-0000-000000000001";
const approver = "00000000-0000-0000-0000-000000000002";
const other = "00000000-0000-0000-0000-000000000003";

beforeAll(async () => {
  // In-memory PostgreSQL only: never uses inherited production connection settings.
  db = new PGlite();
  await db.exec(`
    CREATE TABLE profiles (id uuid PRIMARY KEY, statut text DEFAULT 'actif', actif boolean DEFAULT true);
    CREATE TABLE rbac3_roles (code text PRIMARY KEY, statut text DEFAULT 'actif');
    CREATE TABLE rbac3_user_roles (user_id uuid, role_code text, PRIMARY KEY(user_id,role_code));
    CREATE TABLE rbac3_role_permissions (role_code text, perm_code text);
    CREATE TABLE rbac3_compat (v2_code text, v3_code text);
    CREATE TABLE workflow_approvals (id uuid DEFAULT gen_random_uuid(), statut text, module text,
      reference text, demandeur_id uuid, demandeur_nom text, niveau_urgence text, entity_id uuid,
      entity_type text, sla_deadline timestamptz, metadata jsonb, historique jsonb, updated_at timestamptz);
    CREATE TABLE notifications (user_id uuid, titre text, message text, type_notification text,
      priorite text, module text, lien text, document_type text, document_id text, document_reference text,
      role_cible text);
    CREATE TABLE rbac2_user_roles (user_id uuid, role_code text);
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS 'SELECT NULL::uuid';
  `);
  for (const signature of ["account_is_active(", "rbac3_has_code(", "has_permission_v2(", "is_rbac3_super_admin(", "_notifier_role("]) {
    await db.exec(fonctionMigration(signature));
  }
  await db.exec(migration("0141_workflow_approvers_notifications.sql"));
  await db.exec(migration("0142_workflow_sla_approvers_notifications.sql"));
  await db.exec(migration("0143_workflow_sla_escalation_notifications.sql"));
  await db.exec(`
    CREATE TRIGGER trg_notifier_approbateurs AFTER INSERT ON workflow_approvals
      FOR EACH ROW EXECUTE FUNCTION notifier_approbateurs_workflow();
    INSERT INTO profiles(id) VALUES ('${requester}'),('${approver}'),('${other}');
    INSERT INTO rbac3_roles(code) VALUES ('approver'),('reader'),('second'),('super_admin');
    INSERT INTO rbac3_user_roles VALUES ('${requester}','approver'),('${approver}','approver'),('${other}','reader');
    INSERT INTO rbac3_role_permissions VALUES ('approver','approbations.valider'),('second','approbations.valider');
  `);
});
beforeEach(async () => { await db.exec("BEGIN"); });
afterEach(async () => { await db.exec("ROLLBACK"); });
afterAll(async () => { await db.close(); });

async function request(status = "en_attente", module = "paiements") {
  await db.query(`INSERT INTO workflow_approvals(statut,module,reference,demandeur_id,demandeur_nom,niveau_urgence,entity_id)
    VALUES ($1,$2,'REF-TEST',$3,'Demandeur','haute',$3)`, [status, module, requester]);
  return (await db.query<{ user_id: string; lien: string; priorite: string; document_reference: string }>(
    "SELECT user_id,lien,priorite,document_reference FROM notifications ORDER BY user_id",
  )).rows;
}

async function overdueRequest(status = "en_attente") {
  await request(status);
  await db.exec(`
    DELETE FROM notifications;
    UPDATE workflow_approvals
    SET sla_deadline = now() - interval '1 hour', metadata = '{}'::jsonb,
      niveau_urgence = 'normal', updated_at = now();
  `);
}

async function recalculateSla() {
  return (await db.query<{ mis_a_jour: number; notifies: number }>(
    "SELECT * FROM recalculer_sla_approbations()",
  )).rows[0];
}

async function escalateSla() {
  return (await db.query<{ result: { escalades: number } }>(
    "SELECT approbation_escalader_sla() AS result",
  )).rows[0]?.result.escalades;
}

describe("Notifications des approbateurs — vrai déclencheur SQL", () => {
  it("notifie l’approbateur RBAC v3, pas le demandeur ni un utilisateur sans droit", async () => {
    expect(await request()).toEqual([{ user_id: approver, lien: "/approbations", priorite: "haute", document_reference: "REF-TEST" }]);
  });
  it("ne double pas la notification pour deux rôles autorisés", async () => {
    await db.exec(`INSERT INTO rbac3_user_roles VALUES ('${approver}','second')`);
    expect(await request()).toHaveLength(1);
  });
  it("ignore une demande qui n’est pas en attente", async () => {
    expect(await request("approuve")).toEqual([]);
  });
  it("ne notifie pas un compte suspendu", async () => {
    await db.exec(`UPDATE profiles SET statut='suspendu' WHERE id='${approver}'`);
    expect(await request()).toEqual([]);
  });
  it("ne notifie pas un compte désactivé", async () => {
    await db.exec(`UPDATE profiles SET actif=false WHERE id='${approver}'`);
    expect(await request()).toEqual([]);
  });
  it("ne notifie pas un rôle archivé", async () => {
    await db.exec("UPDATE rbac3_roles SET statut='archive' WHERE code='approver'");
    expect(await request()).toEqual([]);
  });
  it("respecte l’exemption des Super Admins", async () => {
    await db.exec(`INSERT INTO rbac3_user_roles VALUES ('${other}','super_admin')`);
    expect((await request()).map(row => row.user_id)).toEqual([approver]);
  });
  it("conserve le lien vers le retour à valider", async () => {
    expect((await request("en_attente", "retours"))[0]?.lien).toBe(`/retours/${requester}`);
  });
  it("notifie l’approbateur actuel quand le délai est dépassé", async () => {
    await overdueRequest();
    expect(await recalculateSla()).toEqual({ mis_a_jour: 1, notifies: 1 });
    expect((await db.query(
      "SELECT user_id,type_notification,priorite,module,document_type FROM notifications",
    )).rows).toEqual([{
      user_id: approver,
      type_notification: "sla_warning",
      priorite: "urgente",
      module: "approbations",
      document_type: "workflow_approval",
    }]);
    expect((await db.query(
      "SELECT niveau_urgence,metadata->>'sla_alert_sent' AS alerte FROM workflow_approvals",
    )).rows).toEqual([{ niveau_urgence: "critique", alerte: "true" }]);
  });
  it("n’envoie le rappel de retard qu’une seule fois", async () => {
    await overdueRequest();
    await recalculateSla();
    expect(await recalculateSla()).toEqual({ mis_a_jour: 0, notifies: 0 });
    expect((await db.query<{ total: number }>("SELECT count(*)::int AS total FROM notifications")).rows[0]?.total).toBe(1);
  });
  it("exclut le demandeur et le Super Admin du rappel sans doublon de rôles", async () => {
    await db.exec(`INSERT INTO rbac3_user_roles VALUES ('${approver}','second'),('${other}','super_admin')`);
    await overdueRequest();
    await recalculateSla();
    expect((await db.query("SELECT user_id FROM notifications")).rows).toEqual([{ user_id: approver }]);
  });
  it("laisse une demande close sans changement ni rappel de retard", async () => {
    await overdueRequest("valide");
    expect(await recalculateSla()).toEqual({ mis_a_jour: 0, notifies: 0 });
    expect((await db.query(
      "SELECT niveau_urgence,metadata FROM workflow_approvals",
    )).rows).toEqual([{ niveau_urgence: "normal", metadata: {} }]);
    expect((await db.query<{ total: number }>("SELECT count(*)::int AS total FROM notifications")).rows[0]?.total).toBe(0);
  });
  it("escalade vers la Direction et le Super Admin avec le bon document", async () => {
    await db.exec(`INSERT INTO rbac2_user_roles VALUES
      ('${approver}','directeur_general'),('${other}','super_admin')`);
    await overdueRequest();
    expect(await escalateSla()).toBe(1);
    const approvalId = (await db.query<{ id: string }>("SELECT id FROM workflow_approvals")).rows[0]?.id;
    const rows = (await db.query<{
      user_id: string; titre: string; message: string; lien: string; module: string;
      document_type: string; document_id: string; document_reference: string; role_cible: string;
    }>(`SELECT user_id,titre,message,lien,module,document_type,document_id,document_reference,role_cible
      FROM notifications ORDER BY user_id`)).rows;
    expect(rows.map(row => ({
      user_id: row.user_id, titre: row.titre, lien: row.lien, module: row.module,
      document_type: row.document_type, document_id: row.document_id,
      document_reference: row.document_reference, role_cible: row.role_cible,
    }))).toEqual([
      {
        user_id: approver, titre: "Approbation escaladée (SLA dépassé)",
        lien: "/approbations", module: "paiements", document_type: "workflow_approval",
        document_id: approvalId, document_reference: "REF-TEST", role_cible: "directeur_general",
      },
      {
        user_id: other, titre: "Approbation escaladée (SLA dépassé)",
        lien: "/approbations", module: "paiements", document_type: "workflow_approval",
        document_id: approvalId, document_reference: "REF-TEST", role_cible: "super_admin",
      },
    ]);
    expect(rows[0]?.message).toContain("Demande REF-TEST en attente depuis le");
    expect(rows[1]?.message).toContain("Demande REF-TEST en attente depuis le");
    expect((await db.query(
      "SELECT niveau_urgence,metadata->>'escalade' AS escalade,jsonb_array_length(historique) AS historique FROM workflow_approvals",
    )).rows).toEqual([{ niveau_urgence: "critique", escalade: "true", historique: 1 }]);
  });
  it("n’escalade pas deux fois la même demande", async () => {
    await db.exec(`INSERT INTO rbac2_user_roles VALUES ('${approver}','directeur_general')`);
    await overdueRequest();
    await escalateSla();
    expect(await escalateSla()).toBe(0);
    expect((await db.query<{ total: number }>("SELECT count(*)::int AS total FROM notifications")).rows[0]?.total).toBe(1);
  });
  it("laisse une demande close hors escalade", async () => {
    await overdueRequest("valide");
    expect(await escalateSla()).toBe(0);
    expect((await db.query(
      "SELECT niveau_urgence,metadata,historique FROM workflow_approvals",
    )).rows).toEqual([{ niveau_urgence: "normal", metadata: {}, historique: null }]);
    expect((await db.query<{ total: number }>("SELECT count(*)::int AS total FROM notifications")).rows[0]?.total).toBe(0);
  });
});