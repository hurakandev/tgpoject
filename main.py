from __future__ import annotations

import asyncio
import logging
import os
import signal
from contextlib import asynccontextmanager, suppress
from typing import Any

import httpx
from fastapi import FastAPI

BOT_TOKEN = os.getenv("TELEGRAM_BOT_TOKEN", "").strip()
SUPPORT_URL = os.getenv("SUPPORT_URL", "").strip()
BOT_NAME = os.getenv("BOT_NAME", "CLUTCH.GG").strip() or "CLUTCH.GG"
LOG_LEVEL = os.getenv("LOG_LEVEL", "INFO").upper()
PORT = int(os.getenv("SERVER_PORT", os.getenv("PORT", "8000")))

logging.basicConfig(
    level=LOG_LEVEL,
    format="%(asctime)s %(levelname)s %(name)s %(message)s",
)
logger = logging.getLogger("clutch.telegram.bot")

_http: httpx.AsyncClient | None = None
_polling_task: asyncio.Task[None] | None = None


def command_name(text: str) -> str | None:
    """Extract a Telegram slash command, ignoring an optional @botname suffix."""
    first = text.strip().split(maxsplit=1)[0] if text.strip() else ""
    if not first.startswith("/"):
        return None
    return first[1:].split("@", maxsplit=1)[0].lower()


def command_reply(command: str) -> str:
    if command == "start":
        return (
            f"Добро пожаловать в {BOT_NAME}!\n\n"
            "Бот запущен. Здесь будут доступны основные уведомления и помощь.\n"
            "Используйте /help, чтобы посмотреть команды."
        )
    if command == "help":
        return (
            "Доступные команды:\n"
            "/start — начать работу\n"
            "/help — список команд\n"
            "/contact — контакты поддержки"
        )
    if command == "contact":
        if SUPPORT_URL:
            return f"Связаться с поддержкой: {SUPPORT_URL}"
        return "Контакты поддержки пока не настроены."
    return "Неизвестная команда. Используйте /help."


async def telegram_api(method: str, payload: dict[str, Any]) -> Any:
    if _http is None:
        raise RuntimeError("Telegram HTTP client is not initialized")
    response = await _http.post(
        f"https://api.telegram.org/bot{BOT_TOKEN}/{method}",
        json=payload,
    )
    response.raise_for_status()
    body = response.json()
    if not body.get("ok"):
        description = str(body.get("description", "Telegram API error"))[:200]
        raise RuntimeError(f"Telegram API {method} failed: {description}")
    return body.get("result")


async def handle_update(update: dict[str, Any]) -> None:
    message = update.get("message") or update.get("edited_message")
    if not isinstance(message, dict):
        return

    chat = message.get("chat")
    if not isinstance(chat, dict) or not isinstance(chat.get("id"), int):
        return

    text = message.get("text")
    if not isinstance(text, str):
        return

    command = command_name(text)
    if command is None:
        return

    await telegram_api(
        "sendMessage",
        {
            "chat_id": chat["id"],
            "text": command_reply(command),
            "disable_web_page_preview": True,
        },
    )


async def polling_loop() -> None:
    offset: int | None = None
    backoff = 2

    # Long polling and webhooks cannot be active simultaneously.
    initialized = False
    while True:
        try:
            if not initialized:
                await telegram_api("deleteWebhook", {"drop_pending_updates": False})
                await telegram_api(
                    "setMyCommands",
                    {
                        "commands": [
                            {"command": "start", "description": "Начать работу"},
                            {"command": "help", "description": "Список команд"},
                            {"command": "contact", "description": "Связаться с поддержкой"},
                        ]
                    },
                )
                initialized = True
                logger.info("Telegram polling started")

            payload: dict[str, Any] = {
                "timeout": 30,
                "allowed_updates": ["message"],
            }
            if offset is not None:
                payload["offset"] = offset

            updates = await telegram_api("getUpdates", payload)
            backoff = 2
            if not isinstance(updates, list):
                continue

            for update in updates:
                if not isinstance(update, dict):
                    continue
                update_id = update.get("update_id")
                if isinstance(update_id, int):
                    offset = update_id + 1
                try:
                    await handle_update(update)
                except (httpx.HTTPError, RuntimeError, ValueError):
                    # Avoid logging user messages or other private update contents.
                    logger.exception("Could not process Telegram update id=%s", update_id)
        except asyncio.CancelledError:
            raise
        except (httpx.HTTPError, RuntimeError, ValueError):
            logger.exception("Telegram polling request failed; retrying")
            await asyncio.sleep(backoff)
            backoff = min(backoff * 2, 30)


@asynccontextmanager
async def lifespan(_: FastAPI):
    global _http, _polling_task
    if not BOT_TOKEN:
        raise RuntimeError("Missing required environment variable: TELEGRAM_BOT_TOKEN")

    _http = httpx.AsyncClient(
        timeout=httpx.Timeout(40.0, connect=10.0),
        limits=httpx.Limits(max_connections=10, max_keepalive_connections=5),
    )
    try:
        me = await telegram_api("getMe", {})
        username = me.get("username", "unknown") if isinstance(me, dict) else "unknown"
        logger.info("Authenticated Telegram bot: @%s", username)
        _polling_task = asyncio.create_task(polling_loop(), name="telegram-polling")
        yield
    finally:
        if _polling_task is not None:
            _polling_task.cancel()
            with suppress(asyncio.CancelledError):
                await _polling_task
            _polling_task = None
        if _http is not None:
            await _http.aclose()
            _http = None
        logger.info("Telegram bot stopped")


app = FastAPI(
    title="CLUTCH.GG Telegram Bot",
    version="1.0.0",
    docs_url=None,
    redoc_url=None,
    lifespan=lifespan,
)


@app.get("/")
async def root() -> dict[str, str]:
    return {"service": "clutch-telegram-bot", "status": "running"}


@app.get("/healthz")
async def healthz() -> dict[str, str]:
    return {"status": "ok"}


def main() -> None:
    import uvicorn

    uvicorn.run(
        "main:app",
        host="0.0.0.0",
        port=PORT,
        proxy_headers=True,
    )


if __name__ == "__main__":
    main()
