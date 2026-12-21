# Pendientes — 2026-12-22

Notas para retomar mañana en desarrollo (antes de pasar a producción).

## 1. `osap-omr`: reforzar corrección automática de octavas en sistemas apretados (caso *Brotons*)
- **Caso real:** `05. Nadales Catalanes Op. 76 Brotons.pdf` (6 pentagramas: SATB + Piano, 315 compases/parte).
- **Problema observado tras el Estudio profundo:** aunque el ritmo real es `97,8 %` y la similitud óptica media `84,7 %`, en sistemas muy apretados de 6 pentagramas (especialmente compases 1–5 y pasajes densos) el OMR lee notas en octavas extremas (`F6`, `C6`, `B5`, `D3` en Soprano/Contralto/Tenor — 46 outliers de tesitura), y `repair_vocal_octave_outliers` solo corrigió 2 saltos aislados.
- **Acción propuesta:**
  1. Ampliar `repair_vocal_octave_outliers` (en `osap-omr/src/osap_omr/deep_study.py` / `music_rules.py`) para corregir automáticamente notas que caen fuera de la tesitura extrema de su cuerda vocal (`Soprano`, `Contralto`, `Tenor`, `Bajo`) cuando moverlas ±12 semitonos las devuelve al registro natural y reduce el salto con la nota adyacente.
  2. Ajustar el recorte vertical (`crop_staff_images` en `layout.py`) cuando hay ≥ 5 pentagramas muy juntos en un mismo sistema, para evitar que entren cabezas de notas o líneas adicionales del pentagrama vecino.
  3. Evitar que `run_deep_study_on_job` acepte un re-ensamblado si la exactitud rítmica global empeora respecto al resultado previo (`97,9 % → 97,8 %`).
  4. Re-probar sobre `05. Nadales Catalanes Op. 76 Brotons.pdf` y verificar que los 46 errores de tesitura extrema caen a ~0.

## 2. Despliegue a producción (pendiente de luz verde)
- Cuando se validen en desarrollo todas las mejoras de hoy del **Estudio de partituras** (`osap-omr` + `osap-api`: FluidSynth coral, visor con cursor sincronizado, vídeos MP4 + pack ZIP por voces, carga directa `.mxl`, revisor musical y detector de pentagramas de `Abril 74`), planificar el despliegue a `RemoteIA` (recordando instalar `fluidsynth` + `fluid-soundfont-gm` en `RemoteIA`).
