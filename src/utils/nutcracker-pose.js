// Процедурные позы Щелкунчика (nutcracker.glb, узел Nutcracker_RIG): анимаций в модели нет,
// поэтому кости поворачиваются из покоя на заданные углы. Оси подобраны по модели (тело смотрит в +Z):
// spine +X — наклон вперёд, head +Y — поворот головы, upper_arm −X — рука вперёд/вверх,
// upper_armL +Z — левая рука в сторону, thigh −X — нога вперёд. Без аллокаций в apply().

const BONES = ['spine', 'head', 'upper_armL', 'upper_armR', 'forearmR', 'thighL', 'thighR', 'shinL', 'shinR'];
const EYES = ['eye_white', 'eye_white001', 'dark_pupil', 'dark_pupil001'];
const JAW = ['square_ivory_teeth', 'dark_mouth_line'];

/** Параметры позы: все 0 — покой. */
export function restPose() {
  return { bow: 0, turn: 0, nod: 0, point: 0, swing: 0, lower: 0, kneel: 0, blink: 0, jawBroken: 0, walk: 0 };
}

export class NutcrackerPose {
  /** @param {any} body корень тела (object3D сущности) */
  constructor(body) {
    const find = name => {
      const node = body.getObjectByName(name);
      if (!node) throw new Error('nutcracker-pose: не найден узел ' + name);
      return node;
    };
    this.bones = {};
    this.rest = {};
    for (const name of BONES) {
      this.bones[name] = find(name);
      this.rest[name] = this.bones[name].quaternion.clone();
    }
    this.eyes = EYES.map(find);
    this.eyeRest = this.eyes.map(eye => eye.scale.clone());
    this.jaw = JAW.map(find);
    this.jawRest = this.jaw.map(part => ({ position: part.position.clone(), rotation: part.rotation.clone() }));
    this.axisX = new THREE.Vector3(1, 0, 0);
    this.axisY = new THREE.Vector3(0, 1, 0);
    this.axisZ = new THREE.Vector3(0, 0, 1);
    this.params = restPose();
  }

  /** Кость в покой, затем поворот на angle вокруг локальной оси. */
  turnBone(name, axis, angle) {
    const bone = this.bones[name];
    bone.quaternion.copy(this.rest[name]);
    if (angle) bone.rotateOnAxis(axis, angle);
    return bone;
  }

  apply(p = this.params) {
    // walk — фаза шага (растёт со временем ходьбы): ноги и правая рука качаются в противофазе.
    const step = Math.sin(p.walk * Math.PI * 2) * 0.45;
    this.turnBone('spine', this.axisX, p.bow * 0.9 + p.kneel * 0.15);
    const head = this.turnBone('head', this.axisY, p.turn * 0.8);
    if (p.nod) head.rotateOnAxis(this.axisX, p.nod * 0.5);
    // Левая рука: жест в сторону (к левой странице); правая — удар саблей или опущенная сабля.
    this.turnBone('upper_armL', this.axisZ, p.point * 1.3);
    this.turnBone('upper_armR', this.axisX, -p.swing * 1.6 + p.lower * 0.5 - step * 0.3);
    this.turnBone('forearmR', this.axisX, -p.swing * 0.4);
    this.turnBone('thighL', this.axisX, -p.kneel * 1.4 + step);
    this.turnBone('thighR', this.axisX, p.kneel * 0.4 - step);
    this.turnBone('shinL', this.axisX, p.kneel * 0.2);
    this.turnBone('shinR', this.axisX, p.kneel * 1.6);
    const open = 1 - p.blink * 0.9;
    this.eyes.forEach((eye, index) => eye.scale.set(this.eyeRest[index].x, this.eyeRest[index].y * open, this.eyeRest[index].z));
    // Сломанная челюсть: зубы и линия рта сдвинуты вниз и набок.
    this.jaw.forEach((part, index) => {
      const rest = this.jawRest[index];
      part.position.set(rest.position.x + p.jawBroken * 0.08, rest.position.y - p.jawBroken * 0.12, rest.position.z);
      part.rotation.set(rest.rotation.x, rest.rotation.y, rest.rotation.z + p.jawBroken * 0.6);
    });
  }

  reset() {
    Object.assign(this.params, restPose());
    this.apply();
  }
}
