import { expect, test } from '@playwright/test';
import { ADMIN, CASHIER, api, ensureShift, pieceInStock, signIn, stockOf, token } from './helpers';

test.describe('الدخول والأدوار', () => {
  test('كلمة مرور غلط بتظهر رسالة، والصح بيدخل', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel('البريد الإلكتروني').fill(ADMIN.email);
    await page.getByLabel('كلمة المرور', { exact: true }).fill('wrong-password');
    await page.getByRole('button', { name: 'دخول' }).click();
    await expect(page.getByText('البريد أو كلمة المرور غير صحيحة')).toBeVisible();

    await page.getByLabel('كلمة المرور', { exact: true }).fill(ADMIN.password);
    await page.getByRole('button', { name: 'دخول' }).click();
    await expect(page.getByRole('heading', { name: /أهلاً/ })).toBeVisible();
    await expect(page.getByRole('link', { name: 'الإعدادات والربط' })).toBeVisible();
  });

  test('الكاشير بيدخل على الكاشير ومبيشوفش الإعدادات ولا التقارير', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel('البريد الإلكتروني').fill(CASHIER.email);
    await page.getByLabel('كلمة المرور', { exact: true }).fill(CASHIER.password);
    await page.getByRole('button', { name: 'دخول' }).click();
    await expect(page).toHaveURL(/\/pos$/);
    const nav = page.getByRole('navigation', { name: 'الأقسام' }).first();
    await expect(nav.getByRole('link', { name: 'الكاشير' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'الإعدادات والربط' })).toHaveCount(0);
    await expect(nav.getByRole('link', { name: 'التقارير' })).toHaveCount(0);
    await page.goto('/reports');
    await expect(page.getByText('التقارير للمدير فقط')).toBeVisible();
  });

  test('أمين المخزن بيشوف الموديلات والمشتريات من غير الكاشير', async ({ page, request }) => {
    const admin = (await token(request)).token;
    const account = { email: 'stock@vero.test', password: 'stock-keeper-2026' };
    await api(request, admin, '/users', { name: 'أمين', role: 'STOCK', ...account });
    await page.goto('/login');
    await page.getByLabel('البريد الإلكتروني').fill(account.email);
    await page.getByLabel('كلمة المرور', { exact: true }).fill(account.password);
    await page.getByRole('button', { name: 'دخول' }).click();
    await expect(page).toHaveURL(/\/products$/);
    const nav = page.getByRole('navigation', { name: 'الأقسام' }).first();
    await expect(nav.getByRole('link', { name: 'المشتريات والموردين' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'الكاشير' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'موديل جديد' })).toBeVisible();
  });
});

test.describe('الكاشير', () => {
  test('فتح وردية، مسح باركود، خصم على القطعة، وتحصيل بفاتورة', async ({ page, request }) => {
    const auth = await signIn(page, request, CASHIER);
    const { product, variant } = await pieceInStock(request, auth);
    const before = variant.quantity;
    const price = Number(product.salePrice ?? product.price);

    await page.goto('/pos');
    await page.getByLabel('الفلوس اللي في الدرج دلوقتي').fill('300');
    await page.getByRole('button', { name: 'افتح الوردية' }).click();
    await expect(page.getByRole('button', { name: /تحصيل/ })).toBeVisible();

    const scanner = page.getByLabel('امسح الباركود أو ابحث عن موديل');
    await scanner.fill(variant.barcode);
    await scanner.press('Enter');
    const invoice = page.getByRole('complementary', { name: 'الفاتورة' });
    await expect(invoice.getByText(product.name)).toBeVisible();

    await invoice.getByRole('button', { name: /دوس عشان تعمل خصم/ }).click();
    await invoice.getByPlaceholder('0').first().fill('10');
    await invoice.getByRole('button', { name: /تحصيل/ }).click();

    const receipt = page.getByRole('dialog', { name: 'اتحصّلت' });
    await expect(receipt).toBeVisible();
    await expect(receipt.locator('#receipt')).toContainText(new Intl.NumberFormat('en-US').format(price - 10));
    expect(await stockOf(request, auth, variant.sku)).toBe(before - 1);
  });

  test('الكاشير بيترفض لو الخصم أكبر من حدّه', async ({ page, request }) => {
    const auth = await signIn(page, request, CASHIER);
    await ensureShift(request, auth);
    const { variant } = await pieceInStock(request, auth);
    await page.goto('/pos');
    const scanner = page.getByLabel('امسح الباركود أو ابحث عن موديل');
    await scanner.fill(variant.sku);
    await scanner.press('Enter');
    const invoice = page.getByRole('complementary', { name: 'الفاتورة' });
    await invoice.getByRole('spinbutton', { name: 'خصم على الفاتورة' }).fill('5000');
    await invoice.getByRole('button', { name: /تحصيل/ }).click();
    await expect(page.getByText(/أقصى خصم مسموح للكاشير/)).toBeVisible();
  });
});

test.describe('الموديلات', () => {
  test('موديل جديد بكود واحد وجدول ألوان ومقاسات', async ({ page, request }) => {
    const auth = await signIn(page, request);
    await page.goto('/products');
    await page.getByRole('button', { name: 'موديل جديد' }).click();
    const dialog = page.getByRole('dialog', { name: 'موديل جديد' });
    await dialog.getByLabel('كود الموديل').fill('E2E-900');
    await dialog.getByLabel('اسم الموديل').fill('قميص اختبار');
    await dialog.getByLabel('سعر البيع').fill('450');
    await dialog.getByRole('button', { name: 'كحلي' }).click();
    await dialog.getByRole('button', { name: 'أبيض' }).click();
    await dialog.getByRole('button', { name: /S → XXL/ }).click();
    await dialog.getByLabel('كمية لكل الخانات الفاضية').fill('2');
    await dialog.getByRole('button', { name: 'املأ الخانات الفاضية' }).click();
    await dialog.getByLabel('كحلي مقاس M').fill('7');
    await expect(dialog.getByText('10 قطعة مختلفة')).toBeVisible();
    await dialog.getByRole('button', { name: 'حفظ الموديل' }).click();

    await expect(page.getByText('قميص اختبار')).toBeVisible();
    const saved = (await api<any[]>(request, auth, '/products?q=E2E-900'))[0];
    expect(saved.variants).toHaveLength(10);
    expect(saved.variants.find((v: any) => v.color === 'كحلي' && v.size === 'M').quantity).toBe(7);
    expect(saved.variants.reduce((total: number, v: any) => total + v.quantity, 0)).toBe(25);
  });

  test('جرد بالسكانر بيظهر العجز ومبيغيرش المخزون قبل الاعتماد', async ({ page, request }) => {
    const auth = await signIn(page, request);
    const { variant } = await pieceInStock(request, auth, 3);
    await page.goto('/stocktake');
    await page.getByRole('button', { name: 'ابدأ جرد جديد' }).click();
    const scanner = page.getByLabel('امسح باركود القطعة');
    for (let beep = 0; beep < 2; beep++) {
      await scanner.fill(variant.barcode);
      await scanner.press('Enter');
      await expect(page.getByText('اتعدّ')).toBeVisible();
    }
    await expect(page.getByLabel(/^المعدود من/)).toHaveValue('2');
    expect(await stockOf(request, auth, variant.sku)).toBe(variant.quantity);

    page.once('dialog', (dialog) => dialog.accept());
    await page.getByRole('button', { name: 'اعتمد الجرد' }).click();
    await expect(page.getByText(/اتعتمد الجرد/)).toBeVisible();
    expect(await stockOf(request, auth, variant.sku)).toBe(2);
  });
});

test.describe('طلبات الأونلاين', () => {
  test('استلام مرتجع في فترة المرتجع بيرجّع القطعة ويسجّل الفلوس', async ({ page, request }) => {
    const auth = await signIn(page, request);
    await page.goto('/orders?tab=window');
    const card = page.getByRole('listitem').filter({ has: page.getByRole('button', { name: 'استلام مرتجع' }) }).first();
    await expect(card.getByRole('progressbar')).toBeVisible();
    await card.getByRole('button', { name: 'استلام مرتجع' }).click();

    const dialog = page.getByRole('dialog', { name: /^مرتجع من/ });
    await dialog.getByRole('checkbox').first().check();
    await dialog.getByLabel('تكلفة شحن المرتجع عليك').fill('35');
    await dialog.getByRole('button', { name: /رجّع 1 للمخزون/ }).click();
    await expect(page.getByText('رجعت القطع للمخزون')).toBeVisible();

    const returned = await api<any[]>(request, auth, '/orders?group=window');
    const refunds = returned.flatMap((order) => order.refunds);
    expect(refunds.some((refund: any) => Number(refund.shippingCost) === 35 && Number(refund.amount) > 0)).toBe(true);
  });
});

test.describe('من غير نت', () => {
  test('الكاشير بيبيع والنت مقطوع، الصفحة بتفتح تاني، والفاتورة بتتبعت لما النت يرجع', async ({ page, context, request }) => {
    const auth = await signIn(page, request, CASHIER);
    await ensureShift(request, auth);
    const { product, variant } = await pieceInStock(request, auth);
    const salesBefore = (await api<any[]>(request, auth, '/sales')).length;

    await page.goto('/pos');
    await expect(page.getByText(product.name).first()).toBeVisible();
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
    await page.getByRole('button', { name: 'ملء الشاشة', exact: true }).click();
    await expect.poll(() => page.evaluate(() => Boolean(document.fullscreenElement))).toBe(true);
    await page.getByRole('button', { name: 'الخروج من ملء الشاشة' }).click();
    await expect.poll(() => page.evaluate(() => Boolean(document.fullscreenElement))).toBe(false);

    await context.setOffline(true);
    const scanner = page.getByLabel('امسح الباركود أو ابحث عن موديل');
    for (const count of [1, 2]) {
      await scanner.fill(variant.sku);
      await scanner.press('Enter');
      await expect(scanner).toHaveValue('');
      await page.keyboard.press('F9');
      const confirm = page.getByRole('button', { name: /تأكيد التحصيل/ });
      if (count === 1) {
        // Simulate a full device. The cart must survive and no receipt may be issued.
        await page.evaluate(() => {
          const write = Storage.prototype.setItem;
          Storage.prototype.setItem = function (key, value) {
            if (key !== 'vero.offlineSales') return write.call(this, key, value);
            Storage.prototype.setItem = write;
            throw new DOMException('Full', 'QuotaExceededError');
          };
        });
        await confirm.click();
        await expect(page.getByText(/تعذّر حفظ الفاتورة/)).toBeVisible();
        await expect(confirm).toBeVisible();
      }
      await confirm.click();
      await expect(page.getByRole('dialog', { name: 'اتحفظت على الجهاز' })).toContainText('فاتورة مؤقتة');
      await page.getByRole('dialog').getByRole('button', { name: 'فاتورة جديدة' }).click();
      await page.reload();
      await expect(scanner).toBeVisible();
      await expect(page.getByText(product.name).first()).toBeVisible();
      await expect(page.getByText(/لا يوجد اتصال/)).toBeVisible();
      await expect(page.getByText(`${count} فاتورة محفوظة على هذا الجهاز`)).toBeVisible();
    }

    await context.setOffline(false);
    await expect(page.getByText(/فاتورة محفوظة على هذا الجهاز/)).toHaveCount(0, { timeout: 40_000 });
    expect((await api<any[]>(request, auth, '/sales')).length).toBe(salesBefore + 2);
    expect(await stockOf(request, auth, variant.sku)).toBe(variant.quantity - 2);
  });
});

test.describe('الطباعة المباشرة', () => {
  test('بيع كاش بيبعت للطابعة: فتح الدرج، صورة الفاتورة، وقصّ الورق', async ({ page, request }) => {
    const auth = await signIn(page, request, CASHIER);
    await ensureShift(request, auth);
    const { variant } = await pieceInStock(request, auth);

    // A stand-in for the thermal printer: records every byte the app writes to it.
    await page.addInitScript(() => {
      const written: number[] = [];
      const port = {
        open: async () => {},
        close: async () => {},
        writable: new WritableStream<Uint8Array>({ write: (chunk) => void written.push(...chunk) }),
      };
      Object.defineProperty(navigator, 'serial', { value: { getPorts: async () => [port], requestPort: async () => port } });
      Object.assign(window, { __printed: written });
      window.localStorage.setItem('vero.printer', JSON.stringify({ enabled: true, paper: 80, baudRate: 9600, autoPrint: true, openDrawer: true }));
    });

    await page.goto('/pos');
    const scanner = page.getByLabel('امسح الباركود أو ابحث عن موديل');
    await scanner.fill(variant.sku);
    await scanner.press('Enter');
    await page.getByRole('complementary', { name: 'الفاتورة' }).getByRole('button', { name: /تحصيل/ }).click();
    await expect(page.getByRole('dialog', { name: 'اتحصّلت' })).toBeVisible();

    await expect.poll(() => page.evaluate(() => (window as unknown as { __printed: number[] }).__printed.length)).toBeGreaterThan(1000);
    const bytes = await page.evaluate(() => (window as unknown as { __printed: number[] }).__printed);
    expect(bytes.slice(0, 2)).toEqual([0x1b, 0x40]); // reset
    expect(bytes.slice(2, 7)).toEqual([0x1b, 0x70, 0, 25, 250]); // open the drawer
    expect(bytes.slice(7, 12)).toEqual([0x1d, 0x76, 0x30, 0, 72]); // raster picture, 576 dots wide
    expect(bytes.slice(-7)).toEqual([0x1b, 0x64, 4, 0x1d, 0x56, 66, 0]); // feed and cut
    // The picture must contain ink: a blank receipt would be all zeros.
    expect(bytes.slice(15, -7).some((value) => value !== 0)).toBe(true);
  });
});

test.describe('البيانات المحفوظة على الجهاز', () => {
  test('فتح الصفحة تاني ببيانات محفوظة مبيعملش تعارض بين السيرفر والمتصفح', async ({ page, request }) => {
    await signIn(page, request);
    const problems: string[] = [];
    page.on('console', (message) => message.type() === 'error' && problems.push(message.text()));
    page.on('pageerror', (error) => problems.push(error.message));

    for (const path of ['/orders', '/', '/products']) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await page.waitForLoadState('networkidle');
      // Save what was loaded, then open the same screen again with that copy on the device.
      await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
      expect(await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('vero.cache') ?? '{}')).length)).toBeGreaterThan(0);
      await page.reload();
      await page.waitForLoadState('networkidle');
    }
    // React reports a mismatch as "Hydration failed" in development and as error #418/#423/#425 in a build.
    expect(problems.filter((text) => /hydrat|#41[89]|#42[35]/i.test(text))).toEqual([]);
  });
});
