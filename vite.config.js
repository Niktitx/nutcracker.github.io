import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { defineConfig } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';

/** Обходит public/assets/ и обновляет src/data/assets.json; возвращает true, если файл изменился. */
async function writeCatalog(root, directory) {
  const records = [];
  async function scan(prefix) {
    const entries = await readdir(join(directory, prefix), { withFileTypes: true });
    for (const entry of entries) {
      const name = prefix + entry.name;
      if (entry.isDirectory()) await scan(name + '/');
      if (entry.isFile()) {
        const path = '/assets/' + name.split('/').map(encodeURIComponent).join('/');
        records.push({ name, path });
      }
    }
  }
  await scan('');
  records.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  const target = join(root, 'src/data/assets.json');
  const json = JSON.stringify(records, null, 2) + '\n';
  const previous = await readFile(target, 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (previous === json) return false;
  await writeFile(target, json);
  return true;
}

function assetCatalog() {
  let root;
  let directory;
  return {
    name: 'asset-catalog',
    async configResolved(config) {
      root = config.root;
      directory = join(config.publicDir, 'assets');
      await writeCatalog(root, directory);
    },
    // Добавление, удаление и переименование файлов в public/assets/ обновляют каталог без перезапуска.
    configureServer(server) {
      server.watcher.add(directory);
      const inside = file => !relative(directory, file).startsWith('..') && !relative(directory, file).startsWith(sep);
      const refresh = file => {
        if (!inside(file)) return;
        writeCatalog(root, directory)
          .then(changed => changed && server.ws.send({ type: 'full-reload' }))
          .catch(error => server.config.logger.error('asset-catalog: ' + error.message));
      };
      for (const event of ['add', 'unlink', 'addDir', 'unlinkDir']) server.watcher.on(event, refresh);
    }
  };
}

// Сборка для GitHub Pages: сайт проекта открывается по адресу https://niktitx.github.io/nutcracker.github.io/.
// Подпапку можно переопределить переменной окружения BASE (например, BASE=/ для корня домена).
export default defineConfig(({ command }) => ({
  base: command === 'build' ? process.env.BASE ?? '/nutcracker.github.io/' : '/',
  plugins: [assetCatalog(), basicSsl()],
  server: {
    host: true, // Чтобы шлем мог подключиться по Wi-Fi к вашему ноутбуку
    port: 5173
  }
}));
