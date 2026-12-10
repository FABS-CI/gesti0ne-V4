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
      reference text, demandeur_id uuid, demandeur_nom text, niveau_urgence text, entity_id uuid);
    CREATE TABLE notifications (user_id uuid, titre text, message text, type_notification text,
      priorite text, module text, lien text, document_type text, document_id text, document_reference text);
  `);
  for (const signature of ["account_is_active(", "rbac3_has_code(", "has_permission_v2(", "is_rbac3_super_admin("]) {
    await db.exec(fonctionMigration(signature));
  }
  await db.exec(migration("0141_workflow_approvers_notifications.sql"));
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
});