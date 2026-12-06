# Закрытые доски — frontend checkpoint

Отдельная точка входа; upstream `index.tsx` и его localStorage/Firebase/PWA не импортируются. Gateway обязан проверять `/me` **до** отдачи HTML и каждого asset; frontend не является границей авторизации. Вход/logout реализует gateway по контракту v1; этот клиент не хранит токен или cookie в Web Storage.

Контракт: `sergsyp-ru/project/contracts/draw-api-v1.md`. Сайт `openspec/changes/private-excalidraw-boards-mvp/design.md` содержит старую несовместимую форму Board/files; здесь используется только v1 (scene.fileIds, обязательный csrfToken). Контракт не менялся.

Сборки после установки зависимостей: `pnpm --dir excalidraw-app build:private:stage` (base `/draw/`) и `pnpm --dir excalidraw-app build:private:prod` (base `/`). Обе пишут в исключённый из Git `excalidraw-app/private-build/`; пересобрать при смене base. Не использовать обычную сборку upstream для закрытого сервиса. На gateway запретить отдачу source maps, кэширование HTML/API и прямой upstream.

Критерии stage перед deployment: проверка typecheck и обеих сборок на полной установке зависимостей; браузерная проверка начальной сцены, многократных правок, 409, отказов 401/403, файлов, русских шрифтов, загрузки всех JS/CSS/font по base и прямого URL каждого asset для гостя; отсутствие service worker и внешних запросов; проверить CSP gateway. Затем отдельно согласовать production.

Локальные контрактные тесты без зависимостей (при наличии esbuild): собрать `contract.test.ts` с define `import.meta.env.BASE_URL="/draw/"` и выполнить `node --test`. Библиотека .excalidrawlib импортируется в память текущего редактора, при закрытии доски не синхронизируется на сервер.
