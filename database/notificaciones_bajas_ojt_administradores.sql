BEGIN;

-- Añade los administradores al conjunto de destinatarios del piloto.
-- UNION conserva una sola fila incluso si la cuenta ya figura como responsable.
DO $migration$
DECLARE
  funcion regprocedure := 'public.sincronizar_alerta_baja_ojt(text,text,text,date)'::regprocedure;
  definicion text := pg_get_functiondef(funcion);
  antes text := ') responsables ORDER BY usuario_id';
  despues text := $destinatarios$) responsables
      UNION
      SELECT p.id AS usuario_id
      FROM public.perfiles p
      JOIN auth.users u ON u.id = p.id
      WHERE p.rol::text = 'admin'
        AND upper(btrim(p.estado)) = 'ACTIVO'
        AND upper(btrim(p.estado_acceso)) = 'ACTIVO'
        AND u.deleted_at IS NULL
        AND (u.banned_until IS NULL OR u.banned_until <= now())
      ORDER BY usuario_id$destinatarios$;
BEGIN
  IF position(despues in definicion) > 0 THEN
    RETURN;
  END IF;
  IF length(definicion) - length(replace(definicion, antes, '')) <> length(antes) THEN
    RAISE EXCEPTION 'La selección de destinatarios OJT difiere de la versión esperada.';
  END IF;
  EXECUTE replace(definicion, antes, despues);
END;
$migration$;

COMMIT;
