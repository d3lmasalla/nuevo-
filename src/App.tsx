import React, { useEffect, useRef, useState } from 'react';
import * as twgl from 'twgl.js';
import { Mic, MicOff, Play, Settings2, Volume2 } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

const VS = `
  attribute vec4 position;
  void main() {
    gl_Position = position;
  }
`;

const FS = `
  precision highp float;
  uniform vec2 u_resolution;
  uniform float u_time;
  uniform float u_audio_low;
  uniform float u_audio_mid;
  uniform float u_audio_high;
  uniform float u_audio_vol;
  uniform sampler2D u_texture;
  uniform bool u_has_texture;

  // Simple noise function
  vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
  vec2 mod289(vec2 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
  vec3 permute(vec3 x) { return mod289(((x*34.0)+1.0)*x); }

  float snoise(vec2 v) {
    const vec4 C = vec4(0.211324865405187, 0.366025403784439,
             -0.577350269189626, 0.024390243902439);
    vec2 i  = floor(v + dot(v, C.yy) );
    vec2 x0 = v -   i + dot(i, C.xx);
    vec2 i1;
    i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
    vec4 x12 = x0.xyxy + C.xxzz;
    x12.xy -= i1;
    i = mod289(i);
    vec3 p = permute( permute( i.y + vec3(0.0, i1.y, 1.0 ))
    + i.x + vec3(0.0, i1.x, 1.0 ));
    vec3 m = max(0.5 - vec3(dot(x0,x0), dot(x12.xy,x12.xy),
      dot(x12.zw,x12.zw)), 0.0);
    m = m*m ;
    m = m*m ;
    vec3 x = 2.0 * fract(p * C.wwww) - 1.0;
    vec3 h = abs(x) - 0.5;
    vec3 a0 = x - floor(x + 0.5);
    vec3 g = a0 * vec3(x0.x,x12.xz) + h * vec3(x0.y,x12.yw);
    return 130.0 * dot(m, g);
  }

  void main() {
    vec2 uv = gl_FragCoord.xy / u_resolution.xy;
    vec2 p = (gl_FragCoord.xy * 2.0 - u_resolution.xy) / min(u_resolution.y, u_resolution.x);
    
    float t = u_time * 0.5;
    
    // Fluid-like motion influenced by audio
    float audio_influence = u_audio_low * 2.0 + u_audio_mid * 1.0;
    
    vec2 distortion = vec2(0.0);
    for(float i = 1.0; i < 4.0; i++){
        distortion.x += 0.3 / i * sin(i * 3.0 * p.y + t + audio_influence * 0.5);
        distortion.y += 0.3 / i * cos(i * 3.0 * p.x + t + audio_influence * 0.5);
    }
    
    vec3 color;
    if (u_has_texture) {
        // Sample texture with distortion
        vec2 distorted_uv = uv + distortion * 0.1 * (1.0 + u_audio_vol);
        color = texture2D(u_texture, distorted_uv).rgb;
        
        // Add some audio-reactive color tint
        color += 0.1 * vec3(u_audio_low, u_audio_mid, u_audio_high);
    } else {
        float r = 0.5 + 0.5 * sin(p.x + distortion.x + t);
        float g = 0.5 + 0.5 * cos(p.x - distortion.y + t * 0.5 + u_audio_mid);
        float b = 0.5 + 0.5 * sin(p.y * 2.0 + u_audio_high * 2.0);
        color = vec3(r, g, b);
    }
    
    // Add some "glow" based on volume
    color += u_audio_vol * 0.3 * vec3(0.1, 0.8, 1.0);
    
    // Darken edges
    float vignette = 1.0 - length(uv - 0.5) * 1.2;
    color *= vignette;
    
    gl_FragColor = vec4(color, 1.0);
  }
`;

const App: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [isAudioActive, setIsAudioActive] = useState(false);
  const [audioData, setAudioData] = useState({ low: 0, mid: 0, high: 0, vol: 0 });
  const [texture, setTexture] = useState<WebGLTexture | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyzerRef = useRef<AnalyserNode | null>(null);
  const animationRef = useRef<number>(0);
  const glRef = useRef<WebGLRenderingContext | null>(null);

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !glRef.current) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      const img = new Image();
      img.onload = () => {
        const gl = glRef.current!;
        const tex = twgl.createTexture(gl, {
          src: img,
          mag: gl.LINEAR,
          min: gl.LINEAR,
          wrap: gl.CLAMP_TO_EDGE,
        });
        setTexture(tex);
      };
      img.src = event.target?.result as string;
    };
    reader.readAsDataURL(file);
  };

  const startAudio = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
      const ctx = new AudioContextClass();
      const source = ctx.createMediaStreamSource(stream);
      const analyzer = ctx.createAnalyser();
      analyzer.fftSize = 256;
      source.connect(analyzer);
      
      audioContextRef.current = ctx;
      analyzerRef.current = analyzer;
      setIsAudioActive(true);
    } catch (err) {
      console.error("Error accessing microphone:", err);
    }
  };

  useEffect(() => {
    if (!canvasRef.current) return;

    const gl = canvasRef.current.getContext('webgl');
    if (!gl) return;
    glRef.current = gl;

    const programInfo = twgl.createProgramInfo(gl, [VS, FS]);
    const arrays = {
      position: [-1, -1, 0, 1, -1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1, 1, 0],
    };
    const bufferInfo = twgl.createBufferInfoFromArrays(gl, arrays);

    const render = (time: number) => {
      twgl.resizeCanvasToDisplaySize(gl.canvas as HTMLCanvasElement);
      gl.viewport(0, 0, gl.canvas.width, gl.canvas.height);

      let low = 0, mid = 0, high = 0, vol = 0;

      if (analyzerRef.current) {
        const dataArray = new Uint8Array(analyzerRef.current.frequencyBinCount);
        analyzerRef.current.getByteFrequencyData(dataArray);
        
        for (let i = 0; i < dataArray.length; i++) {
          const val = dataArray[i] / 255.0;
          vol += val;
          if (i < dataArray.length * 0.33) low += val;
          else if (i < dataArray.length * 0.66) mid += val;
          else high += val;
        }
        
        const len = dataArray.length;
        vol /= len;
        low /= (len * 0.33);
        mid /= (len * 0.33);
        high /= (len * 0.33);

        setAudioData({ low, mid, high, vol });
      }

      const uniforms = {
        u_time: time * 0.001,
        u_resolution: [gl.canvas.width, gl.canvas.height],
        u_audio_low: low,
        u_audio_mid: mid,
        u_audio_high: high,
        u_audio_vol: vol,
        u_texture: texture,
        u_has_texture: !!texture,
      };

      gl.useProgram(programInfo.program);
      twgl.setBuffersAndAttributes(gl, programInfo, bufferInfo);
      twgl.setUniforms(programInfo, uniforms);
      twgl.drawBufferInfo(gl, bufferInfo);

      animationRef.current = requestAnimationFrame(render);
    };

    animationRef.current = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(animationRef.current);
    };
  }, [texture]);

  return (
    <div className="relative w-full h-screen bg-[#050505] overflow-hidden">
      <canvas ref={canvasRef} className="w-full h-full" />
      
      {/* UI Overlay */}
      <div className="absolute inset-0 pointer-events-none flex flex-col justify-between p-8">
        <motion.div 
          initial={{ opacity: 0, y: -20 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex justify-between items-start"
        >
          <div>
            <h1 className="text-4xl font-black tracking-tighter text-white uppercase italic">
              d3lmasalla <span className="text-[#00ff88]">00</span>
            </h1>
            <p className="text-xs font-mono text-white/40 tracking-widest uppercase mt-1">
              Audio Reactive Fluid Engine v1.1
            </p>
          </div>
          
          <div className="flex gap-4 pointer-events-auto">
             <label className="glass px-4 py-2 rounded-full flex items-center gap-3 cursor-pointer hover:bg-white/10 transition-colors">
                <input type="file" accept="image/*" onChange={handleImageUpload} className="hidden" />
                <span className="text-[10px] font-mono uppercase tracking-widest text-white/60">Upload Texture</span>
             </label>
             <div className="glass px-4 py-2 rounded-full flex items-center gap-3">
                <div className="w-2 h-2 rounded-full bg-[#00ff88] animate-pulse" />
                <span className="text-[10px] font-mono uppercase tracking-widest text-white/60">Live Signal</span>
             </div>
          </div>
        </motion.div>

        <div className="flex justify-center items-end gap-12">
          <motion.div 
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            className="pointer-events-auto"
          >
            {!isAudioActive ? (
              <button 
                onClick={startAudio}
                className="group relative flex items-center justify-center w-24 h-24 rounded-full bg-white text-black transition-all hover:scale-110 active:scale-95"
              >
                <Play fill="currentColor" size={32} className="ml-1" />
                <div className="absolute -inset-4 border border-white/20 rounded-full animate-[ping_3s_infinite]" />
              </button>
            ) : (
              <div className="glass p-6 rounded-3xl flex flex-col gap-6 w-64">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold uppercase tracking-widest text-white/40">Audio Analysis</span>
                  <Volume2 size={14} className="text-[#00ff88]" />
                </div>
                
                <div className="space-y-4">
                  <AudioBar label="Low" value={audioData.low} color="#00ff88" />
                  <AudioBar label="Mid" value={audioData.mid} color="#00ccff" />
                  <AudioBar label="High" value={audioData.high} color="#ff00ff" />
                </div>

                <div className="pt-4 border-t border-white/10 flex justify-between items-center">
                   <div className="flex items-center gap-2">
                      <Mic size={12} className="text-[#00ff88]" />
                      <span className="text-[9px] font-mono text-white/60">MIC ACTIVE</span>
                   </div>
                   <button className="text-white/20 hover:text-white transition-colors">
                      <Settings2 size={14} />
                   </button>
                </div>
              </div>
            )}
          </motion.div>
        </div>
      </div>

      {/* Background Grid */}
      <div className="absolute inset-0 pointer-events-none opacity-10" 
           style={{ backgroundImage: 'radial-gradient(circle, white 1px, transparent 1px)', backgroundSize: '40px 40px' }} />
    </div>
  );
};

const AudioBar = ({ label, value, color }: { label: string, value: number, color: string }) => (
  <div className="space-y-1">
    <div className="flex justify-between text-[8px] font-bold uppercase tracking-tighter text-white/40">
      <span>{label}</span>
      <span>{Math.round(value * 100)}%</span>
    </div>
    <div className="h-1.5 w-full bg-white/5 rounded-full overflow-hidden">
      <motion.div 
        className="h-full rounded-full"
        style={{ backgroundColor: color }}
        animate={{ width: `${Math.min(100, value * 100)}%` }}
        transition={{ type: 'spring', bounce: 0, duration: 0.1 }}
      />
    </div>
  </div>
);

export default App;
