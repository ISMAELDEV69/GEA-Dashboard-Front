BEGIN;

ALTER TABLE public.descuentos
  ADD COLUMN IF NOT EXISTS user_id_registro uuid;

CREATE TABLE IF NOT EXISTS public.notificaciones_descuentos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_destinatario_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  clave_evento text NOT NULL,
  tipo text NOT NULL CHECK (tipo IN ('descuento_enviado', 'descuento_aprobado', 'descuento_rechazado')),
  titulo text NOT NULL,
  mensaje text NOT NULL,
  leido boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (usuario_destinatario_id, clave_evento)
);

CREATE INDEX IF NOT EXISTS notificaciones_descuentos_destinatario_fecha
  ON public.notificaciones_descuentos (usuario_destinatario_id, created_at DESC);

ALTER TABLE public.notificaciones_descuentos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.notificaciones_descuentos FROM PUBLIC, anon, authenticated;
GRANT SELECT, UPDATE (leido) ON public.notificaciones_descuentos TO authenticated;

-- Las políticas históricas permiten editar el propio perfil. El rol debe ser
-- asignado por los mismos administradores y coordinadores que en Gestión de Usuarios.
CREATE OR REPLACE FUNCTION public.proteger_rol_destinatario_descuentos()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_rol text;
BEGIN
  IF current_user NOT IN ('authenticated', 'anon') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.id IS DISTINCT FROM OLD.id THEN
      RAISE EXCEPTION 'No se puede cambiar el identificador del perfil' USING ERRCODE = '42501';
    END IF;
    IF NEW.rol IS NOT DISTINCT FROM OLD.rol THEN
      RETURN NEW;
    END IF;
  ELSIF NEW.id = v_actor AND NEW.rol::text = 'visor' THEN
    RETURN NEW;
  END IF;

  SELECT rol::text INTO v_rol FROM public.perfiles WHERE id = v_actor;
  IF v_rol = 'admin'
    OR (NEW.id <> v_actor
      AND v_rol IN ('coordinador_rys', 'jefe_rys')
      AND NEW.rol::text IN ('reclutador', 'coordinador_rys', 'visor')
      AND (TG_OP = 'INSERT' OR OLD.rol::text IN ('reclutador', 'coordinador_rys', 'visor')))
    OR (NEW.id <> v_actor
      AND v_rol IN ('coordinador_capacitacion', 'jefe_capacitacion')
      AND NEW.rol::text IN ('formador', 'supervisor_capacitacion', 'coordinador_capacitacion', 'visor')
      AND (TG_OP = 'INSERT' OR OLD.rol::text IN ('formador', 'supervisor_capacitacion', 'coordinador_capacitacion', 'visor')))
  THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'No tienes permisos para asignar este rol' USING ERRCODE = '42501';
END;
$$;

REVOKE EXECUTE ON FUNCTION public.proteger_rol_destinatario_descuentos() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS perfiles_proteger_rol_destinatario_descuentos ON public.perfiles;
CREATE TRIGGER perfiles_proteger_rol_destinatario_descuentos
  BEFORE INSERT OR UPDATE OF id, rol ON public.perfiles
  FOR EACH ROW EXECUTE FUNCTION public.proteger_rol_destinatario_descuentos();

DROP POLICY IF EXISTS leer_notificaciones_descuentos ON public.notificaciones_descuentos;
CREATE POLICY leer_notificaciones_descuentos ON public.notificaciones_descuentos
  FOR SELECT TO authenticated
  USING (
    usuario_destinatario_id = (SELECT auth.uid())
    AND (
      tipo <> 'descuento_enviado' OR EXISTS (
        SELECT 1 FROM public.perfiles
        WHERE id = (SELECT auth.uid()) AND rol::text IN ('admin', 'jefe_rys', 'coordinador_rys')
      )
    )
  );

DROP POLICY IF EXISTS marcar_notificaciones_descuentos ON public.notificaciones_descuentos;
CREATE POLICY marcar_notificaciones_descuentos ON public.notificaciones_descuentos
  FOR UPDATE TO authenticated
  USING (usuario_destinatario_id = (SELECT auth.uid()))
  WITH CHECK (usuario_destinatario_id = (SELECT auth.uid()));

CREATE OR REPLACE FUNCTION public.registrar_remitente_descuento()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.user_id_registro := auth.uid();
    IF NEW.user_id_registro IS NOT NULL THEN
      SELECT left(u.email, 100) INTO NEW.usuario_registro
      FROM auth.users u WHERE u.id = NEW.user_id_registro;
    END IF;
  ELSE
    NEW.user_id_registro := OLD.user_id_registro;
    NEW.usuario_registro := OLD.usuario_registro;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.notificar_resolucion_descuento(
  p_descuento_id text, p_remitente uuid, p_correo text, p_estado text, p_fuera_de_plazo text, p_postulante text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_destinatario uuid := p_remitente;
BEGIN
  IF v_destinatario IS NULL AND NULLIF(btrim(p_correo), '') IS NOT NULL THEN
    -- Para una fila histórica se exige una cuenta confirmada y una coincidencia única.
    SELECT (array_agg(u.id))[1] INTO v_destinatario
    FROM auth.users u
    WHERE u.email_confirmed_at IS NOT NULL
      AND lower(u.email) = lower(btrim(p_correo))
    HAVING count(*) = 1;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.perfiles
    WHERE id = v_destinatario AND rol::text = 'supervisor_capacitacion'
  ) THEN
    RETURN;
  END IF;

  INSERT INTO public.notificaciones_descuentos
    (usuario_destinatario_id, clave_evento, tipo, titulo, mensaje)
  VALUES (
    v_destinatario,
    'resolucion:' || p_descuento_id || ':' || p_estado,
    CASE WHEN p_estado = 'PROCEDE' THEN 'descuento_aprobado' ELSE 'descuento_rechazado' END,
    CASE WHEN p_estado = 'PROCEDE' THEN 'Descuento aprobado' ELSE 'Descuento rechazado' END,
    (CASE
      WHEN p_estado = 'PROCEDE' AND p_fuera_de_plazo = 'SI' THEN 'Tu descuento fue aprobado por vencimiento del plazo de revisión.'
      WHEN p_estado = 'PROCEDE' THEN 'Se aprobó un descuento que enviaste.'
      WHEN p_fuera_de_plazo = 'SI' THEN 'Tu descuento fue rechazado por envío fuera de plazo.'
      ELSE 'Se rechazó un descuento que enviaste.'
    END) || COALESCE(' Postulante: ' || NULLIF(btrim(p_postulante), '') || '.', '')
  )
  ON CONFLICT (usuario_destinatario_id, clave_evento) DO NOTHING;
END;
$$;

CREATE OR REPLACE FUNCTION public.notificar_lote_descuentos()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_remitente uuid := auth.uid();
  v_cantidad integer;
  v_clave text;
  v_nombre text;
  v_descuento record;
BEGIN
  IF v_remitente IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT count(*), min(id::text) INTO v_cantidad, v_clave
  FROM descuentos_insertados;

  IF v_cantidad = 0 THEN
    RETURN NULL;
  END IF;

  SELECT NULLIF(btrim(nombre), '') INTO v_nombre FROM public.perfiles WHERE id = v_remitente;

  INSERT INTO public.notificaciones_descuentos
    (usuario_destinatario_id, clave_evento, tipo, titulo, mensaje)
  SELECT p.id, 'lote:' || v_clave, 'descuento_enviado', 'Descuentos enviados a RyS',
    CASE WHEN v_cantidad = 1 THEN 'Se envió 1 descuento.'
         ELSE format('Se enviaron %s descuentos en un lote.', v_cantidad)
    END || COALESCE(' Enviado por ' || v_nombre || '.', '')
  FROM public.perfiles p
  WHERE p.rol::text IN ('admin', 'jefe_rys', 'coordinador_rys')
  ON CONFLICT (usuario_destinatario_id, clave_evento) DO NOTHING;

  FOR v_descuento IN
    SELECT id, procede, fuera_de_plazo, postulante
    FROM descuentos_insertados WHERE procede IN ('PROCEDE', 'NO PROCEDE')
  LOOP
    PERFORM public.notificar_resolucion_descuento(
      v_descuento.id::text, v_remitente, NULL, v_descuento.procede, v_descuento.fuera_de_plazo, v_descuento.postulante
    );
  END LOOP;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.notificar_cambio_descuento()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM public.notificar_resolucion_descuento(
    NEW.id::text, OLD.user_id_registro, OLD.usuario_registro, NEW.procede, NEW.fuera_de_plazo, OLD.postulante
  );
  RETURN NULL;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.registrar_remitente_descuento() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.notificar_resolucion_descuento(text, uuid, text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.notificar_lote_descuentos() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.notificar_cambio_descuento() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS descuento_registrar_remitente ON public.descuentos;
CREATE TRIGGER descuento_registrar_remitente
  BEFORE INSERT OR UPDATE OF user_id_registro, usuario_registro ON public.descuentos
  FOR EACH ROW EXECUTE FUNCTION public.registrar_remitente_descuento();

DROP TRIGGER IF EXISTS descuento_notificar_lote ON public.descuentos;
CREATE TRIGGER descuento_notificar_lote
  AFTER INSERT ON public.descuentos REFERENCING NEW TABLE AS descuentos_insertados
  FOR EACH STATEMENT EXECUTE FUNCTION public.notificar_lote_descuentos();

DROP TRIGGER IF EXISTS descuento_notificar_resolucion ON public.descuentos;
CREATE TRIGGER descuento_notificar_resolucion
  AFTER UPDATE OF procede ON public.descuentos
  FOR EACH ROW WHEN (OLD.procede IS DISTINCT FROM NEW.procede AND NEW.procede IN ('PROCEDE', 'NO PROCEDE'))
  EXECUTE FUNCTION public.notificar_cambio_descuento();

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
    AND NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'notificaciones_descuentos'
    )
  THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.notificaciones_descuentos;
  END IF;
END;
$$;

COMMIT;
