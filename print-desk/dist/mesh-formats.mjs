import {
  BufferAttribute, BufferGeometry, Float32BufferAttribute, Group, Matrix4, Mesh, OBJLoader, STLLoader, unzipSync
} from './vendor/mesh-vendor.mjs';

export const maxModelBytes = 20 * 1024 * 1024;
const maxTriangles = 850000;
const maxXmlBytes = 64 * 1024 * 1024;
const unitScale = { micron: 0.001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 };
const productionNs = 'http://schemas.microsoft.com/3dmanufacturing/production/2015/06';
const textDecoder = new TextDecoder();
const fromFile = (file) => textDecoder.decode(file);
const children = (node, name) => Array.from(node?.children || []).filter((child) => child.localName === name);
const child = (node, name) => children(node, name)[0];

function ensure(condition, message) {
  if (!condition) throw Error(message);
}
export function modelFormat(filename, bytes) {
  const ext = /\.(stl|obj|3mf)$/i.exec(filename || '')?.[1]?.toLowerCase();
  ensure(ext, '請選擇 STL、OBJ 或 3MF 模型檔。');
  ensure(bytes > 0, '這個模型檔是空的。');
  ensure(bytes <= maxModelBytes, '模型檔上限為 20 MB。');
  return ext;
}

function parseStl(bytes) {
  const solid = /^\s*solid\b/i.test(fromFile(bytes.slice(0, 80)));
  const count = bytes.byteLength >= 84 ? new DataView(bytes).getUint32(80, true) : 0;
  const expected = 84 + count * 50;
  if (!solid || expected === bytes.byteLength) {
    ensure(count > 0 && expected <= bytes.byteLength, 'STL 檔案不完整，無法讀取三角面。');
    ensure(count <= maxTriangles, '模型三角面過多，請簡化後再預覽。');
  } else {
    let faces = 0;
    for (const face of fromFile(bytes).matchAll(/\bfacet\b/gi)) {
      if (++faces > maxTriangles) throw Error('模型三角面過多，請簡化後再預覽。');
    }
    ensure(faces, 'STL 檔案沒有可讀取的三角面。');
  }
  return new Mesh(new STLLoader().parse(bytes));
}

function parseObj(bytes) {
  const data = fromFile(bytes).replace(/#[^\r\n]*/g, '');
  let triangles = 0;
  for (const [, face] of data.matchAll(/^[ \t]*f[ \t]+([^\r\n]+)/gm)) {
    triangles += Math.max(0, face.trim().split(/\s+/).length - 2);
    ensure(triangles <= maxTriangles, '模型三角面過多，請簡化後再預覽。');
  }
  ensure(triangles, 'OBJ 檔案沒有可讀取的面。');
  // OBJLoader.parse reads only geometry. Referenced MTL files and textures stay unloaded.
  return new OBJLoader().parse(data);
}

function readXml(bytes) {
  const payload = fromFile(bytes);
  ensure(!/<!DOCTYPE/i.test(payload), '3MF 模型 XML 含不支援的 DTD。');
  const document = new DOMParser().parseFromString(payload, 'application/xml');
  ensure(!document.querySelector('parsererror'), '3MF 模型 XML 格式不完整。');
  return document.documentElement;
}

function archivePath(path, base = '') {
  if (!path || /[\\\0]/.test(path)) return null;
  try {
    const address = new URL(path, 'https://package.invalid/' + base);
    if (address.origin !== 'https://package.invalid' || address.search || address.hash) return null;
    return decodeURIComponent(address.pathname.slice(1)).toLowerCase();
  } catch {
    return null;
  }
}

function transformFor(element, factor) {
  const text = element.getAttribute('transform');
  if (!text) return new Matrix4();
  const m = text.trim().split(/\s+/).map(Number);
  ensure(m.length === 12 && m.every(Number.isFinite), '3MF 物件的座標轉換無效。');
  // The file writes affine matrices row-major for row vectors.
  return new Matrix4().set(
    m[0], m[3], m[6], m[9] * factor,
    m[1], m[4], m[7], m[10] * factor,
    m[2], m[5], m[8], m[11] * factor,
    0, 0, 0, 1
  );
}

function read3mf(bytes) {
  let archive;
  let inflated = 0;
  try {
    archive = unzipSync(new Uint8Array(bytes), { filter(entry) {
      if (!/(^_rels\/\.rels$|\.model$)/i.test(entry.name)) return false;
      inflated += entry.originalSize;
      ensure(inflated <= maxXmlBytes, '3MF 解壓後的模型過大，請簡化後再預覽。');
      return true;
    } });
  } catch (error) {
    if (error.message.startsWith('3MF')) throw error;
    throw Error('無法開啟 3MF。請確認是完整且未加密的模型檔。');
  }
  const entries = new Map(Object.entries(archive).map(([path, data]) => [path.toLowerCase(), data]));
  const paths = [...entries.keys()].filter((path) => path.endsWith('.model'));
  let rootPath;
  if (entries.has('_rels/.rels')) {
    const relations = readXml(entries.get('_rels/.rels'));
    const target = children(relations, 'Relationship').find((node) =>
      /\/3dmodel$/i.test(node.getAttribute('Type') || '') && node.getAttribute('TargetMode') !== 'External');
    if (target) rootPath = archivePath(target.getAttribute('Target'));
  }
  rootPath ||= entries.has('3d/3dmodel.model') ? '3d/3dmodel.model' : (paths.length === 1 ? paths[0] : null);
  ensure(rootPath && entries.has(rootPath), '3MF 內找不到主要模型。請從切片軟體重新匯出 3MF 模型。');
  return { entries, rootPath };
}

function parse3mf(bytes) {
  const { entries, rootPath } = read3mf(bytes);
  const models = new Map();
  const geometries = new Map();
  let meshTriangles = 0;
  let placedTriangles = 0;
  let placedParts = 0;

  function model(path) {
    if (models.has(path)) return models.get(path);
    const data = entries.get(path);
    ensure(data, '3MF 缺少這個組件所引用的模型檔。');
    const document = readXml(data);
    const unit = document.getAttribute('unit') || 'millimeter';
    ensure(document.localName === 'model' && Object.hasOwn(unitScale, unit), '3MF 單位或模型格式無法讀取。');
    const parsed = { document, factor: unitScale[unit], objects: new Map(
      children(child(document, 'resources'), 'object').map((object) => [object.getAttribute('id'), object])
    ) };
    models.set(path, parsed);
    return parsed;
  }

  function mesh(path, id, element, factor) {
    const key = path + '#' + id;
    if (geometries.has(key)) return geometries.get(key);
    const vertices = children(child(element, 'vertices'), 'vertex');
    const triangles = children(child(element, 'triangles'), 'triangle');
    meshTriangles += triangles.length;
    ensure(vertices.length && triangles.length, '3MF 物件沒有可預覽的三角網格。');
    ensure(meshTriangles <= maxTriangles && vertices.length <= maxTriangles * 3, '模型三角面過多，請簡化後再預覽。');
    const positions = new Float32Array(vertices.length * 3);
    const indices = new Uint32Array(triangles.length * 3);
    for (let i = 0; i < vertices.length; i++) {
      for (const [axis, attribute] of ['x','y','z'].entries()) {
        const raw = vertices[i].getAttribute(attribute);
        const value = Number(raw) * factor;
        ensure(raw !== null && Number.isFinite(value), '3MF 頂點座標無效。');
        positions[i * 3 + axis] = value;
      }
    }
    for (let i = 0; i < triangles.length; i++) {
      for (const [corner, attribute] of ['v1','v2','v3'].entries()) {
        const raw = triangles[i].getAttribute(attribute);
        const index = Number(raw);
        ensure(raw !== null && Number.isInteger(index) && index >= 0 && index < vertices.length, '3MF 三角索引無效。');
        indices[i * 3 + corner] = index;
      }
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
    geometry.setIndex(new BufferAttribute(indices, 1));
    geometry.computeVertexNormals();
    geometries.set(key, geometry);
    return geometry;
  }

  const scene = new Group();
  const visited = new Set();
  function addObject(source, ref, parentMatrix, depth) {
    const base = model(source);
    const partPath = ref.getAttributeNS(productionNs, 'path');
    const path = partPath ? archivePath(partPath, source) : source;
    ensure(path && depth <= 32 && ++placedParts <= 4000, '3MF 組件結構太深或包含過多零件。');
    const part = model(path);
    const id = ref.getAttribute('objectid');
    const key = path + '#' + id;
    const element = part.objects.get(id);
    ensure(element && !visited.has(key), '3MF 引用不存在的組件或形成循環。');
    const matrix = parentMatrix.clone().multiply(transformFor(ref, base.factor));
    const geometryElement = child(element, 'mesh');
    if (geometryElement) {
      const geometry = mesh(path, id, geometryElement, part.factor);
      placedTriangles += geometry.index.count / 3;
      ensure(placedTriangles <= maxTriangles, '組裝後的三角面過多，請簡化後再預覽。');
      const instance = new Mesh(geometry);
      instance.matrix.copy(matrix);
      instance.matrixAutoUpdate = false;
      instance.matrixWorldNeedsUpdate = true;
      scene.add(instance);
      return;
    }
    const components = children(child(element, 'components'), 'component');
    ensure(components.length, '3MF 含有目前無法預覽的非網格物件。');
    visited.add(key);
    for (const component of components) addObject(path, component, matrix, depth + 1);
    visited.delete(key);
  }
  const build = children(child(model(rootPath).document, 'build'), 'item');
  ensure(build.length, '3MF 內沒有可預覽的建置項目。');
  for (const item of build) addObject(rootPath, item, new Matrix4(), 0);
  return scene;
}

export function parseMesh(bytes, extension) {
  if (extension === 'stl') return parseStl(bytes);
  if (extension === 'obj') return parseObj(bytes);
  if (extension === '3mf') return parse3mf(bytes);
  throw Error('請選擇 STL、OBJ 或 3MF 模型檔。');
}
