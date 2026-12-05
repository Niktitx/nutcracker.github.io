import storyData from '../data/story.json';
import { drawText } from '../utils/canvas-text.js';
import { NutcrackerPose } from '../utils/nutcracker-pose.js';
import { createPlaceholderKit, softDotTexture } from '../utils/placeholders.js';
import { FireEffect } from '../utils/fire-effect.js';

/** @type {any} Сюжет (Сценарий_Щелкунчик_VR_единое_ТЗ.md), формат — ARCHITECTURE.md, раздел «Сюжет». */
const story = storyData;
const mm = value => value / 1000;
const clamp01 = value => Math.min(1, Math.max(0, value));
const smooth = t => t * t * (3 - 2 * t);
/** Сглаженный прогресс отрезка [a, b] временной шкалы. */
const span = (t, a, b) => smooth(clamp01((t - a) / (b - a)));
/** Колокол 0 → 1 → 0 на отрезке [a, b]. */
const bell = (t, a, b) => Math.sin(clamp01((t - a) / (b - a)) * Math.PI);
const PAGE = mm(story.page);
const GAZE_MARGIN = THREE.MathUtils.degToRad(2);
const SKIN = new THREE.Color(1, 0.83, 0.72);
const HANDS = ['#leftHand', '#rightHand'];

/** Шаги, на которых пробел перелистывает книгу: шаг → [направление, следующая страница]. */
const FLIPS = {
  'flip-back': [-1, 'page1'],
  'page1-done': [1, 'page2'],
  'page2-done': [1, 'page3'],
  'page3': [1, 'page4'],
  'page4-done': [1, 'page5']
};

/**
 * Сюжет: пролог (страница 3, ремонт челюсти) → страницы 1–5 → выбор → концовки А/Б.
 * Персонажа выбирает только сюжет (game-loop.switchLocked = true). Пробел/A/X — действие текущего шага,
 * курок — удар, Q/B — «опустить саблю». Каждый game-ready (в том числе перезапуск) начинает сюжет заново.
 */
AFRAME.registerSystem('story', {
  init() {
    this.step = 'idle';
    this.time = 0;
    this.hovered = false;
    this.built = false;
    this.resources = [];
    this.loops = [];
    this.flipIndex = 0;
    this.cameraPosition = new THREE.Vector3();
    this.cameraDirection = new THREE.Vector3();
    this.toTarget = new THREE.Vector3();
    this.target = new THREE.Vector3();
    this.handPosition = new THREE.Vector3();
    this.handPrevious = [new THREE.Vector3(), new THREE.Vector3()];
    this.handReady = [false, false];
    this.lyingPosition = new THREE.Vector3();
    this.standingPosition = new THREE.Vector3();
    this.lyingRotation = new THREE.Euler();
    this.hinge = new THREE.Vector2(...story.hinge.map(mm));
    this.rightOrigin = null;
    this.swordVelocity = new THREE.Vector3();

    this.onReady = () => {
      try {
        this.setup();
      } catch (error) {
        console.error(error);
        this.el.emit('world-error', { message: error.message });
      }
    };
    this.onAction = () => this.handleAction();
    this.onTrigger = () => this.inputAllowed() && this.attack();
    this.onSpare = () => this.inputAllowed() && this.step === 'choice' && this.choose('spare');
    this.onKeyDown = event => {
      if (event.code === 'KeyQ' && !event.repeat) this.onSpare();
    };
    this.el.addEventListener('game-ready', this.onReady);
    this.el.addEventListener('action', this.onAction);
    window.addEventListener('keydown', this.onKeyDown);
    this.handlers = [['#rightHand', 'triggerdown', this.onTrigger], ['#rightHand', 'bbuttondown', this.onSpare]];
    for (const [selector, type, handler] of this.handlers) this.el.querySelector(selector)?.addEventListener(type, handler);
  },

  remove() {
    this.el.removeEventListener('game-ready', this.onReady);
    this.el.removeEventListener('action', this.onAction);
    window.removeEventListener('keydown', this.onKeyDown);
    for (const [selector, type, handler] of this.handlers) this.el.querySelector(selector)?.removeEventListener(type, handler);
    this.stopLoops();
    this.root?.remove();
    this.panel?.remove();
    this.fader?.removeFromParent();
    this.resources.forEach(resource => resource.dispose());
  },

  /** Ввод не с клавиатуры (курок, B) не должен работать на паузе и в меню. */
  inputAllowed() {
    return this.game?.ready && !this.game.paused;
  },

  // ---------------------------------------------------------------- построение

  /** Однократно: реквизит страниц, лист, текст на странице, подсветка, панель, затемнение. */
  build() {
    const loader = this.el.components['world-loader'];
    const kit = createPlaceholderKit(this.resources);
    this.root = document.createElement('a-entity');
    this.root.id = 'story-props';
    this.el.appendChild(this.root);
    const root = this.root.object3D;
    const at = (object, [x, z], y = PAGE) => (object.position.set(mm(x), y, mm(z)), object);
    const layout = story.layout;
    this.groups = {};
    for (const name of ['page1', 'page2', 'page3', 'page4']) {
      this.groups[name] = new THREE.Group();
      this.groups[name].name = 'story-' + name;
      root.add(this.groups[name]);
    }

    // Страница 3 (пролог): сломанная сабля рядом с Щелкунчиком.
    this.groups.page3.add(at(kit.brokenSword(), layout.brokenSword, PAGE + 0.01));

    // Страница 1: замок (узел «замкі» параллакса), принц и принцесса (proxy), мышь.
    const instance = (id, record) => loader.createInstance({ id, rotationDeg: [0, 0, 0], ...record });
    const [cx, cz] = layout.page1.castle;
    this.castle = instance('story-castle', { asset: 'paralax scence.glb', node: 'замкі', height: 2200, anchor: 'bottom',
      position: [cx, story.page, cz] });
    const [px, pz] = layout.page1.prince;
    this.prince = instance('story-prince', { asset: 'nutcracker.glb', node: 'Nutcracker_RIG', height: 1800, anchor: 'bottom',
      animated: true, position: [px, story.page, pz], rotationDeg: [0, 90, 0] });
    this.princeColors = this.princeMaterials(this.prince.object3D);
    this.princePose = null;
    const princess = at(kit.princess(), layout.page1.princess);
    princess.rotation.y = -Math.PI / 2;
    this.groups.page1.add(princess);

    // Страница 2: праздничная страница — подарки и ёлочки.
    const gifts = [[1500, -2500, 0.6, 0xc0392b], [6800, -1500, 0.8, 0x2e86c1], [7400, 2500, 0.5, 0x27ae60], [2200, 1500, 0.7, 0x8e44ad]];
    for (const [x, z, size, color] of gifts) this.groups.page2.add(at(kit.gift(size, color), [x, z]));
    for (const [x, z] of [[1200, -4200], [7600, -4000], [7800, 400]]) this.groups.page2.add(at(kit.tree(2.2), [x, z]));

    // Страница 4: город из тонких параллелепипедов, горящий дом, жители.
    for (const [x, z, w, h, d] of layout.page4.houses) this.groups.page4.add(at(kit.house(mm(w), mm(h), mm(d)), [x, z]));
    this.fire = new FireEffect(this.resources);
    const burning = layout.page4.houses[0];
    this.fire.setSize(mm(burning[2]));
    at(this.fire.group, layout.page4.fire, PAGE + mm(burning[3]) * 1.2);
    this.groups.page4.add(this.fire.group);
    const colors = [0x3b6ea5, 0xa5523b, 0x6a8f3a];
    this.citizens = layout.page4.citizens.map((point, index) => {
      const citizen = at(kit.citizen(colors[index % colors.length]), point);
      citizen.rotation.y = Math.PI;
      this.groups.page4.add(citizen);
      return citizen;
    });

    // Сабля в руке (крепится к кисти тела в setup) и летящая сабля страницы 2.
    this.handSword = kit.sword();
    // Опора сабли: кисть тела (вид со стороны), контроллер (VR) или камера (ПК) от 1-го лица.
    this.swordPivot = new THREE.Group();
    this.swordPivot.add(this.handSword);
    this.swordFirst = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0.35, -1).normalize());
    this.swordBoneQuaternion = new THREE.Quaternion();
    this.swordBoneScale = 1;
    this.flyingSword = kit.sword();
    this.flyingSword.visible = false;
    root.add(this.flyingSword);

    // Лист для перелистывания: пергамент шириной в страницу, вращается вокруг корешка.
    const leafGeometry = new THREE.PlaneGeometry(8.3, 10.2).rotateX(-Math.PI / 2).translate(4.15, 0, 0);
    const leafMaterial = new THREE.MeshStandardMaterial({ color: 0xe8d3a4, roughness: 0.9, side: THREE.DoubleSide });
    this.resources.push(leafGeometry, leafMaterial);
    this.leaf = new THREE.Group();
    this.leaf.add(new THREE.Mesh(leafGeometry, leafMaterial));
    this.leaf.position.set(0, PAGE + 0.03, 0);
    this.leaf.visible = false;
    root.add(this.leaf);

    // Стих — текст, лежащий на левой странице.
    this.textGeometry = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.textMaterial = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false });
    this.resources.push(this.textGeometry, this.textMaterial);
    this.pageText = new THREE.Mesh(this.textGeometry, this.textMaterial);
    const [tx, tz] = story.leftPage.center;
    this.pageText.position.set(mm(tx), PAGE + 0.012, mm(tz));
    this.pageText.renderOrder = 2;
    root.add(this.pageText);
    this.textTexture = null;

    // Подсветка цели взгляда и искры превращения.
    const glowGeometry = new THREE.SphereGeometry(1, 24, 16);
    const glowMaterial = new THREE.MeshBasicMaterial({ color: 0xffd84a, transparent: true, opacity: 0.3, depthWrite: false });
    this.resources.push(glowGeometry, glowMaterial);
    this.glow = new THREE.Mesh(glowGeometry, glowMaterial);
    this.glow.visible = false;
    root.add(this.glow);
    const sparkTexture = softDotTexture('rgba(255, 240, 170, 1)', 'rgba(255, 200, 60, 0)');
    const sparkMaterial = new THREE.SpriteMaterial({ map: sparkTexture, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    this.resources.push(sparkTexture, sparkMaterial);
    this.spark = new THREE.Sprite(sparkMaterial);
    this.spark.visible = false;
    root.add(this.spark);

    // Подсказки — 3D-панель в риге, справа и ниже линии взгляда, развёрнута к глазам.
    const rig = this.game.rig;
    this.panel = document.createElement('a-entity');
    this.panel.setAttribute('text-panel', { height: 0.3 });
    const placed = new THREE.Object3D();
    placed.position.set(0.9, 1.05, -1.5);
    placed.lookAt(0, 1.6, 0);
    this.panel.setAttribute('position', { x: 0.9, y: 1.05, z: -1.5 });
    this.panel.setAttribute('rotation', {
      x: THREE.MathUtils.radToDeg(placed.rotation.x), y: THREE.MathUtils.radToDeg(placed.rotation.y), z: THREE.MathUtils.radToDeg(placed.rotation.z)
    });
    rig.appendChild(this.panel);

    // Затемнение — сфера вокруг головы игрока (VR: DOM-наложения недоступны).
    const faderGeometry = new THREE.SphereGeometry(1.5, 16, 12);
    const faderMaterial = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0, side: THREE.BackSide, depthTest: false, depthWrite: false });
    this.resources.push(faderGeometry, faderMaterial);
    this.fader = new THREE.Mesh(faderGeometry, faderMaterial);
    this.fader.renderOrder = 100;
    this.fader.position.set(0, 1.6, 0);
    this.fader.visible = false;
    rig.object3D.add(this.fader);

    this.firePoint = story.layout.page4.fire.map(mm);
    this.prologueTarget = story.layout.prologueTarget.map(mm);
    this.lights = [...this.el.querySelectorAll('a-light')].map(el => ({ el, intensity: Number(el.getAttribute('light').intensity) }));
    this.built = true;
  },

  /** Отдельные материалы тела и пары цветов «дерево ↔ принц» для плавной смены облика. */
  princeMaterials(body, keep = true) {
    const colors = [];
    body.traverse(node => {
      if (!node.isMesh) return;
      node.material = node.material.clone();
      if (keep) this.resources.push(node.material);
      const wood = node.material.color.clone();
      const prince = /head|nose|cheek/.test(node.name) ? SKIN.clone() : wood.clone().multiplyScalar(1.25);
      colors.push({ material: node.material, wood, prince });
    });
    return colors;
  },

  /** t = 0 — дерево, 1 — принц (с лёгким золотым свечением). */
  paintPrince(colors, t) {
    for (const { material, wood, prince } of colors) {
      material.color.lerpColors(wood, prince, t);
      material.emissive?.setRGB(0.25 * t, 0.18 * t, 0.05 * t);
    }
  },

  // ---------------------------------------------------------------- сброс и запуск

  setup() {
    const game = this.el.systems['game-loop'];
    this.game = game;
    this.girl = game.objects.get(story.girl);
    this.nut = game.objects.get(story.nutcracker);
    if (!this.girl || !this.nut) throw new Error('story.json: неизвестный персонаж');
    this.bookRight = document.getElementById(story.bookRight);
    if (!document.getElementById(story.bookLeft) || !this.bookRight) throw new Error('story.json: не найдены половины книги');
    if (!this.built) this.build();
    game.switchLocked = true;
    this.enemies = this.el.systems.enemies;
    this.enemies.setup(PAGE);
    this.enemies.setTarget(this.nut.position, mm(story.combat.mouseSpeed));
    this.stopLoops();
    this.restoreLights();
    this.setFade(0);

    // Тело Щелкунчика пересоздаётся при перезапуске: позы, материалы и сабля — заново.
    const body = this.nut.object3D;
    this.pose = new NutcrackerPose(body);
    this.nutColors?.forEach(({ material }) => material.dispose());
    this.nutColors = this.princeMaterials(body, false);
    this.attachSword(body);
    this.princePose ??= new NutcrackerPose(this.prince.object3D);
    const { lying, standing } = story.layout;
    this.lyingPosition.set(...lying.position.map(mm));
    this.lyingRotation.set(...lying.rotationDeg.map(THREE.MathUtils.degToRad));
    this.standingPosition.set(...standing.position.map(mm));
    this.nut.walkSpeed = mm(story.nutcrackerSpeed);

    this.girl.object3D.visible = true;
    this.go('closed');
    this.showPage('page3');
    this.pose.params.jawBroken = 1;
    this.pose.apply();
    this.nut.object3D.visible = false;

    // Закрытая книга: правая половина лицом вниз на левой (сущность могла ещё не загрузиться).
    this.flipIndex = 0;
    const close = () => {
      this.rightOrigin ??= this.bookRight.object3D.position.clone();
      if (this.step === 'closed') this.turnRight(Math.PI);
    };
    if (this.bookRight.hasLoaded) close();
    else this.bookRight.addEventListener('loaded', close, { once: true });
    this.leaf.visible = false;
    this.pageText.visible = false;
    this.hint('closed');
  },

  /** Сабля в правой кисти: клинок вперёд-вверх относительно тела в покое. */
  attachSword(body) {
    const hand = body.getObjectByName('handR');
    body.updateMatrixWorld(true);
    const bodyQuaternion = body.getWorldQuaternion(new THREE.Quaternion());
    const handQuaternion = hand.getWorldQuaternion(new THREE.Quaternion()).premultiply(bodyQuaternion.invert());
    const direction = new THREE.Vector3(0, 0.5, 1).normalize().applyQuaternion(handQuaternion.invert());
    this.swordBoneQuaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction);
    this.swordBoneScale = body.getWorldScale(new THREE.Vector3()).x / hand.getWorldScale(new THREE.Vector3()).x;
    this.swordBone = hand;
    this.swordPivot.removeFromParent();
    this.handSword.visible = false;
    this.mountSword();
  },

  /** Сабля видна и от 1-го лица: тело активного персонажа скрыто, поэтому она переносится к контроллеру или камере. */
  mountSword() {
    const firstPerson = this.game.player === this.nut && this.game.viewMode === 'first';
    const presenting = this.el.renderer.xr.isPresenting;
    const parent = !firstPerson ? this.swordBone : presenting ? this.el.querySelector('#rightHand').object3D : this.el.camera;
    const pivot = this.swordPivot;
    if (pivot.parent !== parent) {
      parent.add(pivot);
      if (firstPerson) {
        pivot.position.set(presenting ? 0 : 0.28, presenting ? 0 : -0.32, presenting ? 0 : -0.55);
        this.handSword.quaternion.copy(this.swordFirst);
        this.handSword.scale.setScalar(1);
      } else {
        pivot.position.set(0, 0, 0);
        this.handSword.quaternion.copy(this.swordBoneQuaternion);
        this.handSword.scale.setScalar(this.swordBoneScale);
      }
    }
    pivot.rotation.x = firstPerson ? -this.pose.params.swing * 1.3 : 0;
  },

  layLying() {
    const body = this.nut.object3D;
    body.position.copy(this.lyingPosition);
    body.rotation.copy(this.lyingRotation);
    this.nut.controlled = false;
    this.nut.lookLocked = true;
  },

  standAt([x, z], yaw) {
    const body = this.nut.object3D;
    body.position.set(mm(x), PAGE, mm(z));
    body.rotation.set(0, yaw, 0);
    // Камера смотрит туда же, куда тело (модель смотрит в +Z, камера — в −Z).
    this.nut.rigYaw = yaw + Math.PI;
    this.pose.reset();
  },

  /** Реквизит и стих страницы: остальное скрыто. */
  showPage(name) {
    for (const [page, group] of Object.entries(this.groups)) group.visible = page === name;
    this.castle.object3D.visible = name === 'page1';
    this.prince.object3D.visible = name === 'page1';
    this.enemies.hideAll();
    this.flyingSword.visible = false;
    this.handSword.visible = name === 'page5';
    if (name === 'page3') {
      this.layLying();
      if (this.step !== 'closed') this.pose.reset();
      this.nut.object3D.visible = this.step !== 'closed' && this.step !== 'opening';
    } else if (name === 'page1') {
      this.nut.object3D.visible = false;
      const [px, pz] = story.layout.page1.prince;
      this.prince.object3D.position.set(mm(px), PAGE, mm(pz));
      this.princePose.reset();
      this.paintPrince(this.princeColors, 1);
      const [mx, mz] = story.layout.page1.mouse;
      this.page1Mouse = this.enemies.spawnMouse(mm(mx), mm(mz), 1, 'prop');
      if (this.page1Mouse) this.page1Mouse.object3D.rotation.y = -Math.PI / 2;
    } else if (name === 'page4') {
      this.fire.intensity = 1;
      this.fire.group.visible = true;
    }
    this.setText(story.poems[name]);
  },

  setText(lines) {
    if (!lines) {
      this.pageText.visible = false;
      return;
    }
    this.textTexture?.dispose();
    const { texture, aspect } = drawText(lines, { size: 44, color: '#3a2410', background: '', padding: 24 });
    this.textTexture = texture;
    this.textMaterial.map = texture;
    this.textMaterial.needsUpdate = true;
    const [width, height] = story.leftPage.size.map(mm);
    // Короткий стих не раздувается на всю страницу: не больше 0,55 м на строку.
    const h = Math.min(height, width / aspect, lines.length * 0.55);
    this.pageText.scale.set(h * aspect, 1, h);
    this.pageText.visible = true;
  },

  hint(name, value) {
    this.hintName = name;
    const panel = this.panel?.components['text-panel'];
    if (!panel?.mesh) {
      // Панель ещё инициализируется: показать, когда загрузится.
      this.panel?.addEventListener('loaded', () => this.hint(this.hintName), { once: true });
      return;
    }
    const lines = name && story.hints[name];
    if (!lines) return panel.hide();
    panel.show(value === undefined ? lines : lines.map(line => line.replace('{s}', value)));
  },

  play(name) {
    this.el.systems.audio.play(story.sounds[name]);
  },

  loop(name, volume) {
    const handle = this.el.systems.audio.loop(story.sounds[name], volume);
    this.loops.push(handle);
    return handle;
  },

  stopLoops() {
    this.loops.splice(0).forEach(handle => handle.stop());
  },

  setFade(opacity) {
    this.fader.material.opacity = opacity;
    this.fader.visible = opacity > 0.001;
  },

  restoreLights() {
    for (const { el, intensity } of this.lights) el.setAttribute('light', 'intensity', intensity);
  },

  dimLights(factor) {
    for (const { el, intensity } of this.lights) el.setAttribute('light', 'intensity', intensity * factor);
  },

  /** Активный персонаж по сюжету. */
  become(state, controlled) {
    if (this.game.player !== state) this.game.activate(state);
    state.controlled = controlled;
    state.lookLocked = !controlled && state === this.nut;
  },

  go(step) {
    this.step = step;
    this.time = 0;
    this.lastTime = -1;
  },

  // ---------------------------------------------------------------- ввод

  handleAction() {
    if (!this.game?.ready) return;
    const step = this.step;
    if (step === 'closed') {
      this.go('opening');
      this.hint(null);
      this.play('open');
    } else if (step === 'prologue' && this.hovered) {
      this.go('repair');
      this.glow.visible = false;
      this.hint(null);
      this.play('repairStart');
    } else if (FLIPS[step]) {
      this.flip(...FLIPS[step]);
    } else if (step === 'page4-wind') {
      this.gust();
    } else if (step === 'end') {
      this.el.systems.menu.open('main');
    } else {
      this.attack();
    }
  },

  /** Удар саблей (бой страниц 2 и 5) или «пронзить» в момент выбора. */
  attack() {
    if (this.step === 'choice') return this.choose('pierce');
    const fighting = this.step === 'page2' || this.step === 'page2-king' || this.step === 'page5' || this.step === 'page5-king';
    if (!fighting || this.game.player !== this.nut || !this.nut.controlled || this.swingTime < story.combat.swingSeconds) return;
    this.swingTime = 0;
    const result = this.enemies.strike(this.nut.position, this.nut.object3D.rotation.y,
      mm(story.combat.hitRadius), THREE.MathUtils.degToRad(story.combat.hitAngleDeg / 2));
    if (result) this.play('hit');
    if (result === 'mouse') this.killed++;
  },

  gust() {
    this.fire.intensity = Math.max(0, this.fire.intensity - story.wind.gust);
    this.gustCooldown = story.wind.cooldown;
  },

  choose(choice) {
    this.enemies.frozen = false;
    this.hint(null);
    this.go(choice === 'pierce' ? 'endingA' : 'endingB');
    this.setText(story.poems[choice === 'pierce' ? 'endingA' : 'endingB']);
    if (choice !== 'pierce') this.girl.object3D.visible = false;
  },

  /** Перелистывание: лист поворачивается вокруг корешка; на середине меняется содержимое. */
  flip(direction, page) {
    this.flipDirection = direction;
    this.flipTarget = page;
    this.flipSwapped = false;
    this.hint(null);
    this.become(this.girl, false);
    this.leaf.visible = true;
    this.leaf.rotation.z = direction > 0 ? 0 : Math.PI;
    this.el.systems.audio.play(story.sounds.flip[this.flipIndex++ % story.sounds.flip.length]);
    this.go('flipping');
  },

  // ---------------------------------------------------------------- такт

  tick(time, dt) {
    if (!dt || this.step === 'idle' || !this.game || this.game.paused) return;
    const seconds = Math.min(dt, 100) / 1000;
    this.time += seconds;
    this.lastTime = this.time - seconds;
    this.swingTime = (this.swingTime ?? 1) + seconds;
    this.gustCooldown = Math.max(0, (this.gustCooldown ?? 0) - seconds);
    const t = this.time;
    const p = this.pose.params;

    switch (this.step) {
      case 'opening': {
        const progress = clamp01(t / story.openSeconds);
        this.turnRight(Math.PI * (1 - smooth(progress)));
        if (progress === 1) {
          this.nut.object3D.visible = true;
          this.pageText.visible = true;
          this.go('prologue');
          this.hint('prologue');
        }
        break;
      }
      case 'prologue':
        this.updateGaze();
        break;
      case 'repair':
        this.tickRepair(t, p);
        break;
      case 'flipping': {
        const progress = clamp01(t / story.flipSeconds);
        const angle = Math.PI * smooth(progress);
        this.leaf.rotation.z = this.flipDirection > 0 ? angle : Math.PI - angle;
        if (!this.flipSwapped && progress >= 0.5) {
          this.flipSwapped = true;
          this.showPage(this.flipTarget === 'page5' ? 'page2' : this.flipTarget);
          if (this.flipTarget === 'page5') this.setText(story.poems.page5);
        }
        if (progress === 1) {
          this.leaf.visible = false;
          this.enterPage(this.flipTarget);
        }
        break;
      }
      case 'page1':
        this.tickPage1(t);
        break;
      case 'page2':
      case 'page2-king':
      case 'page5':
      case 'page5-king':
        this.tickFight(t, seconds);
        break;
      case 'page2-fall':
        this.tickFall(t, seconds);
        break;
      case 'page4':
      case 'page4-wind':
      case 'page4-sword':
      case 'page4-done':
        this.tickCity(t, seconds);
        break;
      case 'choice': {
        const left = Math.max(0, Math.ceil(story.choice.seconds - t));
        if (left !== this.choiceLeft) {
          this.choiceLeft = left;
          this.hint('choice', left);
        }
        if (t >= story.choice.seconds) this.choose(story.choice.timeout === 'pierce' ? 'pierce' : 'spare');
        break;
      }
      case 'page5-fallen':
        if (t >= 0.9) this.enterChoice();
        break;
      case 'endingA':
        this.tickEndingA(t, p);
        break;
      case 'endingB':
        this.tickEndingB(t, p);
        break;
    }
    // Ходьба и удар Щелкунчика под управлением игрока.
    if (this.game.player === this.nut && this.nut.controlled) {
      p.walk = this.nut.speed > 0 ? p.walk + seconds * 2.2 : 0;
      p.swing = bell(this.swingTime, 0, story.combat.swingSeconds);
    }
    if (this.nut.object3D.visible) this.pose.apply();
    this.mountSword();
  },

  /** Ремонт челюсти и пробуждение: встаёт, моргает, оглядывается, кланяется, идёт к корешку, жест назад. */
  tickRepair(t, p) {
    const body = this.nut.object3D;
    p.jawBroken = 1 - span(t, 0, 0.6);
    this.cue(t, 0.6, 'repairEnd');
    const rise = span(t, 0.8, 2.3);
    body.position.lerpVectors(this.lyingPosition, this.standingPosition, rise);
    body.rotation.set(this.lyingRotation.x * (1 - rise), 0, 0);
    p.blink = Math.max(bell(t, 2.4, 2.6), bell(t, 2.9, 3.1));
    p.turn = Math.sin(clamp01((t - 3.2) / 1.2) * Math.PI * 2) * (t < 4.4 ? 1 : 0);
    p.bow = bell(t, 4.6, 5.8);
    this.cue(t, 4.6, 'bow');
    // Поворот к левой странице и шаги к корешку.
    body.rotation.y = -Math.PI / 2 * span(t, 6, 6.4);
    const [tx, , tz] = this.prologueTarget;
    const walkTime = Math.abs(this.standingPosition.x - tx) / this.nut.walkSpeed;
    const walk = clamp01((t - 6.4) / walkTime);
    if (t >= 6.4) body.position.set(THREE.MathUtils.lerp(this.standingPosition.x, tx, walk), PAGE, tz);
    p.walk = walk > 0 && walk < 1 ? (t - 6.4) * 2.2 : 0;
    p.point = span(t, 6.6 + walkTime, 7.2 + walkTime);
    if (t >= 7.6 + walkTime) {
      this.go('flip-back');
      this.hint('flipBack');
    }
  },

  /** Страница 1: принц преклоняет колено, мышь пищит, принц деревенеет. */
  tickPage1(t) {
    const pose = this.princePose.params;
    pose.kneel = span(t, 0.5, 1.5);
    this.prince.object3D.position.y = PAGE - 0.3 * pose.kneel;
    this.princePose.apply();
    if (this.page1Mouse) this.page1Mouse.object3D.position.y = PAGE + bell(t, 1.8, 2.3) * 0.4;
    this.cue(t, 0.1, 'fanfare');
    this.cue(t, 1.8, 'squeak');
    this.cue(t, 2.6, 'wooden');
    this.paintPrince(this.princeColors, 1 - span(t, 2.6, 4.6));
    if (t >= 5) {
      this.go('page1-done');
      this.hint('flip');
    }
  },

  /** Разовый звук, когда время шага проходит отметку at. */
  cue(t, at, name) {
    if (t >= at && this.lastTime < at) this.play(name);
  },

  enterPage(page) {
    this.cues = null;
    if (page === 'page1') {
      this.become(this.girl, false);
      this.go('page1');
    } else if (page === 'page2' || page === 'page5') {
      const layout = story.layout[page];
      this.standAt(layout.start, Math.PI);
      this.nut.object3D.visible = true;
      this.handSword.visible = true;
      this.become(this.nut, true);
      this.killed = 0;
      this.spawned = 0;
      this.spawnTimer = 0;
      if (page === 'page5') {
        for (const [x, z] of layout.spawn) this.enemies.spawnMouse(mm(x), mm(z));
        this.spawned = layout.spawn.length;
        this.loop('battle', 0.6);
      } else {
        this.loop('horde', 0.6);
      }
      this.go(page);
      this.hint('fight');
    } else if (page === 'page3') {
      this.become(this.girl, false);
      this.go('page3');
      this.hint('flip');
    } else if (page === 'page4') {
      this.standAt(story.layout.page4.start, Math.PI);
      this.nut.object3D.visible = true;
      this.become(this.nut, true);
      this.go('page4');
      this.hint('toFire');
    }
  },

  tickFight(t, seconds) {
    const combat = story.combat;
    const king = this.enemies.king;
    if (this.step === 'page2') {
      // Волны мышей: не больше page2Alive одновременно, всего page2Mice; затем — король.
      this.spawnTimer -= seconds;
      if (this.spawnTimer <= 0 && this.spawned < combat.page2Mice && this.enemies.activeMice() < combat.page2Alive) {
        const [x0, x1] = story.layout.page2.spawnX;
        if (this.enemies.spawnMouse(mm(THREE.MathUtils.randFloat(x0, x1)), mm(story.layout.page2.spawnZ))) this.spawned++;
        this.spawnTimer = 1.2;
      }
      if (this.killed >= combat.page2Mice || t >= combat.page2Seconds) this.summonKing('page2-king');
    } else if (this.step === 'page5') {
      if (this.enemies.activeMice() === 0) this.summonKing('page5-king');
    } else if (this.step === 'page2-king') {
      // Король сильнее: удар хвостом выбивает саблю.
      if (this.enemies.kingDistance() < 1.4) {
        this.enemies.kingStrike();
        this.play('hit');
        this.become(this.nut, false);
        this.swordPivot.getWorldPosition(this.flyingSword.position);
        this.flyingSword.visible = true;
        this.handSword.visible = false;
        this.swordVelocity.set(1.5, 4, -1);
        this.go('page2-fall');
      }
    } else if (this.step === 'page5-king') {
      if (king.state === 'idle-fight' && king.time > 1) king.state = 'walk';
      if (king.state === 'walk' && this.enemies.kingDistance() < 1.2) this.enemies.kingStrike();
      if (king.hits >= combat.kingHits) {
        this.enemies.kingFall();
        this.play('fall');
        this.stopLoops();
        this.become(this.nut, false);
        this.go('page5-fallen');
      }
    }
  },

  summonKing(step) {
    const [x, z] = story.layout[step.startsWith('page2') ? 'page2' : 'page5'].kingStart;
    this.enemies.showKing(mm(x), mm(z), mm(story.combat.kingSpeed));
    this.play('king');
    this.go(step);
  },

  /** Страница 2: сабля улетает, Щелкунчик падает, затемнение, ход переходит к Мэри. */
  tickFall(t, seconds) {
    const body = this.nut.object3D;
    if (this.flyingSword.visible) {
      this.swordVelocity.y -= 9.8 * seconds;
      this.flyingSword.position.addScaledVector(this.swordVelocity, seconds);
      this.flyingSword.rotation.z += seconds * 12;
      if (this.flyingSword.position.y <= PAGE + 0.02) {
        this.flyingSword.position.y = PAGE + 0.02;
        this.flyingSword.rotation.set(Math.PI / 2, 0, 0.4);
        this.swordVelocity.set(0, 0, 0);
      }
    }
    const fall = span(t, 0.2, 0.8);
    body.rotation.x = -Math.PI / 2 * fall;
    body.position.y = PAGE + 0.2 * fall;
    this.cue(t, 0.8, 'fall');
    if (t < 2.8) this.setFade(span(t, 2, 2.8));
    else this.setFade(1 - span(t, 2.8, 3.6));
    if (t >= 2.8 && this.lastTime < 2.8) {
      this.stopLoops();
      this.enemies.hideAll();
      this.become(this.girl, false);
    }
    if (t >= 3.6) {
      this.setFade(0);
      this.go('page2-done');
      this.hint('flip');
    }
  },

  /** Страница 4: дойти до пожара → ветер Мэри → получить саблю у жителей. */
  tickCity(t, seconds) {
    this.fire.update(seconds);
    const [fx, fz] = this.firePoint;
    // Жители в тревоге подпрыгивают, пока горит дом.
    for (let index = 0; index < this.citizens.length; index++) {
      this.citizens[index].position.y = PAGE + (this.fire.intensity > 0 ? Math.abs(Math.sin(t * 6 + index)) * 0.15 : 0);
    }
    if (this.step === 'page4') {
      if (Math.hypot(this.nut.position.x - fx, this.nut.position.z - fz) < mm(story.layout.page4.fireRadius)) {
        this.become(this.girl, false);
        this.loop('wind', 0.5);
        this.go('page4-wind');
        this.hint('wind');
      }
    } else if (this.step === 'page4-wind') {
      this.detectSwing(seconds);
      if (this.fire.intensity <= 0) {
        this.stopLoops();
        this.fire.group.visible = false;
        this.become(this.nut, true);
        this.go('page4-sword');
        this.hint('toCitizens');
      }
    } else if (this.step === 'page4-sword') {
      const helper = this.citizens[1].position;
      if (!this.handSword.visible && Math.hypot(this.nut.position.x - helper.x, this.nut.position.z - helper.z) < 1.5) {
        this.handSword.visible = true;
        this.play('sword');
        this.swordTime = t;
      }
      if (this.handSword.visible && t - this.swordTime >= 1.5) {
        this.become(this.girl, false);
        this.go('page4-done');
        this.hint('flip');
      }
    }
  },

  /** VR: быстрый взмах любым контроллером — порыв ветра. */
  detectSwing(seconds) {
    if (!this.el.renderer.xr.isPresenting) return;
    for (let index = 0; index < HANDS.length; index++) {
      const hand = this.el.querySelector(HANDS[index]);
      if (!hand?.components['tracked-controls']?.controller) continue;
      hand.object3D.getWorldPosition(this.handPosition);
      const previous = this.handPrevious[index];
      if (this.handReady[index]) {
        const speed = this.handPosition.distanceTo(previous) / seconds;
        if (speed > mm(story.wind.handSpeed) && this.gustCooldown === 0) this.gust();
      }
      previous.copy(this.handPosition);
      this.handReady[index] = true;
    }
  },

  /** Выбор: всё замирает, мир темнеет, таймер. */
  enterChoice() {
    this.enemies.frozen = true;
    this.dimLights(0.45);
    this.choiceLeft = -1;
    this.go('choice');
  },

  tickEndingA(t, p) {
    p.swing = bell(t, 0, 0.5);
    const king = this.enemies.king.object3D;
    const vanish = span(t, 0.4, 1.4);
    king.scale.setScalar(Math.max(0.01, 1 - vanish));
    if (t >= 1.4 && this.lastTime < 1.4) {
      king.visible = false;
      this.restoreLights();
    }
    this.cue(t, 1.5, 'endingA');
    const change = span(t, 1.5, 4);
    this.paintPrince(this.nutColors, change);
    this.sparkAt(this.nut.object3D, bell(t, 1.5, 4.5), 2.5);
    if (t >= 4.5 && this.lastTime < 4.5) {
      this.go('end');
      this.hint('end');
    }
  },

  tickEndingB(t, p) {
    p.lower = span(t, 0, 0.8);
    const king = this.enemies.king.object3D;
    const puff = span(t, 0.8, 1.3);
    king.scale.setScalar(Math.max(0.01, 1 - puff));
    this.sparkAt(king, bell(t, 0.8, 1.8), 2);
    if (t >= 1.2 && this.lastTime < 1.2) {
      // Король превращается ровно в трёх мышей, они остаются рядом со Щелкунчиком.
      king.visible = false;
      const base = this.nut.position;
      for (let index = 0; index < 3; index++) {
        const angle = -0.6 + index * 0.6;
        this.enemies.spawnMouse(base.x + Math.sin(angle) * 0.9, base.z - Math.cos(angle) * 0.9, 0.6, 'stay');
      }
      this.play('endingB');
      this.restoreLights();
    }
    if (t >= 3 && this.lastTime < 3) {
      this.go('end');
      this.hint('end');
    }
  },

  sparkAt(object, strength, size) {
    this.spark.visible = strength > 0.01;
    if (!this.spark.visible) return;
    object.getWorldPosition(this.spark.position);
    this.spark.position.y += 1;
    this.spark.scale.setScalar(size * (0.6 + strength));
    this.spark.material.opacity = strength;
  },

  /** Поворот правой половины вокруг корешка: θ = π — закрыта (лицом вниз на левой), 0 — раскрыта. */
  turnRight(angle) {
    const object = this.bookRight.object3D;
    const dx = this.rightOrigin.x - this.hinge.x;
    const dy = this.rightOrigin.y - this.hinge.y;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    object.position.set(this.hinge.x + dx * cos - dy * sin, this.hinge.y + dx * sin + dy * cos, this.rightOrigin.z);
    object.rotation.set(0, 0, angle);
  },

  /** Центр взгляда наведён на голову Щелкунчика: угол меньше углового радиуса + 2°. */
  updateGaze() {
    const renderer = this.el.renderer;
    const camera = renderer.xr.isPresenting ? renderer.xr.getCamera() : this.el.camera;
    camera.getWorldPosition(this.cameraPosition);
    camera.getWorldDirection(this.cameraDirection);
    this.pose.bones.head.getWorldPosition(this.target);
    const radius = 0.45;
    this.toTarget.subVectors(this.target, this.cameraPosition);
    const distance = this.toTarget.length();
    const angle = this.cameraDirection.angleTo(this.toTarget);
    this.hovered = angle < Math.asin(Math.min(1, radius / Math.max(distance, 1e-6))) + GAZE_MARGIN;
    this.glow.visible = this.hovered;
    this.glow.position.copy(this.target);
    // Подсветка не меньше 2° по углу обзора, чтобы её было видно с высоты Мэри.
    this.glow.scale.setScalar(Math.max(radius, distance * Math.tan(GAZE_MARGIN)));
  }
});
