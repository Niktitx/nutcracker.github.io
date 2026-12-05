// Показывает кисть Щелкунчика только в VR, пока у контроллера есть поза трекинга
// и активен персонаж с кистями (событие character-changed от game-loop).
AFRAME.registerComponent('toy-hand', {
  after: ['tracked-controls'],

  init() {
    this.shown = this.el.object3D.visible;
    this.enabled = true;
    this.onCharacter = event => {
      this.enabled = event.detail.hands;
    };
    this.el.sceneEl.addEventListener('character-changed', this.onCharacter);
  },

  remove() {
    this.el.sceneEl.removeEventListener('character-changed', this.onCharacter);
  },

  tick() {
    const scene = this.el.sceneEl;
    this.tracking ??= this.el.parentEl.components['tracked-controls'];
    const tracking = this.tracking;
    const shown = Boolean(this.enabled && scene.is('vr-mode') && scene.frame && tracking?.controller && tracking.pose);
    if (shown === this.shown) return;
    this.shown = shown;
    this.el.object3D.visible = shown;
  }
});
