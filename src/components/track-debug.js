import { sampleAt } from '../utils/svg-path.js';
import { drawText } from '../utils/canvas-text.js';

const LINE_STEPS = 24;

// Визуализация трека в режиме разработчика: красная сфера триггера старта,
// белые сферы остальных игровых точек, белая линия пути и номер трека над триггером.
AFRAME.registerComponent('track-debug', {
  schema: { track: { type: 'string' } },

  init() {
    const tracks = this.el.sceneEl.systems['game-loop'].tracks;
    const track = tracks.get(this.data.track);
    if (!track) throw new Error('track-debug: неизвестный трек ' + this.data.track);
    this.resources = [];
    const keep = resource => (this.resources.push(resource), resource);
    const group = new THREE.Group();
    const sphere = keep(new THREE.SphereGeometry(1, 16, 12));
    const trigger = keep(new THREE.MeshBasicMaterial({
      color: 0xff2020, transparent: true, opacity: 0.4, depthWrite: false
    }));
    const point = keep(new THREE.MeshBasicMaterial({
      color: 0xffffff, transparent: true, opacity: 0.6, depthWrite: false
    }));
    track.points.forEach((item, index) => {
      const mesh = new THREE.Mesh(sphere, index === 0 ? trigger : point);
      mesh.position.copy(item.position);
      mesh.scale.setScalar(item.radius);
      group.add(mesh);
    });
    // Номер трека (порядок в dynamic.json, с 1) — спрайт над сферой триггера, всегда лицом к камере.
    const number = [...tracks.keys()].indexOf(this.data.track) + 1;
    const label = drawText([String(number)], { size: 96, bold: true, align: 'center', color: '#ffffff',
      background: 'rgba(200, 20, 20, 0.85)', padding: 16 });
    keep(label.texture);
    const sprite = new THREE.Sprite(keep(new THREE.SpriteMaterial({ map: label.texture, depthTest: false })));
    const start = track.points[0];
    const labelHeight = Math.max(0.5, start.radius);
    sprite.scale.set(labelHeight * label.aspect, labelHeight, 1);
    sprite.position.copy(start.position);
    sprite.position.y += start.radius + labelHeight;
    sprite.renderOrder = 10;
    group.add(sprite);

    const positions = new Float32Array((track.segments.length * LINE_STEPS + 1) * 3);
    const cursor = new THREE.Vector3();
    let offset = 0;
    const push = () => { cursor.toArray(positions, offset); offset += 3; };
    sampleAt(track.segments[0], 0, cursor);
    push();
    for (const segment of track.segments) {
      for (let step = 1; step <= LINE_STEPS; step++) {
        sampleAt(segment, segment.length * step / LINE_STEPS, cursor);
        push();
      }
    }
    const lineGeometry = keep(new THREE.BufferGeometry());
    lineGeometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    group.add(new THREE.Line(lineGeometry, keep(new THREE.LineBasicMaterial({ color: 0xffffff }))));
    group.traverse(node => {
      node.updateMatrix();
      node.matrixAutoUpdate = false;
    });
    this.el.setObject3D('mesh', group);
  },

  remove() {
    this.el.removeObject3D('mesh');
    this.resources.forEach(resource => resource.dispose());
  }
});
