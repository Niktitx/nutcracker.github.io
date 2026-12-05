// Враги сюжета: пул мышей (rat npc.glb) и Король Крыс (three_mouse_king.glb).
// Сущности создаются один раз (статичный мир при перезапуске не пересоздаётся) и переиспользуются.
// Мыши бегут к цели и кусают на месте; удар саблей (strike) поражает ближайшую в секторе перед героем.

const POOL = 8;
const MOUSE_HEIGHT = 510;
const KING_HEIGHT = 2600;
const BITE_DISTANCE = 0.55;
const DIE_SECONDS = 0.45;

AFRAME.registerSystem('enemies', {
  init() {
    this.mice = [];
    this.king = null;
    this.frozen = false;
    this.target = null;
    this.toTarget = new THREE.Vector3();
    this.forward = new THREE.Vector3();
  },

  /** Создаёт пул один раз; повторные вызовы только прячут всех. */
  setup(pageY) {
    this.pageY = pageY;
    if (!this.king) {
      const loader = this.el.components['world-loader'];
      for (let index = 0; index < POOL; index++) {
        const entity = loader.createInstance({
          id: 'enemy-mouse-' + index, asset: 'rat npc.glb', height: MOUSE_HEIGHT, anchor: 'bottom',
          position: [0, 0, 0], rotationDeg: [0, 0, 0]
        });
        const mouse = { entity, object3D: entity.object3D, state: 'idle', time: 0, scale: 1, velocity: new THREE.Vector3() };
        this.mice.push(mouse);
        this.el.systems.audio.addSqueaker(entity.object3D);
      }
      const king = loader.createInstance({
        id: 'mouse-king', asset: 'three_mouse_king.glb', height: KING_HEIGHT, anchor: 'bottom',
        position: [0, 0, 0], rotationDeg: [0, 0, 0]
      });
      this.king = { entity: king, object3D: king.object3D, state: 'idle', time: 0, hits: 0, speed: 0.9, spin: 0 };
    }
    this.hideAll();
  },

  hideAll() {
    for (const mouse of this.mice) this.hide(mouse);
    this.hide(this.king);
    this.frozen = false;
  },

  hide(enemy) {
    if (!enemy) return;
    enemy.state = 'idle';
    enemy.object3D.visible = false;
    enemy.object3D.scale.setScalar(1);
    enemy.object3D.rotation.set(0, 0, 0);
  },

  /** Цель (позиция героя, Vector3 по ссылке) и скорость мышей, м/с. */
  setTarget(position, mouseSpeed) {
    this.target = position;
    this.mouseSpeed = mouseSpeed;
  },

  /** Мышь из пула в точке (x, z) на странице; scale — относительный размер. */
  spawnMouse(x, z, scale = 1, state = 'run') {
    const mouse = this.mice.find(item => item.state === 'idle');
    if (!mouse) return null;
    mouse.state = state;
    mouse.time = 0;
    mouse.scale = scale;
    mouse.object3D.position.set(x, this.pageY, z);
    mouse.object3D.scale.setScalar(scale);
    mouse.object3D.visible = true;
    return mouse;
  },

  activeMice() {
    let count = 0;
    for (const mouse of this.mice) if (mouse.state === 'run' || mouse.state === 'bite') count++;
    return count;
  },

  showKing(x, z, speed) {
    const king = this.king;
    king.state = 'walk';
    king.time = 0;
    king.hits = 0;
    king.speed = speed;
    king.spin = 0;
    king.object3D.position.set(x, this.pageY, z);
    king.object3D.rotation.set(0, 0, 0);
    king.object3D.scale.setScalar(1);
    king.object3D.visible = true;
  },

  /** Расстояние от короля до цели по горизонтали. */
  kingDistance() {
    if (!this.target || this.king.state === 'idle') return Infinity;
    return Math.hypot(this.king.object3D.position.x - this.target.x, this.king.object3D.position.z - this.target.z);
  },

  /**
   * Удар саблей из origin в направлении yaw (рад): ближайшая мышь в радиусе и секторе погибает,
   * иначе — король, если он в зоне. Возвращает 'mouse', 'king' или null.
   */
  strike(origin, yaw, radius, halfAngle) {
    this.forward.set(Math.sin(yaw), 0, Math.cos(yaw));
    let best = null;
    let bestDistance = radius;
    for (const mouse of this.mice) {
      if (mouse.state !== 'run' && mouse.state !== 'bite') continue;
      if (!this.inSector(mouse.object3D.position, origin, halfAngle, bestDistance)) continue;
      bestDistance = this.toTarget.length();
      best = mouse;
    }
    if (best) {
      best.state = 'dying';
      best.time = 0;
      best.velocity.copy(this.forward).multiplyScalar(2.5).setY(2.2);
      return 'mouse';
    }
    const king = this.king;
    if ((king.state === 'walk' || king.state === 'idle-fight') && this.inSector(king.object3D.position, origin, halfAngle, radius + 0.5)) {
      king.hits++;
      king.time = 0;
      king.state = 'hurt';
      return 'king';
    }
    return null;
  },

  inSector(position, origin, halfAngle, radius) {
    this.toTarget.set(position.x - origin.x, 0, position.z - origin.z);
    const distance = this.toTarget.length();
    if (distance > radius) return false;
    return distance < 0.3 || this.forward.angleTo(this.toTarget) <= halfAngle;
  },

  /** Удар хвостом: король разворачивается на месте (визуально), state → 'strike'. */
  kingStrike() {
    this.king.state = 'strike';
    this.king.time = 0;
  },

  kingFall() {
    this.king.state = 'fallen';
    this.king.time = 0;
  },

  tick(time, dt) {
    if (!dt || this.frozen || !this.king || this.el.systems['game-loop'].paused) return;
    const seconds = Math.min(dt, 100) / 1000;
    for (const mouse of this.mice) this.updateMouse(mouse, seconds);
    this.updateKing(seconds);
  },

  updateMouse(mouse, seconds) {
    const object = mouse.object3D;
    mouse.time += seconds;
    if (mouse.state === 'run' || mouse.state === 'bite') {
      if (!this.target) return;
      this.toTarget.set(this.target.x - object.position.x, 0, this.target.z - object.position.z);
      const distance = this.toTarget.length();
      object.rotation.y = Math.atan2(this.toTarget.x, this.toTarget.z);
      if (distance > BITE_DISTANCE) {
        mouse.state = 'run';
        object.position.addScaledVector(this.toTarget, Math.min(distance - BITE_DISTANCE, this.mouseSpeed * seconds) / distance);
        object.position.y = this.pageY + Math.abs(Math.sin(mouse.time * 18)) * 0.04;
      } else {
        // Укус: мышь подпрыгивает на месте.
        mouse.state = 'bite';
        object.position.y = this.pageY + Math.abs(Math.sin(mouse.time * 10)) * 0.12;
      }
    } else if (mouse.state === 'dying') {
      mouse.velocity.y -= 9.8 * seconds;
      object.position.addScaledVector(mouse.velocity, seconds);
      object.rotation.x += 12 * seconds;
      object.scale.setScalar(mouse.scale * Math.max(0.01, 1 - mouse.time / DIE_SECONDS));
      if (mouse.time >= DIE_SECONDS) this.hide(mouse);
    } else if (mouse.state === 'stay' && this.target) {
      // Мыши концовки Б: стоят рядом с героем и смотрят на него.
      this.toTarget.set(this.target.x - object.position.x, 0, this.target.z - object.position.z);
      object.rotation.y = Math.atan2(this.toTarget.x, this.toTarget.z);
      object.position.y = this.pageY + Math.abs(Math.sin(mouse.time * 3)) * 0.03;
    }
  },

  updateKing(seconds) {
    const king = this.king;
    const object = king.object3D;
    if (king.state === 'idle') return;
    king.time += seconds;
    if (king.state === 'walk' && this.target) {
      this.toTarget.set(this.target.x - object.position.x, 0, this.target.z - object.position.z);
      const distance = this.toTarget.length();
      object.rotation.set(0, Math.atan2(this.toTarget.x, this.toTarget.z), Math.sin(king.time * 6) * 0.06);
      if (distance > 1.1) object.position.addScaledVector(this.toTarget, Math.min(distance - 1.1, king.speed * seconds) / distance);
    } else if (king.state === 'hurt') {
      // Отшатнулся от удара и снова идёт.
      object.rotation.x = -Math.sin(Math.min(1, king.time / 0.4) * Math.PI) * 0.35;
      if (king.time >= 0.4) king.state = 'walk';
    } else if (king.state === 'strike') {
      // Удар хвостом: полный оборот на месте за 0,6 с.
      object.rotation.y += seconds * Math.PI * 2 / 0.6;
      if (king.time >= 0.6) king.state = 'idle-fight';
    } else if (king.state === 'fallen') {
      const t = Math.min(1, king.time / 0.8);
      object.rotation.x = -t * Math.PI / 2;
      object.position.y = this.pageY + 0.3 * t;
    }
  },

  remove() {
    for (const mouse of this.mice) mouse.entity.remove();
    this.king?.entity.remove();
  }
});
