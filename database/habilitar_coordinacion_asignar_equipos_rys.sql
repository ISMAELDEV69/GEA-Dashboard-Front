BEGIN;

DO $migration$
DECLARE
  definition text;
  previous_permission constant text := $permission$  IF v_actor IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.perfiles
    WHERE id = v_actor AND rol::text IN ('admin', 'jefe_rys')
  ) THEN
    RAISE EXCEPTION 'Solo Jefatura RyS o Administración puede asignar equipos.' USING ERRCODE = '42501';
  END IF;$permission$;
  assignment_permission constant text := $permission$  IF v_actor IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.perfiles p
    WHERE p.id = v_actor
      AND p.rol::text IN ('admin', 'jefe_rys', 'coordinador_rys')
      AND COALESCE((
        SELECT COALESCE(to_jsonb(mp.roles) ? p.rol::text, false)
        FROM public.module_permissions mp
        WHERE mp.module_id = 'metas'
      ), true)
  ) THEN
    RAISE EXCEPTION 'Se requiere acceso a Metas y Equipos como Administración, Jefatura RyS o Coordinación RyS.' USING ERRCODE = '42501';
  END IF;$permission$;
BEGIN
  SELECT pg_get_functiondef('public.guardar_equipo_rys(text,text,text,text,uuid,jsonb,jsonb)'::regprocedure) INTO definition;

  IF strpos(definition, assignment_permission) > 0 THEN
    RETURN;
  END IF;
  IF strpos(definition, previous_permission) = 0 THEN
    RAISE EXCEPTION 'No se encontró el control de rol esperado en guardar_equipo_rys.';
  END IF;

  EXECUTE replace(definition, previous_permission, assignment_permission);
END;
$migration$;

NOTIFY pgrst, 'reload schema';

COMMIT;
