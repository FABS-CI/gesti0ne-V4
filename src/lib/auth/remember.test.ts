// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { applyRememberPolicy, initRememberPolicyFromStorage, SESSION_MARKER } from "./remember";

const TOKEN = "sb-test-auth-token";
function clearCookie() {
  document.cookie = `${SESSION_MARKER}=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT`;
}

describe("Se souvenir de moi", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    clearCookie();
    localStorage.setItem(TOKEN, "{}");
  });

  it("décoché : un rechargement garde la session", () => {
    applyRememberPolicy(false);
    window.dispatchEvent(new Event("pagehide"));
    initRememberPolicyFromStorage();
    expect(localStorage.getItem(TOKEN)).toBe("{}");
  });

  it("décoché : une nouvelle session du navigateur purge la session", () => {
    applyRememberPolicy(false);
    sessionStorage.clear();
    clearCookie();
    initRememberPolicyFromStorage();
    expect(localStorage.getItem(TOKEN)).toBeNull();
  });

  it("coché : la session survit à la fermeture du navigateur", () => {
    applyRememberPolicy(true);
    sessionStorage.clear();
    clearCookie();
    initRememberPolicyFromStorage();
    expect(localStorage.getItem(TOKEN)).toBe("{}");
  });
});
