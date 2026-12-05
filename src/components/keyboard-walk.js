// Источник ввода WASD. Само перемещение #rig выполняет система game-loop (с проверкой коллизий).
AFRAME.registerComponent('keyboard-walk', {
  init() {
    this.keys = new Set();
    this.forward = new THREE.Vector3();
    this.onKeyDown = event => {
      if (['KeyW', 'KeyA', 'KeyS', 'KeyD'].includes(event.code) &&
          !event.ctrlKey && !event.metaKey && !event.altKey) this.keys.add(event.code);
    };
    this.onKeyUp = event => this.keys.delete(event.code);
    this.clearKeys = () => this.keys.clear();
  },

  play() {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.clearKeys);
    document.addEventListener('visibilitychange', this.clearKeys);
  },

  pause() {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.clearKeys);
    document.removeEventListener('visibilitychange', this.clearKeys);
    this.clearKeys();
  },

  remove() {
    this.pause();
  },

  /**
   * Записывает в out горизонтальное направление ходьбы единичной длины относительно взгляда.
   * @returns {boolean} false, если клавиши не нажаты или направление не определено
   */
  getDirection(out) {
    out.set(0, 0, 0);
    if (!this.keys.size) return false;
    const ahead = Number(this.keys.has('KeyW')) - Number(this.keys.has('KeyS'));
    const side = Number(this.keys.has('KeyD')) - Number(this.keys.has('KeyA'));
    if (!ahead && !side) return false;
    const scene = this.el.sceneEl;
    const camera = scene.renderer.xr.isPresenting ? scene.renderer.xr.getCamera() : scene.camera;
    camera.getWorldDirection(this.forward);
    const length = Math.hypot(this.forward.x, this.forward.z);
    if (length < 0.001) return false;
    const fx = this.forward.x / length;
    const fz = this.forward.z / length;
    out.set(fx * ahead - fz * side, 0, fz * ahead + fx * side).normalize();
    return true;
  }
});
