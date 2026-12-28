import { useQuery } from "@tanstack/react-query";
import { listRoles, listUserProfiles, listUserRoleAssignments } from "@/lib/rbac-api";

// ── Rôles ──────────────────────────────────────────────────────────────────
export function useRolesQuery() {
  return useQuery({ queryKey: ["rbac", "roles"], queryFn: listRoles });
}

// ── Matrice permissions ────────────────────────────────────────────────────
// ── Utilisateurs ───────────────────────────────────────────────────────────
export function useUserProfilesQuery() {
  return useQuery({ queryKey: ["rbac", "user-profiles"], queryFn: listUserProfiles });
}

export function useUserRoleAssignsQuery() {
  return useQuery({ queryKey: ["rbac", "user-role-assigns"], queryFn: listUserRoleAssignments });
}

// ── Audit ──────────────────────────────────────────────────────────────────
