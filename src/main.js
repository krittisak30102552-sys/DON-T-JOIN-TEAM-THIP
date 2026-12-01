import * as THREE from 'three';
import { Capsule } from 'three/addons/math/Capsule.js';
import { MeshBVH } from 'three-mesh-bvh';
import './style.css';

const MAP_URL = `${import.meta.env.BASE_URL}maps/cp_gorge_reborn_rc3c`;
const TF2_URL = `${import.meta.env.BASE_URL}tf2`;
const DATA_VERSION = '2026-12-01-clip-fix';
const PLAYER = {
  radius: 0.34,
  height: 1.72,
  eyeOffset: 0.12,
  walkSpeed: 5.4,
  runSpeed: 8.4,
  jumpSpeed: 7.4,
  gravity: 23,
};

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
const fpsLabel = document.querySelector('#fps');

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0x708c94, 0.0055);
const skyScene = new THREE.Scene();
skyScene.background = new THREE.Color(0x8ba9b5);
skyScene.fog = new THREE.Fog(0x78859e, 0, 508);
renderer.autoClear = false;

const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.035, 650);
camera.rotation.order = 'YXZ';
scene.add(new THREE.HemisphereLight(0xd8e8e9, 0x5a4639, 1.75));
skyScene.add(new THREE.HemisphereLight(0xd8e8e9, 0x5a4639, 1.75));
const sun = new THREE.DirectionalLight(0xffe5bd, 1.35);
sun.position.set(-70, 110, 35);
scene.add(sun);
const skySun = sun.clone();
skyScene.add(skySun);

let metadata;
let materialLibrary;
let mapMesh;
let collisionGeometry;
let propCollisionGeometry;
let propRoot;
let skyboxRoot;
let ready = false;
let hasEntered = false;
let pointerLocked = false;
let onGround = false;
let yaw = 0;
let pitch = 0;
let jumpQueued = false;
let lastTime = performance.now();
let fpsTime = lastTime;
let fpsFrames = 0;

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
      textureLoader.loadAsync(`${TF2_URL}/${filename}`).then((texture) => {
        texture.wrapS = THREE.RepeatWrapping;
        texture.wrapT = THREE.RepeatWrapping;
        // Source model/BSP UVs and decoded VTF pixels both use a top-left origin.
        // Three.js flips uploaded images by default, which made foliage sample the
        // wrong half of its atlas and produced the torn black/white cards on video.
        texture.flipY = false;
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
        return texture;
      }),
    );
  }
  return textureCache.get(filename);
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
        ? new THREE.Color().setRGB(...source.color)
        : new THREE.Color(0xffffff);
      material = new THREE.MeshBasicMaterial({ ...common, color });
    } else if (lit) {
      const color = source.color
        ? new THREE.Color().setRGB(...source.color)
        : new THREE.Color(source.emissive ? 0xffffff : 0xd8d8d8);
      material = new THREE.MeshLambertMaterial({
        ...common,
        color,
        emissive: source.emissive ? 0x777166 : 0x000000,
      });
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

function forceSceneryCollision(model) {
  return /models\/props_forest\/(cliff|rock)/.test(model) ||
    /models\/props_foliage\/tree_pine01_(4|8)cluster/.test(model);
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

  // The BSP records which props use VPhysics collision. Coarse oriented boxes are
  // enough to keep the player camera outside their meshes without expanding 1.7M
  // instanced triangles into another heavyweight runtime stream.
  const collisionPositions = [];
  const boundsCache = new Map();
  for (const group of propGroups) {
    if (group.skybox) continue;
    const collisionMatrices = forceSceneryCollision(group.model)
      ? group.matrices
      : group.collisionMatrices || [];
    if (!collisionMatrices.length) continue;
    const model = propsData.models[group.model];
    if (!model) continue;
    if (!boundsCache.has(group.model)) boundsCache.set(group.model, modelBounds(model, positions));
    const bounds = boundsCache.get(group.model);
    for (let offset = 0; offset < collisionMatrices.length; offset += 16) {
      matrix.fromArray(collisionMatrices, offset);
      appendCollisionBox(collisionPositions, bounds, matrix);
    }
  }
  propCollisionGeometry = new THREE.BufferGeometry();
  propCollisionGeometry.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(collisionPositions, 3),
  );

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
      for (let index = 0; index < instanceCount; index += 1) {
        matrix.fromArray(group.matrices, index * 16);
        if (group.skybox) matrix.premultiply(skyboxTransform);
        instances.setMatrixAt(index, matrix);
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

function resolveCollisions() {
  const before = tempVector2.copy(playerCapsule.start);
  tempBox.makeEmpty();
  tempBox.expandByPoint(playerCapsule.start);
  tempBox.expandByPoint(playerCapsule.end);
  tempBox.min.addScalar(-playerCapsule.radius);
  tempBox.max.addScalar(playerCapsule.radius);

  const geometries = [collisionGeometry, propCollisionGeometry].filter(
    (geometry) => geometry?.boundsTree,
  );
  for (const geometry of geometries) {
    geometry.boundsTree.shapecast({
      intersectsBounds: (box) => box.intersectsBox(tempBox),
      intersectsTriangle: (triangle) => {
        const distance = triangle.closestPointToSegment(capsuleSegment, trianglePoint, capsulePoint);
        if (distance < playerCapsule.radius) {
          const depth = playerCapsule.radius - distance;
          const direction = capsulePoint.sub(trianglePoint).normalize();
          playerCapsule.start.addScaledVector(direction, depth);
          playerCapsule.end.addScaledVector(direction, depth);
        }
      },
    });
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
  const forwardAmount = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0);
  const rightAmount = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);
  const input = tempVector.set(rightAmount, 0, -forwardAmount);
  if (input.lengthSq() > 1) input.normalize();
  input.applyAxisAngle(THREE.Object3D.DEFAULT_UP, yaw);

  const running = keys.has('ShiftLeft') || keys.has('ShiftRight');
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

  const steps = Math.max(1, Math.ceil(delta / (1 / 120)));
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
  const sourceScale = metadata.scale;
  const sourceX = Math.round(camera.position.x / sourceScale);
  const sourceY = Math.round(-camera.position.z / sourceScale);
  const sourceZ = Math.round(camera.position.y / sourceScale);
  coordinateLabel.textContent = `${sourceX} / ${sourceY} / ${sourceZ}`;
  speedLabel.textContent = `${Math.hypot(velocity.x, velocity.z).toFixed(1)} m/s`;
  groundLabel.textContent = onGround ? 'GROUND' : 'AIR';

  fpsFrames += 1;
  if (now - fpsTime >= 500) {
    fpsLabel.textContent = Math.round((fpsFrames * 1000) / (now - fpsTime));
    fpsFrames = 0;
    fpsTime = now;
  }
}

function animate(now) {
  requestAnimationFrame(animate);
  const delta = Math.min((now - lastTime) / 1000, 0.05);
  lastTime = now;

  if (ready && pointerLocked) updatePlayer(delta);
  if (ready) updateHud(now);
  for (const texture of waterTextures) {
    texture.offset.set(now * 0.000025, Math.sin(now * 0.00045) * 0.025);
  }
  // Source draws the 3D skybox first, then clears depth so playable geometry
  // always covers it. Keeping the two scenes separate prevents skycards from
  // cutting through distant buildings even when their transformed depth is nearer.
  renderer.clear();
  renderer.render(skyScene, camera);
  renderer.clearDepth();
  renderer.render(scene, camera);
}

function requestGamePointer() {
  if (!ready) return;
  hasEntered = true;
  canvas.requestPointerLock();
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
  } else if (hasEntered) {
    keys.clear();
    toast.classList.add('show');
  }
});

document.addEventListener('mousemove', (event) => {
  if (!pointerLocked) return;
  yaw -= event.movementX * 0.0019;
  pitch -= event.movementY * 0.0019;
  pitch = THREE.MathUtils.clamp(pitch, -Math.PI * 0.49, Math.PI * 0.49);
});

document.addEventListener('keydown', (event) => {
  if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ShiftLeft', 'ShiftRight'].includes(event.code)) {
    event.preventDefault();
  }
  keys.add(event.code);
  if (event.code === 'Space' && !event.repeat) jumpQueued = true;
  if (event.code === 'KeyR' && ready) resetPlayer();
});

document.addEventListener('keyup', (event) => keys.delete(event.code));

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
  renderer.setSize(window.innerWidth, window.innerHeight);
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
    const mapBuffer = await fetchBinaryWithProgress(`${MAP_URL}.bin`, (progress) => {
      setLoading(0.1 + progress * 0.2, 'กำลังโหลด geometry จาก BSP...');
    });

    setLoading(0.31, 'กำลังโหลด texture จริงจาก TF2...');
    await new Promise((resolve) => requestAnimationFrame(resolve));
    await buildMap(mapBuffer, metadata);

    setLoading(0.61, 'กำลังโหลดโมเดลของตกแต่ง...');
    const propsBuffer = await fetchBinaryWithProgress(`${TF2_URL}/props.bin`, (progress) => {
      setLoading(0.61 + progress * 0.22, 'กำลังโหลดโมเดลของตกแต่ง...');
    });
    const propDrawGroups = await buildProps(propsBuffer, propsData, metadata);

    setLoading(0.94, 'กำลังสร้างระบบชน...');
    await new Promise((resolve) => requestAnimationFrame(resolve));
    if (propCollisionGeometry.getAttribute('position').count) {
      propCollisionGeometry.boundsTree = new MeshBVH(propCollisionGeometry, {
        maxLeafTris: 12,
        indirect: true,
      });
    }
    spawn.fromArray(metadata.spawn.position);
    resetPlayer();
    ready = true;

    setLoading(1, 'พร้อมเข้าแมพ');
    const propCount = metadata.props.instanceCount + (metadata.skybox?.instanceCount || 0);
    menuStatus.textContent =
      `${metadata.stats.visibleTriangles.toLocaleString()} MAP TRIANGLES · ` +
      `${propCount.toLocaleString()} PROPS · พร้อมเล่น`;
    console.info(
      `Loaded ${materialLibrary.stats.textures} TF2 textures and ${propDrawGroups} instanced prop draw groups`,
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

requestAnimationFrame(animate);
initialise();
