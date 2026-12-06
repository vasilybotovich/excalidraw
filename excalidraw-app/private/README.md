# Закрытые доски — frontend checkpoint

Отдельная точка входа; upstream `index.tsx` и его localStorage/Firebase/PWA не импортируются. Gateway обязан проверять `/me` **до** отдачи HTML и каждого asset; frontend не является границей авторизации. Вход/logout реализует gateway по контракту v1; этот клиент не хранит токен или cookie в Web Storage.

Контракт: `sergsyp-ru/project/contracts/draw-api-v1.md`. Источник истины — v1 (scene.fileIds, обязательный csrfToken, бинарный POST /files, host-relative URI); если design сайта расходится с ним, изменения согласуются между репозиториями до merge. Контракт в форке не менялся.

Сборки после установки зависимостей: `pnpm --dir excalidraw-app build:private:stage` (изолированный `https://draw-stage.153-76-166-234.nip.io/`, base `/`) и `pnpm --dir excalidraw-app build:private:prod` (base `/`). Совместимость с прежним base `/draw/`: `pnpm --dir excalidraw-app build:private:legacy-path`. Обе пишут в исключённый из Git `excalidraw-app/private-build/`; пересобрать при смене base. Не использовать обычную сборку upstream для закрытого сервиса. На gateway запретить отдачу source maps, кэширование HTML/API и прямой upstream. Private HTML не содержит inline JS; main.tsx устанавливает локальный EXCALIDRAW_ASSET_PATH до динамического импорта редактора, чтобы строгий CSP не блокировал шрифты. При сохранении удалённые tombstone-элементы исключаются из scene вместе с их fileId.

Критерии stage перед deployment: проверка typecheck и обеих сборок на полной установке зависимостей; браузерная проверка начальной сцены, многократных правок, 409, отказов 401/403, файлов, русских шрифтов, загрузки всех JS/CSS/font по base и прямого URL каждого asset для гостя; отсутствие service worker и внешних запросов; проверить CSP gateway. Затем отдельно согласовать production.

Локальные контрактные тесты без зависимостей (при наличии esbuild): собрать `contract.node.ts` с define `import.meta.env.BASE_URL="/"` (и отдельно `"/draw/"` для legacy) и выполнить `node --test`. Библиотека .excalidrawlib импортируется в память текущего редактора, при закрытии доски не синхронизируется на сервер.

Образ для изолированной сети gateway: `docker build -f Dockerfile.private --build-arg PRIVATE_BASE=/ .` (legacy path: `PRIVATE_BASE=/draw/`). Внутри nginx слушает 3000 и отвечает `/health`; в Compose у редактора не должно быть `ports:`, только внутреннее подключение gateway. Не подключать образ напрямую к публичному маршруту: upstream сам по себе не проверяет сессию.
