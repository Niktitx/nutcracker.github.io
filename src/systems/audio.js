/** Звук: фон, разовые и циклические звуки событий, пространственный писк мышей. Громкость — из меню «Настройки». */
const MUSIC = [
  { name: 'Sounds/классикаподкамин.mp3', volume: 0.3 },
  { name: 'Sounds/камин.mp3', volume: 0.5 }
];
const SQUEAK = 'Sounds/писк мыши.mp3';
const SQUEAK_DELAY = [4, 10];
const SQUEAK_DISTANCE = 3;

AFRAME.registerSystem('audio', {
  init() {
    this.buffers = new Map();
    this.music = [];
    this.squeaks = [];
    this.volume = 1;
    this.started = false;
    this.onReady = () => this.attachSqueaks();
    this.onUnlock = () => this.unlock();
    this.el.addEventListener('game-ready', this.onReady);
    this.el.addEventListener('enter-vr', this.onUnlock);
    window.addEventListener('pointerdown', this.onUnlock);
    window.addEventListener('keydown', this.onUnlock);
  },

  /** Слушатель и общий узел громкости создаются при первом обращении (камера уже есть). */
  ensureListener() {
    if (this.listener) return this.listener;
    this.listener = new THREE.AudioListener();
    this.el.camera.add(this.listener);
    this.listener.setMasterVolume(this.volume);
    return this.listener;
  },

  remove() {
    this.el.removeEventListener('game-ready', this.onReady);
    this.el.removeEventListener('enter-vr', this.onUnlock);
    window.removeEventListener('pointerdown', this.onUnlock);
    window.removeEventListener('keydown', this.onUnlock);
    this.stopSqueaks();
    for (const sound of this.music) if (sound.isPlaying) sound.stop();
    this.music = [];
    this.listener?.removeFromParent();
  },

  /** Браузер разрешает звук только после жеста пользователя: возобновить контекст и запустить фон. */
  unlock() {
    const listener = this.ensureListener();
    if (listener.context.state === 'suspended') listener.context.resume();
    if (this.started) return;
    this.started = true;
    for (const { name, volume } of MUSIC) {
      const sound = new THREE.Audio(listener);
      sound.setLoop(true);
      sound.setVolume(volume);
      this.music.push(sound);
      this.decode(name).then(buffer => {
        sound.setBuffer(buffer);
        sound.play();
      }).catch(error => console.error('Не удалось запустить фон ' + name, error));
    }
  },

  /** Декодирует mp3 из каталога один раз. */
  decode(name) {
    if (!this.buffers.has(name)) {
      const asset = this.el.components['world-loader']?.assets?.get(name);
      if (asset?.kind !== 'binary') return Promise.reject(new Error('Звук не найден в каталоге: ' + name));
      this.buffers.set(name, this.ensureListener().context.decodeAudioData(asset.value.slice(0)));
    }
    return this.buffers.get(name);
  },

  /** Разовый звук без положения в пространстве. */
  play(name, volume = 1) {
    const listener = this.ensureListener();
    this.decode(name).then(buffer => {
      const context = listener.context;
      const source = context.createBufferSource();
      const gain = context.createGain();
      gain.gain.value = volume;
      source.buffer = buffer;
      source.connect(gain).connect(listener.getInput());
      source.onended = () => gain.disconnect();
      source.start();
    }).catch(error => console.error('Не удалось воспроизвести ' + name, error));
  },

  /** Звук по кругу до вызова stop() у возвращённого объекта (ветер, бой). */
  loop(name, volume = 1) {
    const listener = this.ensureListener();
    const handle = { source: null, gain: null, stopped: false, stop() {
      handle.stopped = true;
      handle.source?.stop();
      handle.gain?.disconnect();
    } };
    this.decode(name).then(buffer => {
      if (handle.stopped) return;
      const context = listener.context;
      handle.source = context.createBufferSource();
      handle.gain = context.createGain();
      handle.gain.gain.value = volume;
      handle.source.buffer = buffer;
      handle.source.loop = true;
      handle.source.connect(handle.gain).connect(listener.getInput());
      handle.source.start();
    }).catch(error => console.error('Не удалось воспроизвести ' + name, error));
    return handle;
  },

  /** Общая громкость 0…1. */
  setVolume(value) {
    this.volume = THREE.MathUtils.clamp(value, 0, 1);
    this.listener?.setMasterVolume(this.volume);
  },

  /** При перезапуске сеанса писк прежних мышей снимается; новые добавляет сюжет (addSqueaker). */
  attachSqueaks() {
    this.stopSqueaks();
  },

  /** Пространственный писк на объекте (мышь): звучит через случайные паузы, пока объект виден. */
  addSqueaker(object3D) {
    const sound = new THREE.PositionalAudio(this.ensureListener());
    sound.setRefDistance(SQUEAK_DISTANCE);
    object3D.add(sound);
    const squeak = { sound, owner: object3D, wait: this.randomDelay() };
    this.squeaks.push(squeak);
    this.decode(SQUEAK).then(buffer => sound.setBuffer(buffer))
      .catch(error => console.error('Не удалось загрузить писк', error));
  },

  stopSqueaks() {
    for (const { sound } of this.squeaks) {
      if (sound.isPlaying) sound.stop();
      sound.removeFromParent();
      sound.disconnect();
    }
    this.squeaks = [];
  },

  randomDelay() {
    return THREE.MathUtils.randFloat(SQUEAK_DELAY[0], SQUEAK_DELAY[1]);
  },

  tick(time, dt) {
    if (!dt || !this.started || this.el.systems['game-loop'].paused) return;
    const seconds = Math.min(dt, 100) / 1000;
    for (const squeak of this.squeaks) {
      squeak.wait -= seconds;
      if (squeak.wait > 0 || !squeak.owner.visible) continue;
      squeak.wait = this.randomDelay();
      if (squeak.sound.buffer && !squeak.sound.isPlaying) squeak.sound.play();
    }
  }
});
