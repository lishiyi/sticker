import { expect, test } from '@playwright/test';

test('mobile-webkit smoke: renders canvas and tray with zero pageerror', async ({
  page,
}) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });

  await page.goto('/?level=__mock__&e2e=1');

  const canvas = page.locator('canvas').first();
  await expect(canvas).toBeVisible();
  const canvasBox = await canvas.boundingBox();
  expect(canvasBox).not.toBeNull();
  expect(canvasBox!.width).toBeGreaterThan(200);
  expect(canvasBox!.height).toBeGreaterThan(200);

  await expect(page.getByTestId('progress-badge')).toHaveText('0 / 4');
  await expect(page.getByTestId('tray-container')).toBeVisible();
  await expect(page.getByTestId('tray-item-rug')).toBeVisible();
  await expect(page.getByTestId('btn-hint')).toBeVisible();
  await expect(page.getByTestId('btn-mute')).toBeVisible();

  expect(pageErrors).toEqual([]);
});
