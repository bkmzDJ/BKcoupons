const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const API_URL = 'https://orderapp.burgerkingrus.ru/api/v1/menu/coupons';
const ATTEMPTS = 3;      // сколько раз пробуем
const PAUSE_MS = 10000;  // пауза между попытками: 10 секунд

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
  });
  const page = await context.newPage();

  try {
    let text = null; // сюда положим JSON, когда добудем

    for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
      console.log(`Попытка ${attempt} из ${ATTEMPTS}...`);
      try {
        const response = await page.goto(API_URL, { waitUntil: 'networkidle', timeout: 60000 });

        if (!response || !response.ok()) {
          throw new Error(`Сервер вернул статус ${response ? response.status() : 'нет ответа'}`);
        }

        const body = await response.text();
        if (!body.includes('"status"')) {
          throw new Error('Получен не JSON (WAF отдал HTML-заглушку)');
        }

        text = body; // успех!
        break;       // выходим из цикла попыток
      } catch (err) {
        // ВНУТРЕННИЙ catch: ошибка не убивает скрипт, а просто завершает попытку
        console.log(`Не получилось: ${err.message}`);
        if (attempt < ATTEMPTS) {
          console.log(`Ждём ${PAUSE_MS / 1000} секунд и пробуем снова...`);
          await page.waitForTimeout(PAUSE_MS);
        }
      }
    }

    // Если после всех попыток text так и остался null — сдаёмся
    if (!text) {
      throw new Error(`Все ${ATTEMPTS} попытки провалились`);
    }

    const dir = path.join(__dirname, 'assets', 'data');
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'data.json'), text);
    console.log('✅ Данные успешно скачаны и сохранены в assets/data/data.json!');
  } catch (error) {
    console.error('❌ Ошибка:', error.message);
    process.exitCode = 1; // красный крест, но finally успеет закрыть браузер
  } finally {
    await browser.close();
  }
})();