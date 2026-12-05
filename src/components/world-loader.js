import world from '../data/world.json';
import { loadAssets } from './asset-catalog.js';
import { hitboxMaterial } from '../utils/dev-mode.js';

const meters = value => value / 1000;

// Временные объекты для сборки мира (без аллокаций на каждый объект).
const tempBox = new THREE.Box3();
const tempSize = new THREE.Vector3();
const tempCenter = new THREE.Vector3();
const tempMatrix = new THREE.Matrix4();
const tempInverse = new THREE.Matrix4();

/** Меняет порядок обхода треугольников (нужно после запекания матрицы с отрицательным масштабом). */
function flipWinding(geometry) {
  if (geometry.index) {
    const index = geometry.index.array;
    for (let i = 0; i < index.length; i += 3) {
      const swap = index[i + 1];
      index[i + 1] = index[i + 2];
      index[i + 2] = swap;
    }
    return;
  }
  for (const attribute of Object.values(geometry.attributes)) {
    const { array, itemSize } = attribute;
    for (let i = 0; i < attribute.count; i += 3) {
      for (let k = 0; k < itemSize; k++) {
        const a = (i + 1) * itemSize + k;
        const b = (i + 2) * itemSize + k;
        const swap = array[a];
        array[a] = array[b];
        array[b] = swap;
      }
    }
  }
}

/**
 * Статический батчинг: сливает меши модели с одинаковым материалом и набором атрибутов
 * в один меш в системе координат корня. Неподходящие меши копируются как есть.
 * Геометрия результата принадлежит кэшу world-loader, материалы — каталогу.
 */
function mergeModel(source) {
  source.updateMatrixWorld(true);
  tempInverse.copy(source.matrixWorld).invert();
  const groups = new Map();
  const kept = [];
  source.traverse(node => {
    if (!node.isMesh) return;
    const geometry = node.geometry;
    if (node.isSkinnedMesh || node.isInstancedMesh || Array.isArray(node.material) ||
        Object.keys(geometry.morphAttributes).length || geometry.groups.length) {
      kept.push(node);
      return;
    }
    tempMatrix.multiplyMatrices(tempInverse, node.matrixWorld);
    const key = [
      node.material.uuid,
      Object.keys(geometry.attributes).sort().join(','),
      geometry.index ? 'indexed' : 'plain'
    ].join('|');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ node, matrix: tempMatrix.clone() });
  });
  const root = new THREE.Group();
  root.name = source.name;
  const geometries = [];
  for (const items of groups.values()) {
    const parts = items.map(({ node, matrix }) => {
      const part = node.geometry.clone().applyMatrix4(matrix);
      if (matrix.determinant() < 0) flipWinding(part);
      return part;
    });
    const merged = items.length > 1 ? THREE.BufferGeometryUtils.mergeGeometries(parts, false) : parts[0];
    if (merged !== parts[0]) parts.forEach(part => part.dispose());
    if (!merged) {
      items.forEach(({ node }) => kept.push(node));
      continue;
    }
    merged.computeBoundingSphere();
    merged.computeBoundingBox();
    geometries.push(merged);
    const mesh = new THREE.Mesh(merged, items[0].node.material);
    mesh.renderOrder = items[0].node.renderOrder;
    root.add(mesh);
  }
  for (const node of kept) {
    const copy = node.clone(false);
    tempMatrix.multiplyMatrices(tempInverse, node.matrixWorld);
    tempMatrix.decompose(copy.position, copy.quaternion, copy.scale);
    root.add(copy);
  }
  return { root, geometries };
}

const colliderGeometry = new THREE.BoxGeometry(1, 1, 1);
// Статические коллайдеры в режиме разработчика — оранжевые.
const colliderMaterial = hitboxMaterial(0xff8800);

/**
 * Статический коллайдер: дочерняя сущность с невидимой коробкой по локальному габариту меша
 * и компонентом obb-collider (OBB строится вокруг начала сущности, поэтому коробка центрируется).
 */
function makeCollider(mesh) {
  const box = tempBox.setFromObject(mesh);
  const size = box.getSize(tempSize);
  if (box.isEmpty() || Math.min(size.x, size.y, size.z) <= 0) return null;
  const collider = document.createElement('a-entity');
  const center = box.getCenter(tempCenter);
  collider.setAttribute('position', { x: center.x, y: center.y, z: center.z });
  const shape = new THREE.Mesh(colliderGeometry, colliderMaterial);
  shape.scale.copy(size);
  collider.setObject3D('mesh', freeze(shape));
  collider.setAttribute('obb-collider', '');
  collider.classList.add('static-collider');
  return collider;
}

/** Отключает покадровый пересчёт локальных матриц у статичного поддерева. */
function freeze(object) {
  object.traverse(node => {
    node.updateMatrix();
    node.matrixAutoUpdate = false;
  });
  return object;
}

function vector(value, length, label, positive = false) {
  if (!Array.isArray(value) || value.length !== length ||
      !value.every(n => Number.isFinite(n) && (!positive || n > 0))) {
    throw new Error('Некорректное значение ' + label + ': ' + JSON.stringify(value));
  }
  return value;
}

function applyPose(entity, record) {
  const label = record.id;
  const [x, y, z] = vector(record.position, 3, label + '.position').map(meters);
  const [rx, ry, rz] = vector(record.rotationDeg, 3, label + '.rotationDeg');
  entity.setAttribute('position', { x, y, z });
  entity.setAttribute('rotation', { x: rx, y: ry, z: rz });
}

function requireAsset(assets, name, label) {
  if (!assets.has(name)) throw new Error(label + ': неизвестный ассет ' + name);
  return assets.get(name);
}

function makeModel(record, source, whole) {
  let selected = whole;
  if (record.node !== undefined) {
    selected = source.getObjectByName(record.node);
    if (!selected) source.traverse(node => {
      if (node.userData.name === record.node) selected = node;
    });
    if (!selected) throw new Error(record.id + ': не найден узел ' + record.node + ' в ' + record.asset);
  }
  const model = selected.clone(true);
  if (record.scale !== undefined) {
    // scale: равномерный множитель вокруг собственного начала модели, без центрирования.
    if (record.node !== undefined || record.anchor !== undefined || record.height !== undefined || record.size !== undefined) {
      throw new Error(record.id + ': scale нельзя сочетать с node, anchor, height и size');
    }
    if (!(Number.isFinite(record.scale) && record.scale > 0)) throw new Error(record.id + ': некорректный scale');
    const group = new THREE.Group();
    group.add(model);
    group.scale.setScalar(record.scale);
    return group;
  }
  const anchor = record.anchor ?? (record.node ? 'center' : undefined);
  if (anchor !== undefined && anchor !== 'center' && anchor !== 'bottom') {
    throw new Error(record.id + ': anchor должен быть center или bottom');
  }
  if (!record.node && !anchor && record.height === undefined && record.size === undefined) return model;
  if (record.node) {
    selected.updateWorldMatrix(true, false);
    selected.matrixWorld.decompose(model.position, model.quaternion, model.scale);
    model.position.set(0, 0, 0);
    model.updateMatrix();
  }
  const box = tempBox.setFromObject(model, true);
  const group = new THREE.Group();
  // center: центр габарита в начале сущности; bottom: центр по X/Z, низ габарита на Y = 0.
  if (anchor) {
    box.getCenter(tempCenter);
    if (anchor === 'bottom') tempCenter.y = box.min.y;
    model.position.sub(tempCenter);
  }
  group.add(model);
  if (record.size !== undefined) {
    if (record.height !== undefined) throw new Error(record.id + ': одновременное задание size и height');
    const [x, y, z] = vector(record.size, 3, record.id + '.size', true).map(meters);
    const extent = box.getSize(tempSize);
    if (Math.min(extent.x, extent.y, extent.z) <= 0) throw new Error(record.id + ': пустой габарит модели');
    group.scale.set(x / extent.x, y / extent.y, z / extent.z);
  } else if (record.height !== undefined) {
    const height = box.max.y - box.min.y;
    if (!(height > 0 && Number.isFinite(record.height) && record.height > 0)) {
      throw new Error(record.id + ': некорректная высота модели');
    }
    group.scale.setScalar(meters(record.height) / height);
  }
  return group;
}

function makeFloor(record, image, disposable) {
  const [width, depth] = vector(record.size, 2, record.id + '.size', true).map(meters);
  const [u, v] = vector(record.repeat ?? [1, 1], 2, record.id + '.repeat', true);
  const map = new THREE.Texture(image);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(u, v);
  map.colorSpace = THREE.SRGBColorSpace;
  map.needsUpdate = true;
  const geometry = new THREE.PlaneGeometry(width, depth).rotateX(-Math.PI / 2);
  const material = new THREE.MeshStandardMaterial({ map, roughness: 0.9 });
  disposable.push(geometry, material, map);
  return new THREE.Mesh(geometry, material);
}

AFRAME.registerComponent('world-loader', {
  init() {
    this.entities = [];
    this.disposable = [];
    this.merged = new Map();
    /** Сущности статических коллайдеров (obb-collider), см. поле collider в world.json. */
    this.colliders = [];
    this.active = true;
    this.start().catch(error => {
      if (!this.active) return;
      this.clear();
      console.error(error);
      this.el.emit('world-error', { message: error.message });
    });
  },

  async start() {
    this.assets = await loadAssets();
    if (!this.active) return;
    if (world.units !== 'mm') throw new Error('Ожидались координаты в миллиметрах');
    if (!Array.isArray(world.cubemap) || world.cubemap.length !== 6) {
      throw new Error('cubemap: ожидались шесть граней');
    }
    const faces = world.cubemap.map(name => {
      const asset = requireAsset(this.assets, name, 'cubemap');
      if (asset.kind !== 'image') throw new Error('cubemap: ожидалось изображение ' + name);
      return asset.value;
    });
    for (const record of world.objects) this.createInstance(record);
    this.sky = new THREE.CubeTexture(faces);
    this.sky.colorSpace = THREE.SRGBColorSpace;
    this.sky.needsUpdate = true;
    this.el.object3D.background = this.sky;
    this.el.emit('world-ready', { count: this.entities.length });
  },

  createInstance(record) {
    if (!this.active || !this.assets) throw new Error('Каталог ещё не загружен');
    if (typeof record.id !== 'string' || !record.id.trim() || document.getElementById(record.id)) {
      throw new Error('Некорректный или повторяющийся id объекта: ' + record.id);
    }
    if ('parent' in record) throw new Error(record.id + ': поле parent не поддерживается');
    if (record.collider !== undefined && (typeof record.collider !== 'boolean' || record.controller)) {
      throw new Error(record.id + ': collider должен быть true/false и не задаётся для кистей');
    }
    let container = this.el;
    if (record.controller !== undefined) {
      if (!['left', 'right'].includes(record.controller) || !record.node) {
        throw new Error(record.id + ': для кисти нужны controller (left/right) и node');
      }
      container = this.el.querySelector('#' + record.controller + 'Hand');
      if (!container) throw new Error(record.id + ': отсутствует контроллер ' + record.controller);
    }
    const asset = requireAsset(this.assets, record.asset, record.id);
    const entity = document.createElement('a-entity');
    entity.id = record.id;
    applyPose(entity, record);
    let mesh;
    if (asset.kind === 'model') {
      mesh = makeModel(record, asset.value, record.node === undefined && this.getMerged(record.asset, asset.value));
    } else if (asset.kind === 'image' && !record.controller) {
      mesh = makeFloor(record, asset.value, this.disposable);
    } else {
      throw new Error(record.id + ': ассет нельзя разместить на сцене: ' + record.asset);
    }
    // animated: кости модели двигаются процедурно (сюжет), поэтому матрицы не замораживаются.
    if (!record.animated) freeze(mesh);
    // Габарит считается до вставки меша в сущность: так он остаётся в локальных координатах.
    const collider = record.collider ? makeCollider(mesh) : null;
    if (record.collider && !collider) throw new Error(record.id + ': пустой габарит для коллайдера');
    entity.setObject3D('mesh', mesh);
    if (collider) {
      entity.appendChild(collider);
      this.colliders.push(collider);
    }
    if (record.controller) {
      entity.setAttribute('visible', false);
      entity.setAttribute('toy-hand', '');
    }
    this.entities.push(entity);
    container.appendChild(entity);
    return entity;
  },

  /** Слитая (батченная) копия целой модели, создаётся один раз на ассет. */
  getMerged(name, source) {
    if (!this.merged.has(name)) this.merged.set(name, mergeModel(source));
    return this.merged.get(name).root;
  },

  clear() {
    this.colliders.length = 0;
    this.entities.splice(0).forEach(entity => entity.remove());
    this.disposable.splice(0).forEach(resource => resource.dispose());
    this.merged.forEach(({ geometries }) => geometries.forEach(geometry => geometry.dispose()));
    this.merged.clear();
    if (this.el.object3D.background === this.sky) this.el.object3D.background = null;
    this.sky?.dispose();
    this.sky = null;
  },

  remove() {
    this.active = false;
    this.clear();
  }
});
