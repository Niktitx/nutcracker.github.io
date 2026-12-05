// Экран меню: картинка из каталога на 3D-плоскости (canvas-текстура). Поверх картинки
// дорисовываются рамка наведения и состояние настроек (громкость, режим разработчика, вид).
const GOLD = '#ffd84a';

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

AFRAME.registerComponent('menu-panel', {
  schema: { width: { type: 'number', default: 1.6 } },

  init() {
    this.canvas = document.createElement('canvas');
    this.ctx = /** @type {CanvasRenderingContext2D} */ (this.canvas.getContext('2d'));
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.geometry = new THREE.PlaneGeometry(1, 1);
    this.material = new THREE.MeshBasicMaterial({ map: this.texture, transparent: true, depthTest: false, depthWrite: false });
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.renderOrder = 30;
    this.mesh.visible = false;
    this.el.setObject3D('mesh', this.mesh);
    this.screen = null;
    this.hits = [];
  },

  remove() {
    this.el.removeObject3D('mesh');
    this.texture.dispose();
    this.geometry.dispose();
    this.material.dispose();
  },

  /** @param {{ image: HTMLImageElement, items: any[], name: string, inset?: any, insetImage?: any }} screen */
  show(screen, hovered, settings) {
    this.screen = screen;
    const { width, height } = screen.image;
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
      // Размер canvas изменился: текстуру нужно пересоздать на GPU.
      this.texture.dispose();
    }
    this.mesh.scale.set(this.data.width, this.data.width * height / width, 1);
    this.mesh.visible = true;
    this.render(hovered, settings);
  },

  hide() {
    this.mesh.visible = false;
    this.screen = null;
  },

  /** Перерисовка при смене наведения или настроек (не каждый кадр). */
  render(hovered, settings) {
    const screen = this.screen;
    if (!screen) return;
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    // Картинка в окне рамки (главный экран): вписывается в rect под рамкой.
    if (screen.insetImage) {
      const [x, y, w, h] = screen.inset.rect;
      const image = screen.insetImage;
      const scale = Math.min(w / image.width, h / image.height);
      const dw = image.width * scale, dh = image.height * scale;
      ctx.drawImage(image, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
    }
    ctx.drawImage(screen.image, 0, 0);
    for (const item of screen.items) {
      if (item.action === 'volume') this.drawSlider(item.rect, settings.volume);
      if (item.action === 'dev' && settings.dev) this.drawCheck(item.rect);
      if (item.action === 'view') this.drawView(item.rect, settings.view, screen.name === 'settings');
    }
    const item = screen.items[hovered];
    if (item) {
      const [x, y, w, h] = item.rect;
      ctx.save();
      ctx.strokeStyle = GOLD;
      ctx.lineWidth = 10;
      ctx.shadowColor = GOLD;
      ctx.shadowBlur = 24;
      roundRect(ctx, x - 6, y - 6, w + 12, h + 12, Math.min(w, h) / 2.5);
      ctx.stroke();
      ctx.restore();
    }
    this.texture.needsUpdate = true;
  },

  drawSlider([x, y, w, h], value) {
    const ctx = this.ctx;
    // Закрашиваем нарисованный ползунок цветом пергамента и рисуем свой.
    const sample = ctx.getImageData(x + w / 2, y + 4, 1, 1).data;
    ctx.fillStyle = `rgb(${sample[0]}, ${sample[1]}, ${sample[2]})`;
    ctx.fillRect(x, y, w, h);
    const trackX = x + 20, trackW = w - 40, trackY = y + h / 2 - 18, trackH = 36;
    ctx.fillStyle = '#c9944a';
    roundRect(ctx, trackX - 6, trackY - 6, trackW + 12, trackH + 12, 24);
    ctx.fill();
    ctx.fillStyle = '#f3e3c3';
    roundRect(ctx, trackX, trackY, trackW, trackH, 18);
    ctx.fill();
    ctx.fillStyle = '#3f6aa8';
    roundRect(ctx, trackX, trackY, Math.max(trackH, trackW * value), trackH, 18);
    ctx.fill();
    const knobX = trackX + trackW * value;
    ctx.fillStyle = '#e8a94a';
    ctx.strokeStyle = '#8a5a22';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(knobX, y + h / 2, 34, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  },

  drawCheck([x, y, , h]) {
    const ctx = this.ctx;
    const cx = x + 48, cy = y + h / 2;
    ctx.save();
    ctx.strokeStyle = '#fff3c4';
    ctx.lineWidth = 14;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(cx - 22, cy);
    ctx.lineTo(cx - 6, cy + 18);
    ctx.lineTo(cx + 26, cy - 22);
    ctx.stroke();
    ctx.restore();
  },

  /** Переключатель 1/3 лица: в настройках — затемнение невыбранной половины, на главном — подпись. */
  drawView([x, y, w, h], view, toggle) {
    const ctx = this.ctx;
    ctx.save();
    if (toggle) {
      const half = (w - 30) / 2;
      const offX = view === 'third' ? x + 15 : x + 15 + half;
      ctx.fillStyle = 'rgba(40, 20, 10, 0.55)';
      roundRect(ctx, offX, y + 15, half, h - 30, 18);
      ctx.fill();
    } else {
      ctx.font = 'bold 30px Georgia, serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#fff3c4';
      ctx.strokeStyle = '#5a2a10';
      ctx.lineWidth = 6;
      const label = view === 'third' ? '3-е лицо' : '1-е лицо';
      ctx.strokeText(label, x + w / 2, y - 12);
      ctx.fillText(label, x + w / 2, y - 12);
    }
    ctx.restore();
  },

  /**
   * Пункт меню под лучом: индекс в screen.items или −1. u — доля ширины пункта (для ползунка).
   * @param {any} raycaster
   */
  pick(raycaster, out) {
    out.index = -1;
    if (!this.screen || !this.mesh.visible) return out;
    this.hits.length = 0;
    raycaster.intersectObject(this.mesh, false, this.hits);
    const hit = this.hits[0];
    out.point = hit ? out.point.copy(hit.point) : out.point;
    out.hit = Boolean(hit);
    if (!hit?.uv) return out;
    const px = hit.uv.x * this.canvas.width;
    const py = (1 - hit.uv.y) * this.canvas.height;
    this.screen.items.forEach((item, index) => {
      const [x, y, w, h] = item.rect;
      if (px >= x && px <= x + w && py >= y && py <= y + h) {
        out.index = index;
        out.u = (px - x) / w;
      }
    });
    return out;
  }
});
