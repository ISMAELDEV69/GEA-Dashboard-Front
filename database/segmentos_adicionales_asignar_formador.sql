BEGIN;

-- Los segmentos adicionales aplican solo a Asignar Formador.
CREATE TABLE IF NOT EXISTS public.segmentos_adicionales_asignar_formador (
  perfil_id uuid NOT NULL REFERENCES public.perfiles(id) ON DELETE CASCADE,
  segmento text NOT NULL CHECK (segmento <> '' AND segmento = upper(btrim(segmento))),
  PRIMARY KEY (perfil_id, segmento)
);

ALTER TABLE public.segmentos_adicionales_asignar_formador ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.segmentos_adicionales_asignar_formador FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.segmentos_adicionales_asignar_formador TO authenticated;

DROP POLICY IF EXISTS leer_segmentos_propios ON public.segmentos_adicionales_asignar_formador;
CREATE POLICY leer_segmentos_propios ON public.segmentos_adicionales_asignar_formador
  FOR SELECT TO authenticated USING (perfil_id = (SELECT auth.uid()));

INSERT INTO public.segmentos_adicionales_asignar_formador (perfil_id, segmento)
SELECT p.id, 'CLARO PERU FIJA'
FROM public.perfiles p
WHERE lower(btrim(p.nombre)) = 'pe_manriquerc'
  AND p.rol::text = 'supervisor_capacitacion'
  AND translate(upper(btrim(p.segmento)), 'ÁÉÍÓÚ', 'AEIOU') = 'CLARO PERU'
  AND upper(btrim(p.estado_acceso)) = 'ACTIVO'
ON CONFLICT DO NOTHING;

COMMIT;
