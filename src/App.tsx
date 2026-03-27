/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Sparkles, Music, Brain, RefreshCw, Loader2 } from 'lucide-react';
import { generateInterpretation, ClickData } from './services/gemini';

interface Orb {
  id: number;
  x: number;
  y: number;
  size: number;
  color: string;
  duration: number;
  driftX: number;
  driftY: number;
}

const COLORS = [
  'rgba(255, 100, 100, 0.6)',
  'rgba(100, 255, 100, 0.6)',
  'rgba(100, 100, 255, 0.6)',
  'rgba(255, 255, 100, 0.6)',
  'rgba(255, 100, 255, 0.6)',
  'rgba(100, 255, 255, 0.6)',
  'rgba(255, 255, 255, 0.6)',
];

// Web Audio Synth & Sequencer
class AmbientEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private activeNotes: Map<number, { x: number; y: number; color: string; offset: number; size: number; loopDuration: number }> = new Map();
  private startTime: number = 0;
  private isRunning: boolean = false;

  private PENTATONIC_SCALE = [
    65.41, 73.42, 82.41, 98.00, 110.00,     // C2 - A2 (极低音，增加厚度)
    130.81, 146.83, 164.81, 196.00, 220.00, // C3 - A3 (深沉基调)
    261.63, 293.66, 329.63, 392.00, 440.00, // C4 - A4
    523.25, 587.33, 659.25, 783.99, 880.00, // C5 - A5
    1046.50, 1174.66, 1318.51, 1567.98, 1760.00 // C6 - A6 (最高到此，避免刺耳)
  ];

  private init() {
    if (!this.ctx) {
      this.ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.setValueAtTime(0.3, this.ctx.currentTime);
      
      // 全局低通滤波器，滤掉极高频的刺耳声
      const masterFilter = this.ctx.createBiquadFilter();
      masterFilter.type = 'lowpass';
      masterFilter.frequency.value = 2500; // 限制最高频率
      masterFilter.Q.value = 0.7;

      // 更加丰富的混响/延迟链
      const delay = this.ctx.createDelay(1.0);
      const feedback = this.ctx.createGain();
      const delayFilter = this.ctx.createBiquadFilter();
      
      delay.delayTime.value = 0.6;
      feedback.gain.value = 0.4;
      delayFilter.type = 'lowpass';
      delayFilter.frequency.value = 800;
      
      this.masterGain.connect(masterFilter);
      masterFilter.connect(delay);
      delay.connect(feedback);
      feedback.connect(delayFilter);
      delayFilter.connect(delay);
      delay.connect(this.ctx.destination);
      masterFilter.connect(this.ctx.destination);
      
      this.startTime = this.ctx.currentTime;
      this.startLoop();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
  }

  private startLoop() {
    if (this.isRunning) return;
    this.isRunning = true;
    
    const playTick = () => {
      if (!this.ctx || !this.masterGain) return;
      
      const now = this.ctx.currentTime;
      
      this.activeNotes.forEach((note) => {
        const elapsedSinceStart = now - this.startTime;
        const cycles = Math.floor((elapsedSinceStart - note.offset) / note.loopDuration);
        const nextPlayTime = this.startTime + note.offset + (cycles + 1) * note.loopDuration;

        if (nextPlayTime > now && nextPlayTime < now + 0.1) {
          this.triggerNote(note.y, note.size, nextPlayTime);
        }
      });
      
      setTimeout(playTick, 50);
    };
    
    playTick();
  }

  private triggerNote(y: number, size: number, time: number) {
    if (!this.ctx || !this.masterGain) return;

    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    const filter = this.ctx.createBiquadFilter();

    const scaleIndex = Math.floor((1 - y) * (this.PENTATONIC_SCALE.length - 1));
    const freq = this.PENTATONIC_SCALE[Math.max(0, scaleIndex)];
    
    // 强度由光团大小决定 (size 范围约 20-60)
    const intensityFactor = (size / 40); 
    const bassFactor = Math.pow(y, 2) * 4 + 1; 
    const baseGain = 0.05 * bassFactor * intensityFactor;

    osc1.frequency.setValueAtTime(freq, time);
    osc1.type = y > 0.5 ? 'triangle' : 'sine';
    
    osc2.frequency.setValueAtTime(freq / 2, time);
    osc2.type = 'sine';

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(y > 0.5 ? 2000 : 1200, time);

    gain.gain.setValueAtTime(0, time);
    const attack = 0.2 + (y * 0.4);
    const release = 3.0 + (y * 2.0);

    gain.gain.linearRampToValueAtTime(baseGain, time + attack);
    gain.gain.exponentialRampToValueAtTime(0.001, time + release);

    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);

    osc1.start(time);
    osc2.start(time);
    osc1.stop(time + release);
    osc2.stop(time + release);
  }

  addNote(id: number, x: number, y: number, size: number, color: string) {
    this.init();
    if (!this.ctx) return null;
    
    const loopOptions = [2, 4, 6, 8];
    const loopDuration = loopOptions[Math.floor(y * loopOptions.length)] || 4;
    
    const now = this.ctx.currentTime;
    const elapsed = now - this.startTime;
    const offset = elapsed % loopDuration;
    
    const note = { x, y, color, offset, size, loopDuration };
    this.activeNotes.set(id, note);
    
    // Immediate trigger for feedback
    this.triggerNote(y, size, now);
    
    // Limit to 12 notes to keep it harmonious
    if (this.activeNotes.size > 12) {
      const firstKey = this.activeNotes.keys().next().value;
      if (firstKey !== undefined) this.activeNotes.delete(firstKey);
    }

    return { id, ...note };
  }

  clear() {
    this.activeNotes.clear();
  }
}

const engine = new AmbientEngine();

export default function App() {
  const [orbs, setOrbs] = useState<Orb[]>([]);
  const [clicks, setClicks] = useState<ClickData[]>([]);
  const [activeNotes, setActiveNotes] = useState<any[]>([]);
  const [isGenerating, setIsGenerating] = useState(false);
  const [hoveredOrb, setHoveredOrb] = useState<number | null>(null);
  const [hoveredUnclickedOrb, setHoveredUnclickedOrb] = useState<number | null>(null);
  const [interpretation, setInterpretation] = useState<{
    musicInterpretation: string;
    moodInterpretation: string;
  } | null>(null);

  // Generate random orbs
  const spawnOrb = useCallback(() => {
    const id = Date.now() + Math.random();
    const newOrb: Orb = {
      id,
      x: Math.random() * 80 + 10,
      y: Math.random() * 80 + 10,
      size: Math.random() * 40 + 20,
      color: COLORS[Math.floor(Math.random() * COLORS.length)],
      duration: Math.random() * 5 + 5,
      driftX: Math.random() * 15 - 7.5,
      driftY: Math.random() * 15 - 7.5,
    };
    setOrbs(prev => [...prev.slice(-20), newOrb]);
  }, []);

  useEffect(() => {
    const interval = setInterval(spawnOrb, 1500);
    for(let i=0; i<8; i++) spawnOrb();
    return () => clearInterval(interval);
  }, [spawnOrb]);

  const handleOrbClick = (orb: Orb) => {
    const click: ClickData = {
      x: orb.x / 100,
      y: orb.y / 100,
      timestamp: Date.now(),
      color: orb.color,
    };
    setClicks(prev => [...prev, click]);
    setOrbs(prev => prev.filter(o => o.id !== orb.id));
    
    // Add note to looping engine
    const note = engine.addNote(orb.id, click.x, click.y, orb.size, orb.color);
    if (note) {
      setActiveNotes(prev => [...prev.slice(-11), note]);
    }
  };

  const handleGenerate = async () => {
    if (clicks.length < 3) return;
    setIsGenerating(true);
    setInterpretation(null);

    try {
      const apiKey = process.env.GEMINI_API_KEY || "";
      const data = await generateInterpretation(apiKey, clicks);
      setInterpretation({
        musicInterpretation: data.musicInterpretation,
        moodInterpretation: data.moodInterpretation,
      });
    } catch (error) {
      console.error("Generation failed:", error);
    } finally {
      setIsGenerating(false);
    }
  };

  const reset = () => {
    setClicks([]);
    setActiveNotes([]);
    setInterpretation(null);
    engine.clear();
  };

  return (
    <div className="min-h-screen bg-[#0a0502] text-white font-sans overflow-hidden relative selection:bg-orange-500/30">
      {/* Atmospheric Background */}
      <div className="absolute inset-0 pointer-events-none">
        <div className="absolute top-[-10%] left-[-10%] w-[60%] h-[60%] rounded-full bg-orange-900/20 blur-[120px]" />
        <div className="absolute bottom-[-10%] right-[-10%] w-[60%] h-[60%] rounded-full bg-blue-900/10 blur-[120px]" />
        <div className="absolute inset-0 bg-[url('https://www.transparenttextures.com/patterns/stardust.png')] opacity-20" />
      </div>

      {/* Vertical Axis (Pitch Indicator) */}
      <div className="absolute left-6 top-24 bottom-24 w-px bg-gradient-to-b from-white/0 via-white/20 to-white/0 flex flex-col justify-between items-center py-4 z-20">
        <div className="flex items-center gap-2 -rotate-90 origin-left translate-x-4">
          <span className="text-[8px] text-white/40 uppercase tracking-[0.3em] whitespace-nowrap">高音 / 清脆</span>
        </div>
        <div className="flex items-center gap-2 -rotate-90 origin-left translate-x-4">
          <span className="text-[8px] text-white/40 uppercase tracking-[0.3em] whitespace-nowrap">中音 / 柔和</span>
        </div>
        <div className="flex items-center gap-2 -rotate-90 origin-left translate-x-4">
          <span className="text-[8px] text-white/40 uppercase tracking-[0.3em] whitespace-nowrap">低音 / 深沉</span>
        </div>
      </div>

      {/* Header */}
      <header className="relative z-10 p-8 flex justify-between items-start">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-full border border-white/20 flex items-center justify-center bg-white/5 backdrop-blur-sm">
            <Sparkles className="w-5 h-5 text-orange-400" />
          </div>
          <div>
            <h1 className="text-xl font-light tracking-widest uppercase">Echoes of Light</h1>
            <p className="text-[10px] text-white/40 tracking-[0.2em] uppercase">Interactive Soul Melody</p>
          </div>
        </div>

        {/* Legend / Annotations */}
        <div className="hidden md:flex flex-col gap-2 text-right">
          <div className="flex items-center justify-end gap-2">
            <span className="text-[9px] text-white/30 uppercase tracking-widest">垂直高度 ➔ 音高 (高处清脆，低处深沉)</span>
            <div className="w-1 h-4 bg-gradient-to-t from-blue-500 to-orange-500 rounded-full" />
          </div>
          <div className="flex items-center justify-end gap-2">
            <span className="text-[9px] text-white/30 uppercase tracking-widest">光团大小 ➔ 强度 (大者浑厚，小者灵动)</span>
            <div className="w-4 h-4 border border-white/20 rounded-full flex items-center justify-center">
              <div className="w-1 h-1 bg-white/40 rounded-full" />
            </div>
          </div>
          <div className="flex items-center justify-end gap-2">
            <span className="text-[9px] text-white/30 uppercase tracking-widest">闪动频率 ➔ 重复 (快者急促，慢者悠长)</span>
            <div className="flex gap-0.5">
              {[1, 2, 3].map(i => <div key={i} className="w-1 h-1 bg-white/30 rounded-full animate-pulse" style={{ animationDelay: `${i * 0.2}s` }} />)}
            </div>
          </div>
        </div>
      </header>

      {/* Main Interaction Area */}
      <main className="relative h-[70vh] w-full">
        <AnimatePresence>
          {orbs.map((orb) => (
            <motion.div
              key={orb.id}
              initial={{ scale: 0, opacity: 0 }}
              animate={{ 
                scale: [1, 1.05, 1], 
                opacity: [0.4, 0.7, 0.4],
                x: [0, orb.driftX, 0],
                y: [0, orb.driftY, 0],
              }}
              exit={{ 
                scale: 1.5, 
                opacity: 0,
                transition: { duration: 1.2, ease: "easeOut" }
              }}
              whileHover={{ 
                scale: 1.2, 
                opacity: 1,
                filter: "brightness(1.3)",
                transition: { duration: 0.4 }
              }}
              onMouseEnter={() => setHoveredUnclickedOrb(orb.id)}
              onMouseLeave={() => setHoveredUnclickedOrb(null)}
              transition={{ 
                duration: 4, // 变慢，更柔和的呼吸感
                repeat: Infinity,
                ease: "easeInOut",
                x: { duration: 6, repeat: Infinity, ease: "easeInOut" },
                y: { duration: 7, repeat: Infinity, ease: "easeInOut" },
              }}
              style={{
                position: 'absolute',
                left: `${orb.x}%`,
                top: `${orb.y}%`,
                width: orb.size,
                height: orb.size,
                backgroundColor: orb.color,
                boxShadow: `0 0 30px ${orb.color}`,
                zIndex: hoveredUnclickedOrb === orb.id ? 100 : 10,
              }}
              className="rounded-full cursor-pointer backdrop-blur-sm border border-white/20"
              onClick={() => handleOrbClick(orb)}
            >
              {/* Hover Hint for Unclicked Orb */}
              <AnimatePresence>
                {hoveredUnclickedOrb === orb.id && (
                  <motion.div 
                    initial={{ opacity: 0, y: 10, x: "-50%" }}
                    animate={{ opacity: 1, y: 0, x: "-50%" }}
                    exit={{ opacity: 0, y: 10, x: "-50%" }}
                    className="absolute bottom-full left-1/2 mb-4 px-3 py-1.5 bg-orange-500/90 backdrop-blur-md border border-white/20 rounded-full text-[9px] text-white uppercase tracking-[0.2em] whitespace-nowrap z-[110] pointer-events-none shadow-lg"
                  >
                    点击唤醒灵魂之声
                    <div className="absolute top-full left-1/2 -translate-x-1/2 w-1.5 h-1.5 bg-orange-500/90 border-r border-b border-white/20 rotate-45 -mt-1" />
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.div>
          ))}
        </AnimatePresence>

        {/* Active Looping Orbs */}
        <AnimatePresence>
          {activeNotes.map((note) => (
            <motion.div
              key={`active-${note.id}`}
              initial={{ opacity: 0, scale: 0.8 }}
              animate={{ 
                opacity: [0.5, 0.9, 0.5],
                scale: [1, 1.1, 1],
              }}
              transition={{
                duration: Math.max(3, note.loopDuration), // 即使循环短，视觉闪烁也不要太快
                repeat: Infinity,
                ease: "easeInOut"
              }}
              onMouseEnter={() => setHoveredOrb(note.id)}
              onMouseLeave={() => setHoveredOrb(null)}
              className="absolute cursor-help z-50"
              style={{
                left: `${note.x * 100}%`,
                top: `${note.y * 100}%`,
                width: note.size,
                height: note.size,
                marginLeft: -note.size / 2,
                marginTop: -note.size / 2,
              }}
            >
              <div 
                className="w-full h-full rounded-full blur-2xl opacity-40"
                style={{ backgroundColor: note.color }}
              />
              <div className="absolute inset-0 rounded-full border border-white/30 shadow-[0_0_50px_rgba(255,255,255,0.15)]" />
              
              {/* Hover Tooltip */}
              <AnimatePresence>
                {hoveredOrb === note.id && (
                  <motion.div 
                    initial={{ opacity: 0, y: 10, x: "-50%" }}
                    animate={{ opacity: 1, y: 0, x: "-50%" }}
                    exit={{ opacity: 0, y: 10, x: "-50%" }}
                    className="absolute bottom-full left-1/2 mb-6 px-4 py-3 bg-black/95 backdrop-blur-2xl border border-white/20 rounded-2xl text-[10px] whitespace-nowrap z-[100] pointer-events-none shadow-[0_20px_50px_rgba(0,0,0,0.5)]"
                  >
                    <div className="flex flex-col gap-1.5">
                      <div className="flex justify-between gap-6">
                        <span className="text-white/40 uppercase tracking-tighter">音高频率</span>
                        <span className="text-orange-400 font-mono">{(1 - note.y).toFixed(2)} Hz Rel.</span>
                      </div>
                      <div className="flex justify-between gap-6">
                        <span className="text-white/40 uppercase tracking-tighter">音符强度</span>
                        <span className="text-blue-400 font-mono">{note.size.toFixed(0)} Energy</span>
                      </div>
                      <div className="flex justify-between gap-6">
                        <span className="text-white/40 uppercase tracking-tighter">重复周期</span>
                        <span className="text-purple-400 font-mono">{note.loopDuration}s</span>
                      </div>
                    </div>
                    <div className="absolute top-full left-1/2 -translate-x-1/2 w-2 h-2 bg-black/90 border-r border-b border-white/10 rotate-45 -mt-1" />
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.div>
          ))}
        </AnimatePresence>

        {/* Interaction Hint */}
        {clicks.length === 0 && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <motion.p 
              initial={{ opacity: 0 }}
              animate={{ opacity: 0.4 }}
              className="text-sm tracking-[0.3em] uppercase font-light"
            >
              Touch the drifting lights
            </motion.p>
          </div>
        )}
      </main>

      {/* Controls & Results */}
      <footer className="fixed bottom-0 left-0 w-full p-8 z-20">
        <div className="max-w-4xl mx-auto">
          <div className="flex flex-col items-center gap-8">
            
            {/* Click Progress */}
            {clicks.length > 0 && !interpretation && (
              <motion.div 
                initial={{ y: 20, opacity: 0 }}
                animate={{ y: 0, opacity: 1 }}
                className="flex flex-col items-center gap-4"
              >
                <div className="flex gap-1">
                  {[...Array(Math.max(5, clicks.length))].map((_, i) => (
                    <div 
                      key={i} 
                      className={`w-1 h-8 rounded-full transition-all duration-500 ${
                        i < clicks.length ? 'bg-orange-400 shadow-[0_0_10px_rgba(251,146,60,0.5)]' : 'bg-white/10'
                      }`} 
                    />
                  ))}
                </div>
                
                <button
                  disabled={clicks.length < 3 || isGenerating}
                  onClick={handleGenerate}
                  className={`
                    px-10 py-4 rounded-full text-sm tracking-[0.2em] uppercase transition-all
                    ${clicks.length >= 3
                      ? 'bg-white text-black hover:scale-105 active:scale-95' 
                      : 'bg-white/5 text-white/20 border border-white/10 cursor-not-allowed'}
                  `}
                >
                  {isGenerating ? (
                    <span className="flex items-center gap-2">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Interpreting Your Soul...
                    </span>
                  ) : (
                    "Interpret Your Melody"
                  )}
                </button>
              </motion.div>
            )}

            {/* Results Panel */}
            <AnimatePresence>
              {interpretation && (
                <motion.div
                  initial={{ y: 100, opacity: 0 }}
                  animate={{ y: 0, opacity: 1 }}
                  exit={{ y: 100, opacity: 0 }}
                  className="w-full bg-white/5 backdrop-blur-xl border border-white/10 rounded-[32px] p-8 md:p-12 overflow-hidden relative"
                >
                  <div className="grid md:grid-cols-2 gap-12 relative z-10">
                    {/* Music Section */}
                    <div className="space-y-6">
                      <div className="flex items-center gap-3 text-orange-400">
                        <Music className="w-4 h-4" />
                        <span className="text-[10px] uppercase tracking-[0.2em]">The Composition</span>
                      </div>
                      <p className="text-lg font-serif italic text-white/80 leading-relaxed">
                        "{interpretation.musicInterpretation}"
                      </p>
                    </div>

                    {/* Soul Section */}
                    <div className="space-y-6">
                      <div className="flex items-center gap-3 text-blue-400">
                        <Brain className="w-4 h-4" />
                        <span className="text-[10px] uppercase tracking-[0.2em]">The Soul</span>
                      </div>
                      <p className="text-sm font-light text-white/60 leading-relaxed">
                        {interpretation.moodInterpretation}
                      </p>
                      
                      <button 
                        onClick={reset}
                        className="flex items-center gap-2 text-[10px] uppercase tracking-[0.2em] text-white/30 hover:text-white transition-colors pt-8"
                      >
                        <RefreshCw className="w-3 h-3" />
                        Begin New Journey
                      </button>
                    </div>
                  </div>

                  {/* Decorative Gradient */}
                  <div className="absolute top-0 right-0 w-64 h-64 bg-orange-500/5 blur-[100px] pointer-events-none" />
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </footer>

      {/* Global Styles */}
      <style>{`
        body {
          cursor: crosshair;
        }
        ::-webkit-scrollbar {
          width: 0px;
        }
      `}</style>
    </div>
  );
}
