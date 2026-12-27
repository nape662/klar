# Klar

Немецкие слова уровня B1 для одного ученика: короткое ежедневное занятие, ответы вводятся с клавиатуры, повторения планирует FSRS.

- [METHOD.md](METHOD.md) — как и почему это устроено.
- [AGENTS.md](AGENTS.md) — как переделать под другого человека или язык.
- [DECISIONS.md](DECISIONS.md) — развилки и отвергнутые варианты.

## Запуск

```sh
deploy/up.sh klar.example.com                       # собрать и запустить с HTTPS; тем же обновлять
docker exec klar python manage.py user Имя          # код и ссылка, которая входит сама; повторный вызов отзывает старые
```

На iPhone: открыть ссылку в Safari → «Поделиться» → «На экран „Домой“». Если приложение с экрана всё же спросит код, ввести его один раз.

## Хозяйство

```sh
docker exec klar python manage.py report            # дни, точность, трудные слова
docker exec klar python manage.py flags             # «Плохая карточка» и опечатки, засчитанные вручную
docker exec klar python manage.py export            # вся история ответов
```

База — `data/klar.db`, ежедневные копии — `data/backup/`. Они лежат на том же диске, поэтому раз в неделю забирай их к себе: `scp -r root@СЕРВЕР:/srv/klar/data/backup .`

Вернуть копию: `docker stop klar && rm -f data/klar.db-* && cp data/backup/klar-ДАТА.db data/klar.db && chown 1000 data/klar.db && docker start klar`. Ответы, которые ещё не ушли с телефона, дойдут и после этого.

 Лимиты и темп — `config.toml`.

## Слова

Одно слово — один файл `content/units/*.yaml`, порядок изучения — `content/order.txt`.
Слова и первый пример берём из официального списка Goethe B1. Его в репозитории нет: `python pipeline/goethe.py` скачает и разберёт, `pipeline/goethe.py Frist` покажет слово.
Своих слов не больше 10–20 %, и только очень полезные.
Предложение: `Немецкое с [ответом] | подсказка | перевод`. Варианты через `/`, предлог `[p:an]`, местоимение `[r:sich]`, артикль `[a:den]`.
Если в пропуск так же хорошо ложится синоним, допиши в подсказку начало слова: `примерно, u…`.
`pick` — короткий перевод для выбора из четырёх: по длине и виду он не должен отличаться от `distractors`.
Не меняй `id`: к нему привязана история.

```sh
.venv/bin/python pipeline/build.py                  # проверить и собрать; при публикации собирается само
.venv/bin/python pipeline/images.py search nebel    # подобрать фото с Wikimedia Commons
deploy/up.sh klar.example.com                       # выложить
```

## Разработка

```sh
uv venv && uv pip install -r requirements-dev.txt
KLAR_INSECURE=1 .venv/bin/uvicorn server.app:app --port 8700 --reload
cd web && npm ci && npm run dev
.venv/bin/python -m pytest server                   # сервер
cd web && npm test                                  # проверка ответов и ход занятия
```

`web/e2e.mjs` и `web/shots.mjs` проходят занятие в настоящем браузере.

## Лицензии

Код и карточки — [MIT](LICENSE). Не моё и живёт по своим правилам: словарь `pipeline/dict` (igerman98, GPL 2 или 3), фото (Wikimedia Commons, авторы в `content/images/authors.html`), официальные примеры в карточках (первые в `examples`, © Goethe-Institut).
