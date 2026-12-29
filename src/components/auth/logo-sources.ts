import logoOriginal from "@/assets/logo-editions-fabs-ci.jpg";
import logoOriginalTransparent from "@/assets/logo-editions-fabs-ci-transparent.png";
import fabsLogoPng from "@/assets/fabs-logo.png";
import fabsLogoWebp from "@/assets/fabs-logo.webp";
import type { LogoSource } from "@/components/auth/LogoAnimation";

/** Logo original (JPG 2268 × 1512, fond blanc) : zones mesurées sur ses pixels. */
export const LOGO_ORIGINAL: LogoSource = {
  src: logoOriginal,
  W: 2268,
  H: 1512,
  opaque: true,
  carres: [
    { r: [0, 294, 485, 781] },
    { r: [487, 294, 983, 781], p: [[487, 294], [952, 294], [983, 325], [983, 781], [487, 781]] },
    { r: [500, 786, 994, 1273], p: [[500, 786], [994, 786], [994, 1246], [967, 1273], [500, 1273]] },
    { r: [965, 89, 1234, 336], p: [[965, 89], [1234, 89], [1234, 336], [994, 336], [965, 307]] },
    { r: [965, 1244, 1234, 1490], p: [[996, 1244], [1234, 1244], [1234, 1490], [965, 1490], [965, 1275]] },
  ],
  textes: [
    [1050, 538, 2232, 722],
    [1058, 801, 2236, 1026],
  ],
};

/** Le même logo détouré (PNG 1200 × 800, fond transparent) : mêmes zones, en coordonnées du JPG. */
export const LOGO_ORIGINAL_TRANSPARENT: LogoSource = { ...LOGO_ORIGINAL, src: logoOriginalTransparent, opaque: false };

/** fabs-logo.png / .webp (256 × 160, fond transparent) : zones mesurées sur les pixels du fichier. */
const ZONES_FABS_LOGO = {
  W: 256,
  H: 160,
  carres: [
    { r: [0, 21, 58, 81], p: [[0, 21], [56, 21], [56, 79.5], [54.5, 81], [0, 81]] },
    { r: [54, 21, 115, 81], p: [[55, 21], [108, 21], [115, 28], [115, 79.5], [55, 79.5]] },
    { r: [56, 78, 116, 138], p: [[56, 78.5], [116, 78.5], [116, 131], [109, 138], [56, 138]] },
    { r: [109, 0, 143, 29], p: [[109, 0], [143, 0], [143, 29], [115, 29], [109, 23]] },
    { r: [110, 131, 143, 160], p: [[115, 131], [143, 131], [143, 160], [110, 160], [110, 136]] },
  ],
  textes: [
    [119, 50, 256, 74],
    [120, 80, 256, 109],
  ],
} satisfies Omit<LogoSource, "src">;

export const LOGO_FABS: LogoSource = { src: fabsLogoPng, ...ZONES_FABS_LOGO } as LogoSource;
export const LOGO_FABS_WEBP: LogoSource = { src: fabsLogoWebp, ...ZONES_FABS_LOGO } as LogoSource;
