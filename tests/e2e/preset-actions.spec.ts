import { test, expect, type BrowserContext, type Page, type Worker } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { launchReadingContext, closeReadingContext } from '../helpers/reading-font-fixture';
import { defaults } from '../../src/shared/model/preferences';
// @ts-expect-error Synthetic text only; never bundled into the extension.
import { viewerHtml } from '../fixtures/viewer.mjs';

type Surface = 'options' | 'themebox';
let context: BrowserContext;
let worker: Worker;
let profile: string;
let extensionId: string;
let server: http.Server;
let base: string;

test.beforeAll(async () => {
  server = http.createServer((_request, response) => {
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.end(viewerHtml());
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
test.afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});
test.beforeEach(async () => {
  profile = await mkdtemp(path.join(tmpdir(), 'unp-preset-actions-'));
  const extension = path.resolve('.output/chrome-mv3-e2e');
  context = await launchReadingContext(profile, {
    channel: 'chromium',
    headless: true,
    viewport: { width: 1440, height: 900 },
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  extensionId = new URL(worker.url()).host;
  await worker.evaluate(async (defaults) => {
    const settings = { ...defaults, readingMode: 'scroll', fontFamily: 'system-ui', fontSize: 23 };
    const presets = Array.from({ length: 7 }, (_, index) => ({
      id: `user-${index}`,
      name: `내 프리셋 ${index + 1}`,
      description: '보존할 설명',
      createdAt: index + 1,
      isDefault: false,
      settings,
    }));
    await chrome.storage.sync.set({
      'unp.reader.v1': { schemaVersion: 1, data: settings },
      'unp.presetIndex.v1': {
        schemaVersion: 1,
        ids: presets.map((preset) => preset.id),
        selectedId: 'user-0',
      },
      ...Object.fromEntries(presets.map((preset) => [`unp.preset.v1.${preset.id}`, preset])),
    });
    await chrome.storage.local.set({
      'unp.bookmark.v1.9999': {
        episodeId: '9999',
        blockKey: '14',
        textOffset: 0,
        edge: 'text',
      },
    });
  }, defaults);
});
test.afterEach(async () => {
  await closeReadingContext(context);
  if (path.resolve(profile).startsWith(path.join(tmpdir(), 'unp-preset-actions-')))
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

async function openGallery(surface: Surface, width = 1440) {
  await worker.evaluate(async (darkMode) => {
    const raw = await chrome.storage.sync.get('unp.reader.v1');
    (raw['unp.reader.v1'] as { data: Record<string, unknown> }).data.darkMode = darkMode;
    await chrome.storage.sync.set(raw);
  }, width === 1440);
  const page = await context.newPage();
  await page.setViewportSize({ width, height: 900 });
  await page.goto(
    surface === 'options'
      ? `chrome-extension://${extensionId}/options.html#/presets`
      : `${base}/viewer/1001`
  );
  if (surface === 'themebox') {
    await expect(page.locator('#unp-navigation-host')).toHaveCSS('opacity', '1');
    await page.locator('#btn_theme').click();
    await page.getByRole('button', { name: '프리셋 설정으로 이동', exact: true }).click();
  }
  await expect(
    page.getByRole('region', { name: '내 프리셋', exact: true }).getByRole('article')
  ).toHaveCount(7);
  return page;
}
const saved = () => worker.evaluate(() => chrome.storage.sync.get(null));
const card = (page: Page, index: number) =>
  page
    .getByRole('region', { name: '내 프리셋', exact: true })
    .getByRole('article', { name: `내 프리셋 ${index + 1}`, exact: true });
async function openDelete(page: Page, index: number) {
  await card(page, index)
    .getByRole('button', { name: `내 프리셋 ${index + 1} 삭제`, exact: true })
    .click();
  const dialog = page.getByRole('dialog', { name: '프리셋 삭제', exact: true });
  await expect(dialog).toContainText(`‘내 프리셋 ${index + 1}’`);
  await expect(dialog).toHaveCSS('opacity', '1');
  return dialog;
}

// A controlled failure in the extension's own realm, including the content script's
// isolated world. The synthetic site's MAIN world never receives extension APIs.
async function extensionRealm(page: Page) {
  const cdp = await context.newCDPSession(page);
  const ids: number[] = [];
  cdp.on('Runtime.executionContextCreated', ({ context }) => ids.push(context.id));
  await cdp.send('Runtime.enable');
  for (const contextId of ids) {
    const probe = await cdp.send('Runtime.evaluate', {
      contextId,
      expression: `typeof chrome !== 'undefined' && chrome.runtime?.id === ${JSON.stringify(extensionId)} && typeof chrome.storage?.sync?.set === 'function'`,
      returnByValue: true,
    });
    if (probe.result.value === true)
      return {
        cdp,
        async run(expression: string) {
          const result = await cdp.send('Runtime.evaluate', {
            contextId,
            expression,
            awaitPromise: true,
            returnByValue: true,
          });
          expect(result.exceptionDetails).toBeUndefined();
          return result.result.value;
        },
      };
  }
  await cdp.detach();
  throw new Error('The extension execution context was not found.');
}

for (const surface of ['options', 'themebox'] as const) {
  for (const width of [1440, 390]) {
    test(`${surface} preset sort popup matches its control and card deletion preserves reading at ${width}px`, async () => {
      const page = await openGallery(surface, width);
      const before = await saved();
      const search = page.getByRole('searchbox', { name: '내 프리셋 검색' });
      const sort = page.getByRole('combobox', { name: '내 프리셋 정렬' });
      await sort.click();
      const menu = page.getByRole('listbox', { name: '내 프리셋 정렬' });
      await expect(menu).toBeVisible();
      const triggerRect = (await sort.boundingBox())!,
        menuRect = (await menu.boundingBox())!;
      expect(Math.abs(triggerRect.width - menuRect.width)).toBeLessThanOrEqual(1);
      expect(menuRect.x).toBeGreaterThanOrEqual(0);
      expect(menuRect.x + menuRect.width).toBeLessThanOrEqual(width);
      await page.screenshot({
        path: test.info().outputPath(`preset-sort-${surface}-${width}.png`),
      });
      if (width === 1440) {
        const searchRect = (await search.boundingBox())!;
        expect(Math.abs(searchRect.y - triggerRect.y)).toBeLessThanOrEqual(2);
        expect(searchRect.x + searchRect.width).toBeLessThan(triggerRect.x);
      }
      await sort.press('Escape');
      await expect(menu).toBeHidden();
      await expect(
        page.getByRole('region', { name: '기본 제공 프리셋' }).getByRole('button', { name: /삭제/ })
      ).toHaveCount(0);
      const actions = card(page, 0).locator('.preset-card-actions');
      const remove = actions.getByRole('button', { name: '내 프리셋 1 삭제', exact: true });
      await remove.scrollIntoViewIfNeeded();
      const rowRect = (await actions.boundingBox())!,
        deleteRect = (await remove.boundingBox())!;
      expect(
        Math.abs(rowRect.x + rowRect.width - deleteRect.x - deleteRect.width)
      ).toBeLessThanOrEqual(1);
      const dialog = await openDelete(page, 0);
      await dialog.getByRole('button', { name: '취소', exact: true }).click();
      await expect(dialog).toBeHidden();
      expect(await saved()).toEqual(before);
      await expect(remove).toBeFocused();
      await openDelete(page, 0);
      await page.screenshot({
        path: test.info().outputPath(`preset-delete-${surface}-${width}.png`),
      });
      await dialog.getByRole('button', { name: '삭제', exact: true }).click();
      await expect(dialog).toBeHidden();
      await expect(card(page, 0)).toHaveCount(0);
      await expect(
        page.getByRole('button', { name: '현재 설정으로 만들기', exact: true })
      ).toBeFocused();
      const after = await saved();
      expect(after['unp.reader.v1']).toEqual(before['unp.reader.v1']);
      expect(after['unp.preset.v1.user-0']).toBeUndefined();
      expect(after['unp.presetIndex.v1']).toMatchObject({
        selectedId: null,
        ids: ['user-1', 'user-2', 'user-3', 'user-4', 'user-5', 'user-6'],
      });
      for (let index = 1; index < 7; index++)
        expect(after[`unp.preset.v1.user-${index}`]).toEqual(before[`unp.preset.v1.user-${index}`]);
      expect(
        await worker.evaluate(
          async () =>
            (await chrome.storage.local.get('unp.bookmark.v1.9999'))['unp.bookmark.v1.9999']
        )
      ).toMatchObject({ blockKey: '14' });
    });
  }

  test(`${surface} deletion keeps failures in the dialog and rejects stale confirmations`, async () => {
    test.setTimeout(90000);
    const page = await openGallery(surface);
    const before = await saved();
    const realm = await extensionRealm(page);
    try {
      await realm.run(`(() => {
        const original = chrome.storage.sync.set.bind(chrome.storage.sync);
        globalThis.__unpDeleteCalls = 0;
        globalThis.__unpRestoreDeleteStorage = () => { chrome.storage.sync.set = original; };
        chrome.storage.sync.set = async items => {
          if ('unp.presetIndex.v1' in items) {
            globalThis.__unpDeleteCalls++;
            await new Promise(resolve => { globalThis.__unpReleaseDelete = resolve; });
            throw new Error('검사: 동기화 저장 실패');
          }
          return original(items);
        };
      })()`);
      const dialog = await openDelete(page, 0);
      await dialog.getByRole('button', { name: '삭제', exact: true }).dblclick();
      await expect(dialog.getByRole('button', { name: '삭제 중…', exact: true })).toBeDisabled();
      await expect(dialog.getByRole('button', { name: '취소', exact: true })).toBeDisabled();
      await dialog.press('Escape');
      await dialog.getByRole('button', { name: '닫기', exact: true }).click();
      await expect(dialog).toBeVisible();
      expect(await realm.run('globalThis.__unpDeleteCalls')).toBe(1);
      await realm.run('globalThis.__unpReleaseDelete()');
      await expect(dialog.getByRole('alert')).toContainText('동기화 저장 실패');
      await expect(dialog.getByRole('button', { name: '삭제', exact: true })).toBeEnabled();
      expect(await saved()).toEqual(before);
      await realm.run('globalThis.__unpRestoreDeleteStorage()');
      await dialog.getByRole('button', { name: '삭제', exact: true }).click();
      await expect(dialog).toBeHidden();
      await expect(card(page, 0)).toHaveCount(0);

      await openDelete(page, 1);
      await worker.evaluate(async () => {
        const key = 'unp.preset.v1.user-1';
        const raw = await chrome.storage.sync.get(key);
        await chrome.storage.sync.set({
          [key]: { ...(raw[key] as object), description: '다른 화면의 수정' },
        });
      });
      await dialog.getByRole('button', { name: '삭제', exact: true }).click();
      await expect(dialog.getByRole('alert')).toContainText('다른 화면에서 프리셋을 수정했습니다');
      expect((await saved())['unp.preset.v1.user-1']).toMatchObject({
        description: '다른 화면의 수정',
      });
      await dialog.getByRole('button', { name: '취소', exact: true }).click();
      await expect(dialog).toBeHidden();
      await openDelete(page, 1);
      await worker.evaluate(async () => {
        const raw = await chrome.storage.sync.get('unp.presetIndex.v1');
        const index = raw['unp.presetIndex.v1'] as { ids: string[] };
        await chrome.storage.sync.set({
          'unp.presetIndex.v1': { ...index, ids: index.ids.filter((id) => id !== 'user-1') },
          'unp.preset.v1.user-1': null,
        });
      });
      await dialog.getByRole('button', { name: '삭제', exact: true }).click();
      await expect(dialog.getByRole('alert')).toContainText('다른 화면에서 프리셋을 삭제했습니다');
      await dialog.getByRole('button', { name: '취소', exact: true }).click();
      await expect(dialog).toBeHidden();
      expect((await saved())['unp.reader.v1']).toEqual(before['unp.reader.v1']);
    } finally {
      await realm.run('globalThis.__unpRestoreDeleteStorage?.()');
      await realm.cdp.detach();
    }
  });
}
