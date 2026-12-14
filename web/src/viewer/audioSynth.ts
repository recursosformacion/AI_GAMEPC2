// Reproductor de partitura con WebAudio nativo + muestras acústicas FluidR3_GM
// alojadas en el propio dominio (`/soundfonts/<timbre>/<nota>.mp3`, 21 muestras cada
// tercera menor = ~300 KB por instrumento, cacheadas en navegador y memoria).
//
// Si las muestras aún están cargando o el entorno no tiene red (tests/offline),
// cae de forma transparente al sintetizador armónico (`PeriodicWave` + filtro + reverb).
//
// API estable: `play()`, `pause()`, `stop()`, `setVolume()`, `setTempo()`, `setTimbre()`, `onEnd`.

import type { NoteSequenceLike } from "./osmdSequence";

export type SynthTimbre = "piano" | "organ" | "strings" | "choir";

export function midiToFrequency(pitch: number): number {
  return 440 * Math.pow(2, (pitch - 69) / 12);
}

type AudioContextCtor = typeof AudioContext;

function resolveAudioContextCtor(): AudioContextCtor {
  const w = window as unknown as {
    AudioContext?: AudioContextCtor;
    webkitAudioContext?: AudioContextCtor;
  };
  const ctor = w.AudioContext ?? w.webkitAudioContext;
  if (!ctor) throw new Error("Web Audio no disponible en este navegador");
  return ctor;
}

const WINDOW_SCORE_SECONDS = 15; // partitura agendada por delante
const TICK_MS = 500; // frecuencia de comprobación del agendado

const SAMPLE_ANCHORS: ReadonlyArray<{ midi: number; name: string }> = [
  { midi: 36, name: "C2" }, { midi: 39, name: "Eb2" }, { midi: 42, name: "Gb2" }, { midi: 45, name: "A2" },
  { midi: 48, name: "C3" }, { midi: 51, name: "Eb3" }, { midi: 54, name: "Gb3" }, { midi: 57, name: "A3" },
  { midi: 60, name: "C4" }, { midi: 63, name: "Eb4" }, { midi: 66, name: "Gb4" }, { midi: 69, name: "A4" },
  { midi: 72, name: "C5" }, { midi: 75, name: "Eb5" }, { midi: 78, name: "Gb5" }, { midi: 81, name: "A5" },
  { midi: 84, name: "C6" }, { midi: 87, name: "Eb6" }, { midi: 90, name: "Gb6" }, { midi: 93, name: "A6" },
  { midi: 96, name: "C7" },
];

interface TimbreProfile {
  harmonics: number[];
  detuneCents: number;
  attack: number;
  decay: number;
  sustainLevel: number;
  release: number;
  filterAttackMult: number;
  filterSustainMult: number;
  peakGain: number;
  sampleGain: number;
  sampleRelease: number;
}

const TIMBRES: Record<SynthTimbre, TimbreProfile> = {
  piano: {
    harmonics: [0, 1.0, 0.42, 0.24, 0.14, 0.08, 0.045, 0.025, 0.012],
    detuneCents: 2.2,
    attack: 0.008,
    decay: 0.42,
    sustainLevel: 0.28,
    release: 0.18,
    filterAttackMult: 7.5,
    filterSustainMult: 2.4,
    peakGain: 0.22,
    sampleGain: 0.62,
    sampleRelease: 0.22,
  },
  organ: {
    harmonics: [0, 1.0, 0.65, 0.35, 0.45, 0.12, 0.2, 0.05, 0.08],
    detuneCents: 1.4,
    attack: 0.03,
    decay: 0.12,
    sustainLevel: 0.85,
    release: 0.12,
    filterAttackMult: 5.0,
    filterSustainMult: 4.0,
    peakGain: 0.14,
    sampleGain: 0.46,
    sampleRelease: 0.14,
  },
  strings: {
    harmonics: [0, 1.0, 0.55, 0.38, 0.22, 0.15, 0.09, 0.05, 0.025],
    detuneCents: 5.5,
    attack: 0.075,
    decay: 0.18,
    sustainLevel: 0.78,
    release: 0.24,
    filterAttackMult: 4.5,
    filterSustainMult: 3.0,
    peakGain: 0.15,
    sampleGain: 0.48,
    sampleRelease: 0.26,
  },
  choir: {
    harmonics: [0, 1.0, 0.6, 0.25, 0.12, 0.07, 0.03, 0.015, 0.008],
    detuneCents: 6.0,
    attack: 0.09,
    decay: 0.16,
    sustainLevel: 0.82,
    release: 0.28,
    filterAttackMult: 3.6,
    filterSustainMult: 2.6,
    peakGain: 0.16,
    sampleGain: 0.52,
    sampleRelease: 0.28,
  },
};

function buildImpulseResponse(ctx: AudioContext, durationSec = 1.5, decay = 2.6): AudioBuffer | null {
  if (typeof ctx.createBuffer !== "function") return null;
  const sampleRate = ctx.sampleRate || 44100;
  const length = Math.floor(sampleRate * durationSec);
  const impulse = ctx.createBuffer(2, length, sampleRate);
  let seed = 1337;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };
  for (let ch = 0; ch < 2; ch++) {
    const data = impulse.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < length; i++) {
      const t = i / length;
      const env = Math.pow(1 - t, decay);
      lp = lp * 0.72 + nextRand() * 0.28;
      data[i] = lp * env;
    }
  }
  return impulse;
}

interface LiveNode {
  sources: AudioScheduledSourceNode[];
  nodes: AudioNode[];
  endReal: number;
}

type SampleBank = Map<number, AudioBuffer>;

export class SynthPlayer {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private waves: Partial<Record<SynthTimbre, PeriodicWave>> = {};
  private sampleBanks: Partial<Record<SynthTimbre, SampleBank>> = {};
  private sampleLoads: Partial<Record<SynthTimbre, Promise<SampleBank>>> = {};
  private live: LiveNode[] = [];
  private timer: number | null = null;
  private startedAt = 0; // ctx time correspondiente al inicio de la partitura (score 0)
  private scheduledUpTo = 0; // segundos de partitura ya agendados
  private offset = 0; // posición en segundos de partitura
  private playing = false;
  private bpm: number;
  private readonly baseQpm: number;
  private volume = 0.8;
  private timbre: SynthTimbre = "piano";
  private readonly notes: NoteSequenceLike["notes"];
  private readonly totalScore: number;

  onEnd: (() => void) | null = null;

  constructor(sequence: NoteSequenceLike, bpm: number, timbre: SynthTimbre = "piano") {
    this.notes = [...sequence.notes].sort((a, b) => a.startTime - b.startTime);
    this.bpm = Math.max(bpm, 20);
    this.baseQpm = Math.max(sequence.tempos?.[0]?.qpm ?? bpm, 20);
    this.totalScore = this.notes.reduce((max, n) => Math.max(max, n.endTime), 0);
    this.timbre = timbre;
  }

  /** Tiempo real por segundo de partitura (1 = tempo original). */
  private get speed(): number {
    return this.baseQpm / this.bpm;
  }

  private context(): AudioContext {
    if (!this.ctx) {
      const Ctor = resolveAudioContextCtor();
      this.ctx = new Ctor();
    }
    return this.ctx;
  }

  private masterGain(): GainNode {
    const ctx = this.context();
    if (!this.master) {
      const input = ctx.createGain();
      input.gain.value = this.volume;

      const hasCompressor = typeof ctx.createDynamicsCompressor === "function";
      const outStage: AudioNode = hasCompressor ? ctx.createDynamicsCompressor() : ctx.destination;
      if (hasCompressor) {
        const comp = outStage as DynamicsCompressorNode;
        comp.threshold.value = -14;
        comp.knee.value = 18;
        comp.ratio.value = 4;
        comp.attack.value = 0.005;
        comp.release.value = 0.18;
        comp.connect(ctx.destination);
      }

      if (typeof ctx.createConvolver === "function") {
        const impulse = buildImpulseResponse(ctx);
        if (impulse) {
          const dry = ctx.createGain();
          dry.gain.value = 0.84;
          const wet = ctx.createGain();
          wet.gain.value = 0.2;
          const convolver = ctx.createConvolver();
          convolver.buffer = impulse;
          input.connect(dry).connect(outStage);
          input.connect(convolver).connect(wet).connect(outStage);
        } else {
          input.connect(outStage);
        }
      } else {
        input.connect(outStage);
      }

      this.master = input;
    }
    return this.master;
  }

  /** Precarga y decodifica en memoria las 21 muestras FluidR3_GM de un timbre. */
  private loadSamples(timbre: SynthTimbre): Promise<SampleBank> {
    const existing = this.sampleBanks[timbre];
    if (existing && existing.size > 0) return Promise.resolve(existing);
    const inflight = this.sampleLoads[timbre];
    if (inflight) return inflight;

    const ctx = this.context();
    if (
      typeof fetch !== "function" ||
      typeof ctx.decodeAudioData !== "function" ||
      typeof ctx.createBufferSource !== "function"
    ) {
      const empty: SampleBank = new Map();
      this.sampleBanks[timbre] = empty;
      return Promise.resolve(empty);
    }

    const promise = (async (): Promise<SampleBank> => {
      const bank: SampleBank = new Map();
      await Promise.all(
        SAMPLE_ANCHORS.map(async ({ midi, name }) => {
          try {
            const resp = await fetch(`/soundfonts/${timbre}/${name}.mp3`);
            if (!resp.ok) return;
            const arrayBuf = await resp.arrayBuffer();
            const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
            bank.set(midi, decoded);
          } catch {
            // Si falta una muestra o estamos offline, se usa el synth armónico
          }
        }),
      );
      this.sampleBanks[timbre] = bank;
      return bank;
    })();

    this.sampleLoads[timbre] = promise;
    return promise;
  }

  private closestSample(bank: SampleBank, pitch: number): { midi: number; buffer: AudioBuffer } | null {
    let bestMidi = -1;
    let bestDist = Infinity;
    let bestBuf: AudioBuffer | null = null;
    for (const [midi, buffer] of bank.entries()) {
      const dist = Math.abs(pitch - midi);
      if (dist < bestDist) {
        bestDist = dist;
        bestMidi = midi;
        bestBuf = buffer;
      }
    }
    return bestBuf ? { midi: bestMidi, buffer: bestBuf } : null;
  }

  private waveFor(timbre: SynthTimbre): PeriodicWave | null {
    const existing = this.waves[timbre];
    if (existing) return existing;
    const ctx = this.context();
    if (typeof ctx.createPeriodicWave !== "function") return null;
    const harmonics = TIMBRES[timbre].harmonics;
    const real = new Float32Array(harmonics.length);
    const imag = new Float32Array(harmonics);
    const wave = ctx.createPeriodicWave(real, imag, { disableNormalization: false });
    this.waves[timbre] = wave;
    return wave;
  }

  setVolume(value: number): void {
    this.volume = Math.min(Math.max(value, 0), 1);
    if (this.master) this.master.gain.value = this.volume;
  }

  setTimbre(timbre: SynthTimbre): void {
    if (this.timbre === timbre) return;
    this.timbre = timbre;
    if (this.ctx) {
      void this.loadSamples(timbre).then((bank) => {
        // Si sigue sonando con este timbre y acaban de llegar las muestras, re-agendar ventana
        if (this.playing && this.timbre === timbre && bank.size > 0 && this.ctx) {
          this.offset = Math.max((this.ctx.currentTime - this.startedAt) / this.speed, 0);
          this.stopNodes();
          this.startedAt = this.ctx.currentTime - this.offset * this.speed;
          this.scheduledUpTo = this.offset;
          this.scheduleWindow(this.offset);
        }
      });
    }
    if (this.playing && this.ctx) {
      this.offset = Math.max((this.ctx.currentTime - this.startedAt) / this.speed, 0);
      this.stopNodes();
      this.startedAt = this.ctx.currentTime - this.offset * this.speed;
      this.scheduledUpTo = this.offset;
      this.scheduleWindow(this.offset);
    }
  }

  /** Agenda una ventana de notas a partir de `fromScore` (segundos de partitura). */
  private scheduleWindow(fromScore: number): void {
    const ctx = this.context();
    const master = this.masterGain();
    const profile = TIMBRES[this.timbre];
    const bank = this.sampleBanks[this.timbre];
    const useSamples = Boolean(bank && bank.size > 0 && typeof ctx.createBufferSource === "function");
    const wave = useSamples ? null : this.waveFor(this.timbre);
    const hasFilter = !useSamples && typeof ctx.createBiquadFilter === "function";
    const to = Math.min(fromScore + WINDOW_SCORE_SECONDS, this.totalScore);

    for (const note of this.notes) {
      if (note.endTime <= fromScore) continue;
      if (note.startTime >= to) break;
      const startScore = Math.max(note.startTime, fromScore);
      const when = this.startedAt + startScore * this.speed;
      const dur = Math.max((note.endTime - startScore) * this.speed, 0.06);

      if (useSamples && bank) {
        const hit = this.closestSample(bank, note.pitch);
        if (hit) {
          const src = ctx.createBufferSource();
          src.buffer = hit.buffer;
          src.playbackRate.value = Math.pow(2, (note.pitch - hit.midi) / 12);

          const gain = ctx.createGain();
          const registerScale = note.pitch > 76 ? Math.max(0.75, 1 - (note.pitch - 76) * 0.012) : 1;
          const level = profile.sampleGain * registerScale;
          const releaseEnd = when + dur + profile.sampleRelease;

          gain.gain.setValueAtTime(0.0001, when);
          gain.gain.linearRampToValueAtTime(level, when + 0.006);
          gain.gain.setValueAtTime(level, Math.max(when + 0.01, when + dur));
          gain.gain.exponentialRampToValueAtTime(0.0001, releaseEnd);

          src.connect(gain).connect(master);
          src.start(when);
          src.stop(releaseEnd + 0.02);
          this.live.push({ sources: [src], nodes: [gain], endReal: releaseEnd + 0.03 });
          continue;
        }
      }

      // Respaldo instantáneo: sintetizador armónico cálido (offline / mientras cargan muestras)
      const freq = midiToFrequency(note.pitch);
      const registerScale = note.pitch > 72 ? Math.max(0.65, 1 - (note.pitch - 72) * 0.015) : 1;
      const peak = profile.peakGain * registerScale;
      const sustain = Math.max(peak * profile.sustainLevel, 0.001);
      const attackEnd = when + Math.min(profile.attack, dur * 0.35);
      const decayEnd = Math.min(attackEnd + profile.decay, when + dur);
      const releaseEnd = when + dur + profile.release;

      const envGain = ctx.createGain();
      envGain.gain.setValueAtTime(0.0001, when);
      envGain.gain.linearRampToValueAtTime(peak, attackEnd);
      if (decayEnd > attackEnd + 0.005) {
        envGain.gain.exponentialRampToValueAtTime(sustain, decayEnd);
      }
      envGain.gain.setValueAtTime(
        decayEnd > attackEnd + 0.005 ? sustain : peak,
        Math.max(attackEnd + 0.005, when + dur),
      );
      envGain.gain.exponentialRampToValueAtTime(0.0001, releaseEnd);

      const nodesToDisconnect: AudioNode[] = [envGain];
      let target: AudioNode = envGain;

      if (hasFilter) {
        const filter = ctx.createBiquadFilter();
        filter.type = "lowpass";
        filter.Q.value = 0.8;
        const fStart = Math.min(freq * profile.filterAttackMult, 12000);
        const fEnd = Math.min(Math.max(freq * profile.filterSustainMult, 420), 6500);
        filter.frequency.setValueAtTime(fStart, when);
        filter.frequency.exponentialRampToValueAtTime(fEnd, Math.max(when + 0.04, decayEnd));
        filter.connect(envGain);
        envGain.connect(master);
        target = filter;
        nodesToDisconnect.push(filter);
      } else {
        envGain.connect(master);
      }

      const detunes = profile.detuneCents > 0 ? [-profile.detuneCents, profile.detuneCents] : [0];
      const sources: AudioScheduledSourceNode[] = [];
      for (const det of detunes) {
        const osc = ctx.createOscillator();
        if (wave && typeof osc.setPeriodicWave === "function") {
          osc.setPeriodicWave(wave);
        } else {
          osc.type = "triangle";
        }
        osc.frequency.value = freq;
        if (osc.detune && det !== 0) {
          osc.detune.value = det;
        }
        osc.connect(target);
        osc.start(when);
        osc.stop(releaseEnd + 0.02);
        sources.push(osc);
      }

      this.live.push({ sources, nodes: nodesToDisconnect, endReal: releaseEnd + 0.03 });
    }
    this.scheduledUpTo = to;
  }

  private prune(): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    this.live = this.live.filter((entry) => {
      if (entry.endReal < now - 1) {
        for (const src of entry.sources) {
          try {
            src.disconnect();
          } catch {
            /* ya desconectado */
          }
        }
        for (const node of entry.nodes) {
          try {
            node.disconnect();
          } catch {
            /* ya desconectado */
          }
        }
        return false;
      }
      return true;
    });
  }

  private tick = (): void => {
    if (!this.playing || !this.ctx) return;
    this.prune();
    const nowReal = this.ctx.currentTime;
    const nowScore = (nowReal - this.startedAt) / this.speed;
    if (this.scheduledUpTo < this.totalScore) {
      if (this.scheduledUpTo - nowScore < WINDOW_SCORE_SECONDS / 2) {
        this.scheduleWindow(this.scheduledUpTo);
      }
    } else if (nowReal >= this.startedAt + this.totalScore * this.speed + 0.3) {
      this.playing = false;
      this.offset = 0;
      this.stopTimer();
      this.onEnd?.();
    }
    this.ensureTimer();
  };

  private ensureTimer(): void {
    if (this.timer === null && this.playing) {
      this.timer = window.setInterval(this.tick, TICK_MS);
    }
  }

  private stopTimer(): void {
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
  }

  private stopNodes(): void {
    for (const entry of this.live) {
      for (const src of entry.sources) {
        try {
          src.stop();
        } catch {
          /* ya detenido */
        }
        try {
          src.disconnect();
        } catch {
          /* ya desconectado */
        }
      }
      for (const node of entry.nodes) {
        try {
          node.disconnect();
        } catch {
          /* ya desconectado */
        }
      }
    }
    this.live = [];
  }

  async play(): Promise<void> {
    const ctx = this.context(); // crear/reanudar dentro del gesto del usuario
    if (ctx.state === "suspended") await ctx.resume();
    // Esperar brevemente (~1.2 s máx.) las muestras reales en el primer play; después es 0 ms.
    if (!this.sampleBanks[this.timbre]?.size) {
      await Promise.race([
        this.loadSamples(this.timbre),
        new Promise<void>((resolve) => window.setTimeout(resolve, 1200)),
      ]);
    }
    this.stopNodes();
    this.startedAt = ctx.currentTime - this.offset * this.speed;
    this.scheduledUpTo = this.offset;
    this.playing = true;
    this.scheduleWindow(this.offset);
    this.ensureTimer();
  }

  pause(): void {
    if (!this.ctx || !this.playing) return;
    this.offset = Math.max((this.ctx.currentTime - this.startedAt) / this.speed, 0);
    this.playing = false;
    this.stopTimer();
    this.stopNodes();
  }

  stop(): void {
    this.playing = false;
    this.offset = 0;
    this.stopTimer();
    this.stopNodes();
  }

  setTempo(bpm: number): void {
    const next = Math.max(bpm, 20);
    if (next === this.bpm) return;
    if (this.playing && this.ctx) {
      this.offset = Math.max((this.ctx.currentTime - this.startedAt) / this.speed, 0);
      this.bpm = next;
      this.stopNodes();
      this.startedAt = this.ctx.currentTime - this.offset * this.speed;
      this.scheduledUpTo = this.offset;
      this.scheduleWindow(this.offset);
    } else {
      this.bpm = next;
    }
  }
}
