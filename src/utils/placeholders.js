// Временные процедурные объекты (proxy) вместо отсутствующих ассетов: сабля, принцесса, жители,
// дома города, подарки. Имена оканчиваются на _placeholder (ТЗ, раздел 9) — их легко заменить моделями.
// Все размеры — в метрах; геометрии и материалы складываются в resources для освобождения.

export function createPlaceholderKit(resources) {
  const keep = item => (resources.push(item), item);
  const materials = new Map();
  const material = (color, options = {}) => {
    const key = color + JSON.stringify(options);
    if (!materials.has(key)) materials.set(key, keep(new THREE.MeshStandardMaterial({ color, roughness: 0.7, ...options })));
    return materials.get(key);
  };
  const unitBox = keep(new THREE.BoxGeometry(1, 1, 1));
  const unitCone = keep(new THREE.ConeGeometry(1, 1, 16));
  const unitPyramid = keep(new THREE.ConeGeometry(1, 1, 4));
  const unitSphere = keep(new THREE.SphereGeometry(1, 16, 12));
  const unitCylinder = keep(new THREE.CylinderGeometry(1, 1, 1, 12));

  const part = (geometry, color, sx, sy, sz, x, y, z, options) => {
    const mesh = new THREE.Mesh(geometry, material(color, options));
    mesh.scale.set(sx, sy, sz);
    mesh.position.set(x, y, z);
    return mesh;
  };
  const group = (name, ...children) => {
    const result = new THREE.Group();
    result.name = name;
    children.forEach(child => result.add(child));
    return result;
  };
  const metal = { metalness: 0.8, roughness: 0.3 };

  return {
    /** Сабля: начало — рукоять, клинок вдоль +Y (≈ 0,95 м). */
    sword() {
      return group('sword_placeholder',
        part(unitCylinder, 0x3a2414, 0.016, 0.14, 0.016, 0, 0.07, 0),
        part(unitBox, 0xd4a83a, 0.17, 0.025, 0.035, 0, 0.15, 0, metal),
        part(unitBox, 0xcfd6dc, 0.032, 0.8, 0.008, 0, 0.56, 0, metal));
    },

    /** Сломанная сабля: рукоять с обломком и отдельный кусок клинка, лежат на странице. */
    brokenSword() {
      const hilt = group('hilt',
        part(unitCylinder, 0x3a2414, 0.016, 0.14, 0.016, 0, 0.07, 0),
        part(unitBox, 0xd4a83a, 0.17, 0.025, 0.035, 0, 0.15, 0, metal),
        part(unitBox, 0xcfd6dc, 0.032, 0.3, 0.008, 0, 0.31, 0, metal));
      hilt.rotation.set(-Math.PI / 2, 0, 0.3);
      const blade = part(unitBox, 0xcfd6dc, 0.032, 0.45, 0.008, 0.25, 0.01, -0.35, metal);
      blade.rotation.set(-Math.PI / 2, 0, -0.5);
      return group('broken_sword_placeholder', hilt, blade);
    },

    /** Принцесса ≈ 1,7 м: платье-конус, голова, корона. */
    princess() {
      const crown = part(unitCylinder, 0xf2c641, 0.09, 0.08, 0.09, 0, 1.68, 0, metal);
      return group('princess_placeholder',
        part(unitCone, 0xe88fb4, 0.42, 1.2, 0.42, 0, 0.6, 0),
        part(unitBox, 0xf3b8cf, 0.3, 0.32, 0.2, 0, 1.25, 0),
        part(unitSphere, 0xf6d2bd, 0.14, 0.15, 0.14, 0, 1.52, 0),
        part(unitSphere, 0x7a4a22, 0.15, 0.1, 0.15, 0, 1.6, -0.02),
        crown);
    },

    /** Житель города ≈ 1,6 м. */
    citizen(color) {
      return group('citizen_placeholder',
        part(unitCylinder, color, 0.22, 1.1, 0.22, 0, 0.55, 0),
        part(unitSphere, 0xf0c8a8, 0.16, 0.17, 0.16, 0, 1.3, 0),
        part(unitCone, 0x5a3a2a, 0.19, 0.2, 0.19, 0, 1.52, 0));
    },

    /** Дом из тонких параллелепипедов (ТЗ, раздел 7) с крышей-пирамидой. */
    house(width, height, depth, wall = 0x9fb4c9) {
      const t = 0.05;
      return group('house_placeholder',
        part(unitBox, wall, width, height, t, 0, height / 2, depth / 2),
        part(unitBox, wall, width, height, t, 0, height / 2, -depth / 2),
        part(unitBox, wall, t, height, depth, width / 2, height / 2, 0),
        part(unitBox, wall, t, height, depth, -width / 2, height / 2, 0),
        part(unitBox, 0x5a3420, 0.5, 0.9, 0.06, 0, 0.45, depth / 2 + 0.01),
        part(unitPyramid, 0x9a3b2c, width * 0.78, height * 0.45, depth * 0.78, 0, height + height * 0.225, 0));
    },

    /** Подарок со лентой. */
    gift(size, color) {
      return group('gift_placeholder',
        part(unitBox, color, size, size, size, 0, size / 2, 0),
        part(unitBox, 0xf2d04a, size * 1.02, size * 1.02, size * 0.15, 0, size / 2, 0),
        part(unitBox, 0xf2d04a, size * 0.15, size * 1.02, size * 1.02, 0, size / 2, 0));
    },

    /** Ёлочка из конусов. */
    tree(height) {
      return group('tree_placeholder',
        part(unitCylinder, 0x5a3a1a, height * 0.05, height * 0.2, height * 0.05, 0, height * 0.1, 0),
        part(unitCone, 0x2f7a3a, height * 0.32, height * 0.5, height * 0.32, 0, height * 0.4, 0),
        part(unitCone, 0x358a42, height * 0.24, height * 0.4, height * 0.24, 0, height * 0.68, 0),
        part(unitCone, 0x3c9a4a, height * 0.15, height * 0.3, height * 0.15, 0, height * 0.9, 0));
    }
  };
}

/** Текстура мягкого круга (огонь, дым, искры). */
export function softDotTexture(inner, outer) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
  const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  gradient.addColorStop(0, inner);
  gradient.addColorStop(1, outer);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 64, 64);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
