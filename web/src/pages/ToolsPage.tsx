// Página pública "Herramientas musicales" (/herramientas y /tools):
// directorio curado de software libre y gratuito para abrir, editar, interpretar,
// ensayar y convertir los formatos de partitura presentes en OpenMusicRepository
// (MusicXML/MXL, PDF, ABC, LilyPond, MEI, Humdrum/Kern y MIDI).

import { Link } from "react-router-dom";
import { PageHero } from "../components/PageHero";
import { useI18n } from "../i18n/I18n";
import { chorusBaseUrl } from "../lib/chorus";

interface ToolEntry {
  name: string;
  url: string;
  formats: string[];
  license: string;
  descEs: string;
  descEn: string;
  badgeEs?: string;
  badgeEn?: string;
}

interface ToolCategory {
  id: string;
  titleEs: string;
  titleEn: string;
  introEs: string;
  introEn: string;
  tools: ToolEntry[];
}

const CATEGORIES: ToolCategory[] = [
  {
    id: "musicxml",
    titleEs: "Partituras MusicXML y MXL",
    titleEn: "MusicXML & MXL sheet music",
    introEs:
      "MusicXML (.xml / .mxl) es el estándar abierto de intercambio de partituras digitales: permite editar notas, transponer tonalidades, extraer particellas y reproducir audio.",
    introEn:
      "MusicXML (.xml / .mxl) is the open standard for digital sheet music interchange: edit notation, transpose keys, extract parts, and play back audio.",
    tools: [
      {
        name: "MuseScore Studio",
        url: "https://musescore.org/",
        formats: ["MXL", "MusicXML", "MSCZ", "MIDI", "PDF"],
        license: "GPLv3 · Gratis",
        descEs:
          "Editor de notación musical libre y multiplataforma (Windows, macOS, Linux). Abre directamente ficheros .mxl, .musicxml y .mscz de OSAP, permite transponer, escuchar por voces y exportar a PDF.",
        descEn:
          "Free, open-source notation editor (Windows, macOS, Linux). Opens .mxl, .musicxml and .mscz files from OSAP directly, with transposition, part extraction and PDF export.",
        badgeEs: "Recomendado",
        badgeEn: "Recommended",
      },
      {
        name: "OpenSheetMusicDisplay (OSMD)",
        url: "https://opensheetmusicdisplay.org/",
        formats: ["MusicXML", "MXL"],
        license: "BSD-3 · Open Source",
        descEs:
          "Motor de renderizado MusicXML en navegador integrado directamente en el visor de OpenMusicRepository para consultar partituras sin instalar nada.",
        descEn:
          "Browser-based MusicXML rendering engine built directly into OpenMusicRepository's score viewer with no installation required.",
      },
      {
        name: "Dorico SE",
        url: "https://www.steinberg.net/dorico/se/",
        formats: ["MusicXML", "MXL", "MIDI", "PDF"],
        license: "Gratuito (hasta 8 pentagramas)",
        descEs:
          "Edición gratuita del editor profesional de Steinberg. Importa MusicXML con muy buena calidad tipográfica y exportación limpia a PDF.",
        descEn:
          "Free edition of Steinberg's notation software. Imports MusicXML with high-quality engraving and clean PDF output.",
      },
    ],
  },
  {
    id: "text-notation",
    titleEs: "Notación en texto: LilyPond, ABC, MEI y Humdrum",
    titleEn: "Text-based notation: LilyPond, ABC, MEI & Humdrum",
    introEs:
      "Muchas bibliotecas digitales y archivos académicos distribuyen partituras en formatos de texto abierto muy ligeros y duraderos (.ly, .abc, .mei, .krn).",
    introEn:
      "Many open libraries and scholarly corpora distribute scores in lightweight, long-lived text formats (.ly, .abc, .mei, .krn).",
    tools: [
      {
        name: "LilyPond",
        url: "https://lilypond.org/",
        formats: ["LY", "PDF", "MIDI"],
        license: "GPLv3 · Open Source",
        descEs:
          "Sistema de grabado musical de calidad editorial (usado por Mutopia). Compila ficheros .ly a PDF y MIDI e incluye musicxml2ly para convertir MusicXML.",
        descEn:
          "Publication-quality music engraving system (used by Mutopia). Compiles .ly files to PDF and MIDI and includes musicxml2ly.",
      },
      {
        name: "Frescobaldi",
        url: "https://frescobaldi.org/",
        formats: ["LY", "MusicXML", "PDF", "MIDI"],
        license: "GPLv2 · Open Source",
        descEs:
          "Entorno gráfico para trabajar cómodamente con ficheros LilyPond (.ly), con vista previa sincronizada en PDF y reproductor MIDI.",
        descEn:
          "Dedicated graphical editor for LilyPond (.ly) files with synchronized PDF preview and MIDI playback.",
      },
      {
        name: "flabc (Christoph Dalitz)",
        url: "https://www.lautengesellschaft.de/cdmm/",
        formats: ["ABC", "PDF", "MIDI"],
        license: "GPL · Open Source",
        descEs:
          "Editor ligero y visor para notación ABC creado por Christoph Dalitz, ideal para editar, transponer y exportar a PDF/MIDI melodías y repertorio tradicional o coral en .abc.",
        descEn:
          "Lightweight editor and viewer for ABC notation by Christoph Dalitz, ideal for editing, transposing and exporting .abc scores to PDF/MIDI.",
      },
      {
        name: "EasyABC",
        url: "https://easyabc.sourceforge.net/",
        formats: ["ABC", "MusicXML", "PDF", "MIDI"],
        license: "GPLv2 · Open Source",
        descEs:
          "Interfaz gráfica multiplataforma para ficheros ABC (como los de TheSession), con vista instantánea de partitura, reproducción MIDI y conversión a MusicXML.",
        descEn:
          "Cross-platform GUI for ABC files (such as TheSession tunes), offering instant score preview, MIDI playback and MusicXML conversion.",
      },
      {
        name: "Verovio",
        url: "https://www.verovio.org/",
        formats: ["MEI", "Kern", "MusicXML", "ABC"],
        license: "LGPLv3 · Open Source",
        descEs:
          "Grabador rápido y visor web para MEI (CRIM) y Humdrum/Kern (JRP, Humdrum). Permite abrir y renderizar partituras académicas directamente en el navegador.",
        descEn:
          "Fast music engraving library and web viewer for MEI (CRIM) and Humdrum/Kern (JRP, Humdrum) corpora.",
      },
    ],
  },
  {
    id: "choral-study",
    titleEs: "Ensayo, estudio coral y audio",
    titleEn: "Rehearsal, choral study & playback",
    introEs:
      "Herramientas pensadas para coros, agrupaciones vocales e intérpretes que necesitan preparar obras y estudiar su voz por separado.",
    introEn:
      "Tools designed for choirs, vocal ensembles and performers preparing repertoire and studying individual voice parts.",
    tools: [
      {
        name: "Chorus (OpenMusicRepository)",
        url: chorusBaseUrl(),
        formats: ["PDF", "MXL", "MIDI", "Audio"],
        license: "Proyecto OSAP",
        descEs:
          "Nuestra plataforma compañera para coros y agrupaciones: gestión de entidad, miembros y cuerdas, obras en preparación, visor de estudio a pantalla completa y reproducción por voces.",
        descEn:
          "Our companion platform for choirs and ensembles: group management, repertoire in preparation, fullscreen score-reading studio and per-voice playback.",
        badgeEs: "Ecosistema OSAP",
        badgeEn: "OSAP Ecosystem",
      },
      {
        name: "FluidSynth",
        url: "https://www.fluidsynth.org/",
        formats: ["MIDI", "SoundFont"],
        license: "LGPL · Open Source",
        descEs:
          "Sintetizador por software de código abierto para reproducir ficheros MIDI con bancos SoundFont (SF2) realistas de piano, coro y orquesta.",
        descEn:
          "Open-source software synthesizer for playing MIDI files with realistic SoundFont (SF2) piano, choir and orchestral banks.",
      },
    ],
  },
  {
    id: "conversion",
    titleEs: "Análisis y conversión entre formatos",
    titleEn: "Analysis & format conversion",
    introEs:
      "Utilidades para musicólogos, docentes y desarrolladores que trabajan con lotes de partituras digitales.",
    introEn:
      "Utilities for musicologists, educators and developers working with digital score collections.",
    tools: [
      {
        name: "music21",
        url: "https://web.mit.edu/music21/",
        formats: ["MusicXML", "MXL", "Kern", "ABC", "MEI", "MIDI"],
        license: "BSD · Open Source",
        descEs:
          "Biblioteca Python del MIT para análisis musicológico y conversión programática entre MusicXML, Humdrum/Kern, ABC, MEI y MIDI.",
        descEn:
          "MIT Python toolkit for computer-aided musicology and programmatic conversion across MusicXML, Humdrum/Kern, ABC, MEI and MIDI.",
      },
      {
        name: "Humdrum Toolkit & Verovio Humdrum Viewer",
        url: "https://verovio.humdrum.org/",
        formats: ["Kern", "MEI", "MusicXML", "MIDI"],
        license: "Open Source",
        descEs:
          "Visor online y herramientas para explorar, analizar y convertir ficheros Humdrum (**kern) como los de los corpus de Bach, Beethoven, Chopin o Josquin.",
        descEn:
          "Online viewer and tools for exploring, analyzing and converting Humdrum (**kern) scores such as the Bach, Beethoven, Chopin and Josquin corpora.",
      },
    ],
  },
];

export function ToolsPage() {
  const { lang } = useI18n();
  const isEn = lang === "en";

  return (
    <div className="space-y-8">
      <PageHero
        eyebrow={isEn ? "Open music ecosystem" : "Ecosistema musical abierto"}
        title={isEn ? "Tools & Score Formats" : "Herramientas y formatos de partitura"}
        subtitle={
          isEn
            ? "Free and open-source software to open, edit, rehearse, and convert the MusicXML, PDF, ABC, LilyPond, MEI, Humdrum and MIDI files indexed in OpenMusicRepository."
            : "Programas libres y gratuitos para abrir, editar, ensayar y convertir los ficheros MusicXML, PDF, ABC, LilyPond, MEI, Humdrum y MIDI que indexa OpenMusicRepository."
        }
        pills={
          isEn
            ? ["MusicXML · MXL · PDF", "LilyPond · ABC · MEI · Kern", "Choral study & MIDI"]
            : ["MusicXML · MXL · PDF", "LilyPond · ABC · MEI · Kern", "Estudio coral y MIDI"]
        }
      >
        <div className="flex flex-wrap gap-2 text-xs">
          <Link to="/obras" className="rounded-full bg-white/15 px-3 py-1 font-medium text-white hover:bg-white/25">
            {isEn ? "Browse works →" : "Explorar obras →"}
          </Link>
          <Link to="/sources" className="rounded-full bg-white/15 px-3 py-1 font-medium text-white hover:bg-white/25">
            {isEn ? "Open sources →" : "Ver fuentes abiertas →"}
          </Link>
        </div>
      </PageHero>

      <section className="rounded-xl border border-osap-accent/30 bg-osap-accent-soft/40 p-5 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-osap-ink">
              {isEn
                ? "PDF to MusicXML Converter (OSAP OMR) — User Guide"
                : "Conversor PDF a MusicXML (OSAP OMR) — Manual de usuario"}
            </h2>
            <p className="mt-1 text-xs text-osap-muted">
              {isEn
                ? "Learn how to convert catalog or uploaded PDFs to editable MusicXML, read the visual bar-by-bar diff, edit in MuseEncore, and earn free credits by publishing reviewed scores."
                : "Cómo convertir partituras PDF del catálogo o propias a MusicXML editable, interpretar el comparador visual compás a compás, corregirlas en MuseEncore y ganar créditos gratuitos publicando partituras revisadas."}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link
              to="/convertir-pdf"
              className="shrink-0 rounded-lg bg-osap-accent px-4 py-2 text-xs font-semibold text-white hover:opacity-95"
            >
              {isEn ? "Open PDF → MXL Converter" : "Abrir conversor PDF → MXL"}
            </Link>
            <a
              href="/manual-omr.html"
              target="_blank"
              rel="noopener noreferrer"
              className="shrink-0 rounded-lg border border-osap-accent px-4 py-2 text-xs font-semibold text-osap-accent hover:bg-osap-accent-soft"
            >
              {isEn ? "Open OMR Manual (HTML) ↗" : "Abrir manual OMR (HTML) ↗"}
            </a>
          </div>
        </div>
      </section>

      <div className="space-y-8">
        {CATEGORIES.map((cat) => (
          <section key={cat.id} id={cat.id} className="space-y-3">
            <div>
              <h2 className="font-display text-xl font-semibold text-osap-ink">
                {isEn ? cat.titleEn : cat.titleEs}
              </h2>
              <p className="mt-1 text-sm text-osap-muted">{isEn ? cat.introEn : cat.introEs}</p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {cat.tools.map((tool) => (
                <article
                  key={tool.name}
                  className="flex flex-col justify-between rounded-xl border border-osap-border bg-osap-surface p-4 shadow-sm"
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="text-base font-semibold text-osap-ink">
                        <a
                          href={tool.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="hover:text-osap-accent hover:underline"
                        >
                          {tool.name} ↗
                        </a>
                      </h3>
                      {(isEn ? tool.badgeEn : tool.badgeEs) ? (
                        <span className="shrink-0 rounded-full bg-osap-accent-soft px-2 py-0.5 text-[11px] font-medium text-osap-accent">
                          {isEn ? tool.badgeEn : tool.badgeEs}
                        </span>
                      ) : null}
                    </div>
                    <p className="text-xs leading-relaxed text-osap-muted">
                      {isEn ? tool.descEn : tool.descEs}
                    </p>
                  </div>
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-osap-border pt-2.5">
                    <div className="flex flex-wrap gap-1">
                      {tool.formats.map((fmt) => (
                        <span
                          key={fmt}
                          className="rounded bg-osap-bg px-1.5 py-0.5 text-[11px] font-medium text-osap-ink"
                        >
                          {fmt}
                        </span>
                      ))}
                    </div>
                    <span className="text-[11px] text-osap-muted">{tool.license}</span>
                  </div>
                </article>
              ))}
            </div>
          </section>
        ))}
      </div>

      <section className="rounded-xl border border-osap-border bg-osap-surface p-5 text-sm text-osap-muted">
        <p>
          {isEn
            ? "Know another open-source tool or free score repository that should be listed here? "
            : "¿Conoces otra herramienta abierta o repositorio libre de partituras que debería figurar aquí? "}
          <Link to="/sources" className="font-medium text-osap-accent hover:underline">
            {isEn ? "Suggest a source or resource →" : "Sugerir una fuente o recurso →"}
          </Link>
        </p>
      </section>
    </div>
  );
}

export default ToolsPage;
