import { softDotTexture } from './placeholders.js';

const FLAMES = 18;
const SMOKE = 10;

/**
 * Огонь и дым на горящем доме (страница 4): пул спрайтов, которые поднимаются и гаснут.
 * intensity 0…1 задаёт размер и яркость; 0 — пожар потушен. Без аллокаций в update().
 */
export class FireEffect {
  constructor(resources) {
    this.group = new THREE.Group();
    this.group.name = 'fire_effect';
    const flame = softDotTexture('rgba(255, 220, 90, 1)', 'rgba(255, 60, 0, 0)');
    const smoke = softDotTexture('rgba(90, 90, 90, 0.8)', 'rgba(60, 60, 60, 0)');
    resources.push(flame, smoke);
    this.particles = [];
    const add = (count, texture, kind) => {
      for (let index = 0; index < count; index++) {
        const material = new THREE.SpriteMaterial({
          map: texture, transparent: true, depthWrite: false,
          blending: kind === 'flame' ? THREE.AdditiveBlending : THREE.NormalBlending
        });
        resources.push(material);
        const sprite = new THREE.Sprite(material);
        this.group.add(sprite);
        this.particles.push({ sprite, kind, life: Math.random(), speed: 0, x: 0, z: 0 });
      }
    };
    add(FLAMES, flame, 'flame');
    add(SMOKE, smoke, 'smoke');
    this.intensity = 1;
    this.width = 2;
  }

  /** width — ширина очага, м (крыша дома). */
  setSize(width) {
    this.width = width;
  }

  update(seconds) {
    const intensity = this.intensity;
    for (const particle of this.particles) {
      const flame = particle.kind === 'flame';
      const duration = flame ? 0.9 : 3;
      particle.life += seconds / duration;
      if (particle.life >= 1) {
        particle.life -= 1;
        particle.x = (Math.random() - 0.5) * this.width;
        particle.z = (Math.random() - 0.5) * this.width * 0.6;
        particle.speed = flame ? 1 + Math.random() : 0.8 + Math.random() * 0.5;
      }
      const t = particle.life;
      const sprite = particle.sprite;
      const rise = t * particle.speed * (flame ? 1.6 : 5) * Math.max(0.3, intensity);
      sprite.position.set(particle.x * (1 - t * 0.5), rise, particle.z);
      const size = (flame ? 1.1 * (1 - t) + 0.2 : 0.8 + t * 2.5) * intensity;
      sprite.scale.set(size, size, 1);
      sprite.material.opacity = (flame ? 1 - t : 0.55 * Math.sin(t * Math.PI)) * Math.min(1, intensity * 1.5);
      sprite.visible = intensity > 0.01;
    }
  }
}
