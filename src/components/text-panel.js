import { drawText } from '../utils/canvas-text.js';

// Плоская 3D-панель с многострочным текстом (реплики и подсказки).
// Текст меняется методом show(lines); hide() прячет панель.
AFRAME.registerComponent('text-panel', {
  schema: {
    height: { type: 'number', default: 0.5 },
    size: { type: 'number', default: 44 }
  },

  init() {
    this.geometry = new THREE.PlaneGeometry(1, 1);
    this.material = new THREE.MeshBasicMaterial({ transparent: true, depthTest: false });
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.renderOrder = 20;
    this.mesh.visible = false;
    this.el.setObject3D('mesh', this.mesh);
    this.texture = null;
  },

  /** @param {string[]} lines */
  show(lines) {
    this.texture?.dispose();
    const { texture, aspect } = drawText(lines, { size: this.data.size });
    this.texture = texture;
    this.material.map = texture;
    this.material.needsUpdate = true;
    const lineCount = Math.max(1, lines.length);
    const height = this.data.height * lineCount / 3;
    this.mesh.scale.set(height * aspect, height, 1);
    this.mesh.visible = true;
  },

  hide() {
    this.mesh.visible = false;
  },

  remove() {
    this.el.removeObject3D('mesh');
    this.texture?.dispose();
    this.geometry.dispose();
    this.material.dispose();
  }
});
