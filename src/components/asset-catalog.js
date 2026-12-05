import catalog from '../data/assets.json';

let loading;

// Прозрачность стекла вместо прохода KHR_materials_transmission.
const GLASS_OPACITY = 0.25;

/**
 * Заменяет MeshPhysicalMaterial (sheen, transmission, clearcoat) на MeshStandardMaterial.
 * Transmission заставляет three.js каждый кадр рендерить сцену в отдельную цель для каждого глаза,
 * поэтому стекло превращается в обычный прозрачный материал.
 */
function simplifyMaterial(material, cache) {
  if (!material?.isMeshPhysicalMaterial) return material;
  if (cache.has(material)) return cache.get(material);
  const standard = new THREE.MeshStandardMaterial().copy(material);
  if (material.transmission > 0) {
    standard.transparent = true;
    standard.opacity = Math.min(standard.opacity, GLASS_OPACITY);
    standard.depthWrite = false;
  }
  cache.set(material, standard);
  material.dispose();
  return standard;
}

function prepareModel(scene) {
  const cache = new Map();
  scene.traverse(node => {
    if (!node.isMesh) return;
    node.material = Array.isArray(node.material)
      ? node.material.map(material => simplifyMaterial(material, cache))
      : simplifyMaterial(node.material, cache);
  });
  return scene;
}

async function readAsset(entry, models, images) {
  const { name } = entry;
  // В каталоге пути от корня сайта (/assets/…); на GitHub Pages сайт живёт в подпапке (base Vite).
  const path = import.meta.env.BASE_URL + entry.path.slice(1);
  try {
    let kind = 'binary';
    let value;
    if (/\.gl(?:tf|b)$/i.test(name)) {
      kind = 'model';
      value = prepareModel((await models.loadAsync(path)).scene);
    } else if (/\.(?:png|jpe?g|webp|gif|avif|svg)$/i.test(name)) {
      kind = 'image';
      value = await images.loadAsync(path);
    } else {
      const response = await fetch(path);
      if (!response.ok) throw new Error('HTTP ' + response.status);
      value = await response.arrayBuffer();
    }
    // Имена файлов с кириллицей могут прийти в форме NFD (й = и + ˘): ключ каталога — всегда NFC.
    return /** @type {const} */ ([name.normalize('NFC'), { kind, value }]);
  } catch (cause) {
    throw new Error('Не удалось загрузить ' + path, { cause });
  }
}

async function readCatalog() {
  const names = new Set();
  const paths = new Set();
  for (const { name, path } of catalog) {
    if (!name || !path.startsWith('/assets/') || names.has(name) || paths.has(path)) {
      throw new Error('Некорректная запись каталога: ' + JSON.stringify({ name, path }));
    }
    names.add(name);
    paths.add(path);
  }
  const models = new THREE.GLTFLoader();
  const images = new THREE.ImageLoader();
  return new Map(await Promise.all(catalog.map(entry => readAsset(entry, models, images))));
}

/**
 * Однократно загружает весь каталог: Map<name, { kind: 'model' | 'image' | 'binary', value }>.
 * Для моделей value — gltf.scene с упрощёнными материалами (исходник для клонирования).
 */
export function loadAssets() {
  loading ??= readCatalog().catch(error => {
    loading = undefined;
    throw error;
  });
  return loading;
}
