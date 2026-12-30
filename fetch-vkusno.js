// fetch-vkusno.js
// Парсер страницы «Бургеры и роллы» сайта «Вкусно — и точка».
// JSON-API у сайта нет: данные лежат прямо в HTML (SSR).
// Поэтому открываем страницу браузером и собираем карточки товаров.

const { chromium } = require('playwright');
const fs = require('fs');

const PAGE_URL = 'https://vkusnoitochka.ru/menu/burgery-i-rolly';
const SITE_URL = 'https://vkusnoitochka.ru';
const OUT_FILE = 'assets/data/vkusno.json';

// Прокручивает страницу до низа: картинки часто грузятся только при прокрутке
async function autoScroll(page) {
  await page.evaluate(async () => {
    await new Promise((resolve) => {
      let steps = 0;
      const timer = setInterval(() => {
        window.scrollBy(0, 600);
        steps++;
        const atBottom = window.innerHeight + window.scrollY >= document.body.scrollHeight - 5;
        if (atBottom || steps > 60) {
          clearInterval(timer);
          resolve();
        }
      }, 150);
    });
  });
}

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    locale: 'ru-RU',
    viewport: { width: 1366, height: 900 }
  });
  const page = await context.newPage();

  try {
    console.log('Открываем страницу бургеров...');
    // domcontentloaded достаточно: HTML с товарами приходит сразу от сервера
    await page.goto(PAGE_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });

    // Ждём появления хотя бы одного названия товара
    await page.waitForSelector(
      '[itemprop="name"], [class*="catalog-product-title"], [class*="product-title"]',
      { timeout: 20000 }
    );

    // Если есть кнопка «Показать ещё» — жмём, пока она не исчезнет
    for (let i = 0; i < 5; i++) {
      const btn = page.locator('button', { hasText: /показать ещё/i }).first();
      if (await btn.count() === 0) break;
      try {
        await btn.click({ timeout: 3000 });
        await page.waitForTimeout(800);
      } catch { break; }
    }

    await autoScroll(page);
    await page.waitForTimeout(1000);

    console.log('Собираем карточки товаров из HTML...');

    // Этот код выполнится ВНУТРИ браузера, на самой странице
    const items = await page.evaluate((siteUrl) => {
      const NAME_SEL = '[itemprop="name"], [class*="catalog-product-title"], [class*="product-title"], [class*="product__name"]';

      // Поднимаемся от названия вверх по родителям, пока не найдём блок,
      // где ровно ОДНО уникальное название и есть цена. Это и есть карточка.
      function findCard(nameEl) {
        let node = nameEl.parentElement;
        for (let i = 0; i < 6 && node; i++) {
          const names = [...node.querySelectorAll(NAME_SEL)].map(n => n.textContent.trim());
          const uniqueNames = new Set(names);
          const hasPrice = node.querySelector('[itemprop="price"], [class*="price"]');
          if (uniqueNames.size === 1 && hasPrice) return node;
          node = node.parentElement;
        }
        return null;
      }

      // Цена: сначала микроразметка, потом фирменные классы, потом любой "price"
      function findPrice(card) {
        return card.querySelector('[itemprop="price"]')
          || card.querySelector('[class*="catalog-product__price"], [class*="product__price"]')
          || card.querySelector('[class*="price"]');
      }

      function toNumber(text) {
        const digits = String(text).replace(/[^\d]/g, '');
        return digits ? parseInt(digits, 10) : 0;
      }

      const result = [];
      const seen = new Set();

      document.querySelectorAll(NAME_SEL).forEach((nameEl) => {
        const name = nameEl.textContent.trim().replace(/\s+/g, ' ');
        if (!name) return;

        const card = findCard(nameEl);
        if (!card) return; // это не карточка (заголовок раздела, хлебные крошки и т.п.)

        const priceEl = findPrice(card);
        const priceRaw = priceEl.getAttribute('content') || priceEl.textContent;
        const priceText = priceRaw.trim().replace(/\s+/g, ' ');
        const price = toNumber(priceRaw);
        if (!price) return;

        // Картинка: src или data-src (ленивая загрузка)
        const imgEl = card.querySelector('img');
        let image = '';
        if (imgEl) {
          image = imgEl.getAttribute('src') || '';
          if (!image || image.startsWith('data:')) {
            image = imgEl.getAttribute('data-src') || image;
          }
          if (image.startsWith('/')) image = siteUrl + image;
        }

        // Ссылка на страницу конкретного товара
        const linkEl = card.querySelector('a[href]') || card.closest('a[href]');
        let url = '';
        if (linkEl) {
          const href = linkEl.getAttribute('href') || '';
          if (href && !href.startsWith('#') && !href.startsWith('javascript')) {
            url = href.startsWith('http') ? href : siteUrl + href;
          }
        }

        // Защита от дублей (одно название + одна цена = один товар)
        const key = name + '|' + price;
        if (seen.has(key)) return;
        seen.add(key);

        result.push({
          name,
          price,                              // число: 239
          priceText,                          // как на сайте: "от 239 ₽"
          priceFrom: /от\s/i.test(priceText), // true, если цена "от ..."
          image,
          url,
          brand: 'Вкусно — и точка',
          category: 'Бургеры и роллы'
        });
      });

      return result;
    }, SITE_URL);

    // Если ничего не нашли — сохраняем HTML для разбора и падаем с ошибкой
    if (items.length === 0) {
      fs.writeFileSync('vkusno-debug.html', await page.content(), 'utf8');
      throw new Error('Не найдено ни одного товара! HTML сохранён в vkusno-debug.html');
    }

    console.log(`✅ Найдено товаров: ${items.length}`);
    console.log('Пример первого товара:', JSON.stringify(items[0], null, 2));

    const data = {
      brand: 'Вкусно — и точка',
      category: 'Бургеры и роллы',
      source: PAGE_URL,
      updatedAt: new Date().toISOString(),
      count: items.length,
      items
    };

    fs.mkdirSync('assets/data', { recursive: true });
    fs.writeFileSync(OUT_FILE, JSON.stringify(data, null, 2), 'utf8');
    console.log(`✅ Данные сохранены в ${OUT_FILE}`);
  } catch (error) {
    console.error('❌ Ошибка:', error.message);
    process.exitCode = 1; // красный крест в Actions, но браузер закроется корректно
  } finally {
    await browser.close();
  }
})();