// Reproductor de partitura con WebAudio nativo (sin dependencias ni CDN).
//
// Estrategia "mobile-first" y apta para piezas MUY largas: programa los nodos por
// VENTANAS (~15 s por delante) para arranque instantáneo y bajo consumo de memoria.
//
// Calidad de audio (v2):
//   - Síntesis armónica con `PeriodicWave` y 3 timbres seleccionables:
//     * `piano`: armónicos acústicos + doble cuerda suavemente desafinada + barrido
//       de filtro pasa-bajos en el ataque + decaimiento exponencial natural.
//     * `organ`: registros 8'+4'+2⅔'+2' con sostén cálido y ataque suave (ideal polifonía/Bach).
//     * `strings`: conjunto cálido con ataque de arco/voz y ligero efecto chorus (ideal SATB/cámara).
//   - Bus maestro con reverberación de sala estéreo (`ConvolverNode` sintético en memoria)
//     y compresor dinámico (`DynamicsCompressorNode`) para evitar saturación en acordes.
//
// API estable: `play()`, `pause()`, `stop()`, `setVolume()`, `setTempo()`, `setTimbre()`, `onEnd`.

import type { NoteSequenceLike } from "./osmdSequence";

export type SynthTimbre = "piano" | "organ" | "strings";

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

interface TimbreProfile {
  /** Amplitudes de armónicos (índice 1 = fundamental, 2 = 2º armónico, …). */
  harmonics: number[];
  /** Desafinación simétrica en cents para el segundo oscilador (cuerpo/chorus). */
  detuneCents: number;
  attack: number;
  decay: number;
  sustainLevel: number;
  release: number;
  /** Multiplicador de frecuencia de corte del filtro pasa-bajos en ataque y sostén. */
  filterAttackMult: number;
  filterSustainMult: number;
  peakGain: number;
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
  },
};

function buildImpulseResponse(ctx: AudioContext, durationSec = 1.5, decay = 2.6): AudioBuffer | null {
  if (typeof ctx.createBuffer !== "function") return null;
  const sampleRate = ctx.sampleRate || 44100;
  const length = Math.floor(sampleRate * durationSec);
  const impulse = ctx.createBuffer(2, length, sampleRate);
  // Generador pseudoaleatorio determinista (LCG) para respuesta al impulso estéreo cálida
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
      // Suavizado pasa-bajos simple para evitar brillo metálico en la cola de reverb
      lp = lp * 0.72 + nextRand() * 0.28;
      data[i] = lp * env;
    }
  }
  return impulse;
}

interface LiveNode {
  oscs: OscillatorNode[];
  nodes: AudioNode[];
  endReal: number;
}

export class SynthPlayer {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private waves: Partial<Record<SynthTimbre, PeriodicWave>> = {};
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
    // Orden por inicio para poder cortar el bucle por ventana.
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

      // Compresor dinámico para equilibrar acordes densos y evitar clipping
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

      // Mezcla seca + reverberación de sala sintética (~22% wet) si el navegador la soporta
      if (typeof ctx.createConvolver === "function") {
        const impulse = buildImpulseResponse(ctx);
        if (impulse) {
          const dry = ctx.createGain();
          dry.gain.value = 0.82;
          const wet = ctx.createGain();
          wet.gain.value = 0.24;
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
    const wave = this.waveFor(this.timbre);
    const hasFilter = typeof ctx.createBiquadFilter === "function";
    const to = Math.min(fromScore + WINDOW_SCORE_SECONDS, this.totalScore);

    for (const note of this.notes) {
      if (note.endTime <= fromScore) continue;
      if (note.startTime >= to) break;
      const startScore = Math.max(note.startTime, fromScore);
      const when = this.startedAt + startScore * this.speed;
      const dur = Math.max((note.endTime - startScore) * this.speed, 0.06);
      const freq = midiToFrequency(note.pitch);

      // Compensación de registro: agudos ligeramente más suaves, graves con cuerpo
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

      // Dos osciladores suavemente desafinados aportan calidez acústica sin coste extra apreciable
      const detunes = profile.detuneCents > 0 ? [-profile.detuneCents, profile.detuneCents] : [0];
      const oscs: OscillatorNode[] = [];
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
        oscs.push(osc);
      }

      this.live.push({ oscs, nodes: nodesToDisconnect, endReal: releaseEnd + 0.03 });
    }
    this.scheduledUpTo = to;
  }

  private prune(): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    this.live = this.live.filter((entry) => {
      if (entry.endReal < now - 1) {
        for (const osc of entry.oscs) {
          try {
            osc.disconnect();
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
    } else if (nowReal >= this.startedAt + this.totalScore * this.speed + 0.25) {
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
      for (const osc of entry.oscs) {
        try {
          osc.stop();
        } catch {
          /* ya detenido */
        }
        try {
          osc.disconnect();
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
    this.stopNodes();
    this.startedAt = ctx.currentTime - this.offset * this.speed;
    this.scheduledUpTo = this.offset;
    this.playing = true;
    this.scheduleWindow(this.offset); // primer tramo: suena de inmediato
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
