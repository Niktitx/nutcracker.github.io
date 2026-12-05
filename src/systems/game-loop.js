import dynamicData from '../data/dynamic.json';
import { parsePath, buildSegment, sampleAt } from '../utils/svg-path.js';
import { hitboxMaterial, debugObject, setDevVisible, isDevVisible } from '../utils/dev-mode.js';

/** @type {any} Схема описана в ARCHITECTURE.md; проверяется в build(). */
const dynamic = dynamicData;

const meters = value => value / 1000;
const EVENT_TYPES = ['move-next', 'sound', 'controls'];
/** Высота камеры над ригом (a-camera в index.html; в VR — рост игрока по трекингу). */
const CAMERA_HEIGHT = 1.6;
/** Камера от 3-го лица: позади тела на THIRD_BACK роста и выше глаз на THIRD_UP роста. */
const THIRD_BACK = 1.6;
const THIRD_UP = 0.5;

function vector(value, label, positiveOnly) {
  if (!Array.isArray(value) || value.length !== 3 ||
      !value.every(n => Number.isFinite(n) && (!positiveOnly || n > 0))) {
    throw new Error('Некорректное значение ' + label + ': ' + JSON.stringify(value));
  }
  return value;
}

function vector4(value, label) {
  if (!Array.isArray(value) || value.length !== 4 || !value.every(Number.isFinite)) {
    throw new Error('Некорректное значение ' + label + ': ' + JSON.stringify(value));
  }
  return value;
}

function positive(value, label) {
  if (!Number.isFinite(value) || value <= 0) throw new Error('Некорректное значение ' + label + ': ' + value);
  return value;
}

function optionalBoolean(value, label) {
  if (value !== undefined && typeof value !== 'boolean') throw new Error(label + ': ожидалось true/false');
  return value;
}

function findNode(source, name, label) {
  let found = source.getObjectByName(name);
  if (!found) source.traverse(node => {
    if (node.userData.name === name) found = node;
  });
  if (!found) throw new Error(label + ': не найден узел ' + name);
  return found;
}

/**
 * Высота глаз над ногами (м) по исходной модели: центр узла eyeNode относительно низа
 * габарита тела, умноженный на масштаб, который world-loader применит для height.
 */
function eyeHeight(source, record, height) {
  source.updateMatrixWorld(true);
  const body = record.node ? findNode(source, record.node, record.id) : source;
  const bodyBox = new THREE.Box3().setFromObject(body, true);
  const eyeBox = new THREE.Box3().setFromObject(findNode(body, record.eyeNode, record.id), true);
  const scale = height / (bodyBox.max.y - bodyBox.min.y);
  return (eyeBox.getCenter(new THREE.Vector3()).y - bodyBox.min.y) * scale;
}

const hitboxGeometry = new THREE.BoxGeometry(1, 1, 1);
// Динамические хитбоксы в режиме разработчика — голубые.
const dynamicHitboxMaterial = hitboxMaterial(0x00c8ff);

/**
 * Игровой цикл динамических объектов (DYNAMIC.md). Система тикает до компонентов:
 * 1) статическая геометрия, 2) хитбоксы динамических объектов, 3) треки, 4) ввод с клавиатуры,
 * 5) отрисовку выполняет A-Frame. Все величины внутри — метры и м/с.
 * Каждый динамический объект — тело (экземпляр модели); риг следует за глазами активного персонажа.
 */
AFRAME.registerSystem('game-loop', {
  init() {
    /** Таблица динамических объектов: id → состояние. */
    this.objects = new Map();
    /** Треки: id → { id, object, points, segments, closed, armed }. */
    this.tracks = new Map();
    /** Таблица событий игровых точек: id → описание из dynamic.json. */
    this.events = new Map();
    this.staticColliders = [];
    this.owned = [];
    this.ready = false;
    /** Активный персонаж (игрок действует от его лица). */
    this.player = null;
    /** Пока true, действие (пробел, A/X) не переключает персонажа — его обрабатывает сценарий. */
    this.switchLocked = false;
    /** Пауза (меню): тики, ввод и действие игнорируются. */
    this.paused = false;
    /** Вид: 'first' — из глаз персонажа, 'third' — позади и выше него. */
    this.viewMode = 'first';

    this.candidate = new THREE.OBB();
    this.sphere = new THREE.Sphere();
    this.matrix = new THREE.Matrix4();
    this.unit = new THREE.Vector3(1, 1, 1);
    this.walk = new THREE.Vector3();
    this.next = new THREE.Vector3();
    this.previous = new THREE.Vector3();
    this.look = new THREE.Vector3();

    this.onReady = () => {
      try {
        this.build();
      } catch (error) {
        this.teardown();
        console.error(error);
        this.el.emit('world-error', { message: error.message });
      }
    };
    this.onKeyDown = event => {
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.code === 'Space') {
        event.preventDefault();
        this.action();
      } else if (event.code === 'Tab') {
        event.preventDefault();
        // Tab — весь режим разработчика: хитбоксы, треки, отладочные метки (T-14).
        setDevVisible(!isDevVisible());
        this.el.emit('dev-mode-changed', { shown: isDevVisible() });
      }
    };
    this.onButton = () => this.action();
    // Перезапуск игрового сеанса без перезагрузки страницы и без выхода из VR (AGENTS.md).
    this.onManager = event => {
      if (event.detail?.action === 'restart' && this.el.components['world-loader']?.assets) this.onReady();
    };
    this.el.addEventListener('game-manager', this.onManager);
    this.el.addEventListener('world-ready', this.onReady);
    window.addEventListener('keydown', this.onKeyDown);
    this.buttons = [['#leftHand', 'xbuttondown'], ['#rightHand', 'abuttondown']];
    for (const [selector, type] of this.buttons) this.el.querySelector(selector)?.addEventListener(type, this.onButton);
  },

  build() {
    this.teardown();
    if (dynamic.units !== 'mm') throw new Error('dynamic.json: ожидались координаты в миллиметрах');
    const loader = this.el.components['world-loader'];
    const assets = loader.assets;
    this.rig = this.el.querySelector('#rig');

    for (const [id, event] of Object.entries(dynamic.events ?? {})) {
      if (!EVENT_TYPES.includes(event?.type)) throw new Error('Событие ' + id + ': неизвестный тип ' + event?.type);
      if (event.type === 'move-next') positive(event.speed, id + '.speed');
      if (event.type === 'sound' && assets.get(event.asset)?.kind !== 'binary') {
        throw new Error('Событие ' + id + ': ожидался аудиофайл из каталога, получено ' + event.asset);
      }
      if (event.type === 'controls') {
        optionalBoolean(event.move, id + '.move');
        optionalBoolean(event.look, id + '.look');
      }
      this.events.set(id, event);
    }

    for (const record of dynamic.objects ?? []) this.createObject(record, loader);
    const players = [...this.objects.values()].filter(state => state.active);
    if (players.length !== 1 || !players[0].playable) {
      throw new Error('dynamic.json: ровно один объект должен быть active и playable');
    }

    for (const record of dynamic.tracks ?? []) this.createTrack(record);

    this.staticColliders = loader.colliders.slice();
    // Визуализация треков видна только в режиме разработчика (dev-mode.js, меню «Настройки»).
    for (const id of this.tracks.keys()) {
      const debug = document.createElement('a-entity');
      debug.setAttribute('track-debug', { track: id });
      debugObject(/** @type {any} */ (debug).object3D);
      this.el.appendChild(debug);
      this.owned.push(debug);
    }
    this.ready = true;
    this.activate(players[0]);
    for (const track of this.tracks.values()) {
      if (!track.autostart) continue;
      const state = this.objects.get(track.object);
      state.position.copy(track.points[0].position);
      this.startTrack(track, state);
    }
    this.el.emit('game-ready', { objects: this.objects.size, tracks: this.tracks.size });
  },

  createObject(record, loader) {
    const id = record.id;
    if (typeof id !== 'string' || !id || this.objects.has(id)) {
      throw new Error('Некорректный или повторяющийся id динамического объекта: ' + id);
    }
    const asset = loader.assets.get(record.asset);
    if (asset?.kind !== 'model') throw new Error(id + ': ожидалась модель из каталога, получено ' + record.asset);
    const height = meters(positive(record.height, id + '.height'));
    const playable = optionalBoolean(record.playable, id + '.playable') ?? false;
    if (playable && typeof record.eyeNode !== 'string') throw new Error(id + ': для playable нужен eyeNode');
    const eye = playable ? eyeHeight(asset.value, record, height) : 0;
    const body = loader.createInstance({
      id, asset: record.asset, node: record.node, height: record.height, anchor: 'bottom', animated: record.animated,
      position: vector(record.position, id + '.position'),
      rotationDeg: vector(record.rotationDeg, id + '.rotationDeg')
    });
    this.owned.push(body);
    this.loaderEntities = loader.entities;
    const object3D = body.object3D;
    const [x, y, z] = record.position.map(meters);
    object3D.position.set(x, y, z);
    object3D.rotation.set(...record.rotationDeg.map(THREE.MathUtils.degToRad));

    const [w, h, d] = vector(record.hitbox, id + '.hitbox', true).map(meters);
    const hitbox = document.createElement('a-entity');
    hitbox.setAttribute('position', { x: 0, y: h / 2, z: 0 });
    const shape = new THREE.Mesh(hitboxGeometry, dynamicHitboxMaterial);
    shape.scale.set(w, h, d);
    hitbox.setObject3D('mesh', shape);
    hitbox.setAttribute('obb-collider', '');
    hitbox.classList.add('dynamic-hitbox');
    body.appendChild(hitbox);

    this.objects.set(id, {
      id,
      asset: record.asset,
      entity: body,
      object3D,
      position: object3D.position,
      direction: new THREE.Vector3(Math.sin(object3D.rotation.y), 0, Math.cos(object3D.rotation.y)),
      speed: 0,
      walkSpeed: meters(positive(record.speed, id + '.speed')),
      offset: new THREE.Vector3(0, h / 2, 0),
      half: new THREE.Vector3(w / 2, h / 2, d / 2),
      obb: new THREE.OBB(),
      blocked: false,
      controlled: optionalBoolean(record.controlled, id + '.controlled') ?? true,
      active: optionalBoolean(record.active, id + '.active') ?? false,
      playable,
      hands: optionalBoolean(record.hands, id + '.hands') ?? false,
      faceDirection: optionalBoolean(record.faceDirection, id + '.faceDirection') ?? false,
      eye,
      height,
      // Границы ходьбы [minX, maxX, minZ, maxZ] в метрах (поле bounds, мм) — край страницы книги.
      bounds: record.bounds ? vector4(record.bounds, id + '.bounds').map(meters) : null,
      // Пока true, тело не поворачивается за взглядом (сюжетная анимация).
      lookLocked: false,
      // Модель смотрит вдоль +Z, камера — вдоль −Z: риг развёрнут на 180° относительно тела.
      rigYaw: object3D.rotation.y + Math.PI,
      ride: null
    });
  },

  createTrack(record) {
    const id = record.id;
    if (typeof id !== 'string' || !id || this.tracks.has(id)) throw new Error('Некорректный или повторяющийся id трека: ' + id);
    if (!this.objects.has(record.object)) throw new Error(id + ': неизвестный динамический объект ' + record.object);
    const { vertices, curves } = parsePath(record.d, id);
    if (!Array.isArray(record.points) || record.points.length !== vertices.length) {
      throw new Error(id + ': число точек (' + record.points?.length + ') не совпадает с вершинами пути (' + vertices.length + ')');
    }
    const radius = positive(record.radius, id + '.radius');
    const points = vertices.map(([x, y, z], index) => {
      const point = record.points[index];
      const events = point.events ?? [];
      for (const event of events) {
        if (!this.events.has(event)) throw new Error(id + '.points[' + index + ']: неизвестное событие ' + event);
      }
      return {
        position: new THREE.Vector3(meters(x), meters(y), meters(z)),
        radius: meters(point.radius === undefined ? radius : positive(point.radius, id + '.points[' + index + '].radius')),
        events
      };
    });
    const first = points[0].position;
    this.tracks.set(id, {
      id,
      object: record.object,
      points,
      segments: curves.map(buildSegment),
      // Замкнутый путь: последняя вершина совпадает с первой, move-next в ней ведёт на сегмент 0.
      closed: first.distanceTo(points[points.length - 1].position) < 0.001,
      autostart: optionalBoolean(record.autostart, id + '.autostart') ?? false,
      armed: false
    });
  },

  teardown() {
    this.ready = false;
    this.player = null;
    // Тела созданы через world-loader: убираем их и из его списка, чтобы перезапуски не копили ссылки.
    for (const entity of this.owned.splice(0)) {
      entity.remove();
      const index = this.loaderEntities?.indexOf(entity) ?? -1;
      if (index >= 0) this.loaderEntities.splice(index, 1);
    }
    this.objects.clear();
    this.tracks.clear();
    this.events.clear();
    this.staticColliders = [];
  },

  remove() {
    this.el.removeEventListener('world-ready', this.onReady);
    window.removeEventListener('keydown', this.onKeyDown);
    this.el.removeEventListener('game-manager', this.onManager);
    for (const [selector, type] of this.buttons) this.el.querySelector(selector)?.removeEventListener(type, this.onButton);
    this.teardown();
  },

  /** Делает персонажа активным: риг переносится к его глазам, его тело скрывается. */
  activate(state) {
    const previous = this.player;
    if (previous) {
      previous.rigYaw = this.rig.object3D.rotation.y;
      previous.active = false;
      previous.object3D.visible = true;
    }
    state.active = true;
    state.object3D.visible = this.viewMode === 'third';
    this.player = state;
    this.rig.object3D.rotation.y = state.rigYaw;
    this.followPlayer();
    this.el.emit('character-changed', { id: state.id, hands: state.hands && this.viewMode === 'first' });
  },

  /** Вид от 1-го ('first') или 3-го ('third') лица. От 3-го лица тело видно, кистей нет. */
  setViewMode(mode) {
    if (mode !== 'first' && mode !== 'third') throw new Error('Неизвестный режим камеры: ' + mode);
    this.viewMode = mode;
    if (this.ready) this.activate(this.player);
  },

  /**
   * Действие игрока (пробел или кнопка A/X): сцена получает событие action; если переключение
   * не заблокировано сценарием, активным становится следующий персонаж.
   */
  action() {
    if (!this.ready || this.paused) return;
    this.el.emit('action', { player: this.player.id });
    if (!this.switchLocked) this.switchCharacter();
  },

  /** Следующий персонаж с playable. Позиции всех тел сохраняются. */
  switchCharacter() {
    if (!this.ready) return;
    const playable = [...this.objects.values()].filter(state => state.playable);
    if (playable.length < 2) return;
    this.activate(playable[(playable.indexOf(this.player) + 1) % playable.length]);
  },

  /**
   * Риг стоит так, чтобы камера оказалась на уровне глаз активного тела; от 3-го лица —
   * позади тела по горизонтальному направлению взгляда и выше глаз.
   */
  followPlayer() {
    const state = this.player;
    const rig = this.rig.object3D.position;
    rig.set(state.position.x, state.position.y + state.eye - CAMERA_HEIGHT, state.position.z);
    if (this.viewMode !== 'third') return;
    this.cameraDirection(this.look);
    const length = Math.hypot(this.look.x, this.look.z);
    if (length < 0.001) return;
    const back = THIRD_BACK * state.height / length;
    rig.x -= this.look.x * back;
    rig.z -= this.look.z * back;
    rig.y += THIRD_UP * state.height;
  },

  /** Направление взгляда камеры в мире (XR-камера в VR). */
  cameraDirection(out) {
    const scene = this.el;
    const camera = scene.renderer.xr.isPresenting ? scene.renderer.xr.getCamera() : scene.camera;
    return camera.getWorldDirection(out);
  },

  tick(time, dt) {
    if (!this.ready || this.paused || !dt) return;
    const seconds = Math.min(dt, 100) / 1000;
    // 1. Статическая геометрия: OBB коллайдеров неподвижны, их поддерживает obb-collider.
    // 2. Геометрия динамических объектов.
    for (const state of this.objects.values()) {
      this.hitboxAt(state, state.position, state.obb);
      state.blocked = this.collides(state, state.obb);
    }
    // 3. Состояние по трекам.
    for (const track of this.tracks.values()) this.updateTrack(track, seconds);
    // 4. Состояние по нажатым клавишам.
    for (const state of this.objects.values()) this.updateInput(state, seconds);
    // Риг следует за активным телом, тело поворачивается за взглядом.
    this.followPlayer();
    this.turnPlayerBody();
    // 5. Отрисовка — рендер A-Frame после тиков.
  },

  turnPlayerBody() {
    if (this.player.lookLocked) return;
    this.cameraDirection(this.look);
    if (Math.hypot(this.look.x, this.look.z) > 0.001) {
      this.player.object3D.rotation.y = Math.atan2(this.look.x, this.look.z);
    }
  },

  /** OBB хитбокса объекта, если бы его тело стояло в position (без аллокаций). */
  hitboxAt(state, position, out) {
    const object = state.object3D;
    this.matrix.compose(position, object.quaternion, this.unit);
    if (object.parent) this.matrix.premultiply(object.parent.matrixWorld);
    out.center.copy(state.offset).applyMatrix4(this.matrix);
    out.halfSize.copy(state.half);
    out.rotation.setFromMatrix4(this.matrix);
    return out;
  },

  /** Пересекается ли OBB со статическими коллайдерами или хитбоксами других динамических объектов. */
  collides(state, obb) {
    for (const el of this.staticColliders) {
      const other = el.components['obb-collider']?.obb;
      if (other && other.halfSize.x > 0 && obb.intersectsOBB(other)) return true;
    }
    for (const other of this.objects.values()) {
      if (other !== state && obb.intersectsOBB(other.obb)) return true;
    }
    return false;
  },

  updateTrack(track, seconds) {
    const state = this.objects.get(track.object);
    if (state.ride) {
      if (state.ride.track === track) this.advance(state, seconds);
      return;
    }
    const start = track.points[0];
    this.sphere.center.copy(start.position);
    this.sphere.radius = start.radius;
    const inside = state.obb.intersectsSphere(this.sphere);
    if (inside && track.armed) this.startTrack(track, state);
    // Триггер взводится заново только после выхода объекта из сферы.
    track.armed = !inside;
  },

  startTrack(track, state) {
    state.ride = { track, segment: -1, distance: 0, speed: 0 };
    this.el.emit('track-start', { track: track.id, object: state.id });
    this.reachPoint(state, 0);
  },

  advance(state, seconds) {
    const ride = state.ride;
    this.previous.copy(state.position);
    ride.distance += ride.speed * seconds;
    let segment = ride.track.segments[ride.segment];
    while (state.ride === ride && ride.distance >= segment.length) {
      const carry = ride.distance - segment.length;
      state.position.copy(segment.points[3]);
      this.reachPoint(state, ride.segment + 1);
      if (state.ride !== ride) break;
      ride.distance = carry;
      segment = ride.track.segments[ride.segment];
    }
    if (state.ride === ride) sampleAt(segment, ride.distance, state.position);
    state.speed = state.ride ? ride.speed : 0;
    this.next.subVectors(state.position, this.previous);
    if (this.next.lengthSq() > 1e-10) {
      state.direction.copy(this.next).normalize();
      if (state.faceDirection) state.object3D.rotation.y = Math.atan2(state.direction.x, state.direction.z);
    }
  },

  /** Объект достиг точки index трека: выполнить её события; без move-next трек завершается. */
  reachPoint(state, index) {
    const ride = state.ride;
    const track = ride.track;
    let moving = false;
    for (const id of track.points[index].events) {
      const event = this.events.get(id);
      if (event.type === 'move-next' && (index < track.segments.length || track.closed)) {
        ride.segment = index % track.segments.length;
        ride.speed = meters(event.speed);
        moving = true;
      } else if (event.type === 'controls') {
        this.setControls(state, event);
      } else if (event.type === 'sound') {
        this.playSound(event.asset);
      }
    }
    this.el.emit('track-point', { track: track.id, index, object: state.id });
    if (!moving) {
      state.ride = null;
      state.speed = 0;
      this.el.emit('track-end', { track: track.id, object: state.id });
    }
  },

  setControls(state, event) {
    if (event.move !== undefined) state.controlled = event.move;
    if (event.look !== undefined) {
      const camera = this.rig.querySelector('[look-controls]');
      camera?.setAttribute('look-controls', 'enabled', event.look);
    }
  },

  playSound(name) {
    this.el.systems.audio.play(name);
  },

  updateInput(state, seconds) {
    if (!state.active || !state.controlled || state.ride) return;
    const walk = this.rig.components['keyboard-walk'];
    if (!walk || !walk.getDirection(this.walk)) {
      state.speed = 0;
      return;
    }
    const step = state.walkSpeed * seconds;
    // Целиком, затем по отдельным осям (скольжение вдоль препятствия); без временных массивов.
    if (this.tryStep(state, this.walk.x * step, this.walk.z * step) ||
        this.tryStep(state, this.walk.x * step, 0) ||
        this.tryStep(state, 0, this.walk.z * step)) {
      state.direction.copy(this.walk);
      state.speed = state.walkSpeed;
      return;
    }
    state.speed = 0;
  },

  /** Шаг на (dx, dz), если он не выводит за bounds и не пересекает коллайдеры. */
  tryStep(state, dx, dz) {
    if (!dx && !dz) return false;
    const position = state.position;
    this.next.set(position.x + dx, position.y, position.z + dz);
    const bounds = state.bounds;
    if (bounds && (this.next.x < bounds[0] || this.next.x > bounds[1] || this.next.z < bounds[2] || this.next.z > bounds[3])) {
      return false;
    }
    if (this.collides(state, this.hitboxAt(state, this.next, this.candidate))) return false;
    position.copy(this.next);
    return true;
  }
});
