#!/usr/bin/env bash
# Публикация на GitHub Pages: проверка, сборка и force-push содержимого dist/ в ветку gh-pages.
# В настройках репозитория: Settings → Pages → Source: Deploy from a branch → gh-pages / (root).
set -euo pipefail
cd "$(dirname "$0")/.."
remote=$(git remote get-url origin)
npm run check
npm run build
cd dist
rm -rf .git
git init -q -b gh-pages
git add -A
git commit -q -m "Deploy $(git -C .. rev-parse --short HEAD)"
git push -f "$remote" gh-pages
rm -rf .git
echo "Опубликовано: https://niktitx.github.io/nutcracker.github.io/"
