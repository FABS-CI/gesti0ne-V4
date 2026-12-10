CREATE OR REPLACE FUNCTION public.recalculer_sla_approbations()
RETURNS TABLE(mis_a_jour INT, notifies INT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_maj INT := 0;
  v_notif INT := 0;
  v_row RECORD;
BEGIN
  -- Passer à critique tout ce qui a dépassé le SLA
  UPDATE public.workflow_approvals
  SET niveau_urgence = 'critique',
      updated_at = now()
  WHERE statut = 'en_attente'
    AND sla_deadline IS NOT NULL
    AND sla_deadline < now()
    AND niveau_urgence IS DISTINCT FROM 'critique';

  GET DIAGNOSTICS v_maj = ROW_COUNT;

  -- Notifier les retards SLA (une seule fois via metadata->>'sla_alert_sent')
  FOR v_row IN
    SELECT id, reference, module, entity_id, demandeur_id
    FROM public.workflow_approvals
    WHERE statut = 'en_attente'
      AND sla_deadline < now()
      AND COALESCE((metadata->>'sla_alert_sent')::boolean, false) = false
  LOOP
    INSERT INTO public.notifications (
      user_id, titre, message, type_notification, priorite,
      module, lien, document_type, document_id, document_reference
    )
    SELECT pr.id,
      '⏰ SLA dépassé — Action urgente',
      format('Approbation %s en retard depuis %s',
        v_row.reference,
        age(now(), (SELECT sla_deadline FROM public.workflow_approvals WHERE id = v_row.id))::text
      ),
      'sla_warning', 'urgente', 'approbations',
      CASE v_row.module WHEN 'retours' THEN '/retours/' || v_row.entity_id::text ELSE '/approbations' END,
      'workflow_approval', v_row.id::text, v_row.reference
    FROM public.profiles pr
    WHERE pr.id IS DISTINCT FROM v_row.demandeur_id
      AND public.has_permission_v2(pr.id, 'approbations.valider')
      AND NOT public.is_rbac3_super_admin(pr.id);

    UPDATE public.workflow_approvals
    SET metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('sla_alert_sent', true)
    WHERE id = v_row.id;

    v_notif := v_notif + 1;
  END LOOP;

  RETURN QUERY SELECT v_maj, v_notif;
END;
$function$;