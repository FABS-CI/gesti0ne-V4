CREATE OR REPLACE FUNCTION public.notifier_approbateurs_workflow()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_user_id UUID;
  v_titre TEXT;
  v_message TEXT;
  v_priorite TEXT;
  v_lien TEXT;
BEGIN
  IF NEW.statut IS DISTINCT FROM 'en_attente' THEN
    RETURN NEW;
  END IF;

  v_titre := CASE NEW.module
    WHEN 'retours' THEN '↩️ Retour à valider'
    WHEN 'paiements' THEN '💰 Paiement à approuver'
    WHEN 'logistique' THEN '🚚 Frais logistiques à valider'
    WHEN 'commandes' THEN '⚠️ Annulation commande'
    ELSE '📋 Nouvelle approbation'
  END;

  v_message := format('%s • Demandé par %s • %s',
    COALESCE(NEW.reference, 'Réf. N/A'),
    COALESCE(NEW.demandeur_nom, 'Utilisateur'),
    CASE NEW.niveau_urgence
      WHEN 'critique' THEN '🔴 Critique'
      WHEN 'haute' THEN '🟠 Haute'
      WHEN 'normale' THEN '🟡 Normale'
      ELSE '🟢 Basse'
    END
  );

  v_priorite := CASE NEW.niveau_urgence
    WHEN 'critique' THEN 'urgente'
    WHEN 'haute' THEN 'haute'
    ELSE 'normale'
  END;

  v_lien := CASE NEW.module
    WHEN 'retours' THEN '/retours/' || COALESCE(NEW.entity_id::text, '')
    ELSE '/approbations'
  END;

  -- Use the same effective RBAC v3 permission as the approval authorization.
  -- Profiles are unique: multiple assigned roles never duplicate a notification.
  FOR v_user_id IN
    SELECT pr.id
    FROM public.profiles pr
    WHERE pr.id IS DISTINCT FROM NEW.demandeur_id
      AND public.has_permission_v2(pr.id, 'approbations.valider')
      AND NOT public.is_rbac3_super_admin(pr.id)
  LOOP
    INSERT INTO public.notifications (
      user_id, titre, message, type_notification, priorite,
      module, lien, document_type, document_id, document_reference
    ) VALUES (
      v_user_id, v_titre, v_message, 'approbation', v_priorite,
      'approbations', v_lien, 'workflow_approval', NEW.id::text, NEW.reference
    );
  END LOOP;

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'notifier_approbateurs_workflow: %', SQLERRM;
  RETURN NEW;
END;
$function$;