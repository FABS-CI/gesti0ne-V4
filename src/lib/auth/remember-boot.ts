// Effet de bord volontaire : importé en tête de src/start.ts et src/router.tsx
// pour appliquer "Se souvenir de moi" avant l'initialisation du client d'auth.
import { initRememberPolicyFromStorage } from "./remember";

initRememberPolicyFromStorage();
