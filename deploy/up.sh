#!/bin/sh
# Собрать и запустить (или обновить) Klar с HTTPS:  deploy/up.sh klar.example.com
# Домен должен указывать на этот сервер, порты 80 и 443 — быть свободны. Сертификат получает Caddy.
set -eu
cd "$(dirname "$0")/.."
domain=${1:?Укажи домен: deploy/up.sh klar.example.com}

alive() {      # отвечает ли приложение внутри контейнера $1
  for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do
    docker exec "$1" python -c "import urllib.request as u; u.urlopen('http://127.0.0.1:8000/')" 2>/dev/null && return 0
    sleep 1
  done
  return 1
}
run() {        # run ИМЯ ОБРАЗ [ещё параметры]
  name=$1 image=$2; shift 2
  docker run -d --name "$name" --network klar -e KLAR_URL="https://$domain" "$@" "$image" >/dev/null
}

docker build -t klar:next .
docker network inspect klar >/dev/null 2>&1 || docker network create klar >/dev/null
mkdir -p data && chown 1000 data

# Сначала новая версия запускается рядом на пустой базе. Не ответила — старая продолжает работать.
docker rm -f klar-next >/dev/null 2>&1 || true
run klar-next klar:next
if ! alive klar-next; then
  docker logs --tail 30 klar-next; docker rm -f klar-next >/dev/null
  echo "Новая версия не запустилась, ничего не поменял."; exit 1
fi
docker rm -f klar-next >/dev/null

if docker inspect klar >/dev/null 2>&1; then
  docker exec klar python manage.py backup || true
  docker tag klar:latest klar:previous
  docker rm -f klar >/dev/null
fi
docker tag klar:next klar:latest
run klar klar:latest --restart unless-stopped -v "$PWD/data:/klar/data"
if ! alive klar; then
  docker logs --tail 30 klar
  if docker image inspect klar:previous >/dev/null 2>&1; then
    docker rm -f klar >/dev/null; docker tag klar:previous klar:latest
    run klar klar:latest --restart unless-stopped -v "$PWD/data:/klar/data"
    echo "Не запустилось, вернул прошлую версию."
  fi
  exit 1
fi

# Caddy держит HTTPS и при обычном обновлении не перезапускается.
if [ "$(docker inspect -f '{{index .Config.Labels "domain"}} {{.State.Running}}' klar-caddy 2>/dev/null)" != "$domain true" ]; then
  docker rm -f klar-caddy >/dev/null 2>&1 || true
  docker run -d --name klar-caddy --network klar --restart unless-stopped --label domain="$domain" \
    -p 80:80 -p 443:443 -v klar-caddy:/data caddy:2 \
    caddy reverse-proxy --from "$domain" --to klar:8000 >/dev/null
fi

# Копия базы раз в сутки
cat > /etc/systemd/system/klar-backup.service <<UNIT
[Service]
Type=oneshot
ExecStart=/usr/bin/docker exec klar python manage.py backup
UNIT
cat > /etc/systemd/system/klar-backup.timer <<UNIT
[Timer]
OnCalendar=*-*-* 03:30
Persistent=true
[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload
systemctl enable --now klar-backup.timer >/dev/null 2>&1

for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do
  curl -fsS -o /dev/null --max-time 5 "https://$domain/" 2>/dev/null && ok=1 && break
  sleep 3
done
[ "${ok:-}" ] || { echo "Приложение работает, но https://$domain пока не открывается: docker logs klar-caddy"; exit 1; }
echo "Готово: https://$domain"
echo "Завести ученика: docker exec klar python manage.py user Имя"
