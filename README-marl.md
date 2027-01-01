# Сайт Marl на Vercel + локальный сервер

```
Браузер → https://marl-kappa.vercel.app/api/chat → туннель → 127.0.0.1:8080 (llama-server, Marl-Q4_K_M.gguf)
```

- Vercel-проект: `marl` (привязан к GitHub `gplyno/marl`, ветка `main`, автодеплой при пуше)
- Прод-домен: https://marl-kappa.vercel.app

## 1. Локальный сервер (на этом ПК)

```bash
cd ~/starlelab-mistral-3b
[ -f .api_key ] || (openssl rand -hex 24 > .api_key && chmod 600 .api_key)
bash scripts/serve_marl.sh
```

- `llama-server` из Vulkan-сборки (`third_party/llama.cpp/build-vulkan/bin/llama-server`)
- модель `output/Marl-Q4_K_M.gguf` + `output/Marl-mmproj.gguf`
- контекст: **16K токенов на чат** (`-c 32768 --parallel 2`), KV-кеш **Q8_0** + Flash Attention (`-fa on -ctk q8_0 -ctv q8_0`)
- слушает только `127.0.0.1:8080`, ключ из `.api_key`

Проверка:

```bash
curl -s http://127.0.0.1:8080/v1/models -H "Authorization: Bearer $(cat ~/starlelab-mistral-3b/.api_key)"
```

## 2. Туннель наружу (HTTPS)

```bash
bash ~/starlelab-mistral-3b/scripts/tunnel.sh
```

- поднимает `cloudflared` quick tunnel на `127.0.0.1:8080` и печатает `TUNNEL_URL=https://<...>.trycloudflare.com`
- сохраняет URL в `~/starlelab-mistral-3b/.tunnel_url`
- автоматически обновляет `MARL_UPSTREAM_URL` в проекте Vercel и передеплоит прод
  (`scripts/vercel_update.mjs`, вход через `vercel login`)

Альтернативы: `ngrok http 8080`, `bore local 8080 --to bore.pub`, named tunnel Cloudflare (стабильный URL).

## 3. Vercel

Проект уже создан и привязан к GitHub. Env-переменные (production/preview/development):

| Переменная | Значение |
|---|---|
| `MARL_UPSTREAM_URL` | `https://<туннель>` (обновляется `tunnel.sh`) |
| `MARL_API_KEY` | содержимое `~/starlelab-mistral-3b/.api_key` |
| `ALLOWED_ORIGIN` | `https://marl-kappa.vercel.app` |
| `MARL_MAX_TOKENS` | `512` (по желанию) |
| `MARL_SYSTEM_PROMPT` | свой system prompt (по желанию; по умолчанию — Marl/starlelab/gplyno) |

Ручной деплой: `cd ~/Documents/marl && vercel deploy --prod --yes` (или просто `git push`).

## Входы через Google + синхронизация чатов

Сайт умеет сохранять чаты в Google-аккаунт: Vercel Blob (приватное хранилище `marl-blobs`)
+ OAuth-redirect через `api/auth/google.js`, `api/auth/callback.js`, `api/auth/logout.js`,
чаты отдаёт/принимает `api/chats.js` по сессионной cookie.

Чтобы включить, нужно создать OAuth-клиент в Google Cloud Console:

1. https://console.cloud.google.com/apis/credentials → **Create credentials → OAuth client ID → Web application**.
2. **Authorized JavaScript origins**: `https://marl-kappa.vercel.app`.
3. **Authorized redirect URIs**: `https://marl-kappa.vercel.app/api/auth/callback`.
4. На **OAuth consent screen** добавь свой email как тестового пользователя (или опубликуй приложение).
5. Client ID и Client Secret задать как env Vercel:
   ```bash
   cd ~/Documents/marl
   vercel env add GOOGLE_CLIENT_ID production
   vercel env add GOOGLE_CLIENT_SECRET production
   ```
   (значения подставятся интерактивно; после этого деплой подхватит их).

Сайт сам найдёт кнопку «Войти через Google» в сайдбаре и будет синхронизировать чаты.

## Как это работает

- `index.html` шлёт `POST /api/chat` с историей `{role, content}` (только user/assistant).
- `api/chat.js` чистит вход (лимиты: 24 сообщения, 12000 символов), добавляет серверный
  system prompt Marl, `Authorization: Bearer <MARL_API_KEY>`, `stream_options.include_usage`
  и проксирует в `llama-server` со стримингом SSE.
- В шапке чата — индикатор **«контекст: осталось N / 16K»** (по `usage.total_tokens` от сервера,
  с запасной оценкой по символам), полоска и предупреждение красным при <15%.
- Кнопка «Стоп» прерывает запрос (AbortController), частичный ответ сохраняется.
- Если ПК/туннель недоступны — функция вернёт 503, чат покажет «Marl временно недоступен».
