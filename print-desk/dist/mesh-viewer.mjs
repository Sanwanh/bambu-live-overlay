import {
  AmbientLight, Box3, Color, DirectionalLight, DoubleSide, GridHelper, Group,
  MeshStandardMaterial, OrbitControls, PerspectiveCamera, Scene, SVGRenderer, Vector3, WebGLRenderer
} from './vendor/mesh-vendor.mjs';
import { modelFormat, parseMesh } from './mesh-formats.mjs';
import { icon } from './icons.mjs';

const number = new Intl.NumberFormat('zh-TW', { maximumFractionDigits: 2 });
const up = new Vector3(0, 0, 1);
const defaultAngle = new Vector3(1.25, -1.55, 1.1);

function createRenderer(triangles) {
  const canvas = document.createElement('canvas');
  const config = { antialias: true, alpha: false, powerPreference: 'low-power' };
  const context = canvas.getContext('webgl2', config);
  if (context) {
    const renderer = new WebGLRenderer({ canvas, context, ...config });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x171a16);
    return renderer;
  }
  if (triangles > 16000) {
    throw Error('瀏覽器目前無法使用 WebGL，這個模型太大，請啟用硬體加速或使用支援 WebGL 的瀏覽器。');
  }
  const renderer = new SVGRenderer();
  renderer.setPrecision(2);
  renderer.setClearColor(new Color(0x171a16));
  return renderer;
}

function readGeometry(model, material) {
  const sourceMaterials = new Set();
  let triangles = 0;
  let parts = 0;
  const omitted = [];
  model.traverse((node) => {
    if (!node.isMesh) {
      if (node.geometry) omitted.push(node);
      return;
    }
    const geometry = node.geometry;
    const vertices = geometry.getAttribute('position');
    const count = geometry.index?.count ?? vertices?.count ?? 0;
    if (!vertices || count < 3 || count % 3) {
      omitted.push(node);
      return;
    }
    geometry.computeBoundingBox();
    const b = geometry.boundingBox;
    if (b.isEmpty() || ![...b.min, ...b.max].every(Number.isFinite)) throw Error('模型含有無效的頂點座標。');
    (Array.isArray(node.material) ? node.material : [node.material]).forEach((m) => sourceMaterials.add(m));
    node.material = material;
    triangles += count / 3;
    parts++;
  });
  for (const node of omitted) node.removeFromParent();
  for (const original of sourceMaterials) original?.dispose();
  if (!parts || !triangles) throw Error('找不到可預覽的模型表面。');
  const bounds = new Box3().setFromObject(model);
  const size = bounds.getSize(new Vector3());
  const longest = Math.max(...size);
  if (!(longest >= 1e-9 && longest <= 1e9) || ![...size, ...bounds.min, ...bounds.max].every(Number.isFinite)) {
    throw Error('無法讀取模型的有效尺寸。');
  }
  return { bounds, size, longest, triangles, parts };
}

function createModelScene(stage, model, material, summary) {
  const { bounds, size, longest, triangles } = summary;
  const target = new Vector3(0, 0, size.z / longest / 2);
  const origin = bounds.getCenter(new Vector3());
  const holder = new Group();
  holder.add(model);
  holder.scale.setScalar(1 / longest);
  holder.position.set(-origin.x / longest, -origin.y / longest, -bounds.min.z / longest);

  const scene = new Scene();
  const plane = new GridHelper(3, 30, 0x67695b, 0x34382e);
  plane.rotation.x = Math.PI / 2;
  plane.position.z = -0.002;
  const key = new DirectionalLight(0xfff2db, 2.3);
  key.position.set(1, -1.5, 2);
  const rim = new DirectionalLight(0xc5dbea, 1.05);
  rim.position.set(-1, 1, 0.8);
  scene.add(holder, plane, key, rim, new AmbientLight(0xf4f5ed, 1.2));

  const renderer = createRenderer(triangles);
  const output = renderer.domElement;
  output.setAttribute('role', 'img');
  output.setAttribute('aria-label', '互動式 3D 模型');
  stage.replaceChildren(output);

  const camera = new PerspectiveCamera(42, 1, 0.015, 80);
  camera.up.copy(up);
  camera.position.copy(defaultAngle);
  const controls = new OrbitControls(camera, output);
  controls.minDistance = 0.23;
  controls.maxDistance = 14;
  controls.target.copy(target);

  function frame() { renderer.render(scene, camera); }
  function fit(top = false) {
    const fov = camera.fov * Math.PI / 180;
    const distance = Math.max(2.15, 1.68 / (2 * Math.tan(fov / 2) * Math.min(1, camera.aspect)));
    const direction = top ? new Vector3(0, -0.001, 1) : defaultAngle;
    camera.position.copy(direction).normalize().multiplyScalar(distance).add(target);
    controls.target.copy(target);
    controls.update();
    frame();
  }
  let initialSize = true;
  function resize() {
    const width = stage.clientWidth;
    const height = stage.clientHeight;
    if (!width || !height) return;
    renderer.setSize(width, height);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    if (initialSize) {
      initialSize = false;
      fit();
    } else frame();
  }
  controls.addEventListener('change', frame);
  const observer = new ResizeObserver(resize);
  observer.observe(stage);
  resize();

  return {
    fit,
    zoom(multiplier) {
      const delta = camera.position.clone().sub(controls.target);
      delta.setLength(Math.max(controls.minDistance, Math.min(controls.maxDistance, delta.length() * multiplier)));
      camera.position.copy(controls.target).add(delta);
      controls.update();
      frame();
    },
    dispose() {
      observer.disconnect();
      controls.removeEventListener('change', frame);
      controls.dispose();
      const geometries = new Set();
      holder.traverse((node) => { if (node.geometry) geometries.add(node.geometry); });
      geometries.forEach((geometry) => geometry.dispose());
      plane.geometry.dispose();
      plane.material.dispose();
      material.dispose();
      renderer.dispose?.();
      renderer.forceContextLoss?.();
      output.remove();
    }
  };
}

const tools = [
  ['reset', '重設視角', 'refresh'], ['top', '俯視', 'view-top'],
  ['zoom-in', '放大', 'plus'], ['zoom-out', '縮小', 'minus'], ['full', '全螢幕', 'fullscreen']
];

export function startModelPreview(host, loadFile, filename) {
  const cancel = new AbortController();
  let drawing;
  host.innerHTML = '<div class="mesh-title"><div><strong></strong><span class="mesh-measure" aria-live="polite"></span></div></div>' +
    '<div class="mesh-stage" aria-label="模型預覽區"><p class="mesh-message" role="status">正在讀取模型…</p></div>' +
    '<div class="mesh-footer" hidden><div class="mesh-tools">' + tools.map(([action, label, glyph]) =>
      '<button class="btn" type="button" data-view="' + action + '">' + icon(glyph, 16) + label + '</button>'
    ).join('') + '</div><p class="hint">拖曳旋轉，滾輪或雙指縮放，右鍵拖曳可平移。</p></div>';
  const title = host.querySelector('.mesh-title strong');
  const measure = host.querySelector('.mesh-measure');
  const stage = host.querySelector('.mesh-stage');
  const message = stage.querySelector('.mesh-message');
  const footer = host.querySelector('.mesh-footer');
  title.textContent = filename;
  title.title = filename;

  async function adjust(event) {
    const action = event.target.closest('[data-view]')?.dataset.view;
    if (!drawing || !action) return;
    if (action === 'reset' || action === 'top') drawing.fit(action === 'top');
    if (action === 'zoom-in' || action === 'zoom-out') drawing.zoom(action === 'zoom-in' ? 0.8 : 1.25);
    if (action === 'full') {
      try {
        if (document.fullscreenElement === host) await document.exitFullscreen();
        else if (host.requestFullscreen) await host.requestFullscreen();
        else host.classList.toggle('mesh-enlarged');
      } catch {
        host.classList.toggle('mesh-enlarged');
      }
    }
  }
  footer.addEventListener('click', adjust);
  (async () => {
    let material;
    try {
      const file = await loadFile(cancel.signal);
      if (cancel.signal.aborted) return;
      const format = modelFormat(filename, file.size);
      const bytes = await file.arrayBuffer();
      if (cancel.signal.aborted) return;
      message.textContent = '正在建立 3D 預覽…';
      await new Promise((done) => requestAnimationFrame(done));
      if (cancel.signal.aborted) return;
      const model = parseMesh(bytes, format);
      material = new MeshStandardMaterial({ color: 0xd9a663, metalness: 0.04, roughness: 0.8, side: DoubleSide });
      const summary = readGeometry(model, material);
      drawing = createModelScene(stage, model, material, summary);
      const unit = format === '3mf' ? 'mm' : 'mm（假設）';
      measure.textContent = format.toUpperCase() + ' · ' + [...summary.size].map((n) => number.format(n)).join(' × ') +
        ' ' + unit + ' · ' + number.format(summary.triangles) + ' 個三角面';
      footer.hidden = false;
    } catch (error) {
      if (!drawing) material?.dispose();
      if (cancel.signal.aborted) return;
      message.textContent = error.message || '無法顯示模型，請確認檔案格式。';
      stage.replaceChildren(message);
    }
  })();
  return () => {
    cancel.abort();
    footer.removeEventListener('click', adjust);
    drawing?.dispose();
    if (document.fullscreenElement === host) document.exitFullscreen().catch(() => {});
    host.classList.remove('mesh-enlarged');
  };
}
