// Пути треков: синтаксис атрибута d из SVG, но каждая точка — тройка X Y Z (мм).
// Разрешены только абсолютные команды: M в начале и C (кубическая кривая Безье).

const SAMPLES = 32;

/**
 * Разбирает d в вершины (мм). Сегмент C ссылается на индексы вершин: p0 — предыдущая вершина.
 * @param {string} d
 * @param {string} label для сообщений об ошибках
 * @returns {{ vertices: number[][], curves: number[][][] }} curves[i] = [p0, c1, c2, p3]
 */
export function parsePath(d, label) {
  if (typeof d !== 'string') throw new Error(label + ': путь d должен быть строкой');
  const tokens = d.match(/[A-Za-z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) ?? [];
  if (tokens.join('').length !== d.replace(/[\s,]+/g, '').length) {
    throw new Error(label + ': недопустимые символы в пути d');
  }
  let i = 0;
  const point = () => {
    const values = tokens.slice(i, i + 3).map(Number);
    if (values.length !== 3 || !values.every(Number.isFinite)) {
      throw new Error(label + ': ожидалась тройка X Y Z после позиции ' + i);
    }
    i += 3;
    return values;
  };
  if (tokens[i++] !== 'M') throw new Error(label + ': путь должен начинаться с M');
  const vertices = [point()];
  const curves = [];
  let command = null;
  while (i < tokens.length) {
    if (/[A-Za-z]/.test(tokens[i])) {
      command = tokens[i++];
      if (command !== 'C') throw new Error(label + ': поддерживается только команда C, получено ' + command);
    }
    if (command !== 'C') throw new Error(label + ': после M ожидалась команда C');
    const p0 = vertices[vertices.length - 1];
    const c1 = point();
    const c2 = point();
    const p3 = point();
    curves.push([p0, c1, c2, p3]);
    vertices.push(p3);
  }
  if (!curves.length) throw new Error(label + ': путь без сегментов C');
  return { vertices, curves };
}

function bezier(out, p, t) {
  const u = 1 - t;
  const a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, e = t * t * t;
  return out.set(
    a * p[0].x + b * p[1].x + c * p[2].x + e * p[3].x,
    a * p[0].y + b * p[1].y + c * p[2].y + e * p[3].y,
    a * p[0].z + b * p[1].z + c * p[2].z + e * p[3].z
  );
}

/**
 * Готовит сегмент к движению по длине дуги: точки в метрах и таблица накопленных длин.
 * @param {number[][]} curve четыре точки в мм
 */
export function buildSegment(curve) {
  const points = curve.map(([x, y, z]) => new THREE.Vector3(x / 1000, y / 1000, z / 1000));
  const lengths = new Float32Array(SAMPLES + 1);
  const previous = points[0].clone();
  const current = new THREE.Vector3();
  for (let s = 1; s <= SAMPLES; s++) {
    bezier(current, points, s / SAMPLES);
    lengths[s] = lengths[s - 1] + current.distanceTo(previous);
    previous.copy(current);
  }
  return { points, lengths, length: lengths[SAMPLES] };
}

/** Точка сегмента на расстоянии distance (м) от его начала; без аллокаций. */
export function sampleAt(segment, distance, out) {
  const { lengths, length } = segment;
  if (distance <= 0) return out.copy(segment.points[0]);
  if (distance >= length) return out.copy(segment.points[3]);
  let low = 0, high = SAMPLES;
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (lengths[middle] < distance) low = middle; else high = middle;
  }
  const span = lengths[high] - lengths[low];
  const t = (low + (span > 0 ? (distance - lengths[low]) / span : 0)) / SAMPLES;
  return bezier(out, segment.points, t);
}
