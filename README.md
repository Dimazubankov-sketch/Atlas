# Atlas

Рабочее пространство разработчика с картой архитектуры, просмотром кода, документацией, задачами, GitHub и MCP. Самостоятельное приложение без регистрации и зависимости от Voidex.

## Предпросмотр

Node.js 24. В корне выполните `npm ci`, затем `npm run dev`. Команда `npm run build` создаёт статическую сборку в dist. Настройте возврат index.html для клиентских маршрутов. Пример Atlas показывает снимок исходников при сборке. Профиль, проекты, настройки карты и задачи сохраняются в localStorage текущего браузера. Серверные интеграции в этом режиме выключены.

## Сервер для одного владельца

1. Выполните `npm run build:server` в корне, затем `cd server && npm ci`. Создайте отдельную пустую базу PostgreSQL 16.
2. В каталоге server задайте в окружении DATABASE_URL, APP_URL (внешний адрес HTTPS), NODE_ENV=production и ATLAS_OWNER_KEY (случайный секрет не короче 24 символов). Не добавляйте секреты в Git.
3. Выполните `npm run db:push` для новой базы и `npm start`. Сервер отдаёт ../dist и API на 127.0.0.1:4000. Перед ним нужен HTTPS reverse proxy с передачей Authorization. HTTP Basic использует имя atlas и ATLAS_OWNER_KEY. Владелец один, всем с этим ключом доступно всё его пространство.
4. Для GitHub App укажите GITHUB_APP_SLUG, GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET и ATLAS_SECRET_KEY (32 случайных байта в base64 для защиты токенов). Callback — /api/github/callback. Выдавайте доступ только к выбранным репозиториям. MCP использует отдельные Bearer-ключи на /api/mcp.

Проверки клиента выполняются через `npm test` и `npm run build`, сервера через `npm run typecheck` в server.
