import * as THREE from 'three';
import { Capsule } from 'three/addons/math/Capsule.js';
import { MeshBVH } from 'three-mesh-bvh';
import './style.css';

const MAP_URL = `${import.meta.env.BASE_URL}maps/cp_gorge_reborn_rc3c`;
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
scene.background = new THREE.Color(0x8ba9b5);
scene.fog = new THREE.FogExp2(0x708c94, 0.0055);

const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.035, 650);
camera.rotation.order = 'YXZ';
scene.add(camera);

let metadata;
let mapMesh;
let collisionGeometry;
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

function makeMaterials(categories) {
  const maxAnisotropy = renderer.capabilities.getMaxAnisotropy();
  return categories.map((category) => {
    const transparent = category === 'glass' || category === 'water';
    const material = new THREE.MeshBasicMaterial({
      map: makeTexture(category, maxAnisotropy),
      vertexColors: true,
      side: THREE.DoubleSide,
      fog: true,
      transparent,
      opacity: category === 'glass' ? 0.55 : category === 'water' ? 0.78 : 1,
      depthWrite: !transparent,
      alphaTest: category === 'glass' ? 0.03 : 0,
    });
    material.name = category;
    return material;
  });
}

function buildMap(buffer, mapData) {
  const { vertexCount, attributes } = mapData;
  const geometry = new THREE.BufferGeometry();
  const positions = new Float32Array(buffer, attributes.position.offset, vertexCount * 3);
  const uvs = new Float32Array(buffer, attributes.uv.offset, vertexCount * 2);
  const colours = new Uint8Array(buffer, attributes.color.offset, vertexCount * 3);

  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setAttribute('color', new THREE.BufferAttribute(colours, 3, true));
  geometry.setDrawRange(0, mapData.visibleVertexCount);
  geometry.computeBoundingSphere();

  const categories = [...new Set(mapData.groups.map((group) => group.material))];
  const materials = makeMaterials(categories);
  const categoryIndex = new Map(categories.map((category, index) => [category, index]));
  for (const group of mapData.groups) {
    geometry.addGroup(group.start, group.count, categoryIndex.get(group.material));
  }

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

  collisionGeometry.boundsTree.shapecast({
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
    setLoading(0.05, 'กำลังอ่านข้อมูลแมพ...');
    const metadataResponse = await fetch(`${MAP_URL}.json`);
    if (!metadataResponse.ok) throw new Error(`ไม่พบ metadata ของแมพ (${metadataResponse.status})`);
    metadata = await metadataResponse.json();

    setLoading(0.12, 'กำลังโหลด geometry จาก BSP...');
    const buffer = await fetchBinaryWithProgress(`${MAP_URL}.bin`, (progress) => {
      setLoading(0.12 + progress * 0.68, 'กำลังโหลด geometry จาก BSP...');
    });

    setLoading(0.84, 'กำลังสร้างฉากและวัสดุ...');
    await new Promise((resolve) => requestAnimationFrame(resolve));
    buildMap(buffer, metadata);

    setLoading(0.94, 'กำลังสร้างระบบชน...');
    await new Promise((resolve) => requestAnimationFrame(resolve));
    spawn.fromArray(metadata.spawn.position);
    resetPlayer();
    ready = true;

    setLoading(1, 'พร้อมเข้าแมพ');
    menuStatus.textContent = `${metadata.stats.visibleTriangles.toLocaleString()} TRIANGLES · พร้อมเล่น`;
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
