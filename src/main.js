import * as THREE from 'three';
import { Capsule } from 'three/addons/math/Capsule.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { MeshBVH } from 'three-mesh-bvh';
import './style.css';

const MAP_URL = `${import.meta.env.BASE_URL}maps/cp_gorge_reborn_rc3c`;
const TF2_URL = `${import.meta.env.BASE_URL}tf2`;
const DATA_VERSION = '2026-12-01-explorer-ao-fix';
const PLAYER = {
  radius: 0.34,
  height: 1.72,
  eyeOffset: 0.12,
  walkSpeed: 5.4,
  runSpeed: 8.4,
  flySpeed: 12,
  flyBoostSpeed: 24,
  jumpSpeed: 7.4,
  gravity: 23,
};
const PROP_COLLISION_CELL_SIZE = 8;
const DOOR_OPEN_DISTANCE = 3.8;
const DOOR_CLOSE_DISTANCE = 5;
// Balanced defaults: RTX remains enabled, but expensive off-screen buffers no longer
// run at near-2x device resolution. Auto quality only trims render resolution when a
// device cannot sustain smooth play; every lighting/effect pass remains enabled.
const COARSE_POINTER = window.matchMedia?.('(pointer: coarse)').matches ?? false;
const PIXEL_RATIO_CAP = COARSE_POINTER ? 1.2 : 1.5;
const AUTO_PIXEL_RATIO_MIN = COARSE_POINTER ? 0.75 : 0.85;
const GTAO_RESOLUTION_SCALE = 0.4;
const BLOOM_RESOLUTION_SCALE = 0.7;
const SHADOW_MAP_SIZE = 1536;
const SHADOW_FOCUS_STEP = 1.5;
const SHADOW_REFRESH_INTERVAL = 160;
const IDLE_RENDER_INTERVAL = 50;
const ADAPTIVE_SAMPLE_INTERVAL = 2400;
const ADAPTIVE_RAISE_COOLDOWN = 9000;
const ADAPTIVE_LOWER_FRAME_MS = 19.5;
const ADAPTIVE_RAISE_FRAME_MS = 17.2;

class TF2GTAOPass extends GTAOPass {
  setSize(width, height) {
    super.setSize(
      Math.max(1, Math.round(width * GTAO_RESOLUTION_SCALE)),
      Math.max(1, Math.round(height * GTAO_RESOLUTION_SCALE)),
    );
  }

  _overrideVisibility() {
    // GTAOPass normally traverses once for points/lines. Include TF2's transparent
    // and double-sided exclusions in that same walk instead of traversing the whole
    // scene twice for every rendered frame.
    this.scene.traverse((object) => {
      if (
        object.visible &&
        (object.isPoints || object.isLine || object.isLine2 || object.userData.excludeGTAO)
      ) {
        object.visible = false;
        this._visibilityCache.push(object);
      }
    });
  }
}

class TF2BloomPass extends UnrealBloomPass {
  setSize(width, height) {
    // Bloom is deliberately soft, so a 70% source is visually equivalent after the
    // five blur mips while cutting the bloom chain's pixel work roughly in half.
    super.setSize(
      Math.max(1, Math.round(width * BLOOM_RESOLUTION_SCALE)),
      Math.max(1, Math.round(height * BLOOM_RESOLUTION_SCALE)),
    );
  }
}

const canvas = document.querySelector('#game');
const loadingScreen = document.querySelector('#loading');
const loadingBar = document.querySelector('#loading-bar');
const loadingLabel = document.querySelector('#loading-label');
const loadingPercent = document.querySelector('#loading-percent');
const menu = document.querySelector('#menu');
const enterButton = document.querySelector('#enter-button');
const menuStatus = document.querySelector('#menu-status');
const hud = document.querySelector('#hud');
const toast = document.querySelector('#toast');
const coordinateLabel = document.querySelector('#coordinates');
const speedLabel = document.querySelector('#speed');
const groundLabel = document.querySelector('#ground-state');
const modeLabel = document.querySelector('#mode-state');
const fpsLabel = document.querySelector('#fps');

function maxRenderPixelRatio() {
  return Math.min(window.devicePixelRatio || 1, PIXEL_RATIO_CAP);
}

function minRenderPixelRatio() {
  return Math.min(maxRenderPixelRatio(), AUTO_PIXEL_RATIO_MIN);
}

let renderQualityMode = 'auto';
let renderPixelRatio = maxRenderPixelRatio();

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(renderPixelRatio);
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
// A camera-following shadow volume is refreshed on meaningful movement rather than
// rerendering the whole TF2 scene into a shadow map every frame.
renderer.shadowMap.autoUpdate = false;
renderer.shadowMap.needsUpdate = true;

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0x708c94, 0.0055);
const skyScene = new THREE.Scene();
skyScene.background = new THREE.Color(0x8ba9b5);
skyScene.fog = new THREE.Fog(0x78859e, 0, 508);
renderer.autoClear = false;

const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.035, 650);
camera.rotation.order = 'YXZ';
// BSP lightmaps and per-prop ambient cubes provide the scene lighting. These soft
// global lights are retained only for the water shader, not for ordinary props.
// Keep references so the imported day/night system can tune both scenes together.
const hemisphereLights = [
  new THREE.HemisphereLight(0xd8e8e9, 0x5a4639, 0.9),
  new THREE.HemisphereLight(0xd8e8e9, 0x5a4639, 0.9),
];
scene.add(hemisphereLights[0]);
skyScene.add(hemisphereLights[1]);
const sun = new THREE.DirectionalLight(0xffe5bd, 0.65);
const sunTarget = new THREE.Object3D();
const sunOffset = new THREE.Vector3(-70, 110, 35);
const shadowFocus = new THREE.Vector3(Number.POSITIVE_INFINITY, 0, 0);
sun.position.copy(sunOffset);
sun.target = sunTarget;
sun.castShadow = true;
sun.shadow.mapSize.set(SHADOW_MAP_SIZE, SHADOW_MAP_SIZE);
sun.shadow.camera.left = -46;
sun.shadow.camera.right = 46;
sun.shadow.camera.top = 46;
sun.shadow.camera.bottom = -46;
sun.shadow.camera.near = 20;
sun.shadow.camera.far = 190;
sun.shadow.camera.updateProjectionMatrix();
sun.shadow.bias = -0.00018;
sun.shadow.normalBias = 0.035;
sun.shadow.radius = 2;
scene.add(sun, sunTarget);
const skySun = sun.clone();
skySun.castShadow = false;
skyScene.add(skySun);

const composer = new EffectComposer(renderer);
// High-DPI desktop keeps 2× MSAA. Touch devices skip multisampled off-screen
// buffers; their reduced DPR is substantially cheaper and avoids GPU stalls.
const composerSamples = COARSE_POINTER ? 0 : 2;
composer.renderTarget1.samples = composerSamples;
composer.renderTarget2.samples = composerSamples;
const skyRenderPass = new RenderPass(skyScene, camera);
const worldRenderPass = new RenderPass(scene, camera);
worldRenderPass.clear = false;
worldRenderPass.clearDepth = true;
const gtaoPass = new TF2GTAOPass(
  scene,
  camera,
  Math.round(window.innerWidth * GTAO_RESOLUTION_SCALE),
  Math.round(window.innerHeight * GTAO_RESOLUTION_SCALE),
);
gtaoPass.output = GTAOPass.OUTPUT.Default;
// Keep contact occlusion local and subtle. The previous 1.1 m / 1.4 m kernel
// treated gaps between segmented TF2 props as deep cavities, producing black
// outlines around pipe elbows. A tighter kernel plus depth/normal-aware denoise
// preserves grounding without smearing AO across silhouette discontinuities.
gtaoPass.blendIntensity = 0.5;
gtaoPass.updateGtaoMaterial({
  radius: 0.62,
  distanceExponent: 1.35,
  thickness: 0.48,
  distanceFallOff: 0.96,
  scale: 0.94,
  samples: 6,
  screenSpaceRadius: false,
});
gtaoPass.updatePdMaterial({
  lumaPhi: 6,
  depthPhi: 0.4,
  normalPhi: 8,
  radius: 4,
  radiusExponent: 2,
  rings: 2,
  samples: 6,
});
const bloomPass = new TF2BloomPass(
  new THREE.Vector2(
    window.innerWidth * BLOOM_RESOLUTION_SCALE,
    window.innerHeight * BLOOM_RESOLUTION_SCALE,
  ),
  0.18,
  0.35,
  0.9,
);
const outputPass = new OutputPass();
composer.addPass(skyRenderPass);
composer.addPass(worldRenderPass);
composer.addPass(gtaoPass);
composer.addPass(bloomPass);
composer.addPass(outputPass);

let adaptiveElapsed = 0;
let adaptiveFrameTime = 0;
let adaptiveFrameCount = 0;
let adaptiveWarmupUntil = performance.now() + 3000;
let lastAdaptiveChange = performance.now();

function resetAdaptiveSampling(now = performance.now(), warmup = false) {
  adaptiveElapsed = 0;
  adaptiveFrameTime = 0;
  adaptiveFrameCount = 0;
  if (warmup) adaptiveWarmupUntil = now + 3000;
}

function applyRenderPixelRatio(value, reason) {
  const minimum = minRenderPixelRatio();
  const maximum = maxRenderPixelRatio();
  const next = THREE.MathUtils.clamp(
    Math.round(THREE.MathUtils.clamp(value, minimum, maximum) * 20) / 20,
    minimum,
    maximum,
  );
  if (Math.abs(next - renderPixelRatio) < 0.001) return false;
  renderPixelRatio = next;
  renderer.setPixelRatio(next);
  composer.setPixelRatio(next);
  if (reason) console.info(`Render scale ${next.toFixed(2)}x (${reason})`);
  return true;
}

function smoothQualityPixelRatio() {
  return Math.max(minRenderPixelRatio(), maxRenderPixelRatio() * 0.8);
}

function applyRenderQualityMode(value) {
  const next = ['auto', 'beauty', 'smooth'].includes(value) ? value : 'auto';
  if (renderQualityMode === next) return;
  renderQualityMode = next;
  const now = performance.now();
  const target = next === 'smooth'
    ? smoothQualityPixelRatio()
    : maxRenderPixelRatio();
  applyRenderPixelRatio(target, `quality: ${next}`);
  lastAdaptiveChange = now;
  resetAdaptiveSampling(now, true);
}

function updateAdaptiveResolution(delta, now) {
  if (
    renderQualityMode !== 'auto' ||
    !ready ||
    !pointerLocked ||
    document.hidden ||
    now < adaptiveWarmupUntil
  ) {
    resetAdaptiveSampling(now);
    return;
  }

  const frameMs = delta * 1000;
  // Ignore one-off stalls (tab switches, shader compilation and asset decoding).
  // Resolution scaling should react to sustained GPU load rather than a single hitch.
  if (frameMs <= 0 || frameMs >= 50) return;
  adaptiveElapsed += frameMs;
  adaptiveFrameTime += frameMs;
  adaptiveFrameCount += 1;
  if (adaptiveElapsed < ADAPTIVE_SAMPLE_INTERVAL || adaptiveFrameCount < 30) return;

  const averageFrameMs = adaptiveFrameTime / adaptiveFrameCount;
  const minimum = minRenderPixelRatio();
  const maximum = maxRenderPixelRatio();
  let changed = false;
  if (averageFrameMs > ADAPTIVE_LOWER_FRAME_MS && renderPixelRatio > minimum + 0.01) {
    changed = applyRenderPixelRatio(renderPixelRatio - 0.1, 'auto: stabilise frame rate');
  } else if (
    averageFrameMs < ADAPTIVE_RAISE_FRAME_MS &&
    now - lastAdaptiveChange >= ADAPTIVE_RAISE_COOLDOWN &&
    renderPixelRatio < maximum - 0.01
  ) {
    changed = applyRenderPixelRatio(renderPixelRatio + 0.05, 'auto: restore detail');
  }
  if (changed) lastAdaptiveChange = now;
  resetAdaptiveSampling(now);
}

let metadata;
let materialLibrary;
let mapMesh;
let collisionGeometry;
const propCollisionCells = new Map();
let propCollisionRecordCount = 0;
const doorStates = [];
let propRoot;
let skyboxRoot;
let ready = false;
let hasEntered = false;
let pointerLocked = false;
let onGround = false;
let flyMode = false;
let rtxMode = true;
let yaw = 0;
let pitch = 0;
let jumpQueued = false;
let lastTime = performance.now();
let fpsTime = lastTime;
let fpsFrames = 0;
let lastHudUpdate = 0;
let lastIdleRender = Number.NEGATIVE_INFINITY;
let lastShadowRefresh = Number.NEGATIVE_INFINITY;
let shadowRefreshPending = false;

const keys = new Set();
const velocity = new THREE.Vector3();
const spawn = new THREE.Vector3();
const playerCapsule = new Capsule(new THREE.Vector3(), new THREE.Vector3(), PLAYER.radius);
// ExtendedTriangle expects a Line3 for segment-distance checks. Its endpoints share
// the capsule vectors, so collision pushes keep this segment in sync automatically.
const capsuleSegment = new THREE.Line3(playerCapsule.start, playerCapsule.end);
const tempBox = new THREE.Box3();
const tempVector = new THREE.Vector3();
const tempVector2 = new THREE.Vector3();
const tempVector3 = new THREE.Vector3();
const trianglePoint = new THREE.Vector3();
const capsulePoint = new THREE.Vector3();
const localCapsuleStart = new THREE.Vector3();
const localCapsuleEnd = new THREE.Vector3();
const localCapsuleBefore = new THREE.Vector3();
const localSegment = new THREE.Line3(localCapsuleStart, localCapsuleEnd);
const localBox = new THREE.Box3();
const localTrianglePoint = new THREE.Vector3();
const localCapsulePoint = new THREE.Vector3();
const localCollisionDirection = new THREE.Vector3();
const localCapsuleMidpoint = new THREE.Vector3();
const correctedWorldPoint = new THREE.Vector3();
const doorPlayerPosition = new THREE.Vector3();
const propCandidates = new Set();
const textureLoader = new THREE.TextureLoader();
const textureCache = new Map();
const materialCache = new Map();
const waterTextures = new Set();

function setLoading(progress, message) {
  const amount = Math.max(0, Math.min(1, progress));
  loadingBar.style.width = `${Math.round(amount * 100)}%`;
  loadingPercent.textContent = `${Math.round(amount * 100)}%`;
  if (message) loadingLabel.textContent = message;
}

async function fetchBinaryWithProgress(url, onProgress) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`โหลด ${url} ไม่สำเร็จ (${response.status})`);
  const total = Number(response.headers.get('content-length')) || 0;
  if (!response.body || !total) {
    const value = await response.arrayBuffer();
    onProgress(1);
    return value;
  }

  const reader = response.body.getReader();
  const chunks = [];
  let received = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.byteLength;
    onProgress(received / total);
  }

  const merged = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged.buffer;
}

function mulberry32(seed) {
  return function random() {
    let value = (seed += 0x6d2b79f5);
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

const textureStyles = {
  concrete: ['#a9a39a', '#817d76', '#c0b9ad'],
  metal: ['#7c8584', '#434c4d', '#aeb4af'],
  earth: ['#8c6244', '#573d30', '#b17b50'],
  grass: ['#728061', '#46553f', '#a09461'],
  brick: ['#9f6552', '#6d4237', '#c08a6d'],
  tile: ['#a5a39a', '#656967', '#c2beb3'],
  wood: ['#9b744f', '#5a422f', '#c29a6b'],
  sign: ['#d9c4a5', '#8e2f2b', '#f0ddbd'],
  default: ['#a09a8c', '#605f59', '#c0b9aa'],
  light: ['#fff5d8', '#d9a663', '#fffdf1'],
  glass: ['#8fbdc5', '#527b84', '#c4e0df'],
  water: ['#5d91a2', '#315f72', '#94c5ca'],
};

function makeTexture(category, maxAnisotropy) {
  const style = textureStyles[category] || textureStyles.default;
  const size = 128;
  const textureCanvas = document.createElement('canvas');
  textureCanvas.width = size;
  textureCanvas.height = size;
  const context = textureCanvas.getContext('2d');
  const random = mulberry32([...category].reduce((sum, letter) => sum + letter.charCodeAt(0), 0));

  context.fillStyle = style[0];
  context.fillRect(0, 0, size, size);

  for (let index = 0; index < 900; index += 1) {
    const alpha = 0.025 + random() * 0.085;
    context.fillStyle = random() > 0.48 ? `${style[1]}${Math.round(alpha * 255).toString(16).padStart(2, '0')}` : `${style[2]}${Math.round(alpha * 255).toString(16).padStart(2, '0')}`;
    const radius = random() * 2.4 + 0.3;
    context.fillRect(random() * size, random() * size, radius, radius);
  }

  context.globalAlpha = 0.36;
  context.strokeStyle = style[1];
  context.lineWidth = 1.5;
  if (category === 'brick') {
    for (let y = 0; y <= size; y += 24) {
      context.beginPath(); context.moveTo(0, y); context.lineTo(size, y); context.stroke();
      const offset = (y / 24) % 2 ? 20 : 0;
      for (let x = offset; x <= size; x += 40) {
        context.beginPath(); context.moveTo(x, y); context.lineTo(x, y + 24); context.stroke();
      }
    }
  } else if (category === 'metal' || category === 'tile') {
    const spacing = category === 'tile' ? 32 : 64;
    for (let value = 0; value <= size; value += spacing) {
      context.beginPath(); context.moveTo(value, 0); context.lineTo(value, size); context.stroke();
      context.beginPath(); context.moveTo(0, value); context.lineTo(size, value); context.stroke();
    }
  } else if (category === 'wood') {
    for (let y = 8; y < size; y += 16) {
      context.beginPath(); context.moveTo(0, y); context.lineTo(size, y + random() * 3); context.stroke();
    }
  } else if (category === 'sign') {
    context.lineWidth = 8;
    context.strokeStyle = style[1];
    context.beginPath(); context.moveTo(-10, 115); context.lineTo(115, -10); context.stroke();
  } else if (category === 'water' || category === 'glass') {
    context.lineWidth = 1;
    for (let y = 8; y < size; y += 12) {
      context.beginPath(); context.moveTo(0, y); context.bezierCurveTo(30, y - 4, 80, y + 4, size, y); context.stroke();
    }
  } else if (category === 'concrete') {
    context.lineWidth = 1;
    context.strokeRect(1, 1, size - 2, size - 2);
    context.beginPath(); context.moveTo(0, 64); context.lineTo(size, 64); context.stroke();
  }
  context.globalAlpha = 1;

  const texture = new THREE.CanvasTexture(textureCanvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = Math.min(8, maxAnisotropy);
  texture.needsUpdate = true;
  return texture;
}

async function loadSourceTexture(filename) {
  if (!filename) return null;
  if (!textureCache.has(filename)) {
    textureCache.set(
      filename,
      textureLoader.loadAsync(`${TF2_URL}/${filename}?v=${DATA_VERSION}`).then((texture) => {
        texture.wrapS = THREE.RepeatWrapping;
        texture.wrapT = THREE.RepeatWrapping;
        // The converted WebP rows and Source model UVs both use a top-left origin.
        // Three.js defaults to a vertical upload flip; disabling it keeps atlas end
        // caps on the cap geometry instead of stamping their circles onto side walls.
        texture.flipY = false;
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
        texture.needsUpdate = true;
        return texture;
      }),
    );
  }
  return textureCache.get(filename);
}

function addShadowMaskToFragment(shader) {
  shader.fragmentShader = shader.fragmentShader.replace(
    '#include <shadowmap_pars_fragment>',
    `#include <shadowmap_pars_fragment>
#include <shadowmask_pars_fragment>`,
  );
}

function applyBakedWorldShadow(material) {
  material.onBeforeCompile = (shader) => {
    addShadowMaskToFragment(shader);
    shader.fragmentShader = shader.fragmentShader.replace(
      'vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;',
      'vec3 outgoingLight = diffuseColor.rgb * mix(0.62, 1.0, getShadowMask());',
    );
  };
  material.customProgramCacheKey = () => 'bsp-baked-light-with-sun-shadow-v1';
}

function applySourceAmbientCube(material, selfIllumMode) {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute vec3 sourceAmbientPX;
attribute vec3 sourceAmbientNX;
attribute vec3 sourceAmbientPY;
attribute vec3 sourceAmbientNY;
attribute vec3 sourceAmbientPZ;
attribute vec3 sourceAmbientNZ;
varying vec3 vSourceAmbient;`,
      )
      .replace(
        '#include <defaultnormal_vertex>',
        `#include <defaultnormal_vertex>
vec3 sourceAmbientNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal);
vec3 sourceAmbientWeights = sourceAmbientNormal * sourceAmbientNormal;
vSourceAmbient =
  sourceAmbientWeights.x * (sourceAmbientNormal.x >= 0.0 ? sourceAmbientPX : sourceAmbientNX) +
  sourceAmbientWeights.y * (sourceAmbientNormal.y >= 0.0 ? sourceAmbientPY : sourceAmbientNY) +
  sourceAmbientWeights.z * (sourceAmbientNormal.z >= 0.0 ? sourceAmbientPZ : sourceAmbientNZ);`,
      );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      `#include <common>
varying vec3 vSourceAmbient;`,
    );
    addShadowMaskToFragment(shader);
    const selfIllumination = selfIllumMode === 'luminance'
      ? ' + diffuseColor.rgb * smoothstep(0.18, 0.65, max(max(sampledDiffuseColor.r, sampledDiffuseColor.g), sampledDiffuseColor.b)) * 0.28'
      : selfIllumMode === 'alpha'
        ? ' + diffuseColor.rgb * sampledDiffuseColor.a * 0.28'
        : '';
    shader.fragmentShader = shader.fragmentShader.replace(
      'vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;',
      `vec3 outgoingLight = diffuseColor.rgb * vSourceAmbient * mix(0.58, 1.0, getShadowMask())${selfIllumination};`,
    );
  };
  material.customProgramCacheKey = () => `source-ambient-cube-shadow-v2:${selfIllumMode}`;
}

async function sourceMaterial(materialKey, category = 'default', lit = false, fog = true, variant = '') {
  const cacheKey = `${lit ? 'prop' : 'world'}:${fog ? 'fog' : 'clear'}:${variant}:${materialKey}`;
  if (materialCache.has(cacheKey)) return materialCache.get(cacheKey);

  const promise = (async () => {
    const source = materialLibrary?.materials?.[materialKey] || {};
    const sourceCategory = source.category || category || 'default';
    const isWorldWater = !lit && sourceCategory === 'water';
    // Material names such as water_pipes and water_machinery are ordinary opaque
    // metal props. Transparency must follow the VMT shader/flags, not a filename.
    // Alpha-tested foliage is a depth-writing cutout; treating it as blended is what
    // caused dozens of tree cards to show through each other in the recording.
    const blended = Boolean(source.transparent) && !source.alphaTest;
    const transparent = blended || sourceCategory === 'glass' || isWorldWater;
    const map = (await loadSourceTexture(source.texture)) ||
      makeTexture(sourceCategory, renderer.capabilities.getMaxAnisotropy());
    const common = {
      map,
      side: !lit || source.doubleSide ? THREE.DoubleSide : THREE.FrontSide,
      fog: fog && !source.noFog,
      transparent,
      opacity: isWorldWater ? 0.76 : sourceCategory === 'glass' && !source.texture ? 0.58 : 1,
      depthWrite: !transparent,
      alphaTest: source.alphaTest ? 0.42 : 0,
    };
    let material;
    if (isWorldWater) {
      // Source water is a shader rather than a flat diffuse texture. A translucent,
      // highlighted surface keeps the channel readable without shipping cubemaps.
      waterTextures.add(map);
      material = new THREE.MeshPhongMaterial({
        ...common,
        vertexColors: true,
        color: 0x9bd7df,
        specular: 0xd9fbff,
        shininess: 95,
      });
    } else if (lit && source.unlit) {
      const color = source.color
        ? new THREE.Color().setRGB(...source.color, THREE.SRGBColorSpace)
        : new THREE.Color(0xffffff);
      material = new THREE.MeshBasicMaterial({ ...common, color });
    } else if (lit) {
      const color = source.color
        ? new THREE.Color().setRGB(...source.color, THREE.SRGBColorSpace)
        : new THREE.Color(0xffffff);
      material = new THREE.MeshLambertMaterial({ ...common, color });
      applySourceAmbientCube(
        material,
        source.selfIllumMode || (source.emissive ? 'alpha' : 'none'),
      );
    } else if (!transparent && !source.unlit && !source.emissive && sourceCategory !== 'light') {
      // The BSP vertex colours already contain VRAD illumination. Lambert is used
      // only to expose Three's shadow coordinates; the shader retains the baked
      // colour and applies the moving sun shadow as a contrast multiplier.
      material = new THREE.MeshLambertMaterial({ ...common, vertexColors: true });
      applyBakedWorldShadow(material);
    } else {
      material = new THREE.MeshBasicMaterial({ ...common, vertexColors: true });
    }
    material.name = materialKey;
    return material;
  })();
  materialCache.set(cacheKey, promise);
  return promise;
}

async function buildMap(buffer, mapData) {
  const { vertexCount, attributes } = mapData;
  const geometry = new THREE.BufferGeometry();
  const positions = new Float32Array(buffer, attributes.position.offset, vertexCount * 3);
  const uvs = new Float32Array(buffer, attributes.uv.offset, vertexCount * 2);
  const colours = new Uint8Array(buffer, attributes.color.offset, vertexCount * 3);

  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setAttribute('color', new THREE.BufferAttribute(colours, 3, true));
  geometry.setDrawRange(0, mapData.visibleVertexCount);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();

  const materials = await Promise.all(
    mapData.groups.map((group) => sourceMaterial(group.material, group.category, false)),
  );
  mapData.groups.forEach((group, index) => geometry.addGroup(group.start, group.count, index));

  mapMesh = new THREE.Mesh(geometry, materials);
  mapMesh.name = mapData.name;
  mapMesh.castShadow = true;
  mapMesh.receiveShadow = true;
  mapMesh.matrixAutoUpdate = false;
  mapMesh.updateMatrix();
  scene.add(mapMesh);

  // A dedicated geometry lets the BVH include collision-only tool faces while the
  // visible mesh keeps its shorter draw range.
  collisionGeometry = new THREE.BufferGeometry();
  collisionGeometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  collisionGeometry.boundsTree = new MeshBVH(collisionGeometry, {
    maxLeafTris: 18,
    indirect: true,
  });
}

const boxTriangleCorners = [
  0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7,
  0, 1, 5, 0, 5, 4, 3, 7, 6, 3, 6, 2,
  0, 4, 6, 0, 6, 2, 1, 3, 7, 1, 7, 5,
];

function modelBounds(model, positions) {
  const bounds = new THREE.Box3();
  const point = new THREE.Vector3();
  for (const mesh of model.meshes) {
    const start = mesh.vertexOffset * 3;
    const end = start + mesh.vertexCount * 3;
    for (let offset = start; offset < end; offset += 3) {
      point.fromArray(positions, offset);
      bounds.expandByPoint(point);
    }
  }
  return bounds;
}

function appendCollisionBox(target, bounds, matrix) {
  const corners = [];
  for (let index = 0; index < 8; index += 1) {
    corners.push(
      new THREE.Vector3(
        index & 1 ? bounds.max.x : bounds.min.x,
        index & 2 ? bounds.max.y : bounds.min.y,
        index & 4 ? bounds.max.z : bounds.min.z,
      ).applyMatrix4(matrix),
    );
  }
  for (const corner of boxTriangleCorners) {
    const point = corners[corner];
    target.push(point.x, point.y, point.z);
  }
}

function isVisualOnlyProp(model) {
  return /models\/props_lights\/light_cone/.test(model) ||
    /models\/props_(forest|camp)\/.*waterfall/.test(model);
}

function foliageTrunkBounds(modelName, model, positions) {
  const points = [];
  const sourceBounds = modelBounds(model, positions);
  for (const mesh of model.meshes) {
    const end = mesh.vertexOffset + mesh.vertexCount;
    for (let index = mesh.vertexOffset; index < end; index += 1) {
      points.push([positions[index * 3], positions[index * 3 + 2]]);
    }
  }

  // Foliage models use large alpha-tested cards. Colliding with those cards would
  // create invisible walls around the canopy, so infer one physical trunk per tree.
  const clusterMatch = /tree.*_(\d+)cluster/.exec(modelName);
  const count = clusterMatch ? Number(clusterMatch[1]) : 1;
  const mean = points.reduce(
    (sum, point) => [sum[0] + point[0] / points.length, sum[1] + point[1] / points.length],
    [0, 0],
  );
  const centroids = [points.reduce((closest, point) => {
    const distance = (point[0] - mean[0]) ** 2 + (point[1] - mean[1]) ** 2;
    return distance < closest.distance ? { point, distance } : closest;
  }, { point: points[0], distance: Infinity }).point.slice()];

  while (centroids.length < count) {
    let furthest = points[0];
    let furthestDistance = -1;
    for (const point of points) {
      const distance = Math.min(...centroids.map((centroid) =>
        (point[0] - centroid[0]) ** 2 + (point[1] - centroid[1]) ** 2));
      if (distance > furthestDistance) {
        furthest = point;
        furthestDistance = distance;
      }
    }
    centroids.push(furthest.slice());
  }

  for (let iteration = 0; iteration < 24; iteration += 1) {
    const sums = centroids.map(() => [0, 0, 0]);
    for (const point of points) {
      let nearest = 0;
      let nearestDistance = Infinity;
      for (let index = 0; index < centroids.length; index += 1) {
        const distance = (point[0] - centroids[index][0]) ** 2 +
          (point[1] - centroids[index][1]) ** 2;
        if (distance < nearestDistance) {
          nearest = index;
          nearestDistance = distance;
        }
      }
      sums[nearest][0] += point[0];
      sums[nearest][1] += point[1];
      sums[nearest][2] += 1;
    }
    let movement = 0;
    for (let index = 0; index < centroids.length; index += 1) {
      if (!sums[index][2]) continue;
      const nextX = sums[index][0] / sums[index][2];
      const nextZ = sums[index][1] / sums[index][2];
      movement = Math.max(
        movement,
        Math.abs(nextX - centroids[index][0]),
        Math.abs(nextZ - centroids[index][1]),
      );
      centroids[index][0] = nextX;
      centroids[index][1] = nextZ;
    }
    if (movement < 0.001) break;
  }

  const halfWidth = 0.42;
  return centroids.map(([x, z]) => new THREE.Box3(
    new THREE.Vector3(x - halfWidth, sourceBounds.min.y, z - halfWidth),
    new THREE.Vector3(x + halfWidth, sourceBounds.max.y, z + halfWidth),
  ));
}

function createModelCollision(modelName, model, positions, indices, sharedPositionAttribute) {
  const geometry = new THREE.BufferGeometry();
  let localBounds;

  if (/models\/props_foliage\/tree/.test(modelName)) {
    const trunks = foliageTrunkBounds(modelName, model, positions);
    const proxyPositions = [];
    const identity = new THREE.Matrix4();
    localBounds = new THREE.Box3();
    for (const bounds of trunks) {
      appendCollisionBox(proxyPositions, bounds, identity);
      localBounds.union(bounds);
    }
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(proxyPositions, 3));
  } else {
    const modelIndices = new Uint32Array(
      model.meshes.reduce((count, mesh) => count + mesh.indexCount, 0),
    );
    let target = 0;
    for (const mesh of model.meshes) {
      const end = mesh.indexOffset + mesh.indexCount;
      for (let offset = mesh.indexOffset; offset < end; offset += 1) {
        modelIndices[target] = indices[offset] + mesh.vertexOffset;
        target += 1;
      }
    }
    geometry.setAttribute('position', sharedPositionAttribute);
    geometry.setIndex(new THREE.BufferAttribute(modelIndices, 1));
    localBounds = modelBounds(model, positions);
  }

  geometry.boundsTree = new MeshBVH(geometry, { maxLeafTris: 18, indirect: true });
  return { geometry, localBounds };
}

function collisionCellKey(x, y, z) {
  return `${x},${y},${z}`;
}

function addPropCollisionRecord(collision, matrix) {
  const worldBounds = collision.localBounds.clone().applyMatrix4(matrix);
  const record = {
    geometry: collision.geometry,
    matrix: matrix.clone(),
    inverse: matrix.clone().invert(),
    worldBounds,
  };
  const minX = Math.floor(worldBounds.min.x / PROP_COLLISION_CELL_SIZE);
  const minY = Math.floor(worldBounds.min.y / PROP_COLLISION_CELL_SIZE);
  const minZ = Math.floor(worldBounds.min.z / PROP_COLLISION_CELL_SIZE);
  const maxX = Math.floor(worldBounds.max.x / PROP_COLLISION_CELL_SIZE);
  const maxY = Math.floor(worldBounds.max.y / PROP_COLLISION_CELL_SIZE);
  const maxZ = Math.floor(worldBounds.max.z / PROP_COLLISION_CELL_SIZE);
  for (let x = minX; x <= maxX; x += 1) {
    for (let y = minY; y <= maxY; y += 1) {
      for (let z = minZ; z <= maxZ; z += 1) {
        const key = collisionCellKey(x, y, z);
        if (!propCollisionCells.has(key)) propCollisionCells.set(key, []);
        propCollisionCells.get(key).push(record);
      }
    }
  }
  propCollisionRecordCount += 1;
}

function propGroupKey(model, skin) {
  return `${model}\u0000${skin}`;
}

const sourceAmbientSides = ['PX', 'NX', 'PY', 'NY', 'PZ', 'NZ'];

function addSourceAmbientAttributes(geometry, encoded, instanceCount) {
  const valid = Array.isArray(encoded) && encoded.length === instanceCount * 18;
  for (let side = 0; side < sourceAmbientSides.length; side += 1) {
    const values = new Uint8Array(instanceCount * 3);
    for (let instance = 0; instance < instanceCount; instance += 1) {
      const target = instance * 3;
      if (valid) {
        const source = instance * 18 + side * 3;
        values[target] = encoded[source];
        values[target + 1] = encoded[source + 1];
        values[target + 2] = encoded[source + 2];
      } else {
        values[target] = 193;
        values[target + 1] = 193;
        values[target + 2] = 198;
      }
    }
    geometry.setAttribute(
      `sourceAmbient${sourceAmbientSides[side]}`,
      new THREE.InstancedBufferAttribute(values, 3, true),
    );
  }
}

function prepareDoorStates(mapData) {
  doorStates.length = 0;
  const statesByGroup = new Map();
  const groups = new Map(
    (mapData.props?.groups || []).map((group) => [propGroupKey(group.model, group.skin), group]),
  );
  for (const door of mapData.props?.doors || []) {
    const key = propGroupKey(door.model, door.skin);
    const group = groups.get(key);
    if (!group || door.instance < 0 || door.instance * 16 + 15 >= group.matrices.length) continue;
    const closedMatrix = new THREE.Matrix4().fromArray(group.matrices, door.instance * 16);
    const offset = new THREE.Vector3().fromArray(door.offset);
    const state = {
      key,
      instance: door.instance,
      closedMatrix,
      matrix: closedMatrix.clone(),
      center: new THREE.Vector3().setFromMatrixPosition(closedMatrix),
      offset,
      distance: Math.max(0.01, offset.length()),
      speed: Math.max(0.1, Number(door.speed) || 3),
      progress: 0,
      open: false,
      meshes: [],
    };
    if (!statesByGroup.has(key)) statesByGroup.set(key, new Map());
    statesByGroup.get(key).set(door.instance, state);
    doorStates.push(state);
  }
  return statesByGroup;
}

async function buildProps(buffer, propsData, mapData) {
  const { attributes, vertexCount, indexCount } = propsData;
  const positions = new Float32Array(buffer, attributes.position.offset, vertexCount * 3);
  const normals = new Int16Array(buffer, attributes.normal.offset, vertexCount * 3);
  const uvs = new Float32Array(buffer, attributes.uv.offset, vertexCount * 2);
  const indices = new Uint32Array(buffer, attributes.index.offset, indexCount);
  const propGroups = [
    ...(mapData.props?.groups || []).map((group) => ({ ...group, skybox: false })),
    ...(mapData.skybox?.groups || []).map((group) => ({ ...group, skybox: true })),
  ];
  const movingDoorsByGroup = prepareDoorStates(mapData);

  const requestedMaterials = new Map();
  for (const group of propGroups) {
    const model = propsData.models[group.model];
    if (!model) continue;
    for (const mesh of model.meshes) {
      const materialKey = mesh.materials[String(group.skin)] || mesh.materials['0'];
      requestedMaterials.set(`${group.skybox}:${materialKey}`, [materialKey, group.skybox]);
    }
  }
  await Promise.all(
    [...requestedMaterials.values()].map(([key, isSkybox]) =>
      sourceMaterial(key, 'default', true, true, isSkybox ? 'skybox' : 'main'),
    ),
  );

  propRoot = new THREE.Group();
  propRoot.name = 'TF2 props';
  skyboxRoot = new THREE.Group();
  skyboxRoot.name = 'TF2 3D skybox';
  const matrix = new THREE.Matrix4();
  const skyboxTransform = new THREE.Matrix4();
  if (mapData.skybox) {
    const scale = mapData.skybox.scale;
    const [x, y, z] = mapData.skybox.origin;
    skyboxTransform.makeScale(scale, scale, scale);
    skyboxTransform.setPosition(-x * scale, -y * scale, -z * scale);
  }

  // Reuse one exact visual-mesh BVH per model, then put lightweight instance records
  // into a spatial hash. This keeps the player outside real prop surfaces without the
  // huge invisible blockers produced by whole-model AABBs (especially pipes, rails,
  // and concave scenery). Only visual effects such as light cones and waterfalls pass
  // through; foliage gets inferred trunk proxies rather than solid alpha-card canopies.
  propCollisionCells.clear();
  propCollisionRecordCount = 0;
  const modelCollisions = new Map();
  const sharedPositionAttribute = new THREE.BufferAttribute(positions, 3);
  for (const group of propGroups) {
    if (group.skybox || isVisualOnlyProp(group.model)) continue;
    const model = propsData.models[group.model];
    if (!model) continue;
    if (!modelCollisions.has(group.model)) {
      modelCollisions.set(
        group.model,
        createModelCollision(group.model, model, positions, indices, sharedPositionAttribute),
      );
    }
    const collision = modelCollisions.get(group.model);
    const movingDoors = group.skybox
      ? null
      : movingDoorsByGroup.get(propGroupKey(group.model, group.skin));
    for (let offset = 0; offset < group.matrices.length; offset += 16) {
      if (movingDoors?.has(offset / 16)) continue;
      matrix.fromArray(group.matrices, offset);
      addPropCollisionRecord(collision, matrix);
    }
  }

  let drawGroups = 0;

  for (const group of propGroups) {
    const model = propsData.models[group.model];
    if (!model) continue;
    const instanceCount = Math.floor(group.matrices.length / 16);
    for (const meshInfo of model.meshes) {
      const geometry = new THREE.BufferGeometry();
      const vertexStart = meshInfo.vertexOffset;
      const vertexEnd = vertexStart + meshInfo.vertexCount;
      geometry.setAttribute(
        'position',
        new THREE.BufferAttribute(positions.subarray(vertexStart * 3, vertexEnd * 3), 3),
      );
      geometry.setAttribute(
        'normal',
        new THREE.BufferAttribute(normals.subarray(vertexStart * 3, vertexEnd * 3), 3, true),
      );
      geometry.setAttribute(
        'uv',
        new THREE.BufferAttribute(uvs.subarray(vertexStart * 2, vertexEnd * 2), 2),
      );
      geometry.setIndex(
        new THREE.BufferAttribute(
          indices.subarray(meshInfo.indexOffset, meshInfo.indexOffset + meshInfo.indexCount),
          1,
        ),
      );
      addSourceAmbientAttributes(geometry, group.ambient, instanceCount);
      geometry.computeBoundingSphere();

      const materialKey = meshInfo.materials[String(group.skin)] || meshInfo.materials['0'];
      const material = await sourceMaterial(
        materialKey,
        'default',
        true,
        true,
        group.skybox ? 'skybox' : 'main',
      );
      const instances = new THREE.InstancedMesh(geometry, material, instanceCount);
      instances.name = `${group.skybox ? '3D skybox · ' : ''}${group.model} · skin ${group.skin}`;
      instances.castShadow =
        !group.skybox && !material.transparent && !isVisualOnlyProp(group.model);
      // Double-sided prop shells still cast onto the world, but do not sample their
      // own shadow map: backfaces otherwise self-shadow through thin/segmented pipe
      // geometry and turn model joints into black cracks.
      instances.receiveShadow =
        !group.skybox &&
        material.isMeshLambertMaterial &&
        material.side !== THREE.DoubleSide;
      // Transparent cards become opaque rectangles under GTAO's normal override.
      // Double-sided Source props are excluded too: the override cannot reproduce
      // their per-material side mode, which exposed backfaces and drew dark rings at
      // the segmented factory-pipe joints. Directional shadows still ground them.
      instances.userData.excludeGTAO =
        group.skybox ||
        material.transparent ||
        material.alphaTest > 0 ||
        material.side === THREE.DoubleSide ||
        isVisualOnlyProp(group.model);
      for (let index = 0; index < instanceCount; index += 1) {
        matrix.fromArray(group.matrices, index * 16);
        if (group.skybox) matrix.premultiply(skyboxTransform);
        instances.setMatrixAt(index, matrix);
      }
      const movingDoors = group.skybox
        ? null
        : movingDoorsByGroup.get(propGroupKey(group.model, group.skin));
      if (movingDoors?.size) {
        instances.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        instances.frustumCulled = false;
        for (const state of movingDoors.values()) state.meshes.push(instances);
      }
      instances.instanceMatrix.needsUpdate = true;
      instances.computeBoundingSphere();
      (group.skybox ? skyboxRoot : propRoot).add(instances);
      drawGroups += 1;
    }
  }
  scene.add(propRoot);
  skyScene.add(skyboxRoot);
  return drawGroups;
}

function queueShadowRefresh() {
  shadowRefreshPending = true;
}

function flushShadowRefresh(now) {
  if (!shadowRefreshPending || now - lastShadowRefresh < SHADOW_REFRESH_INTERVAL) return;
  renderer.shadowMap.needsUpdate = true;
  shadowRefreshPending = false;
  lastShadowRefresh = now;
}

function updateDoors(delta) {
  doorPlayerPosition.addVectors(playerCapsule.start, playerCapsule.end).multiplyScalar(0.5);
  for (const door of doorStates) {
    const horizontalDistance = Math.hypot(
      doorPlayerPosition.x - door.center.x,
      doorPlayerPosition.z - door.center.z,
    );
    const verticalDistance = Math.abs(doorPlayerPosition.y - door.center.y);
    if (door.open) {
      if (horizontalDistance > DOOR_CLOSE_DISTANCE || verticalDistance > 4.5) door.open = false;
    } else if (horizontalDistance < DOOR_OPEN_DISTANCE && verticalDistance < 3.6) {
      door.open = true;
    }

    const target = door.open ? 1 : 0;
    const previous = door.progress;
    const step = (door.speed / door.distance) * delta;
    door.progress = target > door.progress
      ? Math.min(target, door.progress + step)
      : Math.max(target, door.progress - step);
    if (Math.abs(door.progress - previous) < 1e-7) continue;

    const eased = door.progress * door.progress * (3 - 2 * door.progress);
    door.matrix.copy(door.closedMatrix);
    door.matrix.elements[12] += door.offset.x * eased;
    door.matrix.elements[13] += door.offset.y * eased;
    door.matrix.elements[14] += door.offset.z * eased;
    for (const instances of door.meshes) {
      instances.setMatrixAt(door.instance, door.matrix);
      instances.instanceMatrix.needsUpdate = true;
    }
    queueShadowRefresh();
  }
}

function setPlayerFromFeet(feet) {
  playerCapsule.start.set(feet.x, feet.y + PLAYER.radius, feet.z);
  playerCapsule.end.set(feet.x, feet.y + PLAYER.height - PLAYER.radius, feet.z);
  playerCapsule.radius = PLAYER.radius;
  syncCamera();
}

function syncCamera() {
  camera.position.copy(playerCapsule.end);
  camera.position.y += PLAYER.eyeOffset;
  camera.rotation.set(pitch, yaw, 0, 'YXZ');
}

function resetPlayer() {
  velocity.set(0, 0, 0);
  yaw = metadata.spawn.yaw;
  pitch = 0;
  setPlayerFromFeet(spawn);
}

function updateCapsuleBox(box, start, end, radius) {
  box.makeEmpty();
  box.expandByPoint(start);
  box.expandByPoint(end);
  box.min.addScalar(-radius);
  box.max.addScalar(radius);
}

function pushCapsuleOutOfMap() {
  updateCapsuleBox(tempBox, playerCapsule.start, playerCapsule.end, playerCapsule.radius);
  collisionGeometry.boundsTree.shapecast({
    intersectsBounds: (box) => box.intersectsBox(tempBox),
    intersectsTriangle: (triangle) => {
      const distance = triangle.closestPointToSegment(capsuleSegment, trianglePoint, capsulePoint);
      if (distance >= playerCapsule.radius) return;
      const depth = playerCapsule.radius - distance;
      const direction = capsulePoint.sub(trianglePoint);
      if (direction.lengthSq() < 1e-12) {
        triangle.getNormal(direction);
        tempVector3.addVectors(playerCapsule.start, playerCapsule.end).multiplyScalar(0.5);
        if (direction.dot(tempVector3.sub(triangle.a)) < 0) direction.negate();
      } else {
        direction.normalize();
      }
      playerCapsule.start.addScaledVector(direction, depth);
      playerCapsule.end.addScaledVector(direction, depth);
    },
  });
}

function collectNearbyPropCollisions() {
  updateCapsuleBox(tempBox, playerCapsule.start, playerCapsule.end, playerCapsule.radius);
  propCandidates.clear();
  const minX = Math.floor(tempBox.min.x / PROP_COLLISION_CELL_SIZE);
  const minY = Math.floor(tempBox.min.y / PROP_COLLISION_CELL_SIZE);
  const minZ = Math.floor(tempBox.min.z / PROP_COLLISION_CELL_SIZE);
  const maxX = Math.floor(tempBox.max.x / PROP_COLLISION_CELL_SIZE);
  const maxY = Math.floor(tempBox.max.y / PROP_COLLISION_CELL_SIZE);
  const maxZ = Math.floor(tempBox.max.z / PROP_COLLISION_CELL_SIZE);
  for (let x = minX; x <= maxX; x += 1) {
    for (let y = minY; y <= maxY; y += 1) {
      for (let z = minZ; z <= maxZ; z += 1) {
        const records = propCollisionCells.get(collisionCellKey(x, y, z));
        if (records) for (const record of records) propCandidates.add(record);
      }
    }
  }
}

function pushCapsuleOutOfProps() {
  collectNearbyPropCollisions();
  for (const record of propCandidates) {
    if (!record.worldBounds.intersectsBox(tempBox)) continue;
    localCapsuleStart.copy(playerCapsule.start).applyMatrix4(record.inverse);
    localCapsuleEnd.copy(playerCapsule.end).applyMatrix4(record.inverse);
    localCapsuleBefore.copy(localCapsuleStart);
    updateCapsuleBox(localBox, localCapsuleStart, localCapsuleEnd, playerCapsule.radius);

    record.geometry.boundsTree.shapecast({
      intersectsBounds: (box) => box.intersectsBox(localBox),
      intersectsTriangle: (triangle) => {
        const distance = triangle.closestPointToSegment(
          localSegment,
          localTrianglePoint,
          localCapsulePoint,
        );
        if (distance >= playerCapsule.radius) return;
        const depth = playerCapsule.radius - distance;
        localCollisionDirection.subVectors(localCapsulePoint, localTrianglePoint);
        if (localCollisionDirection.lengthSq() < 1e-12) {
          triangle.getNormal(localCollisionDirection);
          localCapsuleMidpoint.addVectors(localCapsuleStart, localCapsuleEnd).multiplyScalar(0.5);
          if (localCollisionDirection.dot(localCapsuleMidpoint.sub(triangle.a)) < 0) {
            localCollisionDirection.negate();
          }
        } else {
          localCollisionDirection.normalize();
        }
        localCapsuleStart.addScaledVector(localCollisionDirection, depth);
        localCapsuleEnd.addScaledVector(localCollisionDirection, depth);
      },
    });

    if (localCapsuleStart.distanceToSquared(localCapsuleBefore) > 1e-12) {
      correctedWorldPoint.copy(localCapsuleStart).applyMatrix4(record.matrix);
      correctedWorldPoint.sub(playerCapsule.start);
      playerCapsule.start.add(correctedWorldPoint);
      playerCapsule.end.add(correctedWorldPoint);
    }
  }
}

function resolveCollisions() {
  const before = tempVector2.copy(playerCapsule.start);
  // Alternating the map and prop solvers prevents a correction from pushing the
  // capsule through an adjacent surface at tight wall/prop seams.
  for (let iteration = 0; iteration < 2; iteration += 1) {
    pushCapsuleOutOfMap();
    pushCapsuleOutOfProps();
  }

  const correction = tempVector.subVectors(playerCapsule.start, before);
  onGround = correction.y > Math.abs(correction.x) * 0.2 + Math.abs(correction.z) * 0.2 + 0.0001;

  if (onGround) {
    if (velocity.y < 0) velocity.y = 0;
  } else if (correction.lengthSq() > 1e-10) {
    tempVector3.copy(correction).normalize();
    const intoSurface = velocity.dot(tempVector3);
    if (intoSurface < 0) velocity.addScaledVector(tempVector3, -intoSurface);
  }
}

function updatePlayer(delta) {
  let forwardAmount = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0);
  let rightAmount = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);
  let running = keys.has('ShiftLeft') || keys.has('ShiftRight');
  const physicalShift = running;
  const controls = window.GX;
  forwardAmount = THREE.MathUtils.clamp(forwardAmount + (controls?.move.y || 0), -1, 1);
  rightAmount = THREE.MathUtils.clamp(rightAmount + (controls?.move.x || 0), -1, 1);

  if (flyMode) {
    const verticalAmount = ((keys.has('Space') || controls?.hold.up) ? 1 : 0) -
      ((physicalShift || controls?.hold.down) ? 1 : 0);
    const input = tempVector.set(0, 0, 0);
    const forward = tempVector2.set(0, 0, -1).applyEuler(camera.rotation);
    const right = tempVector3.set(1, 0, 0).applyAxisAngle(THREE.Object3D.DEFAULT_UP, yaw);
    input.addScaledVector(forward, forwardAmount);
    input.addScaledVector(right, rightAmount);
    input.y += verticalAmount;
    if (input.lengthSq() > 1) input.normalize();

    const boosting = keys.has('KeyV') || controls?.hold.boost;
    const targetSpeed = boosting ? PLAYER.flyBoostSpeed : PLAYER.flySpeed;
    const blend = 1 - Math.exp(-8 * delta);
    velocity.lerp(input.multiplyScalar(targetSpeed), blend);
    jumpQueued = false;
    onGround = false;
  } else {
    running = running || controls?.hold.run;
    const input = tempVector.set(rightAmount, 0, -forwardAmount);
    if (input.lengthSq() > 1) input.normalize();
    input.applyAxisAngle(THREE.Object3D.DEFAULT_UP, yaw);

    const targetSpeed = running ? PLAYER.runSpeed : PLAYER.walkSpeed;
    const targetX = input.x * targetSpeed;
    const targetZ = input.z * targetSpeed;
    const acceleration = onGround ? 15 : 3.2;
    const blend = 1 - Math.exp(-acceleration * delta);
    velocity.x = THREE.MathUtils.lerp(velocity.x, targetX, blend);
    velocity.z = THREE.MathUtils.lerp(velocity.z, targetZ, blend);

    if (jumpQueued && onGround) {
      velocity.y = PLAYER.jumpSpeed;
      onGround = false;
    }
    jumpQueued = false;
    velocity.y -= PLAYER.gravity * delta;
  }

  // Walking is safe at a 60 Hz collision step (less than half a capsule radius per
  // step). Fast flight keeps the original 120 Hz subdivision to prevent tunnelling.
  const physicsStep = flyMode ? 1 / 120 : 1 / 60;
  const steps = Math.max(1, Math.ceil(delta / physicsStep - 1e-6));
  const stepDelta = delta / steps;
  for (let step = 0; step < steps; step += 1) {
    playerCapsule.start.addScaledVector(velocity, stepDelta);
    playerCapsule.end.addScaledVector(velocity, stepDelta);
    resolveCollisions();
  }

  if (playerCapsule.end.y < metadata.bounds.min[1] - 8) resetPlayer();
  syncCamera();
}

function updateHud(now) {
  fpsFrames += 1;
  if (now - fpsTime >= 500) {
    fpsLabel.textContent = Math.round((fpsFrames * 1000) / (now - fpsTime));
    fpsFrames = 0;
    fpsTime = now;
  }

  // Coordinates and status do not need 60 DOM writes per second. Ten updates per
  // second stay visually instant while leaving the main thread free for rendering.
  if (now - lastHudUpdate < 100) return;
  lastHudUpdate = now;
  const sourceScale = metadata.scale;
  const sourceX = Math.round(camera.position.x / sourceScale);
  const sourceY = Math.round(-camera.position.z / sourceScale);
  const sourceZ = Math.round(camera.position.y / sourceScale);
  coordinateLabel.textContent = `${sourceX} / ${sourceY} / ${sourceZ}`;
  const speed = flyMode
    ? Math.hypot(velocity.x, velocity.y, velocity.z)
    : Math.hypot(velocity.x, velocity.z);
  speedLabel.textContent = `${speed.toFixed(1)} m/s`;
  groundLabel.textContent = flyMode ? 'FLY' : onGround ? 'GROUND' : 'AIR';
  modeLabel.textContent = flyMode
    ? rtxMode ? 'FLY + RTX' : 'FLY MODE'
    : rtxMode ? 'RTX MODE' : 'BSP LIVE';
  modeLabel.parentElement.classList.toggle('fly', flyMode);
}

function updateSunShadow() {
  // The old 0.6 m focus grid rerendered every shadow caster up to 10–14 times/sec
  // while running or flying. A 1.5 m grid plus a shared refresh queue keeps the
  // 92 m local shadow volume responsive without turning movement into GPU spikes.
  const x = Math.round(camera.position.x / SHADOW_FOCUS_STEP) * SHADOW_FOCUS_STEP;
  const y = Math.round(camera.position.y / SHADOW_FOCUS_STEP) * SHADOW_FOCUS_STEP;
  const z = Math.round(camera.position.z / SHADOW_FOCUS_STEP) * SHADOW_FOCUS_STEP;
  if (shadowFocus.x === x && shadowFocus.y === y && shadowFocus.z === z) return;
  shadowFocus.set(x, y, z);
  sunTarget.position.copy(shadowFocus);
  sun.position.copy(shadowFocus).add(sunOffset);
  sunTarget.updateMatrixWorld();
  sun.updateMatrixWorld();
  queueShadowRefresh();
}

function animate(now) {
  requestAnimationFrame(animate);
  if (document.hidden) {
    lastTime = now;
    resetAdaptiveSampling(now, true);
    return;
  }

  // Menus and pause overlays do not need a full RTX render at display refresh rate.
  // Keeping the scene at 20 Hz leaves the browser's UI compositor responsive and
  // avoids burning GPU time while gameplay is stopped, without lowering image quality.
  if (!pointerLocked && now - lastIdleRender < IDLE_RENDER_INTERVAL) return;
  if (!pointerLocked) lastIdleRender = now;

  const delta = Math.min((now - lastTime) / 1000, 0.05);
  lastTime = now;
  updateAdaptiveResolution(delta, now);

  window.GX?.frame(delta, now);
  if (ready && pointerLocked) updatePlayer(delta);
  if (ready) {
    updateDoors(delta);
    updateSunShadow();
    flushShadowRefresh(now);
    updateHud(now);
  }
  for (const texture of waterTextures) {
    texture.offset.set(now * 0.000025, Math.sin(now * 0.00045) * 0.025);
  }
  // Source draws the 3D skybox first, then clears depth so playable geometry
  // always covers it. The composer mirrors that order before GTAO, bloom and final
  // tone mapping; disabling RTX mode falls back to the original direct path.
  if (rtxMode) {
    composer.render(delta);
  } else {
    renderer.clear();
    renderer.render(skyScene, camera);
    renderer.clearDepth();
    renderer.render(scene, camera);
  }
}

function requestGamePointer() {
  if (!ready) return;
  hasEntered = true;
  if (window.GX?.touchMode()) {
    window.GX.enterTouch();
  } else {
    canvas.requestPointerLock();
  }
}

enterButton.addEventListener('click', requestGamePointer);
toast.addEventListener('click', requestGamePointer);
canvas.addEventListener('click', () => {
  if (hasEntered && !pointerLocked) requestGamePointer();
});

document.addEventListener('pointerlockchange', () => {
  pointerLocked = document.pointerLockElement === canvas;
  if (pointerLocked) {
    menu.classList.add('hidden');
    toast.classList.remove('show');
    hud.classList.remove('hidden');
    resetAdaptiveSampling(performance.now(), true);
    window.dispatchEvent(new Event('gx-resume'));
  } else if (hasEntered) {
    keys.clear();
    toast.classList.add('show');
    window.dispatchEvent(new Event('gx-pause'));
  }
});

document.addEventListener('mousemove', (event) => {
  if (!pointerLocked) return;
  const sensitivity = window.GX?.sens || 1;
  yaw -= event.movementX * 0.0019 * sensitivity;
  pitch -= event.movementY * 0.0019 * sensitivity;
  pitch = THREE.MathUtils.clamp(pitch, -Math.PI * 0.49, Math.PI * 0.49);
});

document.addEventListener('keydown', (event) => {
  if (
    ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG', 'Space', 'ControlLeft', 'ControlRight',
      'ShiftLeft', 'ShiftRight'].includes(event.code)
  ) {
    event.preventDefault();
  }
  keys.add(event.code);
  if (event.code === 'KeyF' && !event.repeat && ready && pointerLocked) {
    flyMode = !flyMode;
    velocity.set(0, 0, 0);
    jumpQueued = false;
    onGround = false;
  }
  if (event.code === 'KeyG' && !event.repeat && ready && pointerLocked) {
    rtxMode = !rtxMode;
  }
  if (event.code === 'Space' && !event.repeat && !flyMode && pointerLocked) jumpQueued = true;
  if (event.code === 'KeyR' && ready && pointerLocked) resetPlayer();
});

document.addEventListener('keyup', (event) => keys.delete(event.code));

let resizeRequest = 0;
function resizeViewport() {
  resizeRequest = 0;
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  const target = renderQualityMode === 'beauty'
    ? maxRenderPixelRatio()
    : renderQualityMode === 'smooth'
      ? smoothQualityPixelRatio()
      : THREE.MathUtils.clamp(
        renderPixelRatio,
        minRenderPixelRatio(),
        maxRenderPixelRatio(),
      );
  applyRenderPixelRatio(target, 'viewport change');
  renderer.setSize(window.innerWidth, window.innerHeight);
  composer.setSize(window.innerWidth, window.innerHeight);
  resetAdaptiveSampling(performance.now(), true);
}

window.addEventListener('resize', () => {
  if (resizeRequest) cancelAnimationFrame(resizeRequest);
  resizeRequest = requestAnimationFrame(resizeViewport);
});

document.addEventListener('visibilitychange', () => {
  lastTime = performance.now();
  resetAdaptiveSampling(lastTime, true);
});

async function initialise() {
  try {
    setLoading(0.04, 'กำลังอ่านข้อมูลแมพและ TF2 assets...');
    const [metadataResponse, materialResponse, propsResponse] = await Promise.all([
      fetch(`${MAP_URL}.json?v=${DATA_VERSION}`),
      fetch(`${TF2_URL}/materials.json?v=${DATA_VERSION}`),
      fetch(`${TF2_URL}/props.json?v=${DATA_VERSION}`),
    ]);
    if (!metadataResponse.ok) throw new Error(`ไม่พบ metadata ของแมพ (${metadataResponse.status})`);
    if (!materialResponse.ok) throw new Error(`ไม่พบ TF2 materials (${materialResponse.status})`);
    if (!propsResponse.ok) throw new Error(`ไม่พบ TF2 props (${propsResponse.status})`);
    metadata = await metadataResponse.json();
    materialLibrary = await materialResponse.json();
    const propsData = await propsResponse.json();

    setLoading(0.1, 'กำลังโหลด geometry จาก BSP...');
    const mapBuffer = await fetchBinaryWithProgress(`${MAP_URL}.bin?v=${DATA_VERSION}`, (progress) => {
      setLoading(0.1 + progress * 0.2, 'กำลังโหลด geometry จาก BSP...');
    });

    setLoading(0.31, 'กำลังโหลด texture จริงจาก TF2...');
    await new Promise((resolve) => requestAnimationFrame(resolve));
    await buildMap(mapBuffer, metadata);

    setLoading(0.61, 'กำลังโหลดโมเดลของตกแต่ง...');
    const propsBuffer = await fetchBinaryWithProgress(`${TF2_URL}/props.bin?v=${DATA_VERSION}`, (progress) => {
      setLoading(0.61 + progress * 0.22, 'กำลังโหลดโมเดลของตกแต่ง...');
    });
    const propDrawGroups = await buildProps(propsBuffer, propsData, metadata);

    setLoading(0.94, 'กำลังสร้างระบบชน...');
    await new Promise((resolve) => requestAnimationFrame(resolve));
    spawn.fromArray(metadata.spawn.position);
    resetPlayer();
    ready = true;
    window.dispatchEvent(new Event('gx-ready'));

    setLoading(1, 'พร้อมเข้าแมพ');
    const propCount = metadata.props.instanceCount + (metadata.skybox?.instanceCount || 0);
    menuStatus.textContent =
      `${metadata.stats.visibleTriangles.toLocaleString()} MAP TRIANGLES · ` +
      `${propCount.toLocaleString()} PROPS · RTX FX ON · พร้อมเล่น`;
    console.info(
      `Loaded ${materialLibrary.stats.textures} TF2 textures, ${propDrawGroups} draw groups, ` +
      `and ${propCollisionRecordCount} exact prop collision instances`,
    );
    setTimeout(() => {
      loadingScreen.classList.add('hidden');
      menu.classList.remove('hidden');
    }, 360);
  } catch (error) {
    console.error(error);
    loadingLabel.textContent = 'โหลดแมพไม่สำเร็จ';
    loadingPercent.textContent = '!';
    menuStatus.textContent = error.message;
  }
}

// Stable bridge used by the explorer UI/systems imported from the user-provided
// add-flight-and-ui-systems package. The rendering and collision implementation
// remains in this source module instead of committing the package's minified engine.
window.GX = (() => {
  const emit = (name) => window.dispatchEvent(new Event(name));
  const api = {
    hold: { up: false, down: false, run: false, boost: false },
    move: { x: 0, y: 0 },
    sens: 1,
    touch: false,
    THREE,
    world: {
      scene,
      sky: skyScene,
      camera,
      renderer,
      sun,
      sunTarget,
      sunOffset,
      sunPos: shadowFocus,
      sunSky: skySun,
      bloom: bloomPass,
      hemis: hemisphereLights,
    },
    Rf: PLAYER,
    addCollider(geometry, bounds) {
      geometry.boundsTree = new MeshBVH(geometry, { maxLeafTris: 12, indirect: true });
      addPropCollisionRecord({ geometry, localBounds: bounds }, new THREE.Matrix4());
    },
    forceShadow() {
      shadowFocus.x = Number.POSITIVE_INFINITY;
      queueShadowRefresh();
    },
    touchMode() {
      return api.touch;
    },
    enterTouch() {
      pointerLocked = true;
      menu.classList.add('hidden');
      toast.classList.remove('show');
      hud.classList.remove('hidden');
      resetAdaptiveSampling(performance.now(), true);
      emit('gx-resume');
    },
    resume() {
      requestGamePointer();
    },
    pause() {
      if (!pointerLocked) {
        emit('gx-pause');
        return;
      }
      if (api.touch) {
        pointerLocked = false;
        keys.clear();
        api.clearInput();
        emit('gx-pause');
      } else {
        document.exitPointerLock();
      }
    },
    toMenu() {
      hasEntered = false;
      pointerLocked = false;
      keys.clear();
      api.clearInput();
      if (document.pointerLockElement) document.exitPointerLock();
      hud.classList.add('hidden');
      menu.classList.remove('hidden');
      emit('gx-menu');
    },
    clearInput() {
      api.hold.up = false;
      api.hold.down = false;
      api.hold.run = false;
      api.hold.boost = false;
      api.move.x = 0;
      api.move.y = 0;
    },
    respawn() {
      resetPlayer();
    },
    setFlying(value) {
      const next = Boolean(value);
      if (flyMode === next) return;
      flyMode = next;
      velocity.set(0, 0, 0);
      jumpQueued = false;
      onGround = false;
    },
    toggleRtx() {
      rtxMode = !rtxMode;
    },
    setRenderQuality(value) {
      applyRenderQualityMode(value);
    },
    setFov(value) {
      camera.fov = value;
      camera.updateProjectionMatrix();
    },
    look(dx, dy) {
      yaw -= dx;
      pitch -= dy;
      pitch = THREE.MathUtils.clamp(pitch, -Math.PI * 0.49, Math.PI * 0.49);
    },
    teleport(x, y, z, nextYaw) {
      velocity.set(0, 0, 0);
      onGround = false;
      setPlayerFromFeet(new THREE.Vector3(x, y, z));
      if (typeof nextYaw === 'number') yaw = nextYaw;
      syncCamera();
      api.forceShadow();
    },
    addVelocityY(value) {
      velocity.y = Math.max(velocity.y, value);
    },
    state() {
      return {
        ready,
        playing: pointerLocked,
        active: hasEntered,
        flying: flyMode,
        grounded: onGround,
        rtx: rtxMode,
        quality: renderQualityMode,
        renderScale: renderPixelRatio,
        x: camera.position.x,
        y: playerCapsule.start.y - PLAYER.radius,
        z: camera.position.z,
        eyeY: camera.position.y,
        vx: velocity.x,
        vy: velocity.y,
        vz: velocity.z,
        yaw,
        pitch,
        spawn: metadata ? metadata.spawn : null,
      };
    },
    frame(delta, now) {
      api.onFrame?.(delta, now);
    },
    onFrame: undefined,
  };
  return api;
})();

requestAnimationFrame(animate);
initialise();
