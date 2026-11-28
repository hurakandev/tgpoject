import { createApp } from './app';

const port = Number(process.env.PORT ?? 8787);
const app = createApp();

app
  .listen(port)
  .then((actual) => {
    const bot = app.config.botToken ? 'включён (long polling)' : 'выключен (только outbox)';
    console.log(`CLUTCH.GG API: http://localhost:${actual}/api/v1`);
    console.log(`Telegram bot: ${bot}`);
    console.log(`Dev-режим: ${app.config.devMode ? 'да' : 'нет'} · admin key: ${app.config.adminKey}`);
  })
  .catch((error) => {
    console.error('Не удалось запустить API:', error);
    process.exit(1);
  });

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    void app.close().then(() => process.exit(0));
  });
}
