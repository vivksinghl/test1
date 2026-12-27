// The app in a real browser, against the real emulator and compiler.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

const post = (page, path, data = {}) => page.request.post(`/api${path}`, { data });
const pose = (page) => page.evaluate(() => { const f = window.labScene.frame; return { q: f.quaternion, p: f.position, shaft: f.servo.shaft, t: f.t }; });
const shaft = (page) => page.evaluate(() => window.labScene.frame?.servo?.shaft);
const tab = (page, name) => page.getByRole('tab', { name, exact: true }).click();

let errors;
test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|WebSocket/.test(m.text())) errors.push(m.text()); });
  await page.goto('/');
  await expect(page.getByRole('status').first()).toContainText(/Running|Paused|Build failed/, { timeout: 30_000 });
});
test.afterEach(() => expect(errors).toEqual([]));

test('first start shows the project, bench, inspector and live output with no action', async ({ page }) => {
  await expect(page.getByRole('status').first()).toHaveText('Running');
  await expect(page.locator('.monaco .mtk8').first()).toContainText('//');      // syntax colour
  await expect(page.getByRole('button', { name: 'imu.cpp' })).toBeVisible();
  await expect(page.locator('.canvas canvas')).toBeVisible();
  await expect(page.getByLabel('Pitch', { exact: true })).toHaveValue('0');
  await expect(page.getByLabel('Serial output')).toContainText('[DATA]');
  await expect(page.getByRole('region', { name: 'Quick start' })).toContainText('1 of 5');
});

test('T08 moving the camera changes no pose, sensor or servo value', async ({ page }) => {
  await post(page, '/control', { action: 'defaults' });
  await page.waitForTimeout(1500);
  const before = await pose(page);
  const camera = () => page.evaluate(() => window.labScene.camera.position.toArray());
  const c0 = await camera();
  const box = await page.locator('.canvas canvas').boundingBox();
  await page.mouse.move(box.x + 60, box.y + 60);
  await page.mouse.down(); await page.mouse.move(box.x + 260, box.y + 160, { steps: 8 }); await page.mouse.up();
  await page.mouse.wheel(0, 400);
  await page.waitForTimeout(500);
  const c1 = await camera();
  expect(Math.hypot(...c1.map((v, i) => v - c0[i]))).toBeGreaterThan(0.5);
  const after = await pose(page);
  expect(after.q).toEqual(before.q); expect(after.p).toEqual(before.p); expect(after.shaft).toBe(before.shaft);
  expect(after.t).toBeGreaterThan(before.t);
  await page.getByRole('button', { name: 'Reset camera' }).click();
});

test('typing a pitch tilts the bench, moves the servo, and the drawing agrees', async ({ page }) => {
  await page.getByLabel('Pitch', { exact: true }).fill('30');
  await page.getByLabel('Pitch', { exact: true }).press('Enter');
  await expect.poll(() => shaft(page)).toBeCloseTo(60, 0);
  await expect(page.getByRole('row', { name: /^Firmware/ })).toContainText('30.0°');
  // Nose up: the forward edge (three.js -Z) is higher, and the servo pointer is level again.
  const v = await page.evaluate(() => {
    const s = window.labScene; const V = s.camera.position.constructor;
    const horn = s.parts.servo.group.userData.horn;
    const a = horn.localToWorld(new V(0, 0, 0)); const b = horn.localToWorld(new V(0, 0, -1));
    return { nose: s.platform.localToWorld(new V(0, 0, -1)).y - s.platform.position.y, pointer: b.y - a.y };
  });
  expect(v.nose).toBeCloseTo(0.5, 1); expect(Math.abs(v.pointer)).toBeLessThan(0.03);
  await page.getByRole('button', { name: 'Level bench' }).click();
  await expect(page.getByLabel('Pitch', { exact: true })).toHaveValue('0');
});

test('out-of-range and non-numeric input is refused with a reason', async ({ page }) => {
  for (const [text, message] of [['500', 'between -90 and 90'], ['abc', 'must be a number']]) {
    await page.getByLabel('Pitch', { exact: true }).fill(text);
    await page.getByLabel('Pitch', { exact: true }).press('Enter');
    await expect(page.locator('.notice')).toContainText(message);
  }
  await expect(page.getByLabel('Pitch', { exact: true })).toHaveValue('0');
});

test('dragging the gizmo tilts and moves the bench', async ({ page }) => {
  await post(page, '/control', { action: 'reset-scene' });
  await page.getByRole('button', { name: 'Move', exact: true }).click();
  await page.waitForTimeout(1500);
  // The gizmo is drawn 0.85 * distance * tan(fov / 2) * 1.9 / 7 units large per unit of its own geometry.
  const drag = async (axis, reach, dx, dy) => {
    const p = await page.evaluate(([a, n]) => {
      const s = window.labScene; const v = s.handle.position.clone();
      v.addScaledVector(v.clone().set(...a), n * 0.85 * s.camera.position.distanceTo(v) * Math.min(1.9 * Math.tan(Math.PI * s.camera.fov / 360), 7) / 4);
      const r = s.renderer.domElement.getBoundingClientRect(); v.project(s.camera);
      return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height };
    }, [axis, reach]);
    await page.mouse.move(p.x - 3, p.y); await page.mouse.move(p.x, p.y);
    await page.mouse.down(); await page.mouse.move(p.x + dx, p.y + dy, { steps: 10 }); await page.mouse.up();
  };
  const z = (await pose(page)).p[2];
  await drag([0, 1, 0], 0.4, 0, -70);
  await expect.poll(async () => (await pose(page)).p[2]).toBeGreaterThan(z + 0.2);
  await post(page, '/control', { action: 'reset-scene' });
  await page.waitForTimeout(1500);
  await page.getByRole('button', { name: 'Rotate', exact: true }).click();
  await drag([0, 0, 1], 0.5, 0, 60);                                  // the ring around X passes in front of the bench
  await expect.poll(() => page.evaluate(() => Math.abs(window.labScene.frame.pitch))).toBeGreaterThan(5);
  await page.getByRole('button', { name: 'Orbit', exact: true }).click();
  await post(page, '/control', { action: 'reset-scene' });
});

test('clicking a part on the bench opens its properties', async ({ page }) => {
  await page.waitForTimeout(800);
  for (const [id, text] of [['bmp280', 'Applied pressure'], ['gps', 'Satellites'], ['stm32', 'System clock']]) {
    const p = await page.evaluate((x) => window.labScene.screenPosition(x), id);
    await page.mouse.click(p.x, p.y);
    await expect(page.getByLabel('Part', { exact: true })).toHaveValue(id);
    await expect(page.locator('.inspector-body')).toContainText(text);
  }
});

test('a fault set in the inspector shows in firmware and clears again', async ({ page }) => {
  await tab(page, 'Faults');
  await page.getByLabel('Connection').first().selectOption({ label: 'Disconnected' });
  await expect(page.locator('.fault-summary')).toContainText('MPU6050 connection');
  await expect(page.getByLabel('Serial output')).toContainText('[FAULT] MPU6050 stopped responding');
  await expect(page.getByRole('row', { name: /^Firmware/ })).toContainText('No data');
  await page.getByRole('button', { name: 'Clear faults' }).click();
  await expect(page.getByRole('row', { name: /^Firmware/ })).not.toContainText('No data');
});

test('T09 edit C++, build and run, and the servo behaves differently', async ({ page }) => {
  await page.getByRole('tab', { name: /app_config.h/ }).click();
  await expect(page.locator('.monaco')).toContainText('SERVO_GAIN');
  await page.evaluate(() => {
    const e = window.labEditor; const m = e.getModel(); const f = m.findMatches('SERVO_GAIN            1.0f', false, false, true, null, false)[0].range;
    e.setPosition({ lineNumber: f.startLineNumber, column: f.endColumn }); e.focus();
  });
  for (let i = 0; i < 4; i++) await page.keyboard.press('Backspace');
  await page.keyboard.type('2.0f');
  await expect(page.getByRole('status').first()).toContainText('code changed');
  await page.getByRole('button', { name: 'Build & Run' }).click();
  await expect(page.locator('.build-id')).toContainText('Your build', { timeout: 30_000 });
  await expect(page.getByRole('status').first()).toHaveText('Running');
  await page.getByLabel('Pitch', { exact: true }).fill('20'); await page.getByLabel('Pitch', { exact: true }).press('Enter');
  await expect.poll(() => shaft(page)).toBeCloseTo(50, 0);
});

test('T10 a syntax error stops the run and its message opens the line', async ({ page }) => {
  await page.getByRole('button', { name: 'main.cpp', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.labEditor.getModel()?.uri.path)).toBe('/src/main.cpp');
  const line = await page.evaluate(async () => {
    const e = window.labEditor; const m = e.getModel(); const f = m.findMatches('servo.begin();', false, false, true, null, false)[0].range;
    e.executeEdits('test', [{ range: f, text: 'servo.begin(oops);' }]); return f.startLineNumber;
  });
  await page.getByRole('button', { name: 'Build & Run' }).click();
  await expect(page.getByRole('status').first()).toHaveText('Build failed, nothing running', { timeout: 30_000 });
  await page.getByRole('tab', { name: /app_config.h/ }).click();
  await page.locator('.problems button').first().click();
  await expect.poll(() => page.evaluate(() => [window.labEditor.getModel()?.uri.path, window.labEditor.getPosition().lineNumber])).toEqual(['/src/main.cpp', line]);
  await expect(page.getByRole('button', { name: 'Run', exact: true })).toBeDisabled();
  await page.screenshot({ path: 'test-results/build-error.png' });
});

test('clangd reports the mistake while typing and completes names', async ({ page }) => {
  await page.getByRole('button', { name: 'servo.cpp' }).click();
  await expect.poll(() => page.evaluate(() => window.labEditor.getModel()?.uri.path)).toBe('/src/servo.cpp');
  await page.evaluate(() => { const e = window.labEditor; const m = e.getModel(); const n = m.getLineCount(); e.executeEdits('t', [{ range: { startLineNumber: n, startColumn: 1, endLineNumber: n, endColumn: 1 }, text: '\nvoid check() { undeclared_name = 1; }\nvoid other() { HAL_GPIO_Wri' }]); e.setPosition({ lineNumber: m.getLineCount(), column: m.getLineMaxColumn(m.getLineCount()) }); e.focus(); });
  await expect(page.locator('.squiggly-error').first()).toBeVisible({ timeout: 25_000 });
  await expect(async () => {
    await page.keyboard.press('Escape'); await page.keyboard.press('Control+Space');
    await expect(page.locator('.suggest-widget')).toContainText('HAL_GPIO_WritePin', { timeout: 2500 });
  }).toPass({ timeout: 20_000 });
});

test('restore starter code asks first, then puts the original files back', async ({ page }) => {
  page.on('dialog', (d) => d.accept());
  await page.getByText('Reset', { exact: true }).click();
  await page.getByRole('button', { name: /^Starter code/ }).click();
  await expect(page.locator('.notice')).toContainText('backup');
  await expect(page.locator('.monaco')).toContainText('1.0f');
  await page.getByRole('button', { name: 'Build & Run' }).click();
  await expect(page.getByRole('status').first()).toHaveText('Running', { timeout: 30_000 });
});

test('files can be created, renamed and deleted', async ({ page }) => {
  const answers = ['src/extra.cpp', 'src/renamed.cpp', undefined];
  page.on('dialog', (d) => d.accept(answers.shift()));
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await expect(page.getByRole('button', { name: 'extra.cpp', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Rename' }).click();
  await expect(page.getByRole('button', { name: 'renamed.cpp', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByRole('button', { name: 'renamed.cpp', exact: true })).toHaveCount(0);
});

test('pause, run and stop', async ({ page }) => {
  await page.getByRole('button', { name: 'Pause' }).click();
  await expect(page.getByRole('status').first()).toContainText('Paused');
  const t = (await pose(page)).t; await page.waitForTimeout(500);
  expect((await pose(page)).t).toBe(t);
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(page.locator('.clock')).toHaveText('0.0 s');
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(page.getByLabel('Serial output')).toContainText('[DATA]');
});

test('telemetry charts, SD files, exports and scenarios', async ({ page }) => {
  await page.getByRole('button', { name: /^Tilt and return/ }).click();
  await tab(page, 'Telemetry');
  await expect(page.locator('.chart')).toHaveCount(3);
  await expect.poll(() => shaft(page), { timeout: 10_000 }).toBeCloseTo(65, 0);
  await page.screenshot({ path: 'test-results/telemetry.png' });
  await tab(page, 'SD files');
  await page.getByRole('button', { name: 'SELFTEST.CSV', exact: true }).click();
  await expect(page.getByLabel('File contents')).toContainText('2,-7.25');
  const wait = page.waitForEvent('download');
  await page.getByText('Export', { exact: true }).click();
  await page.getByRole('button', { name: /^ELF/ }).click();
  expect((await wait).suggestedFilename()).toMatch(/\.elf$/);
});

test('losing the server is obvious, and the page recovers when it returns', async ({ page }) => {
  await page.evaluate(() => {
    window.RealSocket = window.WebSocket;
    window.WebSocket = class { constructor() { setTimeout(() => this.onclose?.(), 10); } close() {} };
    window.labSocket.close();
  });
  await expect(page.locator('.banner')).toContainText('stopped responding');
  await expect(page.getByRole('status').first()).toHaveText('Disconnected');
  await expect(page.getByRole('button', { name: 'Build & Run' })).toBeDisabled();
  await page.evaluate(() => { window.WebSocket = window.RealSocket; });
  await expect(page.locator('.banner')).toHaveCount(0, { timeout: 15_000 });
  await expect(page.getByRole('button', { name: 'Build & Run' })).toBeEnabled();
});

test('T16 deploy finds the board, copies the tested build and shows what the board answers', async ({ page }) => {
  await post(page, '/build');
  await expect(page.getByRole('status').first()).toHaveText('Running', { timeout: 30_000 });
  await page.waitForTimeout(3000);
  await page.getByRole('button', { name: 'Deploy', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Deploy to the board' });
  await expect(dialog).toContainText('No board found');
  await expect(dialog.getByRole('button', { name: 'Deploy', exact: true })).toBeDisabled();
  const drives = process.env.FCS_TEST_DRIVES;
  const fake = spawn('python3', [fileURLToPath(new URL('../fake-board.py', import.meta.url)), drives, `${drives}-serial`, 'good']);
  try {
    await expect(dialog).toContainText('NODE_L476RG is connected');
    await page.screenshot({ path: 'test-results/deploy.png' });
    await dialog.getByRole('button', { name: 'Deploy', exact: true }).click();
    await expect(dialog).toContainText('Your code is running on NODE_L476RG', { timeout: 20_000 });
    await expect(dialog).toContainText('[FAULT] BMP280');
    await page.screenshot({ path: 'test-results/deployed.png' });
  } finally { fake.kill(); }
});

for (const [w, h] of [[1280, 720], [1440, 900], [1920, 1080], [820, 1100], [390, 844]]) {
  test(`layout holds at ${w} × ${h}`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await page.waitForTimeout(700);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight)).toBe(true);
    for (const name of ['Build & Run', 'Pause']) await expect(page.getByRole('button', { name })).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: `test-results/layout-${w}.png` });
  });
}
