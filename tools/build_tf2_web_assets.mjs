#!/usr/bin/env node
/**
 * Turn the selectively extracted TF2 VMT/VTF/MDL/VVD/VTX files into compact web
 * assets. Raw Valve files stay in the ignored input folder; the site gets WebP
 * textures plus one instanced-prop geometry stream.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';

const ROOT = path.resolve(process.argv[2] || 'tf2_assets_for_gorge');
const OUTPUT = path.resolve(process.argv[3] || 'public/tf2');
const MAP_METADATA = path.resolve(process.argv[4] || 'public/maps/cp_gorge_reborn_rc3c.json');
const SOURCE_SCALE = 0.0254;

const sourceModule = pathToFileURL(path.resolve('node_modules/@gmvjs/source1/dist/mdl.js'));
const vtfModule = pathToFileURL(path.resolve('node_modules/@gmvjs/source1/dist/vtf.js'));
const { loadSource } = await import(sourceModule);
const { decodeVTF } = await import(vtfModule);

function normalise(value) {
  return value.replaceAll('\\', '/').replace(/^\/+/, '').replace(/\/+/g, '/').toLowerCase();
}

function ensureExtension(value, extension) {
  const clean = normalise(value);
  return clean.endsWith(extension) ? clean : `${clean}${extension}`;
}

function sourceAsset(value, extension) {
  const clean = normalise(value);
  const rooted = clean.startsWith('materials/') ? clean : `materials/${clean}`;
  return ensureExtension(rooted, extension);
}

function readArrayBuffer(filename) {
  const data = fs.readFileSync(filename);
  return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
}

function walk(directory, extension) {
  const output = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const filename = path.join(directory, entry.name);
    if (entry.isDirectory()) output.push(...walk(filename, extension));
    else if (!extension || filename.toLowerCase().endsWith(extension)) output.push(filename);
  }
  return output;
}

function relativeAsset(filename) {
  return normalise(path.relative(ROOT, filename));
}

function cString(bytes, offset, max = 512) {
  let end = offset;
  const limit = Math.min(bytes.length, offset + max);
  while (end < limit && bytes[end] !== 0) end += 1;
  return new TextDecoder().decode(bytes.subarray(offset, end));
}

function tokenise(text) {
  const clean = text.replace(/\/\/.*$/gm, '');
  const tokens = [];
  const pattern = /"([^"\\]*(?:\\.[^"\\]*)*)"|([{}])|([^\s{}"]+)/g;
  for (const match of clean.matchAll(pattern)) tokens.push(match[1] ?? match[2] ?? match[3]);
  return tokens;
}

const vmtFiles = new Map(
  walk(path.join(ROOT, 'materials'), '.vmt').map((filename) => [relativeAsset(filename), filename]),
);
const vtfFiles = new Map(
  walk(path.join(ROOT, 'materials'), '.vtf').map((filename) => [relativeAsset(filename), filename]),
);

const parsedVmt = new Map();
function parseVmt(materialPath, stack = new Set()) {
  const key = sourceAsset(materialPath, '.vmt');
  if (parsedVmt.has(key)) return parsedVmt.get(key);
  if (stack.has(key)) return { shader: '', values: new Map(), missing: true };
  stack.add(key);

  const filename = vmtFiles.get(key);
  if (!filename) {
    const missing = { shader: '', values: new Map(), missing: true };
    parsedVmt.set(key, missing);
    return missing;
  }

  const tokens = tokenise(fs.readFileSync(filename, 'utf8'));
  const shader = (tokens.find((token) => token !== '{' && token !== '}') || '').toLowerCase();
  const local = new Map();
  let include = '';
  for (let index = 0; index + 1 < tokens.length; index += 1) {
    const name = tokens[index].toLowerCase();
    const value = tokens[index + 1];
    if (value === '{' || value === '}') continue;
    if (name === 'include' || name === '$include') include = sourceAsset(value, '.vmt');
    else if (name.startsWith('$') || name.startsWith('%')) local.set(name, value);
  }

  const inherited = include ? parseVmt(include, stack) : null;
  const values = new Map(inherited?.values || []);
  for (const [name, value] of local) values.set(name, value);
  const result = {
    shader: shader === 'patch' && inherited ? inherited.shader : shader,
    values,
    missing: false,
  };
  parsedVmt.set(key, result);
  stack.delete(key);
  return result;
}

function truthy(value) {
  return value !== undefined && !['0', 'false', 'no', ''].includes(String(value).toLowerCase());
}

function colourValue(value) {
  if (!value) return null;
  const channels = String(value)
    .replace(/[\[\]{}]/g, ' ')
    .trim()
    .split(/\s+/)
    .slice(0, 3)
    .map(Number);
  if (channels.length !== 3 || channels.some((channel) => !Number.isFinite(channel))) return null;
  return channels.map((channel) => Math.max(0, Math.min(1, channel > 1 ? channel / 255 : channel)));
}

function categoryFor(value) {
  const name = value.toLowerCase();
  // A water directory denotes a surface material; names such as water_pipes,
  // water_barrel and water_machinery are opaque props and must not be blended.
  if (name.includes('/water/')) return 'water';
  if (name.includes('glass')) return 'glass';
  if (name.includes('foliage') || name.includes('grass') || name.includes('tree')) return 'grass';
  if (['dirt', 'rock', 'gravel', 'sand', 'cliff'].some((token) => name.includes(token))) return 'earth';
  if (name.includes('brick')) return 'brick';
  if (['metal', 'pipe', 'grate', 'rail', 'ibeam'].some((token) => name.includes(token))) return 'metal';
  if (name.includes('wood') || name.includes('plank')) return 'wood';
  if (name.includes('light')) return 'light';
  if (name.includes('sign')) return 'sign';
  if (['concrete', 'computer', 'wall'].some((token) => name.includes(token))) return 'concrete';
  return 'default';
}

function inspectMaterial(materialPath, fallbackCategory = '') {
  const key = sourceAsset(materialPath, '.vmt');
  const parsed = parseVmt(key);
  const base = parsed.values.get('$basetexture');
  const texture = base ? sourceAsset(base, '.vtf') : '';
  const shader = parsed.shader;
  const transparent =
    truthy(parsed.values.get('$translucent')) ||
    truthy(parsed.values.get('$additive')) ||
    ['water', 'refract'].includes(shader);
  const alphaTest = truthy(parsed.values.get('$alphatest'));
  return {
    key,
    shader,
    texture,
    transparent,
    alphaTest,
    doubleSide: truthy(parsed.values.get('$nocull')) || alphaTest,
    emissive: truthy(parsed.values.get('$selfillum')) || shader === 'unlitgeneric',
    unlit: shader === 'unlitgeneric',
    noFog: truthy(parsed.values.get('$nofog')),
    color: colourValue(parsed.values.get('$color2') || parsed.values.get('$color')),
    category: fallbackCategory || categoryFor(key),
    missing: parsed.missing,
  };
}

function parseMdlMetadata(mdlBuffer) {
  const view = new DataView(mdlBuffer);
  const bytes = new Uint8Array(mdlBuffer);
  const int = (offset) => view.getInt32(offset, true);
  const int16 = (offset) => view.getInt16(offset, true);
  const textureCount = int(204);
  const textureOffset = int(208);
  const directoryCount = int(212);
  const directoryOffset = int(216);
  const skinReferenceCount = int(220);
  const skinFamilyCount = int(224);
  const skinOffset = int(228);
  const bodyCount = int(232);
  const bodyOffset = int(236);

  const textures = [];
  for (let index = 0; index < textureCount; index += 1) {
    const structure = textureOffset + index * 64;
    textures.push(normalise(cString(bytes, structure + int(structure), 256)));
  }
  const directories = [];
  for (let index = 0; index < directoryCount; index += 1) {
    directories.push(normalise(cString(bytes, int(directoryOffset + index * 4), 256)));
  }

  const skins = [];
  for (let family = 0; family < Math.max(1, skinFamilyCount); family += 1) {
    const references = [];
    for (let index = 0; index < skinReferenceCount; index += 1) {
      references.push(int16(skinOffset + (family * skinReferenceCount + index) * 2));
    }
    skins.push(references);
  }

  const meshMaterials = new Map();
  for (let body = 0; body < bodyCount; body += 1) {
    const part = bodyOffset + body * 16;
    const modelCount = int(part + 4);
    if (!modelCount) continue;
    const model = part + int(part + 12);
    const meshCount = int(model + 72);
    const meshOffset = model + int(model + 76);
    for (let mesh = 0; mesh < meshCount; mesh += 1) {
      meshMaterials.set(`${body}/${mesh}`, int(meshOffset + mesh * 116));
    }
  }

  const materialPaths = (meshName, requestedSkin) => {
    const match = /body (\d+) \/ mesh (\d+)/.exec(meshName);
    const materialReference = match ? meshMaterials.get(`${match[1]}/${match[2]}`) ?? 0 : 0;
    const family = skins[requestedSkin] || skins[0] || [];
    const textureIndex = family[materialReference] ?? materialReference;
    const textureName = textures[textureIndex] || textures[materialReference] || '';
    const roots = directories.length ? directories : [''];
    return roots.map((directory) =>
      sourceAsset(`${directory}${directory && !directory.endsWith('/') ? '/' : ''}${textureName}`, '.vmt'),
    );
  };

  return { materialPaths, skinFamilyCount };
}

function selectExistingMaterial(paths) {
  return paths.find((value) => vmtFiles.has(value)) || paths[0] || 'materials/dev/dev_measuregeneric01.vmt';
}

function hashName(value) {
  return crypto.createHash('sha1').update(value).digest('hex').slice(0, 16);
}

function restoreCapturePointReflection(image, neutral) {
  // Team capture-point skins are mostly black because Source expects their env_cubemap
  // to reveal the metal underneath. The web renderer has no cubemap atlas, so retain
  // the red/blue glow and alpha self-illumination mask while restoring the neutral
  // metal albedo as a conservative reflection fallback.
  if (image.width !== neutral.width || image.height !== neutral.height) return image;
  const rgba = Buffer.from(image.rgba);
  for (let offset = 0; offset < rgba.length; offset += 4) {
    for (let channel = 0; channel < 3; channel += 1) {
      rgba[offset + channel] = Math.max(
        rgba[offset + channel],
        Math.round(neutral.rgba[offset + channel] * 0.9),
      );
    }
    // Lossy WebP is allowed to discard RGB under transparent pixels. Make this
    // special fallback opaque and derive its glow from luminance in the shader.
    rgba[offset + 3] = 255;
  }
  return { ...image, rgba };
}

async function cleanOilDrumAtlas(image) {
  // The original oil-drum atlas stores two circular end caps above the rectangular
  // body panel. Browser/image row conventions have varied across loaders and can put
  // those circles on the side wall. Build a vertically symmetric atlas exclusively
  // from the genuine TF2 body paint so either upload orientation stays hole-free.
  const top = Math.round(image.height * 0.36);
  const cropWidth = Math.round(image.width * 0.78);
  const halfHeight = Math.ceil(image.height / 2);
  const half = await sharp(image.rgba, {
    raw: { width: image.width, height: image.height, channels: 4 },
  })
    .extract({ left: 0, top, width: cropWidth, height: image.height - top })
    .resize(image.width, halfHeight, { fit: 'fill' })
    .raw()
    .toBuffer();
  const rgba = Buffer.alloc(image.width * image.height * 4);
  const stride = image.width * 4;
  for (let y = 0; y < image.height; y += 1) {
    const sourceY = y < halfHeight ? y : image.height - 1 - y;
    half.copy(rgba, y * stride, sourceY * stride, (sourceY + 1) * stride);
  }
  return { ...image, rgba };
}

const mapMetadata = JSON.parse(fs.readFileSync(MAP_METADATA, 'utf8'));
const propGroups = [
  ...(mapMetadata.props?.groups || []),
  ...(mapMetadata.skybox?.groups || []),
];
const skinsByModel = new Map();
for (const group of propGroups) {
  const model = normalise(group.model);
  if (!skinsByModel.has(model)) skinsByModel.set(model, new Set());
  skinsByModel.get(model).add(Number(group.skin) || 0);
}

fs.rmSync(OUTPUT, { recursive: true, force: true });
fs.mkdirSync(path.join(OUTPUT, 'textures'), { recursive: true });

const positions = [];
const normals = [];
const uvs = [];
const indices = [];
const models = {};
const usedMaterials = new Map();
let modelFailures = [];

function rememberMaterial(materialPath, category = '') {
  const inspected = inspectMaterial(materialPath, category);
  const existing = usedMaterials.get(inspected.key);
  if (!existing || (!existing.category && category)) usedMaterials.set(inspected.key, inspected);
  return inspected.key;
}

for (const group of mapMetadata.groups) rememberMaterial(group.material, group.category);

console.log(`[1/4] Converting ${skinsByModel.size} Source models...`);
for (const [modelPath, usedSkins] of [...skinsByModel].sort(([left], [right]) => left.localeCompare(right))) {
  const mdlFilename = path.join(ROOT, ...modelPath.split('/'));
  const baseFilename = mdlFilename.slice(0, -4);
  try {
    const mdlBuffer = readArrayBuffer(mdlFilename);
    const model = loadSource(
      mdlBuffer,
      readArrayBuffer(`${baseFilename}.vvd`),
      readArrayBuffer(`${baseFilename}.dx90.vtx`),
    );
    const sourceInfo = parseMdlMetadata(mdlBuffer);
    const modelMeshes = [];

    for (const mesh of model.meshes) {
      const vertexOffset = positions.length / 3;
      const indexOffset = indices.length;
      for (let index = 0; index < mesh.vertexCount; index += 1) {
        positions.push(
          mesh.pos[index * 3] * SOURCE_SCALE,
          mesh.pos[index * 3 + 2] * SOURCE_SCALE,
          -mesh.pos[index * 3 + 1] * SOURCE_SCALE,
        );
        normals.push(
          Math.round(Math.max(-1, Math.min(1, mesh.nor[index * 3])) * 32767),
          Math.round(Math.max(-1, Math.min(1, mesh.nor[index * 3 + 2])) * 32767),
          Math.round(Math.max(-1, Math.min(1, -mesh.nor[index * 3 + 1])) * 32767),
        );
        uvs.push(mesh.uv[index * 2], mesh.uv[index * 2 + 1]);
      }
      // Source VTX strips use the opposite front-face winding from Three.js. Keeping
      // the order verbatim makes nearly every outward surface get culled and exposes
      // the far interior faces, which looks like a translucent or hollow prop.
      for (let index = 0; index < mesh.indices.length; index += 3) {
        indices.push(mesh.indices[index], mesh.indices[index + 2], mesh.indices[index + 1]);
      }

      const materials = {};
      for (const skin of usedSkins) {
        const selected = selectExistingMaterial(sourceInfo.materialPaths(mesh.name, skin));
        materials[String(skin)] = rememberMaterial(selected);
      }
      if (!materials['0']) {
        const selected = selectExistingMaterial(sourceInfo.materialPaths(mesh.name, 0));
        materials['0'] = rememberMaterial(selected);
      }
      modelMeshes.push({
        vertexOffset,
        vertexCount: mesh.vertexCount,
        indexOffset,
        indexCount: mesh.indices.length,
        materials,
      });
    }
    models[modelPath] = { meshes: modelMeshes };
  } catch (error) {
    modelFailures.push({ model: modelPath, error: error.message });
  }
}

console.log(`[2/4] Converting ${usedMaterials.size} Source materials...`);
const textureOutputs = new Map();
const materialOutput = {};
let textureFailures = [];
let textureBytes = 0;

for (const [materialPath, material] of [...usedMaterials].sort(([left], [right]) => left.localeCompare(right))) {
  let textureOutput = null;
  if (material.texture && vtfFiles.has(material.texture)) {
    if (textureOutputs.has(material.texture)) {
      textureOutput = textureOutputs.get(material.texture);
    } else {
      try {
        let image = decodeVTF(readArrayBuffer(vtfFiles.get(material.texture)));
        if (/materials\/models\/props_2fort\/oildrum\d+\.vmt$/.test(materialPath)) {
          image = await cleanOilDrumAtlas(image);
        }
        if (/materials\/models\/props_gameplay\/cap_point_base_(red|blue)\.vmt$/.test(materialPath)) {
          const neutralTexture = vtfFiles.get('materials/models/props_gameplay/cap_point_base.vtf');
          if (neutralTexture) {
            image = restoreCapturePointReflection(image, decodeVTF(readArrayBuffer(neutralTexture)));
          }
        }
        const filename = `textures/${hashName(material.texture)}.webp`;
        const destination = path.join(OUTPUT, filename);
        const resize = image.width > 512 || image.height > 512
          ? { width: 512, height: 512, fit: 'inside', withoutEnlargement: true }
          : null;
        let pipeline = sharp(image.rgba, {
          raw: { width: image.width, height: image.height, channels: 4 },
        });
        if (resize) pipeline = pipeline.resize(resize);
        await pipeline.webp({ quality: 78, alphaQuality: 82, effort: 5 }).toFile(destination);
        textureOutput = filename;
        textureOutputs.set(material.texture, filename);
        textureBytes += fs.statSync(destination).size;
      } catch (error) {
        textureFailures.push({ texture: material.texture, error: error.message });
      }
    }
  }

  materialOutput[materialPath] = {
    texture: textureOutput,
    category: material.category,
    transparent: material.transparent,
    alphaTest: material.alphaTest,
    doubleSide: material.doubleSide,
    emissive: material.emissive,
    selfIllumMode: material.emissive
      ? (/materials\/models\/props_gameplay\/cap_point_base_(red|blue)\.vmt$/.test(materialPath)
        ? 'luminance'
        : 'alpha')
      : 'none',
    unlit: material.unlit,
    noFog: material.noFog,
    color: material.color,
  };
}

console.log('[3/4] Packing instanced geometry...');
const positionArray = Float32Array.from(positions);
const normalArray = Int16Array.from(normals);
const uvArray = Float32Array.from(uvs);
const indexArray = Uint32Array.from(indices);
const parts = [];
let byteOffset = 0;
function appendArray(array) {
  const padding = (4 - (byteOffset % 4)) % 4;
  if (padding) {
    parts.push(Buffer.alloc(padding));
    byteOffset += padding;
  }
  const offset = byteOffset;
  const output = Buffer.from(array.buffer, array.byteOffset, array.byteLength);
  parts.push(output);
  byteOffset += output.length;
  return offset;
}
const attributeOffsets = {
  position: appendArray(positionArray),
  normal: appendArray(normalArray),
  uv: appendArray(uvArray),
  index: appendArray(indexArray),
};
fs.writeFileSync(path.join(OUTPUT, 'props.bin'), Buffer.concat(parts));

const propsManifest = {
  format: 'source-prop-stream',
  version: 1,
  vertexCount: positionArray.length / 3,
  indexCount: indexArray.length,
  attributes: {
    position: { offset: attributeOffsets.position, type: 'float32', size: 3 },
    normal: { offset: attributeOffsets.normal, type: 'int16', size: 3, normalized: true },
    uv: { offset: attributeOffsets.uv, type: 'float32', size: 2 },
    index: { offset: attributeOffsets.index, type: 'uint32', size: 1 },
  },
  models,
  failures: modelFailures,
};
fs.writeFileSync(path.join(OUTPUT, 'props.json'), JSON.stringify(propsManifest));

const materialsManifest = {
  format: 'source-material-library',
  version: 2,
  materials: materialOutput,
  stats: {
    materials: Object.keys(materialOutput).length,
    textures: textureOutputs.size,
    textureBytes,
    missingTextures: [...usedMaterials.values()].filter(
      (material) => material.texture && !vtfFiles.has(material.texture),
    ).length,
  },
  failures: textureFailures,
};
fs.writeFileSync(path.join(OUTPUT, 'materials.json'), JSON.stringify(materialsManifest));
fs.writeFileSync(
  path.join(OUTPUT, 'NOTICE.txt'),
  'Team Fortress 2 textures and model geometry are © Valve Corporation.\n' +
    'Converted for this non-commercial fan-made map viewer; Valve is not affiliated with this project.\n',
);

console.log('[4/4] Done');
console.log(`      ${Object.keys(models).length} models, ${(indexArray.length / 3).toLocaleString()} triangles`);
console.log(`      ${Object.keys(materialOutput).length} materials, ${textureOutputs.size} WebP textures`);
console.log(`      ${(textureBytes / 1024 / 1024).toFixed(1)} MiB textures, ${(byteOffset / 1024 / 1024).toFixed(1)} MiB geometry`);
if (modelFailures.length || textureFailures.length) {
  console.log(`      warnings: ${modelFailures.length} models, ${textureFailures.length} textures`);
}
