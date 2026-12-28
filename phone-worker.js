// Обработчик запросов версии для телефона (service worker). Делает две вещи:
// 1) хранит файлы самого приложения и отдаёт их без сети — поэтому страницу можно перезагружать в поезде;
// 2) отдаёт картинки вселенной из базы браузера по тому же адресу, по которому на компьютере их отдаёт сервер.
// Список файлов и номер сборки подставляет scripts/phoneBuild.ts.
const SHELL_VERSION = 'a471cd467126'
const SHELL_FILES = ["apple-touch-icon.png","assets/index-CUFPcRCy.css","assets/index-CYO5R-NL.js","icon-192.png","icon-512.png","index.html","manifest.webmanifest"]
const CACHE_NAME = 'bookeditor-shell-' + SHELL_VERSION
const CACHE_PREFIX = 'bookeditor-shell-'
const START_PAGE = 'index.html'

// Названия базы и её разделов повторяют src/phone/indexedDbStore.ts.
const DATABASE_NAME = 'bookeditor-vault'
const FILES = 'files'
const VAULT_FILE_PATH = new URL('api/raw', self.registration.scope).pathname

const CONTENT_TYPES = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  svg: 'image/svg+xml', bmp: 'image/bmp', avif: 'image/avif',
}
const UNKNOWN_CONTENT_TYPE = 'application/octet-stream'

async function storeShell() {
  const cache = await caches.open(CACHE_NAME)
  // мимо кэша браузера: иначе в новую сборку могла бы попасть страница от прежней
  await cache.addAll(SHELL_FILES.map(file => new Request(file, { cache: 'reload' })))
}

async function dropOldShells() {
  const names = await caches.keys()
  await Promise.all(names.filter(name => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME).map(name => caches.delete(name)))
}

self.addEventListener('install', event => {
  // новая сборка начинает работать сразу, не дожидаясь закрытия всех вкладок: на телефоне приложение почти не закрывают
  event.waitUntil(storeShell().then(() => self.skipWaiting()))
})

self.addEventListener('activate', event => {
  event.waitUntil(dropOldShells().then(() => self.clients.claim()))
})

function settled(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function readVaultFile(filePath) {
  const database = await settled(indexedDB.open(DATABASE_NAME))
  try {
    if (!database.objectStoreNames.contains(FILES)) return null
    return (await settled(database.transaction([FILES], 'readonly').objectStore(FILES).get(filePath))) ?? null
  } finally {
    database.close()
  }
}

async function vaultFileResponse(url) {
  const filePath = (url.searchParams.get('path') ?? '').replace(/^\/+/, '')
  const bytes = await readVaultFile(filePath).catch(() => null)
  if (!bytes) return new Response('Not found', { status: 404 })
  const extension = filePath.split('.').pop().toLowerCase()
  return new Response(bytes, {
    headers: {
      'Content-Type': CONTENT_TYPES[extension] ?? UNKNOWN_CONTENT_TYPE,
      'X-Content-Type-Options': 'nosniff',
      // файл вселенной показывается как картинка и не должен выполняться как страница приложения
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      'Cache-Control': 'no-store',
    },
  })
}

async function shellResponse(request) {
  const cache = await caches.open(CACHE_NAME)
  const stored = await cache.match(request.mode === 'navigate' ? START_PAGE : request, { ignoreSearch: true })
  return stored ?? fetch(request)
}

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url)
  // запросы к облаку и прочие чужие адреса идут в сеть как есть
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return
  if (url.pathname === VAULT_FILE_PATH) event.respondWith(vaultFileResponse(url))
  else event.respondWith(shellResponse(event.request))
})
