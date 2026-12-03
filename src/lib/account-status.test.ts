import { expect, it } from "vitest";
import { assertActiveAccount, assertMfaSatisfaite, MESSAGE_MFA_REQUISE } from "./account-status";

it("autorise le compte actif", () => {
  expect(() => assertActiveAccount({ statut: "actif", actif: true })).not.toThrow();
});
it("refuse le compte suspendu", () => {
  expect(() => assertActiveAccount({ statut: "suspendu", actif: true })).toThrow();
});
it("refuse le compte verrouillé", () => {
  expect(() => assertActiveAccount({ statut: "verrouille", actif: true })).toThrow();
});
it("refuse un profil absent", () => {
  expect(() => assertActiveAccount(null)).toThrow();
});
it("refuse un indicateur actif désactivé", () => {
  expect(() => assertActiveAccount({ statut: "actif", actif: false })).toThrow();
});
it("bloque une session sans code quand le MFA est exigé", () => {
  expect(() => assertMfaSatisfaite(false)).toThrow(MESSAGE_MFA_REQUISE);
});
it("laisse passer si le MFA est satisfait ou la fonction absente", () => {
  expect(() => assertMfaSatisfaite(true)).not.toThrow();
  expect(() => assertMfaSatisfaite(null)).not.toThrow();
  expect(() => assertMfaSatisfaite(undefined)).not.toThrow();
});
