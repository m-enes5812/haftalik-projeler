import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';

async function openAs(browser: Browser, name: string, path = '/'): Promise<Page> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(path);
  await page.getByLabel('Adın').fill(name);
  await page.getByRole('button', { name: 'Devam et' }).click();
  return page;
}

async function createBoard(page: Page, title: string): Promise<string> {
  await page.getByLabel('Yeni pano adı').fill(title);
  await page.getByRole('button', { name: 'Pano oluştur' }).click();
  await expect(page.getByTestId('connection')).toHaveText('Canlı');
  return new URL(page.url()).hash;
}

function column(page: Page, name: string): Locator {
  return page.getByRole('region', { name: `${name} sütunu` });
}

async function addCard(page: Page, columnName: string, title: string): Promise<void> {
  await page.getByLabel(`${columnName} sütununa kart ekle`).fill(title);
  await column(page, columnName).getByRole('button', { name: 'Ekle' }).click();
  await expect(
    column(page, columnName).getByTestId('card').filter({ hasText: title }),
  ).toBeVisible();
}

/** dnd-kit PointerSensor 5 px eşiği aştıktan sonra devreye girer; fareyi adım adım sürükleriz. */
async function dragTo(page: Page, source: Locator, target: Locator): Promise<void> {
  const from = await source.boundingBox();
  const to = await target.boundingBox();
  if (!from || !to) throw new Error('Sürükleme hedefi görünür değil');
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 + 10, from.y + from.height / 2, { steps: 5 });
  await page.mouse.move(to.x + to.width / 2, to.y + to.height - 20, { steps: 20 });
  await page.mouse.up();
}

test('iki kullanıcı aynı panoyu canlı görür ve sürükle-bırak her iki tarafa yansır', async ({
  browser,
}) => {
  const ayse = await openAs(browser, 'Ayşe');
  const hash = await createBoard(ayse, `Sprint ${Date.now()}`);

  const mehmet = await openAs(browser, 'Mehmet', `/${hash}`);
  await expect(mehmet.getByTestId('connection')).toHaveText('Canlı');
  await expect(ayse.getByText('2 kişi')).toBeVisible();
  await expect(mehmet.getByText('2 kişi')).toBeVisible();

  await addCard(ayse, 'Yapılacak', 'Giriş sayfası');
  const remoteCard = column(mehmet, 'Yapılacak')
    .getByTestId('card')
    .filter({ hasText: 'Giriş sayfası' });
  await expect(remoteCard).toBeVisible();

  await dragTo(mehmet, remoteCard, column(mehmet, 'Yapılıyor'));
  await expect(column(mehmet, 'Yapılıyor').getByText('Giriş sayfası')).toBeVisible();
  await expect(column(ayse, 'Yapılıyor').getByText('Giriş sayfası')).toBeVisible();
  await expect(column(ayse, 'Yapılacak').getByTestId('card')).toHaveCount(0);

  await ayse.reload();
  await expect(column(ayse, 'Yapılıyor').getByText('Giriş sayfası')).toBeVisible();

  await mehmet.context().close();
  await expect(ayse.getByText('1 kişi')).toBeVisible();
});

test('kart düzenlemesi diğer kullanıcıya anında yansır', async ({ browser }) => {
  const ayse = await openAs(browser, 'Ayşe');
  const hash = await createBoard(ayse, `Düzenleme ${Date.now()}`);
  await addCard(ayse, 'Yapılacak', 'Taslak başlık');
  const mehmet = await openAs(browser, 'Mehmet', `/${hash}`);
  await expect(mehmet.getByText('Taslak başlık')).toBeVisible();

  await ayse.getByTestId('card').filter({ hasText: 'Taslak başlık' }).click();
  const dialog = ayse.getByRole('dialog');
  await dialog.getByLabel('Başlık').fill('Son başlık');
  await dialog.getByLabel('Açıklama').fill('Kabul kriterleri yazıldı');
  await dialog.getByRole('button', { name: 'Kaydet' }).click();
  await expect(dialog).toBeHidden();

  await expect(mehmet.getByText('Son başlık')).toBeVisible();
  await expect(mehmet.getByText('Taslak başlık')).toHaveCount(0);
});

test('WIP sınırı dolu sütuna taşıma reddedilir ve kart yerine döner', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Adın').fill('Zeynep');
  await page.getByRole('button', { name: 'Devam et' }).click();
  await createBoard(page, `WIP ${Date.now()}`);

  for (const title of ['A', 'B', 'C', 'D']) await addCard(page, 'Yapılacak', `İş ${title}`);
  const doing = column(page, 'Yapılıyor');
  for (const title of ['A', 'B', 'C']) {
    await dragTo(page, page.getByTestId('card').filter({ hasText: `İş ${title}` }), doing);
    await expect(doing.getByText(`İş ${title}`)).toBeVisible();
  }
  await expect(doing.getByTestId('column-count')).toHaveText('3 / 3');

  await dragTo(page, page.getByTestId('card').filter({ hasText: 'İş D' }), doing);
  await expect(page.getByRole('alert')).toContainText('WIP');
  await expect(column(page, 'Yapılacak').getByText('İş D')).toBeVisible();
  await expect(doing.getByTestId('card')).toHaveCount(3);
});
