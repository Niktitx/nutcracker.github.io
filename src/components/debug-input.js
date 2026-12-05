// @ts-check
AFRAME.registerComponent('debug-input', {
  init() {
    this.onTrigger = () => {
      console.log(`[INPUT] Trigger pressed on ${this.el.id}`);
      this.el.emit('vr-shoot', { hand: this.el.id });
    };
    this.el.addEventListener('triggerdown', this.onTrigger);
  },
  remove() {
    this.el.removeEventListener('triggerdown', this.onTrigger);
  }
});
