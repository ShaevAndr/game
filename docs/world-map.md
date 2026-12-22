# Глобальная карта мира

Вкладка **Карта мира** (`/#map`) открывает Пограничье. Нажмите отметку
на изображении или выберите место из списка, затем нажмите **Отправиться**.
Список доступен и на узких экранах.

| Локация | Назначение |
| --- | --- |
| Шепчущий лес | Карта 3D-экспедиции с лесной добычей и интересными местами |
| Медное предгорье | Карта 3D-экспедиции с меньшим количеством деревьев и более частыми медными жилами |
| Затопленный склеп | Подземелье на три волны в существующей боевой системе |
| Гранитный титан | Один бой с мировым боссом для героя или всего текущего отряда. Здоровье босса растёт с числом участников |
| Тихая пристань | Личная 3D-база выбранного героя |

Лидер запускает экспедицию или бой для группы. Повторный вход в ту же
активность открывает существующий инстанс. У группы одна активная
3D-экспедиция. После её завершения можно выбрать следующий регион.
Региональная карта экспедиции показывает собственные участки и сундуки.

## Сущности и API

- `world_maps` хранит неизменяемый идентификатор, название, описание, путь к
  фону и его размеры. Главная карта имеет ID `borderlands`.
- `world_map_locations` хранит ID локации, ссылку `map_id` на родителя,
  изображение, название, описание, порядок, минимальный уровень и координаты
  `x` и `y` от 0 до 10000. Ноль соответствует левому верхнему углу.
- `target` хранит тип назначения и ключ инстанса. Изменяемый прогресс
  экспедиции остаётся в сервисе мира, ход боя и награды остаются в домене боёв.
- `GET /api/v1/world-maps/:mapId` отдаёт карту с локациями.
  `POST /api/v1/world-maps/:mapId/locations/:locationId/enter` принимает
  `{operationId}`. Сервер берёт назначение из каталога, проверяет героя и
  возвращает идентификатор экспедиции, боя, дочерней карты либо переход на базу.
  Повтор того же запроса использует исходный идентификатор операции.

## Добавление карты или локации

[Начальный каталог](../apps/server/src/infrastructure/database/seeds/world-maps.json)
показывает формат данных. Для новой карты добавьте запись в `maps`, а для
кликабельной точки добавьте запись в `locations` с её `mapId`.
Разместите изображения под `apps/web/public/assets/` и укажите пути
`/assets/…`. Например, `x: 2500` и `y: 4000` ставят отметку в 25% ширины
и 40% высоты изображения.

| `target.kind` | Что записать в назначение |
| --- | --- |
| `expedition` | `key` профиля генерации: `forest` или `foothills` |
| `dungeon` | Уникальный `key` шаблона и `waves` с ID противников из боевого каталога |
| `world-boss` | `key` противника из боевого каталога |
| `map` | `key` карты назначения. Она откроется по адресу `/#map/:mapId` |
| `base` | `key: "personal"` |

Загрузите JSON в актуальную локальную схему командой
`pnpm --filter @game/server seed:world-map /путь/к/карте.json`. Команда
добавляет или обновляет записи по ID в одной транзакции. Для новой точки
на существующей карте укажите `maps: []`. Клиент показывает записи после
повторного открытия карты. Новые карты и точки с существующими типами
назначений добавляются через данные. Код нужен для нового типа инстанса
или нового профиля 3D-генерации.

## Изображения

Фон `apps/web/public/assets/world-map/borderlands.webp` создан встроенным
ImageGen. Фрагменты той же иллюстрации сохранены рядом как `forest.webp`,
`foothills.webp`, `vault.webp`, `titan.webp` и `base.webp`.

### Промпт ImageGen

> Use case: stylized-concept. Asset type: original raster world-map background for the dark fantasy adventure game Стихии. Wide landscape 3:2, near-top-down cartographic perspective, finely painted miniature terrain, elegant old atlas without parchment text. Cold slate blue ocean around a large irregular continent, soft mist, moss green and warm ochre land, readable geographic silhouettes. Landmark layout for real HTML pins: dense pine and oak forest left-center at 29% x, 47% y; ruined stone dungeon entrance near lower-middle at 54% x, 74% y; jagged snowy mountain crags in upper-right at 72% x, 30% y; small timber-roof riverside settlement lower-left at 22% x, 74% y. A river runs from right-hand mountains towards the lower coast. Hand-painted game atlas quality, atmospheric but readable, restrained details, rich terrain, designed for high contrast interactive labels added separately. No typography, letters, labels, UI, pins, icons, legend, borders, inset boxes or watermark.
