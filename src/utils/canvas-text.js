// Текст в 3D через canvas: встроенные шрифты A-Frame не содержат кириллицы.

/**
 * Рисует строки на canvas и возвращает текстуру и соотношение сторон (ширина / высота).
 * @param {string[]} lines
 * @param {{ size?: number, color?: string, background?: string, padding?: number, align?: CanvasTextAlign, bold?: boolean }} [options]
 */
export function drawText(lines, options = {}) {
  const { size = 48, color = '#fff8e8', background = 'rgba(30, 18, 12, 0.78)', padding = 28,
    align = 'left', bold = false } = options;
  const font = (bold ? 'bold ' : '') + size + 'px Georgia, "Times New Roman", serif';
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  context.font = font;
  const lineHeight = Math.round(size * 1.3);
  const width = Math.ceil(Math.max(1, ...lines.map(line => context.measureText(line).width)) + padding * 2);
  const height = Math.ceil(lines.length * lineHeight + padding * 2);
  canvas.width = width;
  canvas.height = height;
  if (background) {
    context.fillStyle = background;
    context.fillRect(0, 0, width, height);
  }
  context.font = font;
  context.fillStyle = color;
  context.textBaseline = 'middle';
  context.textAlign = align;
  const x = align === 'center' ? width / 2 : padding;
  lines.forEach((line, index) => context.fillText(line, x, padding + lineHeight * (index + 0.5)));
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return { texture, aspect: width / height };
}
