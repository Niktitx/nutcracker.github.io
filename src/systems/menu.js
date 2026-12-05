import menuData from '../data/menu.json';
import { DEV_MODE, setDevVisible, isDevVisible } from '../utils/dev-mode.js';

/** @type {any} Описание экранов меню (ARCHITECTURE.md, раздел «Меню»). */
const menu = menuData;
const STICK_THRESHOLD = 0.7;
const VOLUME_STEP = 0.1;
const HANDS = ['#rightHand', '#leftHand'];

function loadSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(menu.settingsKey) ?? '{}');
    return {
      volume: Number.isFinite(saved.volume) ? THREE.MathUtils.clamp(saved.volume, 0, 1) : 0.8,
      dev: typeof saved.dev === 'boolean' ? saved.dev : DEV_MODE,
      view: saved.view === 'third' ? 'third' : 'first'
    };
  } catch {
    return { volume: 0.8, dev: DEV_MODE, view: 'first' };
  }
}

/**
 * Меню (T-18): главный экран при запуске и по «Выйти», пауза по Escape / Y, настройки.
 * Пока меню открыто, game-loop на паузе. Управление: стрелки + Enter/пробел, мышь,
 * в VR — луч контроллера + курок/A, стик.
 */
AFRAME.registerSystem('menu', {
  init() {
    this.settings = loadSettings();
    this.current = null;
    this.previous = null;
    this.hovered = 0;
    this.started = false;
    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.pick = { index: -1, u: 0, hit: false, point: new THREE.Vector3() };
    this.rayOrigin = new THREE.Vector3();
    this.rayDirection = new THREE.Vector3();
    this.cameraPosition = new THREE.Vector3();
    this.cameraDirection = new THREE.Vector3();
    this.stickArmed = true;
    setDevVisible(this.settings.dev);
    this.el.systems.audio.setVolume(this.settings.volume);

    this.onReady = () => {
      this.game = this.el.systems['game-loop'];
      this.game.setViewMode(this.settings.view);
      if (!this.started) {
        this.started = true;
        this.open('main');
      }
    };
    this.onKeyDown = event => this.handleKey(event);
    this.onMouseMove = event => this.handleMouse(event, false);
    this.onClick = event => this.handleMouse(event, true);
    this.onToggle = () => (this.current ? this.choose('resume') : this.open('pause'));
    this.onSelect = () => this.current && this.activate(this.hovered, this.pick.hit ? this.pick.u : undefined);
    this.onStick = event => this.handleStick(event.detail);
    // Tab переключает режим разработчика в обход меню: галочка и сохранённая настройка следуют за ним.
    this.onDevChanged = () => {
      this.settings.dev = isDevVisible();
      this.save();
      if (this.current) this.redraw();
    };
    this.el.addEventListener('dev-mode-changed', this.onDevChanged);
    this.el.addEventListener('game-ready', this.onReady);
    window.addEventListener('keydown', this.onKeyDown);
    this.handlers = [
      ['#leftHand', 'ybuttondown', this.onToggle],
      ['#leftHand', 'menudown', this.onToggle],
      ['#rightHand', 'triggerdown', this.onSelect],
      ['#leftHand', 'triggerdown', this.onSelect],
      ['#rightHand', 'abuttondown', this.onSelect],
      ['#rightHand', 'thumbstickmoved', this.onStick],
      ['#leftHand', 'thumbstickmoved', this.onStick]
    ];
    for (const [selector, type, handler] of this.handlers) this.el.querySelector(selector)?.addEventListener(type, handler);
    if (this.el.hasLoaded) this.createEntities();
    else this.el.addEventListener('loaded', () => this.createEntities(), { once: true });
  },

  createEntities() {
    this.el.canvas.addEventListener('mousemove', this.onMouseMove);
    this.el.canvas.addEventListener('click', this.onClick);
    this.panel = document.createElement('a-entity');
    this.panel.setAttribute('menu-panel', { width: menu.width });
    this.el.querySelector('#rig').appendChild(this.panel);
    // Луч контроллера в VR: линия из двух точек, обновляется в tick без аллокаций.
    this.rayGeometry = new THREE.BufferGeometry();
    this.rayGeometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
    this.rayMaterial = new THREE.LineBasicMaterial({ color: 0xffd84a, depthTest: false, transparent: true });
    this.ray = new THREE.Line(this.rayGeometry, this.rayMaterial);
    this.ray.frustumCulled = false;
    this.ray.renderOrder = 31;
    this.ray.visible = false;
    this.el.object3D.add(this.ray);
  },

  remove() {
    this.el.removeEventListener('game-ready', this.onReady);
    this.el.removeEventListener('dev-mode-changed', this.onDevChanged);
    window.removeEventListener('keydown', this.onKeyDown);
    this.el.canvas?.removeEventListener('mousemove', this.onMouseMove);
    this.el.canvas?.removeEventListener('click', this.onClick);
    for (const [selector, type, handler] of this.handlers) this.el.querySelector(selector)?.removeEventListener(type, handler);
    this.panel?.remove();
    this.ray?.removeFromParent();
    this.rayGeometry?.dispose();
    this.rayMaterial?.dispose();
  },

  /** Открывает экран и ставит игру на паузу. Панель встаёт перед глазами по текущему взгляду. */
  open(name) {
    const panel = this.panel?.components['menu-panel'];
    const assets = this.el.components['world-loader']?.assets;
    const image = assets?.get(menu.screens[name].image)?.value;
    const insetImage = menu.screens[name].inset ? assets?.get(menu.screens[name].inset.image)?.value : undefined;
    if (!panel || !image || !this.game) return;
    if (!this.current) this.placePanel();
    this.previous = this.current;
    this.current = name;
    // Меню может открыться тем же нажатием (пробел в конце сюжета): оно не должно сразу выбрать пункт.
    this.openedAt = performance.now();
    this.game.paused = true;
    this.hovered = 0;
    panel.show({ ...menu.screens[name], image, insetImage, name }, this.hovered, this.settings);
  },

  close() {
    this.current = null;
    this.panel.components['menu-panel'].hide();
    this.ray.visible = false;
    this.game.paused = false;
  },

  /** Панель — дочерняя к #rig: перед камерой на distance м по горизонтальному взгляду, лицом к глазам. */
  placePanel() {
    const camera = this.el.renderer.xr.isPresenting ? this.el.renderer.xr.getCamera() : this.el.camera;
    const rig = this.el.querySelector('#rig').object3D;
    camera.getWorldPosition(this.cameraPosition);
    camera.getWorldDirection(this.cameraDirection);
    this.cameraDirection.y = 0;
    if (this.cameraDirection.lengthSq() < 1e-6) this.cameraDirection.set(0, 0, -1);
    this.cameraDirection.normalize();
    const object = this.panel.object3D;
    object.position.copy(this.cameraPosition).addScaledVector(this.cameraDirection, menu.distance);
    rig.updateMatrixWorld(true);
    rig.worldToLocal(object.position);
    object.rotation.set(0, Math.atan2(-this.cameraDirection.x, -this.cameraDirection.z) - rig.rotation.y, 0);
  },

  redraw() {
    this.panel.components['menu-panel'].render(this.hovered, this.settings);
  },

  setHovered(index) {
    if (index === this.hovered || index < 0) return;
    this.hovered = index;
    this.redraw();
  },

  /** Выполняет пункт index текущего экрана; u — доля по ширине пункта (клик по ползунку). */
  activate(index, u) {
    const item = menu.screens[this.current]?.items[index];
    if (!item) return;
    this.hovered = index;
    if (item.action === 'volume') {
      if (u !== undefined) this.setVolume((u * item.rect[2] - 20) / (item.rect[2] - 40));
      return;
    }
    this.el.systems.audio.play(menu.sounds.click);
    this.choose(item.action);
  },

  choose(action) {
    switch (action) {
      case 'play':
        this.close();
        this.el.systems.audio.unlock();
        this.el.emit('game-manager', { action: 'restart' });
        this.el.systems.audio.play(menu.sounds.play);
        break;
      case 'resume':
        this.close();
        break;
      case 'settings':
        this.open('settings');
        break;
      case 'back':
        this.open(this.previous && this.previous !== 'settings' ? this.previous : 'pause');
        break;
      case 'exit':
        this.open('main');
        break;
      case 'view':
        this.settings.view = this.settings.view === 'first' ? 'third' : 'first';
        this.game.setViewMode(this.settings.view);
        this.save();
        this.redraw();
        break;
      case 'dev':
        this.settings.dev = !this.settings.dev;
        setDevVisible(this.settings.dev);
        this.save();
        this.redraw();
        break;
    }
  },

  setVolume(value) {
    this.settings.volume = THREE.MathUtils.clamp(Math.round(value * 20) / 20, 0, 1);
    this.el.systems.audio.setVolume(this.settings.volume);
    this.save();
    this.redraw();
  },

  save() {
    try {
      localStorage.setItem(menu.settingsKey, JSON.stringify(this.settings));
    } catch {
      // Хранилище недоступно (приватный режим): настройки живут до перезагрузки.
    }
  },

  /** Сдвиг наведения по пунктам: стрелки и стик. */
  move(step) {
    const count = menu.screens[this.current].items.length;
    this.setHovered((this.hovered + step + count) % count);
  },

  /** Влево/вправо: громкость, если наведён ползунок. */
  adjust(step) {
    if (menu.screens[this.current].items[this.hovered]?.action === 'volume') {
      this.setVolume(this.settings.volume + step * VOLUME_STEP);
    }
  },

  handleKey(event) {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.code === 'Escape') {
      if (!event.repeat && this.game?.ready) this.onToggle();
      return;
    }
    if (!this.current) return;
    if (event.code === 'ArrowUp') this.move(-1);
    else if (event.code === 'ArrowDown') this.move(1);
    else if (event.code === 'ArrowLeft') this.adjust(-1);
    else if (event.code === 'ArrowRight') this.adjust(1);
    else if ((event.code === 'Enter' || event.code === 'Space') && !event.repeat) {
      if (performance.now() - this.openedAt > 100) this.activate(this.hovered);
    }
    else return;
    event.preventDefault();
  },

  handleMouse(event, click) {
    if (!this.current || this.el.renderer.xr.isPresenting) return;
    const rect = this.el.canvas.getBoundingClientRect();
    this.pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.el.camera);
    this.panel.components['menu-panel'].pick(this.raycaster, this.pick);
    if (this.pick.index < 0) return;
    this.setHovered(this.pick.index);
    if (click) this.activate(this.pick.index, this.pick.u);
  },

  handleStick({ x, y }) {
    if (!this.current) return;
    if (Math.max(Math.abs(x), Math.abs(y)) < STICK_THRESHOLD * 0.5) {
      this.stickArmed = true;
      return;
    }
    if (!this.stickArmed) return;
    if (Math.abs(y) >= STICK_THRESHOLD) this.move(y > 0 ? 1 : -1);
    else if (Math.abs(x) >= STICK_THRESHOLD) this.adjust(x > 0 ? 1 : -1);
    else return;
    this.stickArmed = false;
  },

  /** В VR: луч от правого (или левого) контроллера к панели, наведение по точке попадания. */
  tick() {
    if (!this.current || !this.el.renderer.xr.isPresenting) {
      if (this.ray) this.ray.visible = false;
      return;
    }
    const panel = this.panel.components['menu-panel'];
    for (const selector of HANDS) {
      const hand = this.el.querySelector(selector);
      if (!hand?.components['tracked-controls']?.controller) continue;
      const object = hand.object3D;
      object.getWorldPosition(this.rayOrigin);
      object.getWorldDirection(this.rayDirection).negate();
      this.raycaster.set(this.rayOrigin, this.rayDirection);
      panel.pick(this.raycaster, this.pick);
      if (!this.pick.hit) continue;
      const positions = this.rayGeometry.attributes.position;
      positions.setXYZ(0, this.rayOrigin.x, this.rayOrigin.y, this.rayOrigin.z);
      positions.setXYZ(1, this.pick.point.x, this.pick.point.y, this.pick.point.z);
      positions.needsUpdate = true;
      this.ray.visible = true;
      this.setHovered(this.pick.index);
      return;
    }
    this.ray.visible = false;
  }
});
