# Сайт Marl на Vercel + локальный сервер

```
Браузер → https://<сайт>.vercel.app/api/chat → туннель → 127.0.0.1:8080 (llama-server, Marl-Q4_K_M.gguf)
```

## 1. Локальный сервер (на этом ПК)

```bash
cd ~/starlelab-mistral-3b
# API-ключ (сгенерировать один раз)
[ -f .api_key ] || openssl rand -hex 24 > .api_key && chmod 600 .api_key
bash scripts/serve_marl.sh            # слушает 127.0.0.1:8080, ключ из .api_key
```

Проверка:

```bash
curl -s http://127.0.0.1:8080/v1/models -H "Authorization: Bearer $(cat ~/starlelab-mistral-3b/.api_key)"
```

## 2. Туннель наружу (HTTPS)

Быстрый вариант (URL меняется при каждом запуске):

```bash
cloudflared tunnel --url http://127.0.0.1:8080
# получим https://<random>.trycloudflare.com
```

Стабильный вариант — named tunnel на своём домене в Cloudflare (URL не меняется).

Альтернативы: `ngrok http 8080`, `bore local 8080 --to bore.pub`.

## 3. Vercel

В настройках проекта (Settings → Environment Variables) добавить:

| Переменная | Значение |
|---|---|
| `MARL_UPSTREAM_URL` | `https://<туннель>` (или сразу `.../v1/chat/completions`) |
| `MARL_API_KEY` | содержимое `~/starlelab-mistral-3b/.api_key` |
| `ALLOWED_ORIGIN` | `https://<сайт>.vercel.app` (или свой домен) |
| `MARL_MAX_TOKENS` | `512` (по желанию) |

Деплой (из папки сайта):

```bash
cd ~/Documents/marl
vercel            # первый раз: привязать проект
vercel --prod     # прод
```

Файлы: `index.html` (чат), `api/chat.js` (прокси-функция), `vercel.json` (`maxDuration: 60`).

## Как это работает

- `index.html` шлёт `POST /api/chat` с историей `{role, content}` (только user/assistant).
- `api/chat.js` чистит вход (лимиты: 24 сообщения, 12000 символов), добавляет
  `Authorization: Bearer <MARL_API_KEY>` и проксирует в `llama-server` со стримингом SSE.
- `llama-server` сам подставляет дефолтный system prompt из chat template GGUF:
  «Marl, создана студией starlelab, автор — gplyno».
- Кнопка «Стоп» в чате прерывает запрос (AbortController), частичный ответ сохраняется.
- Если ПК/туннель недоступны — функция вернёт 503, чат покажет «Marl временно недоступен».
