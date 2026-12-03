import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { audioEngine } from '../audio/AudioEngine';
import type { VisualizerEffectId, VisualizerParams } from '../types/music';

interface VisualizerCanvasProps {
  effect: VisualizerEffectId;
  params: VisualizerParams;
  isDark: boolean;
  className?: string;
  interactive?: boolean;
  active?: boolean;
}

// Pre-allocated scratch math helpers (zero GC inside animation loop)
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _mat4 = new THREE.Matrix4();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _colorA = new THREE.Color();
const _colorB = new THREE.Color();
const _colorMix = new THREE.Color();
const _colorWhite = new THREE.Color(0xffffff);
const _zAxis = new THREE.Vector3(0, 0, 1);

function createSoftParticleTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.35, 'rgba(255,255,255,0.65)');
    grad.addColorStop(0.7, 'rgba(255,255,255,0.18)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function VisualizerCanvas({
  effect,
  params,
  isDark,
  className = '',
  interactive = true,
  active = true,
}: VisualizerCanvasProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const effectRef = useRef<VisualizerEffectId>(effect);
  const paramsRef = useRef<VisualizerParams>(params);
  const isDarkRef = useRef<boolean>(isDark);
  const activeRef = useRef<boolean>(active);
  const resumeLoopRef = useRef<(() => void) | null>(null);
  const [contextLost, setContextLost] = useState(false);

  effectRef.current = effect;
  paramsRef.current = params;
  isDarkRef.current = isDark;
  activeRef.current = active;

  useEffect(() => {
    if (active && resumeLoopRef.current) {
      resumeLoopRef.current();
    }
  }, [active]);

  useEffect(() => {
    audioEngine.setAnalyserSmoothing(params.smoothing);
  }, [params.smoothing]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    // Software WebGL detection via renderer string
    const isSoftwareGl = (() => {
      try {
        const probe = document.createElement('canvas').getContext('webgl2');
        if (!probe) return true;
        const ext = probe.getExtension('WEBGL_debug_renderer_info');
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : probe.RENDERER;
        const gpu = String(probe.getParameter(param));
        probe.getExtension('WEBGL_lose_context')?.loseContext();
        return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      } catch {
        return true;
      }
    })();

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
      alpha: false,
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    container.appendChild(renderer.domElement);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
    };
    const onContextRestored = () => {
      setContextLost(false);
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    const scene = new THREE.Scene();
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTex = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmremGenerator.dispose();

    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 1);

    const perspCamera = new THREE.PerspectiveCamera(48, width / height, 0.1, 120);
    perspCamera.position.set(0, 1.4, 5.2);

    const aspect = width / height;
    const orthoSize = 4.2;
    const orthoCamera = new THREE.OrthographicCamera(
      (-orthoSize * aspect) / 2,
      (orthoSize * aspect) / 2,
      orthoSize / 2,
      -orthoSize / 2,
      0.1,
      50,
    );
    orthoCamera.position.set(0, 0, 10);

    const controls = new OrbitControls(perspCamera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.enablePan = false;
    controls.minDistance = 2.4;
    controls.maxDistance = 12;
    controls.enabled = interactive;

    // 3-Point Studio Lighting Rig
    const hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 0.85);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff1e0, 2.2);
    keyLight.position.set(4, 6, 4);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x60a5fa, 1.4);
    rimLight.position.set(-4, 2, -5);
    scene.add(rimLight);

    const accentPoint = new THREE.PointLight(0xe05a2b, 2.5, 16);
    accentPoint.position.set(0, -2.5, 3);
    scene.add(accentPoint);

    const softTex = createSoftParticleTexture();

    // =========================================================================
    // 1. 3D FERROFLUID (Unified Rest Rosensweig Cluster -> Played Liquid Spire)
    // =========================================================================
    const slimeGroup = new THREE.Group();
    const SPIKE_COUNT = 42;
    const WAVE_TAPS = 24;
    const spikeDirs: THREE.Vector3[] = [];
    const spikeAudio: number[] = new Array<number>(SPIKE_COUNT).fill(0);
    const waveSamples: number[] = new Array<number>(WAVE_TAPS).fill(0);
    const goldenAngle = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < SPIKE_COUNT; i++) {
      const y = 1 - (i / (SPIKE_COUNT - 1)) * 2;
      const r = Math.sqrt(Math.max(0, 1 - y * y));
      const theta = goldenAngle * i;
      spikeDirs.push(new THREE.Vector3(Math.cos(theta) * r, y, Math.sin(theta) * r).normalize());
    }

    const ferroUniforms = {
      uTime: { value: 0 },
      uPlayMorph: { value: 0 },
      uBass: { value: 0 },
      uMid: { value: 0 },
      uTreble: { value: 0 },
      uRms: { value: 0 },
      uTransient: { value: 0 },
      uComplexity: { value: 0.7 },
      uSpikeDirs: { value: spikeDirs },
      uSpikeAudio: { value: spikeAudio },
      uWave: { value: waveSamples },
    };

    const ferroGeo = new THREE.IcosahedronGeometry(1.0, 5);
    const ferroMat = new THREE.MeshPhysicalMaterial({
      color: 0x050608,
      metalness: 0.36,
      roughness: 0.04,
      clearcoat: 1.0,
      clearcoatRoughness: 0.025,
      envMapIntensity: 2.3,
    });
    ferroMat.customProgramCacheKey = () => 'ferrofluid-unified-v3-wave';
    ferroMat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = ferroUniforms.uTime;
      shader.uniforms.uPlayMorph = ferroUniforms.uPlayMorph;
      shader.uniforms.uBass = ferroUniforms.uBass;
      shader.uniforms.uMid = ferroUniforms.uMid;
      shader.uniforms.uTreble = ferroUniforms.uTreble;
      shader.uniforms.uRms = ferroUniforms.uRms;
      shader.uniforms.uTransient = ferroUniforms.uTransient;
      shader.uniforms.uComplexity = ferroUniforms.uComplexity;
      shader.uniforms.uSpikeDirs = ferroUniforms.uSpikeDirs;
      shader.uniforms.uSpikeAudio = ferroUniforms.uSpikeAudio;
      shader.uniforms.uWave = ferroUniforms.uWave;

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform float uTime;
          uniform float uPlayMorph;
          uniform float uBass;
          uniform float uMid;
          uniform float uTreble;
          uniform float uRms;
          uniform float uTransient;
          uniform float uComplexity;
          uniform vec3 uSpikeDirs[42];
          uniform float uSpikeAudio[42];
          uniform float uWave[24];

          float sampleFerroWave(float u) {
            float pos = clamp(u, 0.0, 1.0) * 23.0;
            float sumW = 0.0;
            float sumV = 0.0;
            for (int j = 0; j < 24; j++) {
              float d = abs(pos - float(j));
              float w = max(0.0, 1.0 - d);
              w = w * w * (3.0 - 2.0 * w);
              sumW += w;
              sumV += w * uWave[j];
            }
            return sumV / max(sumW, 1e-5);
          }

          vec3 evalFerroFluid(vec3 dir) {
            float waveX = sampleFerroWave(0.5 + 0.48 * (dir.x * cos(uTime * 0.45) + dir.z * sin(uTime * 0.45)));
            float waveY = sampleFerroWave(0.5 + 0.48 * (dir.y * 0.85 + dir.z * 0.15));
            float waveZ = sampleFerroWave(0.5 + 0.48 * (-dir.x * sin(uTime * 0.32) + dir.z * cos(uTime * 0.32)));

            // Organic waveform-driven curl warp so spikes sway, cluster, and surge freely when playing
            vec3 waveWarp = vec3(
              waveY * 0.22 + sin(dir.y * 3.4 + uTime * 2.1) * (0.04 + uMid * 0.14),
              waveX * 0.20 + cos(dir.x * 3.1 - uTime * 1.7) * (0.04 + uBass * 0.15),
              waveZ * 0.22 + sin(dir.z * 3.4 + uTime * 1.9) * (0.04 + uTreble * 0.14)
            );
            vec3 evalDir = normalize(dir + waveWarp * uPlayMorph * (0.55 + uComplexity * 0.45));

            float k = mix(60.0, 44.0, uPlayMorph * 0.45);
            float sumExp = 0.0;
            float weightedAudio = 0.0;
            for (int i = 0; i < 42; i++) {
              float align = dot(evalDir, uSpikeDirs[i]);
              float sAudio = uSpikeAudio[i];
              float micro = 0.0011 * sin(uTime * 1.1 + float(i) * 1.73) + sAudio * 0.015 * uPlayMorph;
              float w = exp(k * (align + micro - 1.0));
              sumExp += w;
              weightedAudio += w * sAudio;
            }
            float avgAudio = weightedAudio / max(sumExp, 1e-6);
            float dSmooth = 1.0 + log(max(sumExp, 1e-6)) / k;
            float t = clamp((dSmooth - 0.962) / 0.038, 0.0, 1.0);
            float spikeProfile = pow(t, 1.48);

            // Base Rosensweig hedgehog geometry (rest state preserved at uPlayMorph == 0)
            float restSpikeAmp = 0.44 + uComplexity * 0.14;
            float waveSpikeDrive = abs(waveX) * 0.38 + abs(waveY) * 0.34 + abs(waveZ) * 0.28;
            float activeSpikeScale = mix(
              1.0,
              0.58 + avgAudio * 1.38 + uTransient * 0.85 + waveSpikeDrive,
              uPlayMorph
            );
            float coreBreath = 1.0 + uPlayMorph * (uBass * 0.16 + uRms * 0.12 + waveY * 0.14);
            float r = 0.78 * coreBreath + spikeProfile * restSpikeAmp * activeSpikeScale;
            vec3 p = dir * r;
            p.y *= mix(0.94, 0.98 + uBass * 0.14, uPlayMorph);

            // Free multi-directional waveform response derived smoothly from the rest state
            if (uPlayMorph > 0.001) {
              // 1. Traveling spherical waveform displacement across all directions
              float waveField = (waveX * 0.42 + waveY * 0.36 + waveZ * 0.22);
              float capillary = sin(dot(dir, vec3(6.5, 8.2, 5.4)) + uTime * 4.4) * (0.012 + uTreble * 0.068);
              p += dir * uPlayMorph * (waveField * (0.28 + uRms * 0.42) + capillary);

              // 2. Soft breathing liquid base (gentle floor cushion without pinning the body rigidly)
              float poolMask = smoothstep(0.05, -0.82, dir.y);
              float poolSpread = 1.0 + uPlayMorph * poolMask * (0.34 + uBass * 0.32 + abs(waveX) * 0.24);
              p.xz *= poolSpread;

              float sFloor = mix(-1.58, -1.16 - uBass * 0.12 + waveY * 0.10, uPlayMorph);
              float diff = p.y - sFloor;
              float cushionedY = sFloor + 0.5 * (diff + sqrt(diff * diff + 0.095));
              p.y = mix(p.y, cushionedY, smoothstep(0.08, 0.92, uPlayMorph) * 0.78);

              // 3. Free radial tendril eruptions along flanks & upper lobes driven by frequency + waveform
              float lobeMask = smoothstep(-0.45, 0.85, dir.y);
              float radialBurst = uPlayMorph * lobeMask * pow(spikeProfile, 1.08) *
                (0.18 + avgAudio * 0.62 + abs(waveZ) * 0.32 + uTransient * 0.42);
              p += evalDir * radialBurst;

              // 4. Organic dancing crown & liquid sway following audio energy
              float spireMask = smoothstep(0.22, 0.96, dir.y);
              float spireLift = uPlayMorph * (0.38 + uBass * 0.58 + uTransient * 0.44 + max(0.0, waveY) * 0.38) * pow(spireMask, 1.35);
              p.y += spireLift;

              float swayPhase = uTime * 1.45;
              vec2 swayVec = vec2(
                sin(swayPhase + waveX * 2.2) * (0.22 + uMid * 0.32 + abs(waveX) * 0.24),
                cos(swayPhase * 0.82 + waveZ * 2.2) * (0.20 + uTreble * 0.28 + abs(waveZ) * 0.24)
              );
              p.xz += swayVec * uPlayMorph * pow(0.35 + 0.65 * abs(dir.y), 1.3);
            }

            return p;
          }`,
        )
        .replace(
          '#include <beginnormal_vertex>',
          `vec3 fDir = normalize(position);
          vec3 fP0 = evalFerroFluid(fDir);
          vec3 fUp = abs(fDir.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
          vec3 fTan = normalize(cross(fUp, fDir));
          vec3 fBitan = cross(fDir, fTan);
          float fEps = 0.01;
          vec3 fPT = evalFerroFluid(normalize(fDir + fTan * fEps));
          vec3 fPB = evalFerroFluid(normalize(fDir + fBitan * fEps));
          vec3 objectNormal = normalize(cross(fPT - fP0, fPB - fP0));
          #ifdef USE_TANGENT
            vec3 objectTangent = vec3(tangent.xyz);
          #endif`,
        )
        .replace(
          '#include <begin_vertex>',
          `vec3 transformed = fP0;
          #ifdef USE_ALPHAHASH
            vPosition = vec3(position);
          #endif`,
        );
    };

    const ferroMesh = new THREE.Mesh(ferroGeo, ferroMat);
    ferroMesh.position.set(0, -0.18, 0);
    ferroMesh.castShadow = false;
    ferroMesh.receiveShadow = false;
    slimeGroup.add(ferroMesh);

    // Subtle studio contact shadow directly under the ferrofluid pool
    const shadowPlaneGeo = new THREE.PlaneGeometry(4.4, 4.4);
    const shadowPlaneMat = new THREE.MeshBasicMaterial({
      map: softTex,
      color: 0x000000,
      transparent: true,
      opacity: 0.38,
      depthWrite: false,
    });
    const shadowPlane = new THREE.Mesh(shadowPlaneGeo, shadowPlaneMat);
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.y = -1.48;
    slimeGroup.add(shadowPlane);
    scene.add(slimeGroup);

    // =========================================================================
    // 2. 2D OSCILLOSCOPE (Orthographic Phosphor CRT + Optional XY Lissajous)
    // =========================================================================
    const scopeGroup = new THREE.Group();
    // Graticule grid
    const gridPts: number[] = [];
    const gx = 3.2;
    const gy = 1.8;
    for (let i = -8; i <= 8; i++) {
      const x = (i / 8) * gx;
      gridPts.push(x, -gy, -0.1, x, gy, -0.1);
    }
    for (let j = -4; j <= 4; j++) {
      const y = (j / 4) * gy;
      gridPts.push(-gx, y, -0.1, gx, y, -0.1);
    }
    const gridGeo = new THREE.BufferGeometry();
    gridGeo.setAttribute('position', new THREE.Float32BufferAttribute(gridPts, 3));
    const gridMat = new THREE.LineBasicMaterial({
      color: 0x475569,
      transparent: true,
      opacity: 0.28,
    });
    const gridLines = new THREE.LineSegments(gridGeo, gridMat);
    scopeGroup.add(gridLines);

    const scopePtsCount = 512;
    const scopePosMain = new Float32Array(scopePtsCount * 3);
    const scopePosGlow = new Float32Array(scopePtsCount * 3);
    const scopeGeoMain = new THREE.BufferGeometry();
    scopeGeoMain.setAttribute('position', new THREE.BufferAttribute(scopePosMain, 3));
    const scopeMatMain = new THREE.LineBasicMaterial({ color: 0x22c55e, transparent: true, opacity: 0.96 });
    const scopeLineMain = new THREE.Line(scopeGeoMain, scopeMatMain);

    const scopeGeoGlow = new THREE.BufferGeometry();
    scopeGeoGlow.setAttribute('position', new THREE.BufferAttribute(scopePosGlow, 3));
    const scopeMatGlow = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.35,
      blending: THREE.AdditiveBlending,
    });
    const scopeLineGlow = new THREE.Line(scopeGeoGlow, scopeMatGlow);
    scopeLineGlow.position.z = -0.02;

    // Secondary harmonic ghost trace
    const scopePosTrail = new Float32Array(scopePtsCount * 3);
    const scopeGeoTrail = new THREE.BufferGeometry();
    scopeGeoTrail.setAttribute('position', new THREE.BufferAttribute(scopePosTrail, 3));
    const scopeMatTrail = new THREE.LineBasicMaterial({
      color: 0x22c55e,
      transparent: true,
      opacity: 0.22,
    });
    const scopeLineTrail = new THREE.Line(scopeGeoTrail, scopeMatTrail);

    scopeGroup.add(scopeLineMain, scopeLineGlow, scopeLineTrail);
    scene.add(scopeGroup);

    // =========================================================================
    // 3. 3D INK-IN-WATER (Billowing Domain-Warped Marbled Plumes & Wispy Tendrils)
    // =========================================================================
    const inkGroup = new THREE.Group();

    const inkNoiseGlsl = /* glsl */ `
      float hash31(vec3 p) {
        p = fract(p * 0.1031);
        p += dot(p, p.yzx + 33.33);
        return fract((p.x + p.y) * p.z);
      }

      float vnoise(vec3 x) {
        vec3 i = floor(x);
        vec3 f = fract(x);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(
            mix(hash31(i + vec3(0.0, 0.0, 0.0)), hash31(i + vec3(1.0, 0.0, 0.0)), f.x),
            mix(hash31(i + vec3(0.0, 1.0, 0.0)), hash31(i + vec3(1.0, 1.0, 0.0)), f.x),
            f.y
          ),
          mix(
            mix(hash31(i + vec3(0.0, 0.0, 1.0)), hash31(i + vec3(1.0, 0.0, 1.0)), f.x),
            mix(hash31(i + vec3(0.0, 1.0, 1.0)), hash31(i + vec3(1.0, 1.0, 1.0)), f.x),
            f.y
          ),
          f.z
        );
      }

      float fbm3(vec3 p) {
        float v = 0.0;
        float a = 0.5;
        vec3 shift = vec3(17.3, 29.1, 41.7);
        for (int i = 0; i < 4; i++) {
          v += a * vnoise(p);
          p = p * 2.04 + shift;
          a *= 0.5;
        }
        return v;
      }
    `;

    const inkLobeVert = /* glsl */ `
      uniform float uTime;
      uniform float uBass;
      uniform float uMid;
      uniform float uComplexity;
      uniform vec3 uLobeSeed;

      varying vec3 vNormalW;
      varying vec3 vWorldPos;
      varying vec3 vFlowPos;
      varying float vFold;

      ${inkNoiseGlsl}

      vec3 warpLobe(vec3 p) {
        vec3 sampleP = p * (1.25 + uComplexity * 0.55) + uLobeSeed + vec3(0.0, -uTime * 0.28, 0.0);
        float n1 = fbm3(sampleP);
        float n2 = fbm3(sampleP + vec3(3.1, 1.7, 5.4) + n1 * 1.45);
        float swirlAngle = n1 * 4.2 + uTime * 0.35;
        vec3 swirl = vec3(cos(swirlAngle), sin(n2 * 3.14), sin(swirlAngle)) * 0.22;
        float billow = (n2 - 0.42) * (0.62 + uBass * 0.55 + uMid * 0.25);
        return p * (1.0 + billow) + swirl * (0.55 + uBass * 0.45);
      }

      void main() {
        vec3 baseN = normalize(position);
        vec3 displaced = warpLobe(position);

        // Finite-difference tangent basis for crisp billowing fold normals
        vec3 upVec = abs(baseN.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
        vec3 t1 = normalize(cross(upVec, baseN));
        vec3 t2 = cross(baseN, t1);
        float eps = 0.04;
        vec3 d1 = warpLobe(position + t1 * eps) - displaced;
        vec3 d2 = warpLobe(position + t2 * eps) - displaced;
        vec3 perturbedN = normalize(cross(d1, d2));
        if (dot(perturbedN, baseN) < 0.0) perturbedN = -perturbedN;

        vNormalW = normalize(mat3(modelMatrix) * perturbedN);
        vec4 wp = modelMatrix * vec4(displaced, 1.0);
        vWorldPos = wp.xyz;
        vFlowPos = displaced + uLobeSeed;
        vFold = clamp((length(displaced) - length(position) * 0.72) * 1.65, 0.0, 1.0);

        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `;

    const inkLobeFrag = /* glsl */ `
      uniform float uTime;
      uniform float uComplexity;
      uniform float uGlow;
      uniform float uBass;
      uniform vec3 uColorA;
      uniform vec3 uColorB;
      uniform vec3 uLightDir;

      varying vec3 vNormalW;
      varying vec3 vWorldPos;
      varying vec3 vFlowPos;
      varying float vFold;

      ${inkNoiseGlsl}

      void main() {
        vec3 N = normalize(vNormalW);
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 L = normalize(uLightDir);

        // Domain-warped marbled pigment striations
        vec3 p = vFlowPos * (1.55 + uComplexity * 0.65) + vec3(0.0, -uTime * 0.22, 0.0);
        vec3 q = vec3(
          fbm3(p + vec3(0.0, 0.0, 0.0)),
          fbm3(p + vec3(5.2, 1.3, 2.8)),
          fbm3(p + vec3(1.9, 6.4, 3.7))
        );
        vec3 r = vec3(
          fbm3(p + 2.4 * q + vec3(1.7, 9.2, 0.4)),
          fbm3(p + 2.4 * q + vec3(8.3, 2.8, 4.1)),
          fbm3(p + 2.4 * q + vec3(3.1, 4.7, 7.2))
        );

        float swirlVal = clamp(fbm3(p + 2.8 * r) * 1.35 - 0.15, 0.0, 1.0);
        float vein = smoothstep(0.44, 0.56, fract(swirlVal * 2.6 + q.x * 0.8));

        // Natural pigment mixing (includes rich intermediate teal/emerald blend)
        vec3 midBlend = mix(uColorA, uColorB, 0.5) * vec3(0.88, 1.08, 0.94);
        vec3 pigment = mix(uColorA, midBlend, smoothstep(0.15, 0.55, swirlVal));
        pigment = mix(pigment, uColorB, smoothstep(0.52, 0.88, swirlVal));
        pigment = mix(pigment, uColorB * 1.08, vein * 0.35);

        // Velvety wrapped subsurface scattering + crevice AO
        float ndl = dot(N, L);
        float wrapDiffuse = clamp(ndl * 0.5 + 0.58, 0.15, 1.0);
        float ao = mix(0.36, 1.05, vFold);
        float rim = pow(1.0 - max(dot(N, V), 0.0), 2.2);

        vec3 litColor = pigment * (0.48 + 0.62 * wrapDiffuse) * ao;
        litColor += pigment * rim * (0.28 + uGlow * 0.25 + uBass * 0.18);

        // Soft feathered ink edges
        float alpha = smoothstep(0.02, 0.45, max(dot(N, V), 0.0) + 0.28);
        gl_FragColor = vec4(litColor, clamp(alpha * 0.96, 0.0, 1.0));
      }
    `;

    const inkLobeGeo = new THREE.IcosahedronGeometry(0.95, isSoftwareGl ? 4 : 5);
    const inkLobeSpecs = [
      { pos: [0.0, -0.35, 0.0], scale: [1.18, 1.15, 1.15], seed: [0.0, 0.0, 0.0] },
      { pos: [-0.72, -0.78, 0.28], scale: [0.92, 0.84, 0.88], seed: [4.2, 1.1, 2.3] },
      { pos: [0.76, -0.62, -0.18], scale: [0.95, 0.88, 0.92], seed: [8.7, 3.4, 5.1] },
      { pos: [-0.25, 0.55, 0.18], scale: [0.82, 0.95, 0.82], seed: [12.3, 6.8, 1.9] },
      { pos: [0.35, 0.95, -0.12], scale: [0.68, 0.88, 0.68], seed: [16.5, 2.7, 8.4] },
      { pos: [0.88, 0.28, 0.24], scale: [0.62, 0.72, 0.62], seed: [21.1, 9.3, 4.6] },
      { pos: [-0.62, 0.15, -0.35], scale: [0.74, 0.78, 0.74], seed: [25.8, 5.2, 7.1] },
    ];

    const inkLobes: Array<{
      mesh: THREE.Mesh;
      mat: THREE.ShaderMaterial;
      basePos: THREE.Vector3;
      baseScale: THREE.Vector3;
    }> = [];

    for (const spec of inkLobeSpecs) {
      const mat = new THREE.ShaderMaterial({
        vertexShader: inkLobeVert,
        fragmentShader: inkLobeFrag,
        transparent: true,
        depthWrite: true,
        uniforms: {
          uTime: { value: 0 },
          uBass: { value: 0 },
          uMid: { value: 0 },
          uComplexity: { value: 1 },
          uGlow: { value: 0.75 },
          uLobeSeed: { value: new THREE.Vector3(spec.seed[0], spec.seed[1], spec.seed[2]) },
          uColorA: { value: new THREE.Color(0x1e7bb8) },
          uColorB: { value: new THREE.Color(0xf3c14b) },
          uLightDir: { value: new THREE.Vector3(0.6, 0.85, 0.7) },
        },
      });
      const mesh = new THREE.Mesh(inkLobeGeo, mat);
      const basePos = new THREE.Vector3(spec.pos[0], spec.pos[1], spec.pos[2]);
      const baseScale = new THREE.Vector3(spec.scale[0], spec.scale[1], spec.scale[2]);
      mesh.position.copy(basePos);
      mesh.scale.copy(baseScale);
      inkGroup.add(mesh);
      inkLobes.push({ mesh, mat, basePos, baseScale });
    }

    // Diffusive misty ink puffs around the plume (NormalBlending pigment haze)
    const inkCount = 900;
    const inkPositions = new Float32Array(inkCount * 3);
    const inkColors = new Float32Array(inkCount * 3);
    const inkSeeds = new Float32Array(inkCount * 3);

    for (let i = 0; i < inkCount; i++) {
      const r = 0.7 + Math.pow(Math.random(), 0.7) * 1.45;
      const theta = Math.random() * Math.PI * 2;
      const y = (Math.random() - 0.45) * 3.1;
      inkPositions[i * 3] = Math.cos(theta) * r;
      inkPositions[i * 3 + 1] = y;
      inkPositions[i * 3 + 2] = Math.sin(theta) * r;
      inkSeeds[i * 3] = Math.random() * 10;
      inkSeeds[i * 3 + 1] = Math.random() * 10;
      inkSeeds[i * 3 + 2] = 0.4 + Math.random() * 0.8;
    }

    const inkGeo = new THREE.BufferGeometry();
    inkGeo.setAttribute('position', new THREE.BufferAttribute(inkPositions, 3));
    inkGeo.setAttribute('color', new THREE.BufferAttribute(inkColors, 3));
    const inkMat = new THREE.PointsMaterial({
      size: 0.28,
      map: softTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.26,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });
    const inkPoints = new THREE.Points(inkGeo, inkMat);
    inkGroup.add(inkPoints);

    // Feathery wispy ink tendrils peeling off the plume edges
    const tendrilCount = 18;
    const tendrilSegs = 40;
    const tendrils: Array<{ line: THREE.Line; positions: Float32Array; phase: number; radius: number; heightOffset: number }> = [];
    for (let tIdx = 0; tIdx < tendrilCount; tIdx++) {
      const arr = new Float32Array(tendrilSegs * 3);
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(arr, 3));
      const m = new THREE.LineBasicMaterial({
        color: 0x1e7bb8,
        transparent: true,
        opacity: 0.42,
      });
      const line = new THREE.Line(g, m);
      inkGroup.add(line);
      tendrils.push({
        line,
        positions: arr,
        phase: (tIdx / tendrilCount) * Math.PI * 2,
        radius: 0.75 + (tIdx % 5) * 0.22,
        heightOffset: ((tIdx % 6) - 2.5) * 0.45,
      });
    }
    scene.add(inkGroup);

    // =========================================================================
    // 4. 2D PULSING-NODE NEURAL NETWORK (Layered Synapses + Signal Pulses)
    // =========================================================================
    const neuralGroup = new THREE.Group();
    const nnLayerSizes = [7, 11, 14, 14, 11, 7];
    const NN_WAVE_TAPS = 32;
    const nnWaveTaps = new Float32Array(NN_WAVE_TAPS);
    const sampleNnWave = (u: number): number => {
      const clamped = Math.max(0, Math.min(1, u)) * (NN_WAVE_TAPS - 1);
      const i0 = Math.floor(clamped);
      const i1 = Math.min(NN_WAVE_TAPS - 1, i0 + 1);
      const f = clamped - i0;
      const smoothF = f * f * (3 - 2 * f);
      return nnWaveTaps[i0] * (1 - smoothF) + nnWaveTaps[i1] * smoothF;
    };

    const nnNodes: Array<{
      baseX: number;
      baseY: number;
      x: number;
      y: number;
      kickX: number;
      kickY: number;
      layer: number;
      binIdx: number;
      phase: number;
      activation: number;
      signalHit: number;
      baseScale: number;
      links: Array<{ edgeIdx: number; dir: 1 | -1 }>;
    }> = [];

    const layerRanges: Array<{ start: number; count: number }> = [];
    const pseudoRand = (seed: number) => {
      const s = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
      return s - Math.floor(s);
    };

    for (let l = 0; l < nnLayerSizes.length; l++) {
      const count = nnLayerSizes[l];
      const start = nnNodes.length;
      layerRanges.push({ start, count });
      const u = l / (nnLayerSizes.length - 1);
      const baseLayerX = (u - 0.5) * 5.2;
      const layerArch = Math.sin(u * Math.PI) * 0.28;

      for (let j = 0; j < count; j++) {
        const v = count > 1 ? j / (count - 1) - 0.5 : 0;
        const spreadY = (2.25 + layerArch * 1.35) * v;
        const idxSeed = start + j + 1;
        const jx = (pseudoRand(idxSeed * 3.1) - 0.5) * 0.54;
        const jy = (pseudoRand(idxSeed * 7.7) - 0.5) * 0.36;
        const bx = baseLayerX + jx;
        const by = spreadY + jy;
        const binIdx = Math.min(250, 2 + Math.floor((l * 24 + (j / Math.max(1, count)) * 42) % 180));

        nnNodes.push({
          baseX: bx,
          baseY: by,
          x: bx,
          y: by,
          kickX: 0,
          kickY: 0,
          layer: l,
          binIdx,
          phase: pseudoRand(idxSeed * 11.3) * Math.PI * 2,
          activation: 0.12,
          signalHit: 0,
          baseScale: 0.78 + pseudoRand(idxSeed * 5.3) * 0.42,
          links: [],
        });
      }
    }

    const nnNodeCount = nnNodes.length;
    const nnEdges: Array<{ from: number; to: number; phase: number; weight: number; bow: number }> = [];
    const addNnEdge = (from: number, to: number, phase: number, weight: number) => {
      const idx = nnEdges.length;
      nnEdges.push({ from, to, phase, weight, bow: 0 });
      nnNodes[from].links.push({ edgeIdx: idx, dir: 1 });
      nnNodes[to].links.push({ edgeIdx: idx, dir: -1 });
    };

    // 1. Primary backbone forward edges across all layers first (always active)
    for (let l = 0; l < layerRanges.length - 1; l++) {
      const curr = layerRanges[l];
      const next = layerRanges[l + 1];
      for (let i = 0; i < curr.count; i++) {
        const aIdx = curr.start + i;
        const normY = curr.count > 1 ? i / (curr.count - 1) : 0.5;
        const centerTarget = Math.round(normY * (next.count - 1));
        const bIdx = next.start + centerTarget;
        addNnEdge(aIdx, bIdx, pseudoRand(aIdx * 19 + bIdx * 31) * Math.PI * 2, 1.0);
      }
    }

    // 2. Diagonal fan-out synapses across layers
    for (let l = 0; l < layerRanges.length - 1; l++) {
      const curr = layerRanges[l];
      const next = layerRanges[l + 1];
      for (let i = 0; i < curr.count; i++) {
        const aIdx = curr.start + i;
        const normY = curr.count > 1 ? i / (curr.count - 1) : 0.5;
        const centerTarget = Math.round(normY * (next.count - 1));
        for (const offset of [-1, 1]) {
          const j = centerTarget + offset;
          if (j >= 0 && j < next.count) {
            const bIdx = next.start + j;
            addNnEdge(aIdx, bIdx, pseudoRand(aIdx * 23 + bIdx * 37) * Math.PI * 2, 0.74);
          }
        }
      }
    }

    // 3. Skip-layer & intra-layer hub connections (added last so complexity scales them cleanly)
    for (let l = 0; l < layerRanges.length - 2; l++) {
      const curr = layerRanges[l];
      const skipLayer = layerRanges[l + 2];
      for (let i = 1; i < curr.count; i += 3) {
        const aIdx = curr.start + i;
        const normY = curr.count > 1 ? i / (curr.count - 1) : 0.5;
        const skipJ = Math.min(skipLayer.count - 1, Math.round(normY * (skipLayer.count - 1)));
        addNnEdge(aIdx, skipLayer.start + skipJ, pseudoRand(aIdx * 43 + skipJ * 17) * Math.PI * 2, 0.58);
      }
    }
    for (let l = 1; l < layerRanges.length - 1; l++) {
      const curr = layerRanges[l];
      for (let i = 0; i < curr.count - 1; i += 2) {
        addNnEdge(curr.start + i, curr.start + i + 1, pseudoRand((curr.start + i) * 29) * Math.PI * 2, 0.54);
      }
    }

    const NN_EDGE_SEGS = 6;
    const nnEdgeCount = nnEdges.length;
    const edgeSignalBoost = new Float32Array(nnEdgeCount);
    const nnEdgePos = new Float32Array(nnEdgeCount * NN_EDGE_SEGS * 2 * 3);
    const nnEdgeCol = new Float32Array(nnEdgeCount * NN_EDGE_SEGS * 2 * 3);
    const nnEdgeGeo = new THREE.BufferGeometry();
    nnEdgeGeo.setAttribute('position', new THREE.BufferAttribute(nnEdgePos, 3));
    nnEdgeGeo.setAttribute('color', new THREE.BufferAttribute(nnEdgeCol, 3));
    const nnEdgeMat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const nnEdgeLines = new THREE.LineSegments(nnEdgeGeo, nnEdgeMat);
    neuralGroup.add(nnEdgeLines);

    // Traveling modulated electric signal pulses propagating across curved connected axons
    const nnPulseCount = Math.min(128, nnEdgeCount);
    const inputLayerEdgesCount = nnLayerSizes[0];
    const nnPulses: Array<{ edgeIdx: number; dir: 1 | -1; t: number; speed: number; seed: number }> = [];
    for (let i = 0; i < nnPulseCount; i++) {
      nnPulses.push({
        edgeIdx: i % nnEdgeCount,
        dir: i % 5 === 0 ? -1 : 1,
        t: pseudoRand(i * 13.7),
        speed: 0.55 + pseudoRand(i * 23.1) * 0.85,
        seed: i,
      });
    }
    const nnPulsePos = new Float32Array(nnPulseCount * 3);
    const nnPulseCol = new Float32Array(nnPulseCount * 3);
    const nnPulseGeo = new THREE.BufferGeometry();
    nnPulseGeo.setAttribute('position', new THREE.BufferAttribute(nnPulsePos, 3));
    nnPulseGeo.setAttribute('color', new THREE.BufferAttribute(nnPulseCol, 3));
    const nnPulseMat = new THREE.PointsMaterial({
      size: 0.17,
      map: softTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.96,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const nnPulsePoints = new THREE.Points(nnPulseGeo, nnPulseMat);
    neuralGroup.add(nnPulsePoints);

    // Soft glowing node halos
    const nnHaloPos = new Float32Array(nnNodeCount * 3);
    const nnHaloCol = new Float32Array(nnNodeCount * 3);
    const nnHaloGeo = new THREE.BufferGeometry();
    nnHaloGeo.setAttribute('position', new THREE.BufferAttribute(nnHaloPos, 3));
    nnHaloGeo.setAttribute('color', new THREE.BufferAttribute(nnHaloCol, 3));
    const nnHaloMat = new THREE.PointsMaterial({
      size: 0.44,
      map: softTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const nnHaloPoints = new THREE.Points(nnHaloGeo, nnHaloMat);
    neuralGroup.add(nnHaloPoints);

    // Crisp pulsing node cores & hit-triggered shockwave rings (InstancedMesh)
    const nnCoreGeo = new THREE.CircleGeometry(0.056, 24);
    const nnCoreMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const nnCoreInstanced = new THREE.InstancedMesh(nnCoreGeo, nnCoreMat, nnNodeCount);
    nnCoreInstanced.frustumCulled = false;

    const nnRingGeo = new THREE.RingGeometry(0.082, 0.104, 28);
    const nnRingAlpha = new Float32Array(nnNodeCount);
    const nnRingAlphaAttr = new THREE.InstancedBufferAttribute(nnRingAlpha, 1);
    nnRingGeo.setAttribute('aRingAlpha', nnRingAlphaAttr);

    const nnRingMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
    });
    nnRingMat.customProgramCacheKey = () => 'nn-ring-hit-alpha-v1';
    nnRingMat.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          attribute float aRingAlpha;
          varying float vRingAlpha;`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vRingAlpha = aRingAlpha;`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          varying float vRingAlpha;`,
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          diffuseColor.a *= vRingAlpha;`,
        );
    };
    const nnRingInstanced = new THREE.InstancedMesh(nnRingGeo, nnRingMat, nnNodeCount);
    nnRingInstanced.frustumCulled = false;

    for (let i = 0; i < nnNodeCount; i++) {
      _mat4.makeTranslation(nnNodes[i].x, nnNodes[i].y, 0.03);
      nnCoreInstanced.setMatrixAt(i, _mat4);
      _scale.set(0, 0, 0);
      _quat.identity();
      _v1.set(nnNodes[i].x, nnNodes[i].y, 0.02);
      _mat4.compose(_v1, _quat, _scale);
      nnRingInstanced.setMatrixAt(i, _mat4);
      nnCoreInstanced.setColorAt(i, _colorA);
      nnRingInstanced.setColorAt(i, _colorB);
    }
    nnCoreInstanced.instanceMatrix.needsUpdate = true;
    nnRingInstanced.instanceMatrix.needsUpdate = true;
    if (nnCoreInstanced.instanceColor) nnCoreInstanced.instanceColor.needsUpdate = true;
    if (nnRingInstanced.instanceColor) nnRingInstanced.instanceColor.needsUpdate = true;

    neuralGroup.add(nnCoreInstanced, nnRingInstanced);
    scene.add(neuralGroup);

    // =========================================================================
    // 5. 3D RAINBOW WAVEFORMS (Undulating Quad-Wireframe Wave Terrain + Crest)
    // =========================================================================
    const rainbowGroup = new THREE.Group();
    const rwCols = 72;
    const rwRows = 44;
    const rwVertCount = rwCols * rwRows;
    const rwPositions = new Float32Array(rwVertCount * 3);
    const rwColors = new Float32Array(rwVertCount * 3);

    // Pure quad wireframe indices (horizontal X + longitudinal Z, zero diagonals)
    const rwWireIndices: number[] = [];
    for (let r = 0; r < rwRows; r++) {
      for (let c = 0; c < rwCols; c++) {
        const idx = r * rwCols + c;
        if (c < rwCols - 1) {
          rwWireIndices.push(idx, idx + 1);
        }
        if (r < rwRows - 1) {
          rwWireIndices.push(idx, idx + rwCols);
        }
      }
    }

    const rwPosAttr = new THREE.BufferAttribute(rwPositions, 3);
    const rwColAttr = new THREE.BufferAttribute(rwColors, 3);

    const rainbowWireGeo = new THREE.BufferGeometry();
    rainbowWireGeo.setAttribute('position', rwPosAttr);
    rainbowWireGeo.setAttribute('color', rwColAttr);
    rainbowWireGeo.setIndex(rwWireIndices);

    const rainbowWireMat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
    });
    const rainbowWireMesh = new THREE.LineSegments(rainbowWireGeo, rainbowWireMat);
    rainbowGroup.add(rainbowWireMesh);

    // Secondary intersecting luminous wave layer for layered depth & ridge glow
    const rw2Cols = 64;
    const rw2Rows = 20;
    const rw2Positions = new Float32Array(rw2Cols * rw2Rows * 3);
    const rw2Colors = new Float32Array(rw2Cols * rw2Rows * 3);
    const rw2WireIndices: number[] = [];
    for (let r = 0; r < rw2Rows; r++) {
      for (let c = 0; c < rw2Cols; c++) {
        const idx = r * rw2Cols + c;
        if (c < rw2Cols - 1) rw2WireIndices.push(idx, idx + 1);
        if (r < rw2Rows - 1) rw2WireIndices.push(idx, idx + rw2Cols);
      }
    }

    const rainbowWire2Geo = new THREE.BufferGeometry();
    rainbowWire2Geo.setAttribute('position', new THREE.BufferAttribute(rw2Positions, 3));
    rainbowWire2Geo.setAttribute('color', new THREE.BufferAttribute(rw2Colors, 3));
    rainbowWire2Geo.setIndex(rw2WireIndices);

    const rainbowWire2Mat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const rainbowWire2Mesh = new THREE.LineSegments(rainbowWire2Geo, rainbowWire2Mat);
    rainbowGroup.add(rainbowWire2Mesh);

    // Highlighted glowing foreground crest ribbons
    const crestPts = new Float32Array(rw2Cols * 3);
    const crestCols = new Float32Array(rw2Cols * 3);
    const rainbowCrestGeo = new THREE.BufferGeometry();
    rainbowCrestGeo.setAttribute('position', new THREE.BufferAttribute(crestPts, 3));
    rainbowCrestGeo.setAttribute('color', new THREE.BufferAttribute(crestCols, 3));
    const rainbowCrestMat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const rainbowCrestLine = new THREE.Line(rainbowCrestGeo, rainbowCrestMat);
    rainbowGroup.add(rainbowCrestLine);

    // Smooth frequency band envelope buffer for rolling terrain propagation
    const rwBandValues = new Float32Array(rwCols);
    scene.add(rainbowGroup);

    // =========================================================================
    // 6. 2D CIRCULAR RGB SPECTRUM (Glowing Capsule Radial Rainbow Ring)
    // =========================================================================
    const circularGroup = new THREE.Group();
    const CIRC_BARS = 84;
    const CIRC_BAR_RADIUS = 0.022;
    const CIRC_QUAD_W = 0.22;
    const circBarValues = new Float32Array(CIRC_BARS);
    const circScratch = new Float32Array(CIRC_BARS);

    const circQuadGeo = new THREE.PlaneGeometry(1, 1);
    const circBarSpecs = new Float32Array(CIRC_BARS * 4);
    const circBarSpecAttr = new THREE.InstancedBufferAttribute(circBarSpecs, 4);
    circQuadGeo.setAttribute('aBarSpec', circBarSpecAttr);

    const circBarMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uBarRadius: { value: CIRC_BAR_RADIUS },
        uQuadW: { value: CIRC_QUAD_W },
        uGlow: { value: 1.0 },
        uIsDark: { value: 1.0 },
      },
      vertexShader: /* glsl */ `
        attribute vec4 aBarSpec; // x: halfLen, y: hue, z: energy, w: quadH
        uniform float uQuadW;
        varying vec2 vLocal;
        varying float vHalfLen;
        varying float vHue;
        varying float vEnergy;

        void main() {
          vHalfLen = aBarSpec.x;
          vHue = aBarSpec.y;
          vEnergy = aBarSpec.z;
          float quadH = aBarSpec.w;
          vLocal = vec2((uv.x - 0.5) * uQuadW, (uv.y - 0.5) * quadH);
          vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mvPosition;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uBarRadius;
        uniform float uGlow;
        uniform float uIsDark;
        varying vec2 vLocal;
        varying float vHalfLen;
        varying float vHue;
        varying float vEnergy;

        void main() {
          float dy = max(0.0, abs(vLocal.y) - vHalfLen);
          float d = length(vec2(vLocal.x, dy)) - uBarRadius;

          // Saturated RGB rainbow hue color
          vec3 k = clamp(abs(mod(vHue * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
          vec3 pureRgb = mix(vec3(0.5), k, 0.98);

          // Crisp capsule fill + bright white-hot core + neon RGB border
          float bodyMask = 1.0 - smoothstep(-0.0025, 0.0035, d);
          float coreMask = 1.0 - smoothstep(-0.011, -0.004, d);

          vec3 coreColor = uIsDark > 0.5
            ? mix(pureRgb * 1.15, vec3(1.0), clamp(0.76 + vEnergy * 0.16, 0.0, 0.96))
            : mix(pureRgb * 0.9, vec3(1.0), 0.45);
          vec3 rimColor = uIsDark > 0.5 ? pureRgb * 1.08 : pureRgb * 0.85;
          vec3 bodyColor = mix(rimColor, coreColor, coreMask);

          // Soft colored outer neon aura that fades cleanly before quad border
          float haloDist = max(0.0, d);
          float haloFalloff = exp(-haloDist * (28.0 - clamp(uGlow, 0.0, 1.5) * 9.0));
          float edgeFade = 1.0 - smoothstep(0.055, 0.088, haloDist);
          float haloAlpha = haloFalloff * edgeFade * (0.24 + uGlow * 0.34 + vEnergy * 0.24);

          vec3 haloColor = uIsDark > 0.5 ? pureRgb * 1.18 : pureRgb * 0.88;
          vec3 finalRgb = mix(haloColor, bodyColor, bodyMask);
          float finalAlpha = clamp(max(bodyMask, haloAlpha), 0.0, 1.0);
          if (finalAlpha < 0.004) discard;

          gl_FragColor = vec4(finalRgb, finalAlpha);
        }
      `,
    });

    const circInstanced = new THREE.InstancedMesh(circQuadGeo, circBarMat, CIRC_BARS);
    circInstanced.frustumCulled = false;
    circularGroup.add(circInstanced);
    scene.add(circularGroup);

    // Resize observer for container
    const handleResize = () => {
      if (!container) return;
      const w = Math.max(container.clientWidth, 1);
      const h = Math.max(container.clientHeight, 1);
      const asp = w / h;
      perspCamera.aspect = asp;
      perspCamera.updateProjectionMatrix();

      orthoCamera.left = (-orthoSize * asp) / 2;
      orthoCamera.right = (orthoSize * asp) / 2;
      orthoCamera.top = orthoSize / 2;
      orthoCamera.bottom = -orthoSize / 2;
      orthoCamera.updateProjectionMatrix();

      renderer.setSize(w, h);
    };

    const resizeObserver = new ResizeObserver(handleResize);
    resizeObserver.observe(container);
    handleResize();

    // Animation loop state
    const clock = new THREE.Clock();
    let elapsedTotal = 0;
    let frameId = 0;
    let loopRunning = false;
    let disposed = false;
    let smoothBass = 0;
    let smoothMid = 0;
    let smoothTreble = 0;
    let smoothRms = 0;
    let prevRawRms = 0;
    let smoothTransient = 0;
    let ferroActive = 0;

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed || !activeRef.current) {
          loopRunning = false;
          return;
        }
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    const tick = () => {
      if (disposed || !activeRef.current) {
        loopRunning = false;
        return;
      }
      loopRunning = true;

      const delta = Math.min(clock.getDelta(), 0.08);
      const p = paramsRef.current;
      const activeEffect = effectRef.current;
      const dark = isDarkRef.current;

      elapsedTotal += delta * p.speed;

      // Update background & fog cleanly for light / dark mode
      const bgHex = dark ? 0x090a0d : 0xf2f2ef;
      if (!scene.background || (scene.background as THREE.Color).getHex() !== bgHex) {
        scene.background = new THREE.Color(bgHex);
        scene.fog = new THREE.FogExp2(bgHex, 0.055);
      }

      const audio = audioEngine.getAnalysisData();
      const sens = p.sensitivity;
      const lerpAlpha = 1 - Math.exp(-12 * delta);
      smoothBass = THREE.MathUtils.lerp(smoothBass, audio.bass * sens, lerpAlpha);
      smoothMid = THREE.MathUtils.lerp(smoothMid, audio.mid * sens, lerpAlpha);
      smoothTreble = THREE.MathUtils.lerp(smoothTreble, audio.treble * sens, lerpAlpha);
      smoothRms = THREE.MathUtils.lerp(smoothRms, audio.rms * sens, lerpAlpha);

      const rawEnergy = audio.rms + audio.bass * 0.6 + audio.mid * 0.4 + audio.treble * 0.3;
      const isAudioActive = audioEngine.isPlaying() || rawEnergy > 0.008;
      const rmsDelta = Math.max(0, audio.rms - prevRawRms);
      prevRawRms = audio.rms;
      smoothTransient = Math.max(smoothTransient * Math.exp(-8.5 * delta), Math.min(1.6, rmsDelta * 6.5 * sens));

      _colorA.set(p.primaryColor);
      _colorB.set(p.secondaryColor);

      // Show only the active effect group
      slimeGroup.visible = activeEffect === 'iron-slime';
      scopeGroup.visible = activeEffect === 'oscilloscope';
      inkGroup.visible = activeEffect === 'ink-water';
      neuralGroup.visible = activeEffect === 'dendrogram';
      rainbowGroup.visible = activeEffect === 'rainbow-waveforms';
      circularGroup.visible = activeEffect === 'circular-rgb';

      const is2D =
        activeEffect === 'oscilloscope' ||
        activeEffect === 'dendrogram' ||
        activeEffect === 'circular-rgb';
      controls.enabled = interactive && !is2D;

      if (!is2D) {
        // Gentle zoom & auto-orbit
        const targetDist = (activeEffect === 'rainbow-waveforms' ? 5.1 : 5.4) / Math.max(0.5, p.zoom);
        if (p.autoOrbit) {
          const angle = elapsedTotal * (activeEffect === 'rainbow-waveforms' ? 0.14 : 0.24);
          const camY = activeEffect === 'rainbow-waveforms' ? 1.55 : 1.15;
          const desiredX =
            Math.sin(angle) * targetDist * (activeEffect === 'rainbow-waveforms' ? 0.36 : 0.9);
          const desiredZ = Math.cos(angle) * targetDist;
          perspCamera.position.x = THREE.MathUtils.damp(perspCamera.position.x, desiredX, 2.5, delta);
          perspCamera.position.y = THREE.MathUtils.damp(perspCamera.position.y, camY, 2.5, delta);
          perspCamera.position.z = THREE.MathUtils.damp(perspCamera.position.z, desiredZ, 2.5, delta);
        }
        controls.update();
      } else {
        orthoCamera.zoom = p.zoom;
        orthoCamera.updateProjectionMatrix();
      }

      // -----------------------------------------------------------------------
      // EFFECT 1: 3D FERROFLUID (Rest Rosensweig Cluster -> Free Waveform Liquid)
      // -----------------------------------------------------------------------
      if (activeEffect === 'iron-slime') {
        const ferroTarget = isAudioActive ? 1.0 : 0.0;
        ferroActive = THREE.MathUtils.damp(ferroActive, ferroTarget, isAudioActive ? 4.2 : 2.5, delta);

        const timeData = audio.time;
        const timeLen = timeData.length;
        const waveDamp = 1 - Math.exp(-22 * delta);
        for (let i = 0; i < WAVE_TAPS; i++) {
          const tIdx = Math.min(timeLen - 1, Math.floor((i / WAVE_TAPS) * timeLen));
          const rawWave = isAudioActive ? ((timeData[tIdx] - 128) / 128) * sens : 0;
          waveSamples[i] = THREE.MathUtils.lerp(waveSamples[i], Math.max(-1.6, Math.min(1.6, rawWave)), waveDamp);
        }

        const spikeDamp = 1 - Math.exp(-16 * delta);
        for (let i = 0; i < SPIKE_COUNT; i++) {
          const binIdx = Math.min(255, Math.floor((i / SPIKE_COUNT) * 165) + 1);
          const waveTap = waveSamples[i % WAVE_TAPS];
          const targetSpike = isAudioActive
            ? ((audio.freq[binIdx] / 255) * 0.78 + Math.abs(waveTap) * 0.55) * sens
            : 0;
          spikeAudio[i] = THREE.MathUtils.lerp(spikeAudio[i], targetSpike, spikeDamp);
        }

        ferroUniforms.uTime.value = elapsedTotal;
        ferroUniforms.uPlayMorph.value = ferroActive;
        ferroUniforms.uBass.value = smoothBass;
        ferroUniforms.uMid.value = smoothMid;
        ferroUniforms.uTreble.value = smoothTreble;
        ferroUniforms.uRms.value = smoothRms;
        ferroUniforms.uTransient.value = smoothTransient;
        ferroUniforms.uComplexity.value = p.complexity;

        ferroMesh.position.y = THREE.MathUtils.lerp(-0.18, -0.26, ferroActive) + ferroActive * (smoothBass * 0.12);
        ferroMesh.rotation.x = THREE.MathUtils.lerp(ferroMesh.rotation.x, ferroActive * Math.sin(elapsedTotal * 1.1) * (0.08 + smoothMid * 0.22), 1 - Math.exp(-6 * delta));
        ferroMesh.rotation.z = THREE.MathUtils.lerp(ferroMesh.rotation.z, ferroActive * Math.cos(elapsedTotal * 0.9) * (0.08 + smoothTreble * 0.22), 1 - Math.exp(-6 * delta));
        shadowPlane.scale.setScalar(1.0 + 0.22 * ferroActive + smoothBass * 0.14);

        // Crisp liquid reflections tinted subtly by user palette
        accentPoint.color.copy(_colorA);
        accentPoint.intensity = 1.4 + (0.6 + smoothBass * 2.8 + smoothTransient * 1.2) * p.glow;
        rimLight.color.copy(_colorB);
        rimLight.intensity = 1.9 + smoothTreble * 1.6;
        shadowPlaneMat.opacity = dark ? 0.48 : 0.3;
        slimeGroup.rotation.y = elapsedTotal * (0.06 + 0.12 * ferroActive);
      }

      // -----------------------------------------------------------------------
      // EFFECT 2: 2D OSCILLOSCOPE
      // -----------------------------------------------------------------------
      else if (activeEffect === 'oscilloscope') {
        const timeData = audio.time;
        const len = timeData.length;
        const ampScale = (1.1 + smoothBass * 0.45) * sens;
        const widthSpan = 5.8;

        gridMat.color.set(dark ? 0x64748b : 0x94a3b8);
        gridMat.opacity = dark ? 0.25 : 0.35;
        scopeMatMain.color.copy(_colorA);
        scopeMatGlow.color.copy(_colorB);
        scopeMatGlow.opacity = Math.min(0.85, 0.2 + p.glow * 0.35);
        scopeMatTrail.color.copy(_colorA);

        // Save previous frame into trail
        scopePosTrail.set(scopePosMain);

        if (p.xyMode) {
          // XY Lissajous Phase Plot
          const phaseShift = Math.floor(len * 0.25);
          for (let i = 0; i < scopePtsCount; i++) {
            const idxA = Math.floor((i / scopePtsCount) * (len - phaseShift));
            const xNorm = (timeData[idxA] - 128) / 128;
            const yNorm = (timeData[idxA + phaseShift] - 128) / 128;
            const idleAngle = (i / scopePtsCount) * Math.PI * 2;
            const x = xNorm * 2.2 * ampScale + Math.cos(idleAngle + elapsedTotal) * 0.08;
            const y = yNorm * 1.6 * ampScale + Math.sin(idleAngle * 2 + elapsedTotal) * 0.08;
            scopePosMain[i * 3] = x;
            scopePosMain[i * 3 + 1] = y;
            scopePosMain[i * 3 + 2] = 0;

            scopePosGlow[i * 3] = x * 1.015;
            scopePosGlow[i * 3 + 1] = y * 1.015;
            scopePosGlow[i * 3 + 2] = -0.02;
          }
        } else {
          // Classic triggered time-domain trace
          let triggerIdx = 0;
          for (let i = 1; i < len / 2; i++) {
            if (timeData[i - 1] < 128 && timeData[i] >= 128) {
              triggerIdx = i;
              break;
            }
          }
          const span = Math.floor(len * 0.5);
          for (let i = 0; i < scopePtsCount; i++) {
            const tIdx = Math.min(len - 1, triggerIdx + Math.floor((i / (scopePtsCount - 1)) * span));
            const sample = (timeData[tIdx] - 128) / 128;
            const x = ((i / (scopePtsCount - 1)) - 0.5) * widthSpan;
            const harmonicIdle =
              Math.sin((i / scopePtsCount) * Math.PI * 4 * p.complexity + elapsedTotal * 2.4) * 0.035;
            const y = sample * 1.35 * ampScale + harmonicIdle;

            scopePosMain[i * 3] = x;
            scopePosMain[i * 3 + 1] = y;
            scopePosMain[i * 3 + 2] = 0;

            scopePosGlow[i * 3] = x;
            scopePosGlow[i * 3 + 1] = y * 1.03;
            scopePosGlow[i * 3 + 2] = -0.02;
          }
        }

        scopeGeoMain.attributes.position.needsUpdate = true;
        scopeGeoGlow.attributes.position.needsUpdate = true;
        scopeGeoTrail.attributes.position.needsUpdate = true;
      }

      // -----------------------------------------------------------------------
      // EFFECT 3: 3D INK-IN-WATER (Billowing Marbled Plume + Wispy Tendrils)
      // -----------------------------------------------------------------------
      else if (activeEffect === 'ink-water') {
        for (let i = 0; i < inkLobes.length; i++) {
          const lobe = inkLobes[i];
          lobe.mat.uniforms.uTime.value = elapsedTotal;
          lobe.mat.uniforms.uBass.value = smoothBass;
          lobe.mat.uniforms.uMid.value = smoothMid;
          lobe.mat.uniforms.uComplexity.value = p.complexity;
          lobe.mat.uniforms.uGlow.value = p.glow;
          lobe.mat.uniforms.uColorA.value.copy(_colorA);
          lobe.mat.uniforms.uColorB.value.copy(_colorB);

          const breathe = 1.0 + smoothBass * 0.16 + Math.sin(elapsedTotal * 0.8 + i * 1.4) * 0.04;
          lobe.mesh.scale.copy(lobe.baseScale).multiplyScalar(breathe);
          lobe.mesh.position.set(
            lobe.basePos.x + Math.sin(elapsedTotal * 0.45 + i) * 0.08,
            lobe.basePos.y + Math.cos(elapsedTotal * 0.35 + i * 1.7) * 0.08,
            lobe.basePos.z + Math.sin(elapsedTotal * 0.4 + i * 2.1) * 0.08,
          );
        }

        inkMat.blending = THREE.NormalBlending;
        inkMat.opacity = dark ? 0.22 + smoothMid * 0.12 : 0.28 + smoothMid * 0.14;
        inkMat.size = 0.26 + smoothBass * 0.14;

        const flowSpeed = delta * (0.35 + smoothMid * 1.35) * p.speed;
        const turb = 0.9 + p.complexity * 0.9;

        for (let i = 0; i < inkCount; i++) {
          let x = inkPositions[i * 3];
          let y = inkPositions[i * 3 + 1];
          let z = inkPositions[i * 3 + 2];
          const sx = inkSeeds[i * 3];
          const sy = inkSeeds[i * 3 + 1];
          const spd = inkSeeds[i * 3 + 2];

          const vx = Math.sin(y * turb + elapsedTotal * 0.65 + sx) * Math.cos(z * turb);
          const vy = 0.42 + Math.sin(z * turb - elapsedTotal * 0.55 + sy) * 0.35 + smoothBass * 0.45;
          const vz = Math.cos(x * turb + elapsedTotal * 0.6) * Math.sin(y * turb);

          x += vx * flowSpeed * spd * 0.7;
          y += vy * flowSpeed * spd * 0.55;
          z += vz * flowSpeed * spd * 0.7;

          if (y > 2.1 || x * x + z * z > 4.8) {
            const ang = sx * 6.28;
            const r = 0.35 + (sy % 1) * 0.7;
            x = Math.cos(ang) * r;
            y = -1.35 + (sx % 0.6);
            z = Math.sin(ang) * r;
          }

          inkPositions[i * 3] = x;
          inkPositions[i * 3 + 1] = y;
          inkPositions[i * 3 + 2] = z;

          const mixT = 0.5 + 0.5 * Math.sin(y * 1.1 + elapsedTotal * 0.5 + sx * 0.4);
          _colorMix.copy(_colorA).lerp(_colorB, mixT);
          inkColors[i * 3] = _colorMix.r;
          inkColors[i * 3 + 1] = _colorMix.g;
          inkColors[i * 3 + 2] = _colorMix.b;
        }
        inkGeo.attributes.position.needsUpdate = true;
        inkGeo.attributes.color.needsUpdate = true;

        // Delicate wispy tendrils peeling upward from the billowing column
        for (let tIdx = 0; tIdx < tendrils.length; tIdx++) {
          const td = tendrils[tIdx];
          const mat = td.line.material as THREE.LineBasicMaterial;
          mat.color.copy(tIdx % 3 === 0 ? _colorB : _colorA);
          mat.opacity = 0.28 + smoothMid * 0.35;

          for (let s = 0; s < tendrilSegs; s++) {
            const u = s / (tendrilSegs - 1);
            const ang = td.phase + u * 2.4 + Math.sin(u * 4.0 - elapsedTotal * 1.1 + td.phase) * 0.45;
            const rad = td.radius + u * (0.55 + smoothBass * 0.45);
            td.positions[s * 3] = Math.cos(ang) * rad;
            td.positions[s * 3 + 1] = td.heightOffset + u * 1.45 + Math.sin(u * 5.0 + elapsedTotal) * 0.12;
            td.positions[s * 3 + 2] = Math.sin(ang) * rad;
          }
          td.line.geometry.attributes.position.needsUpdate = true;
        }
      }

      // -----------------------------------------------------------------------
      // EFFECT 4: 2D PULSING-NODE NEURAL NETWORK
      // -----------------------------------------------------------------------
      else if (activeEffect === 'dendrogram') {
        nnEdgeMat.blending = dark ? THREE.AdditiveBlending : THREE.NormalBlending;
        nnPulseMat.blending = dark ? THREE.AdditiveBlending : THREE.NormalBlending;
        nnHaloMat.blending = dark ? THREE.AdditiveBlending : THREE.NormalBlending;
        nnEdgeMat.opacity = dark ? 0.86 : 0.74;
        nnHaloMat.opacity = dark ? 0.56 + p.glow * 0.28 : 0.36 + p.glow * 0.22;
        nnHaloMat.size = 0.34 + p.glow * 0.16 + smoothBass * 0.22 + smoothTransient * 0.14;
        nnPulseMat.size = 0.15 + p.glow * 0.08 + smoothMid * 0.1 + smoothTransient * 0.08;
        nnRingMat.opacity = dark ? 0.94 : 0.88;

        // Capture live time-domain audio waveform across the network
        const timeData = audio.time;
        const timeLen = timeData.length;
        const nnWaveDamp = 1 - Math.exp(-20 * delta);
        for (let i = 0; i < NN_WAVE_TAPS; i++) {
          const tIdx = Math.min(timeLen - 1, Math.floor((i / NN_WAVE_TAPS) * timeLen));
          const rawWave = isAudioActive ? ((timeData[tIdx] - 128) / 128) * sens : 0;
          nnWaveTaps[i] = THREE.MathUtils.lerp(nnWaveTaps[i], Math.max(-1.6, Math.min(1.6, rawWave)), nnWaveDamp);
        }

        const maxLayers = nnLayerSizes.length - 1;
        const actLerp = 1 - Math.exp(-12 * delta);
        const posLerp = 1 - Math.exp(-14 * delta);
        const kickDecay = Math.exp(-6.5 * delta);
        const hitDecay = Math.exp(-3.4 * delta);
        const energyLevel = Math.min(
          1.25,
          smoothRms * 1.45 + smoothBass * 0.75 + smoothMid * 0.5 + smoothTransient * 0.55,
        );
        const activeEdgeLimit = Math.max(
          inputLayerEdgesCount + 40,
          Math.floor(nnEdgeCount * Math.min(1.0, 0.46 + p.complexity * 0.52)),
        );

        // 1. Update nodes with free waveform-driven sway, traveling ripples, & transient expansion
        for (let i = 0; i < nnNodeCount; i++) {
          const n = nnNodes[i];
          const layerU = n.layer / maxLayers;
          const uNorm = Math.max(0, Math.min(1, n.baseX / 5.6 + 0.5));
          const vNorm = Math.max(0, Math.min(1, n.baseY / 2.8 + 0.5));

          const waveX = sampleNnWave(uNorm);
          const waveY = sampleNnWave(vNorm);
          const binEnergy = (audio.freq[n.binIdx] / 255) * sens;
          const targetAct = Math.min(
            1.55,
            binEnergy * 0.95 + Math.abs(waveX) * 0.45 + smoothBass * (1 - layerU) * 0.3 + smoothTransient * 0.25 + 0.08,
          );
          n.activation = THREE.MathUtils.lerp(n.activation, targetAct, actLerp);
          n.signalHit *= hitDecay;
          if (n.signalHit < 0.006) n.signalHit = 0;
          n.kickX *= kickDecay;
          n.kickY *= kickDecay;

          // Organic free-flowing waveform undulations & swirl (unshackled from rigid grid)
          const waveLiftY = waveX * (0.62 + smoothBass * 0.44 + smoothTransient * 0.36);
          const waveShearX = waveY * (0.28 + smoothMid * 0.34) + waveX * 0.16 * Math.sin(elapsedTotal * 1.6 + n.phase);
          const swirlFreq = 0.75 + smoothMid * 0.65;
          const driftX =
            Math.sin(elapsedTotal * swirlFreq + n.phase + n.baseY * 0.85) * (0.14 + energyLevel * 0.22);
          const driftY =
            Math.cos(elapsedTotal * (swirlFreq * 1.15) + n.phase * 1.3 + n.baseX * 0.75) *
            (0.16 + energyLevel * 0.24);
          const radialOut = 1 + smoothBass * 0.14 + smoothTransient * 0.16 + n.activation * 0.06;

          const targetX = n.baseX * radialOut + driftX + waveShearX + n.kickX;
          const targetY = n.baseY * radialOut + driftY + waveLiftY + n.kickY;
          n.x = THREE.MathUtils.lerp(n.x, targetX, posLerp);
          n.y = THREE.MathUtils.lerp(n.y, targetY, posLerp);
        }

        // Update dynamic waveform curvature on each synaptic edge before routing pulses
        for (let e = 0; e < activeEdgeLimit; e++) {
          const edge = nnEdges[e];
          const a = nnNodes[edge.from];
          const b = nnNodes[edge.to];
          const midU = Math.max(0, Math.min(1, (a.x + b.x) * 0.5 / 5.6 + 0.5));
          const edgeWave = sampleNnWave(midU);
          const prevBoost = edgeSignalBoost[e];
          const targetBow =
            Math.sin(elapsedTotal * 2.1 + edge.phase) * (0.07 + smoothMid * 0.16) +
            edgeWave * (0.28 + smoothBass * 0.2) +
            prevBoost * 0.14 * Math.sin(edge.phase * 2.3 + elapsedTotal * 4.2);
          edge.bow = THREE.MathUtils.lerp(edge.bow, targetBow, posLerp);
        }

        // 2. Modulate electric signal movement across flexing axons & trigger hit rings
        edgeSignalBoost.fill(0);
        const activePulseLimit = Math.max(
          14,
          Math.min(
            nnPulseCount,
            Math.round(16 + Math.min(1, energyLevel) * (nnPulseCount - 16) * Math.min(1.18, 0.65 + p.complexity * 0.45)),
          ),
        );
        nnPulseGeo.setDrawRange(0, activePulseLimit);

        for (let i = 0; i < activePulseLimit; i++) {
          const pulse = nnPulses[i];
          if (pulse.edgeIdx >= activeEdgeLimit) {
            pulse.edgeIdx = i % activeEdgeLimit;
          }
          const edge = nnEdges[pulse.edgeIdx];
          const srcIdx = pulse.dir === 1 ? edge.from : edge.to;
          const dstIdx = pulse.dir === 1 ? edge.to : edge.from;
          const na = nnNodes[srcIdx];
          const nb = nnNodes[dstIdx];

          const edgeWave = sampleNnWave(Math.max(0, Math.min(1, (na.x + nb.x) * 0.5 / 5.6 + 0.5)));
          const srcFreq = (audio.freq[na.binIdx] / 255) * sens;
          const dstFreq = (audio.freq[nb.binIdx] / 255) * sens;
          const surgeMod =
            0.72 +
            0.52 * Math.sin(pulse.t * Math.PI) +
            0.3 * Math.sin(elapsedTotal * 4.4 + edge.phase);
          const velocity =
            pulse.speed *
            p.speed *
            surgeMod *
            (0.42 +
              smoothMid * 1.28 +
              smoothBass * 1.05 +
              smoothTransient * 1.35 +
              Math.abs(edgeWave) * 0.95 +
              (srcFreq + dstFreq) * 0.68);

          pulse.t += delta * velocity;

          if (pulse.t >= 1.0) {
            // Electric signal hits target node nb -> trigger extra outer circle, excite, & gentle kinetic recoil
            nb.signalHit = 1.0;
            nb.activation = Math.min(1.6, nb.activation + 0.52 + energyLevel * 0.45);
            const dxKick = nb.x - na.x;
            const dyKick = nb.y - na.y;
            const kickLen = Math.hypot(dxKick, dyKick) || 1;
            const kickMag = 0.045 + energyLevel * 0.085;
            nb.kickX = Math.max(-0.26, Math.min(0.26, nb.kickX + (dxKick / kickLen) * kickMag));
            nb.kickY = Math.max(-0.26, Math.min(0.26, nb.kickY + (dyKick / kickLen) * kickMag));
            pulse.t -= 1.0;

            // Route signal freely across connected synapses (forward, lateral, or reverberant echo)
            let bestLinkIdx = -1;
            let bestScore = -1;
            const reboundBias = 0.35 + smoothTreble * 0.4 + smoothTransient * 0.45;
            for (let k = 0; k < nb.links.length; k++) {
              const link = nb.links[k];
              if (link.edgeIdx >= activeEdgeLimit) continue;
              const candEdge = nnEdges[link.edgeIdx];
              const nextNodeIdx = link.dir === 1 ? candEdge.to : candEdge.from;
              const candTarget = nnNodes[nextNodeIdx];
              const candEnergy = (audio.freq[candTarget.binIdx] / 255) * sens;
              const isImmediateBounce = link.edgeIdx === pulse.edgeIdx && link.dir === -pulse.dir;
              const dirBonus = link.dir === 1 ? 0.42 : reboundBias;
              const jitter = pseudoRand(elapsedTotal * 4.3 + pulse.seed * 19 + k * 7.1) * 0.85;
              const score = candEnergy + dirBonus + jitter - (isImmediateBounce ? 0.95 : 0);
              if (score > bestScore) {
                bestScore = score;
                bestLinkIdx = k;
              }
            }

            if (bestLinkIdx !== -1) {
              const chosen = nb.links[bestLinkIdx];
              pulse.edgeIdx = chosen.edgeIdx;
              pulse.dir = chosen.dir;
            } else {
              const fallbackEdge = i % Math.max(1, inputLayerEdgesCount);
              pulse.edgeIdx = fallbackEdge;
              pulse.dir = 1;
              nnNodes[nnEdges[fallbackEdge].from].signalHit = Math.max(
                nnNodes[nnEdges[fallbackEdge].from].signalHit,
                0.75,
              );
            }
          }

          const curEdgeIdx = pulse.edgeIdx;
          const curEdge = nnEdges[curEdgeIdx];
          const srcNode = nnNodes[pulse.dir === 1 ? curEdge.from : curEdge.to];
          const dstNode = nnNodes[pulse.dir === 1 ? curEdge.to : curEdge.from];
          edgeSignalBoost[curEdgeIdx] = Math.min(1.5, edgeSignalBoost[curEdgeIdx] + 0.58 + energyLevel * 0.65);

          // Follow exact curved axon path with organic surge modulation
          const travelT = Math.min(
            1,
            Math.max(0, pulse.t + 0.055 * Math.sin(pulse.t * Math.PI * 2) * (0.4 + smoothBass)),
          );
          const axDx = dstNode.x - srcNode.x;
          const axDy = dstNode.y - srcNode.y;
          const axLen = Math.hypot(axDx, axDy) || 1;
          const perpX = (-axDy / axLen) * curEdge.bow * pulse.dir;
          const perpY = (axDx / axLen) * curEdge.bow * pulse.dir;
          const arch = Math.sin(travelT * Math.PI);

          nnPulsePos[i * 3] = THREE.MathUtils.lerp(srcNode.x, dstNode.x, travelT) + perpX * arch;
          nnPulsePos[i * 3 + 1] = THREE.MathUtils.lerp(srcNode.y, dstNode.y, travelT) + perpY * arch;
          nnPulsePos[i * 3 + 2] = 0.025;

          const pBright = Math.min(
            1.45,
            0.55 + (srcNode.activation + dstNode.activation) * 0.55 + p.glow * 0.35 + smoothTransient * 0.25,
          );
          _colorMix.copy(_colorB).lerp(_colorA, travelT * 0.45);
          nnPulseCol[i * 3] = _colorMix.r * pBright;
          nnPulseCol[i * 3 + 1] = _colorMix.g * pBright;
          nnPulseCol[i * 3 + 2] = _colorMix.b * pBright;
        }
        nnPulseGeo.attributes.position.needsUpdate = true;
        nnPulseGeo.attributes.color.needsUpdate = true;

        // 3. Render pulsing node cores, halos & hit-only extra outer circles
        for (let i = 0; i < nnNodeCount; i++) {
          const n = nnNodes[i];
          const layerU = n.layer / maxLayers;
          const hitBoost = n.signalHit * 0.5;
          const coreScale = n.baseScale * (0.82 + n.activation * 0.98 + hitBoost + smoothBass * 0.24);

          _v1.set(n.x, n.y, 0.03);
          _quat.identity();
          _scale.set(coreScale, coreScale, 1);
          _mat4.compose(_v1, _quat, _scale);
          nnCoreInstanced.setMatrixAt(i, _mat4);

          // Extra outer circle ONLY appears when an electric signal hits the node
          if (n.signalHit > 0.008) {
            const hitProgress = 1.0 - n.signalHit;
            const ringScale = n.baseScale * (1.04 + hitProgress * 1.55 + smoothBass * 0.24);
            _v1.set(n.x, n.y, 0.02);
            _scale.set(ringScale, ringScale, 1);
            _mat4.compose(_v1, _quat, _scale);
            nnRingAlpha[i] = Math.pow(n.signalHit, 0.72);
          } else {
            _v1.set(n.x, n.y, 0.02);
            _scale.set(0, 0, 0);
            _mat4.compose(_v1, _quat, _scale);
            nnRingAlpha[i] = 0;
          }
          nnRingInstanced.setMatrixAt(i, _mat4);

          _colorMix.copy(_colorA).lerp(_colorB, Math.min(1, layerU * 0.55 + n.activation * 0.4 + n.signalHit * 0.35));
          if (dark && (n.activation > 0.75 || n.signalHit > 0.45)) {
            _colorMix.lerp(_colorWhite, Math.min(0.55, Math.max(0, n.activation - 0.75) * 0.5 + n.signalHit * 0.42));
          }
          nnCoreInstanced.setColorAt(i, _colorMix);

          _colorMix.copy(_colorB).lerp(_colorWhite, dark ? n.signalHit * 0.5 : 0);
          nnRingInstanced.setColorAt(i, _colorMix);

          nnHaloPos[i * 3] = n.x;
          nnHaloPos[i * 3 + 1] = n.y;
          nnHaloPos[i * 3 + 2] = 0.01;

          const haloGain = Math.min(1.3, 0.16 + (n.activation * 0.72 + n.signalHit * 0.58) * (0.75 + p.glow * 0.35));
          _colorMix.copy(_colorA).lerp(_colorB, Math.min(1, n.activation * 0.65 + n.signalHit * 0.45));
          nnHaloCol[i * 3] = _colorMix.r * haloGain;
          nnHaloCol[i * 3 + 1] = _colorMix.g * haloGain;
          nnHaloCol[i * 3 + 2] = _colorMix.b * haloGain;
        }
        nnCoreInstanced.instanceMatrix.needsUpdate = true;
        nnRingInstanced.instanceMatrix.needsUpdate = true;
        nnRingAlphaAttr.needsUpdate = true;
        if (nnCoreInstanced.instanceColor) nnCoreInstanced.instanceColor.needsUpdate = true;
        if (nnRingInstanced.instanceColor) nnRingInstanced.instanceColor.needsUpdate = true;
        nnHaloGeo.attributes.position.needsUpdate = true;
        nnHaloGeo.attributes.color.needsUpdate = true;

        // 4. Update flexing curved synaptic connections
        nnEdgeGeo.setDrawRange(0, activeEdgeLimit * NN_EDGE_SEGS * 2);
        const dimScale = dark ? 1.0 : 0.78;

        for (let e = 0; e < activeEdgeLimit; e++) {
          const edge = nnEdges[e];
          const a = nnNodes[edge.from];
          const b = nnNodes[edge.to];
          const sigBoost = edgeSignalBoost[e];

          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const len = Math.hypot(dx, dy) || 1;
          const nx = (-dy / len) * edge.bow;
          const ny = (dx / len) * edge.bow;

          const excA = Math.min(1.3, (0.12 + a.activation * 0.65 + sigBoost * 0.75) * edge.weight);
          const excB = Math.min(1.3, (0.12 + b.activation * 0.65 + sigBoost * 0.75) * edge.weight);
          const mixA = Math.min(1, a.activation * 0.55 + sigBoost * 0.45);
          const mixB = Math.min(1, b.activation * 0.55 + sigBoost * 0.45);

          const baseOff = e * NN_EDGE_SEGS * 6;
          for (let s = 0; s < NN_EDGE_SEGS; s++) {
            const u0 = s / NN_EDGE_SEGS;
            const u1 = (s + 1) / NN_EDGE_SEGS;
            const arch0 = Math.sin(u0 * Math.PI);
            const arch1 = Math.sin(u1 * Math.PI);
            const vIdx = baseOff + s * 6;

            nnEdgePos[vIdx] = THREE.MathUtils.lerp(a.x, b.x, u0) + nx * arch0;
            nnEdgePos[vIdx + 1] = THREE.MathUtils.lerp(a.y, b.y, u0) + ny * arch0;
            nnEdgePos[vIdx + 2] = 0;

            nnEdgePos[vIdx + 3] = THREE.MathUtils.lerp(a.x, b.x, u1) + nx * arch1;
            nnEdgePos[vIdx + 4] = THREE.MathUtils.lerp(a.y, b.y, u1) + ny * arch1;
            nnEdgePos[vIdx + 5] = 0;

            const exc0 = THREE.MathUtils.lerp(excA, excB, u0);
            _colorMix.copy(_colorA).lerp(_colorB, THREE.MathUtils.lerp(mixA, mixB, u0));
            nnEdgeCol[vIdx] = _colorMix.r * exc0 * dimScale;
            nnEdgeCol[vIdx + 1] = _colorMix.g * exc0 * dimScale;
            nnEdgeCol[vIdx + 2] = _colorMix.b * exc0 * dimScale;

            const exc1 = THREE.MathUtils.lerp(excA, excB, u1);
            _colorMix.copy(_colorA).lerp(_colorB, THREE.MathUtils.lerp(mixA, mixB, u1));
            nnEdgeCol[vIdx + 3] = _colorMix.r * exc1 * dimScale;
            nnEdgeCol[vIdx + 4] = _colorMix.g * exc1 * dimScale;
            nnEdgeCol[vIdx + 5] = _colorMix.b * exc1 * dimScale;
          }
        }
        nnEdgeGeo.attributes.position.needsUpdate = true;
        nnEdgeGeo.attributes.color.needsUpdate = true;
      }

      // -----------------------------------------------------------------------
      // EFFECT 5: 3D RAINBOW WAVEFORMS (Undulating Quad-Wireframe Wave Terrain)
      // -----------------------------------------------------------------------
      else if (activeEffect === 'rainbow-waveforms') {
        rainbowWireMat.blending = dark ? THREE.AdditiveBlending : THREE.NormalBlending;
        rainbowWire2Mat.blending = dark ? THREE.AdditiveBlending : THREE.NormalBlending;
        rainbowCrestMat.blending = dark ? THREE.AdditiveBlending : THREE.NormalBlending;
        rainbowWireMat.opacity = dark ? 0.82 : 0.86;
        rainbowWire2Mat.opacity = Math.min(0.95, (dark ? 0.58 : 0.68) + p.glow * 0.22);

        // Smooth spatial FFT smoothing across X columns
        const binLerp = 1 - Math.exp(-10 * delta);
        for (let c = 0; c < rwCols; c++) {
          const fIdx = Math.floor((c / rwCols) * 160);
          const target = (audio.freq[fIdx] / 255) * sens;
          rwBandValues[c] = THREE.MathUtils.lerp(rwBandValues[c], target, binLerp);
        }

        const spanX = 11.4;
        const spanZ = 8.4;
        const waveScale = 0.68 + smoothBass * 0.62 + smoothMid * 0.35;
        const freqMul = 0.72 + p.complexity * 0.45;
        const phase = elapsedTotal * 1.15;

        for (let r = 0; r < rwRows; r++) {
          const v = r / (rwRows - 1); // 0 (back) .. 1 (front)
          const z = (v - 0.5) * spanZ;
          const depthFade = 0.28 + 0.72 * Math.sin(v * Math.PI * 0.85 + 0.15);

          for (let c = 0; c < rwCols; c++) {
            const u = c / (rwCols - 1);
            const x = (u - 0.5) * spanX;
            const idx = r * rwCols + c;
            const vOff = idx * 3;

            const audioLift = rwBandValues[c] * (0.45 + 0.55 * Math.sin(v * Math.PI));

            // Smooth multi-harmonic rolling hills matching organic fluid grid peaks
            const h1 = Math.sin(x * 0.75 * freqMul + phase * 0.85) * Math.cos(z * 0.65 * freqMul - phase * 0.55);
            const h2 = Math.sin((x * 0.55 - z * 0.7) * freqMul + phase * 1.1) * 0.55;
            const h3 = Math.cos((x * 1.15 + z * 0.95) * freqMul - phase * 0.7) * 0.32;
            const hillEnvelope = (h1 + h2 + h3) * 0.65 * waveScale;

            const y = -0.35 + hillEnvelope + audioLift * 0.95;

            rwPositions[vOff] = x;
            rwPositions[vOff + 1] = y;
            rwPositions[vOff + 2] = z;

            // Smooth rainbow gradient across wave space (cyan -> green -> amber -> coral -> magenta -> violet)
            const hue = (0.56 - u * 0.44 + v * 0.26 + Math.sin(x * 0.3 + phase * 0.25) * 0.08 + 2.0) % 1.0;
            const peakGlow = Math.max(0, Math.min(1, (y + 0.7) * 0.45));
            const lightness = dark
              ? (0.34 + peakGlow * 0.34 * Math.min(1.3, 0.65 + p.glow * 0.45)) * depthFade
              : (0.36 + peakGlow * 0.24) * (0.55 + 0.45 * depthFade);

            _colorMix.setHSL(hue, 0.92, Math.max(0.08, Math.min(0.82, lightness)));
            rwColors[vOff] = _colorMix.r;
            rwColors[vOff + 1] = _colorMix.g;
            rwColors[vOff + 2] = _colorMix.b;
          }
        }
        rwPosAttr.needsUpdate = true;
        rwColAttr.needsUpdate = true;

        // Secondary intersecting luminous wave ribbon mesh
        const spanX2 = 11.4;
        const spanZ2 = 5.2;
        for (let r = 0; r < rw2Rows; r++) {
          const v = r / (rw2Rows - 1);
          const z = (v - 0.35) * spanZ2;
          const ridgeMask = 1.0 - Math.abs(v - 0.48) * 1.65;
          const bandFade = Math.max(0.18, ridgeMask);

          for (let c = 0; c < rw2Cols; c++) {
            const u = c / (rw2Cols - 1);
            const x = (u - 0.5) * spanX2;
            const idx = r * rw2Cols + c;
            const vOff = idx * 3;

            const binIdx = Math.min(rwCols - 1, Math.floor(u * (rwCols - 1)));
            const audioLift2 = rwBandValues[binIdx] * 0.72;

            const waveA = Math.sin(x * 0.85 * freqMul - phase * 1.25 + z * 0.5);
            const waveB = Math.cos(x * 0.45 * freqMul + phase * 0.75 - z * 0.9) * 0.65;
            const y = -0.15 + (waveA + waveB) * 0.52 * (0.65 + smoothMid * 0.65) + audioLift2;

            rw2Positions[vOff] = x;
            rw2Positions[vOff + 1] = y;
            rw2Positions[vOff + 2] = z;

            // Warm gold -> coral -> magenta -> electric blue sweep
            const hue2 = (0.12 - u * 0.32 + Math.sin(phase * 0.3 + u * 2.0) * 0.06 + 2.0) % 1.0;
            const lum2 = (dark ? 0.52 : 0.44) * bandFade * Math.min(1.25, 0.7 + p.glow * 0.45);
            _colorMix.setHSL(hue2, 0.96, Math.max(0.1, Math.min(0.84, lum2)));

            rw2Colors[vOff] = _colorMix.r;
            rw2Colors[vOff + 1] = _colorMix.g;
            rw2Colors[vOff + 2] = _colorMix.b;

            if (r === Math.floor(rw2Rows * 0.48)) {
              crestPts[c * 3] = x;
              crestPts[c * 3 + 1] = y + 0.015;
              crestPts[c * 3 + 2] = z;
              _colorMix.setHSL(hue2, 1.0, dark ? 0.68 : 0.48);
              crestCols[c * 3] = _colorMix.r;
              crestCols[c * 3 + 1] = _colorMix.g;
              crestCols[c * 3 + 2] = _colorMix.b;
            }
          }
        }
        rainbowWire2Geo.attributes.position.needsUpdate = true;
        rainbowWire2Geo.attributes.color.needsUpdate = true;
        rainbowCrestGeo.attributes.position.needsUpdate = true;
        rainbowCrestGeo.attributes.color.needsUpdate = true;
      }

      // -----------------------------------------------------------------------
      // EFFECT 6: 2D CIRCULAR RGB SPECTRUM (Glowing Radial Capsule Ring)
      // -----------------------------------------------------------------------
      else if (activeEffect === 'circular-rgb') {
        circBarMat.blending = dark ? THREE.AdditiveBlending : THREE.NormalBlending;
        circBarMat.uniforms.uGlow.value = p.glow;
        circBarMat.uniforms.uIsDark.value = dark ? 1.0 : 0.0;

        if (isAudioActive) {
          const rotPhase = elapsedTotal * 0.055;
          const lobes = Math.max(2, Math.min(5, Math.round(1.8 + p.complexity * 1.8)));
          const timeLen = audio.time.length;
          for (let i = 0; i < CIRC_BARS; i++) {
            const u = (i / CIRC_BARS + rotPhase) % 1.0;
            const folded = Math.abs(((u * lobes) % 2) - 1);
            const binIdx = Math.min(200, 1 + Math.floor(Math.pow(folded, 1.35) * 145));
            const fVal = (audio.freq[binIdx] / 255) * sens;
            const tIdx = Math.floor(u * timeLen) % timeLen;
            const waveTap = Math.abs((audio.time[tIdx] - 128) / 128) * sens;
            const raw = Math.max(0, fVal * 0.88 + waveTap * 0.36 - 0.035);
            circScratch[i] = Math.min(1.45, Math.pow(raw, 1.32));
          }
          // 2 passes of circular neighbor smoothing so radial bursts curve into graceful fans
          for (let pass = 0; pass < 2; pass++) {
            for (let i = 0; i < CIRC_BARS; i++) {
              const prev = circScratch[(i - 1 + CIRC_BARS) % CIRC_BARS];
              const next = circScratch[(i + 1) % CIRC_BARS];
              const cur = circScratch[i];
              circBarSpecs[i * 4] = prev * 0.24 + cur * 0.52 + next * 0.24;
            }
            for (let i = 0; i < CIRC_BARS; i++) {
              circScratch[i] = circBarSpecs[i * 4];
            }
          }
        } else {
          circScratch.fill(0);
        }

        const attackAlpha = 1 - Math.exp(-22 * delta);
        const decayAlpha = 1 - Math.exp(-9.5 * delta);
        const baseRadius = 0.96 + smoothBass * 0.075 + smoothTransient * 0.045;
        const marginPad = CIRC_QUAD_W;

        for (let i = 0; i < CIRC_BARS; i++) {
          const target = circScratch[i];
          const cur = circBarValues[i];
          const alpha = target > cur ? attackAlpha : decayAlpha;
          const val = THREE.MathUtils.lerp(cur, target, alpha);
          circBarValues[i] = val;

          const theta = (i / CIRC_BARS) * Math.PI * 2;
          const barLen = Math.min(1.06, val * 0.84);
          const halfLen = barLen * 0.5;
          const quadH = halfLen * 2 + marginPad;
          const centerR = baseRadius + halfLen;

          _v1.set(Math.cos(theta) * centerR, Math.sin(theta) * centerR, 0);
          _quat.setFromAxisAngle(_zAxis, theta - Math.PI / 2);
          _scale.set(CIRC_QUAD_W, quadH, 1);
          _mat4.compose(_v1, _quat, _scale);
          circInstanced.setMatrixAt(i, _mat4);

          const distFromTop = Math.abs(Math.atan2(Math.cos(theta), Math.sin(theta)));
          const hue = (0.58 + (distFromTop / Math.PI) * 0.94 + elapsedTotal * 0.022) % 1.0;

          const sOff = i * 4;
          circBarSpecs[sOff] = halfLen;
          circBarSpecs[sOff + 1] = hue;
          circBarSpecs[sOff + 2] = Math.min(1.2, val);
          circBarSpecs[sOff + 3] = quadH;
        }
        circInstanced.instanceMatrix.needsUpdate = true;
        circBarSpecAttr.needsUpdate = true;
      }

      renderer.render(scene, is2D ? orthoCamera : perspCamera);

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    };

    resumeLoopRef.current = () => {
      if (disposed || loopRunning || !activeRef.current) return;
      handleResize();
      clock.getDelta(); // reset stale elapsed delta while paused
      tick();
    };

    if (activeRef.current) {
      tick();
    }

    return () => {
      disposed = true;
      resumeLoopRef.current = null;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObserver.disconnect();
      controls.dispose();

      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);

      // Dispose all Three.js geometries, materials, textures
      ferroGeo.dispose();
      ferroMat.dispose();
      shadowPlaneGeo.dispose();
      shadowPlaneMat.dispose();

      gridGeo.dispose();
      gridMat.dispose();
      scopeGeoMain.dispose();
      scopeMatMain.dispose();
      scopeGeoGlow.dispose();
      scopeMatGlow.dispose();
      scopeGeoTrail.dispose();
      scopeMatTrail.dispose();

      inkLobeGeo.dispose();
      for (const lobe of inkLobes) {
        lobe.mat.dispose();
      }
      inkGeo.dispose();
      inkMat.dispose();
      for (const t of tendrils) {
        t.line.geometry.dispose();
        (t.line.material as THREE.Material).dispose();
      }

      nnEdgeGeo.dispose();
      nnEdgeMat.dispose();
      nnPulseGeo.dispose();
      nnPulseMat.dispose();
      nnHaloGeo.dispose();
      nnHaloMat.dispose();
      nnCoreGeo.dispose();
      nnCoreMat.dispose();
      nnRingGeo.dispose();
      nnRingMat.dispose();

      rainbowWireGeo.dispose();
      rainbowWireMat.dispose();
      rainbowWire2Geo.dispose();
      rainbowWire2Mat.dispose();
      rainbowCrestGeo.dispose();
      rainbowCrestMat.dispose();

      circQuadGeo.dispose();
      circBarMat.dispose();

      softTex.dispose();
      envTex.dispose();
      renderer.dispose();

      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [interactive]);

  return (
    <div className={`relative w-full h-full overflow-hidden ${className}`}>
      <div ref={mountRef} className="w-full h-full" />
      {contextLost && (
        <div className="absolute inset-0 flex items-center justify-center bg-neutral-950/90 text-neutral-200 text-sm">
          Graphics context paused. Restoring visualizer...
        </div>
      )}
    </div>
  );
}
