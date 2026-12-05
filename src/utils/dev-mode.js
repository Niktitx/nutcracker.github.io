/** Режим разработчика: dev-сервер Vite или параметр ?dev в адресе. */
export const DEV_MODE = import.meta.env.DEV || new URLSearchParams(location.search).has('dev');

const hitboxMaterials = [];
const debugObjects = new Set();
let hitboxesShown = DEV_MODE;
let debugShown = DEV_MODE;

/**
 * Материал хитбокса: полупрозрачный, только лицевые грани (изнутри собственного хитбокса
 * игрок его не видит). Виден в режиме разработчика; Tab переключает весь режим (setDevVisible).
 */
export function hitboxMaterial(color) {
  const material = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.25, depthWrite: false });
  material.visible = hitboxesShown;
  hitboxMaterials.push(material);
  return material;
}

function showHitboxes(shown) {
  hitboxesShown = shown;
  for (const material of hitboxMaterials) material.visible = shown;
}

/** Отладочный объект (визуализация трека): виден только в режиме разработчика. Снимается при удалении из сцены. */
export function debugObject(object) {
  object.visible = debugShown;
  debugObjects.add(object);
  object.addEventListener('removed', () => debugObjects.delete(object));
}

/** Режим разработчика из меню «Настройки»: хитбоксы и треки. */
export function setDevVisible(shown) {
  debugShown = shown;
  for (const object of debugObjects) object.visible = shown;
  showHitboxes(shown);
}

export function isDevVisible() {
  return debugShown;
}
