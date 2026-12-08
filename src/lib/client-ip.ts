/**
 * Adresse IP du visiteur, pour la limitation de débit et les journaux.
 *
 * Seul `cf-connecting-ip` est retenu : l'application est servie par Cloudflare, qui
 * écrit cet en-tête lui-même (une valeur envoyée par le client est remplacée).
 * `x-forwarded-for`, `x-real-ip`, `true-client-ip` sont fournis par l'appelant et
 * falsifiables : s'en servir permettait de contourner la limitation de débit en
 * changeant d'« adresse » à chaque requête (audit du 30/11, R3).
 *
 * Renvoie `null` si l'en-tête est absent ou invalide (développement local).
 */
export function ipDeConfiance(
  lireEnTete: (nom: string) => string | null | undefined,
): string | null {
  const brut = lireEnTete("cf-connecting-ip")?.trim();
  if (!brut || brut.length > 45) return null;
  // IPv4 ou IPv6 : chiffres, lettres hexadécimales, « . » et « : » uniquement.
  if (!/^[0-9A-Fa-f.:]+$/.test(brut) || !/[.:]/.test(brut)) return null;
  return brut;
}
