## Context

Upstream SPA смешивает восстановление localStorage, Firebase и PWA. Контракт v1: сайт `project/contracts/draw-api-v1.md` — источник истины; при несовпадении примеров из design приоритет имеет контракт, изменение схемы требует синхронизации обеих сторон. Gateway проверяет /me до выдачи любого asset.

## Goals / Non-Goals

**Goals:** изолированный private entry, server-owned boards, CAS, защищённые изображения и две base-конфигурации. **Non-Goals:** реализация gateway/auth, Firebase, синхронизация библиотек и deploy.

## Decisions

1. Отдельная точка входа и конфигурация Vite без импорта upstream App/index/PWA. Сохраняем upstream по умолчанию. Сборка private для isolated stage и prod по base /; совместимость legacy base /draw/ остаётся явным параметром.
2. API клиент использует `import.meta.env.BASE_URL + 'api/v1/draw'`, credentials same-origin, заголовок X-Draw-CSRF на каждую мутацию; проверка Origin обеспечивается браузером и сервером.
3. React wrapper монтирует Excalidraw после GET Board; при переходе к каталогу размонтирует редактор, стирая память сцены. Перед переходом требует разрешения несохранённых изменений; при смене userId блокирует редактор немедленно.
4. Очередь: debounce и не более одного PATCH одновременно; snapshot содержит элементы, allowlist appState, fileIds; ответ обновляет ревизию, при 409 очередь замирает. Обновление Board из сервера возможно только по явной команде с предупреждением о потере черновика.
5. BinaryFiles Excalidraw принимаются как dataURL в памяти, преобразуются в Blob только при POST /files и возвращаются через GET файлов; fileId элементов остаётся локальным и маппится на UUID через сопоставление сцены. Не хранить dataURL в JSON scene.
6. Для приватной Vite-сборки задаётся build-time PRIVATE_DRAW: только в ней список FontFace URL исключает CDN fallback esm.sh. Это минимальный условный шов в upstream font-модуле, необходимый после обнаруженных на stage 224 CSP-заблокированных внешних запросов; обычные сборки сохраняют прежний fallback.

## Risks / Trade-offs

- Старый service worker от upstream на том же origin мог кешировать данные: отдельный origin/path и gateway-отказ обязательны, private сборка его не регистрирует.
- Встроенный upstream browse с hash-token/auto-import скрыт. Одобренному пользователю явная ссылка открывает официальный каталог библиотек в новой вкладке без opener/referrer и без board/session параметров; скачанный .excalidrawlib импортируется локально вручную. До клика нет сторонних запросов.
- Параллельные вкладки дают CAS конфликт, не скрытое слияние.

## Migration Plan

Отдельный образ private с stage base; проверить deny для гостя на gateway и бинарные запросы перед production. Откат — отключить route, не менять данные.
