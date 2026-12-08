import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ipDeConfiance } from "./client-ip";

const enTetes = (h: Record<string, string>) => (n: string) => h[n];

describe("ipDeConfiance", () => {
  it("retient l'IP posée par Cloudflare", () => {
    expect(ipDeConfiance(enTetes({ "cf-connecting-ip": " 41.202.10.5 " }))).toBe("41.202.10.5");
    expect(ipDeConfiance(enTetes({ "cf-connecting-ip": "2001:db8::1" }))).toBe("2001:db8::1");
  });
  it("ignore les en-têtes fournis par le client", () => {
    expect(ipDeConfiance(enTetes({ "x-forwarded-for": "1.2.3.4" }))).toBeNull();
    expect(ipDeConfiance(enTetes({ "x-real-ip": "1.2.3.4", "true-client-ip": "5.6.7.8" }))).toBeNull();
  });
  it("rejette une valeur invalide", () => {
    expect(ipDeConfiance(enTetes({ "cf-connecting-ip": "abc" }))).toBeNull();
    expect(ipDeConfiance(enTetes({ "cf-connecting-ip": "1.2.3.4, 5.6.7.8" }))).toBeNull();
    expect(ipDeConfiance(enTetes({ "cf-connecting-ip": "1".repeat(60) + "." }))).toBeNull();
  });
});

describe("garde-fou", () => {
  it("aucun fichier ne lit x-forwarded-for / x-real-ip / true-client-ip pour l'IP", () => {
    const fautifs: string[] = [];
    const parcourir = (dir: string) => {
      for (const nom of readdirSync(dir)) {
        const chemin = join(dir, nom);
        if (statSync(chemin).isDirectory()) parcourir(chemin);
        else if (/\.(ts|tsx)$/.test(nom) && !/\.test\.tsx?$/.test(nom) && !chemin.endsWith("client-ip.ts")) {
          if (/["'](x-forwarded-for|x-real-ip|true-client-ip)["']/i.test(readFileSync(chemin, "utf8"))) {
            fautifs.push(chemin);
          }
        }
      }
    };
    parcourir(join(process.cwd(), "src"));
    expect(fautifs).toEqual([]);
  });
});
