// Build both rooms, then run: node e2e/room3d.mjs [capture-directory]
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { chromium } from 'playwright';
import { preview } from 'vite';

const entry = '/hub-room-3d/hermes-room-3d.html';
assert.ok(existsSync(`dist${entry}`), 'missing isolated room build');
const server = await preview({
  configFile: false,
  build: { outDir: 'dist' },
  preview: { host: '127.0.0.1', port: 0, open: false },
});
const base = `http://127.0.0.1:${server.httpServer.address().port}`;
let browser;
try {
  browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('websocket', (ws) => errors.push(ws.url()));
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin === base && url.pathname.startsWith('/hub-room-3d/')) return route.continue();
    errors.push(url.pathname);
    return route.abort();
  });
  await page.goto(base + entry + '?qa');
  const state = () => page.evaluate(() => window.roomProbe());
  await page.waitForFunction(() => window.roomProbe?.()?.frame > 1);
  async function capture(name) {
    if (process.argv[2]) await page.screenshot({ path: `${process.argv[2]}/${name}.png` });
  }
  await capture('desktop');
  const start = await state();
  console.log({ base, start });
  console.log(
    '1440x900 headless sample',
    await page.evaluate(async () => {
      const begin = performance.now();
      const frames = 12;
      for (let i = 0; i < frames; i++)
        await new Promise((resolve) => requestAnimationFrame(resolve));
      return {
        msPerFrame: (performance.now() - begin) / frames,
        jsHeapBytes: performance.memory?.usedJSHeapSize,
      };
    }),
  );
  for (const [width, height] of [
    [2560, 1440],
    [1366, 768],
    [800, 500],
  ]) {
    await page.setViewportSize({ width, height });
    await page.waitForFunction(
      ([w, h]) => {
        const c = document.querySelector('canvas');
        return c.width === w && c.height === h;
      },
      [width, height],
    );
    await capture(String(width));
  }
  for (const [key, axis, sign] of [
    ['w', 'z', -1],
    ['a', 'x', -1],
    ['s', 'z', 1],
    ['d', 'x', 1],
  ]) {
    const before = (await state())[axis];
    await page.keyboard.down(key);
    await page.waitForFunction(
      ([a, b, s]) => (window.roomProbe()[a] - b) * s > 0.45,
      [axis, before, sign],
    );
    await page.keyboard.up(key);
    console.log(key, before, (await state())[axis]);
  }
  await page.keyboard.down('w');
  await page.waitForFunction(() => window.roomProbe().z <= -6.59);
  assert.equal((await state()).z, -6.6);
  await page.keyboard.up('w');
  await page.keyboard.down('s');
  await page.waitForFunction(() => window.roomProbe().z > -6);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  const stopped = await state();
  await page.waitForFunction((f) => window.roomProbe().frame > f + 4, stopped.frame);
  assert.equal((await state()).z, stopped.z);
  await page.keyboard.up('s');
  await page.mouse.move(50, 450);
  await page.mouse.down();
  await page.mouse.move(650, 10);
  await page.mouse.up();
  await page.waitForFunction(
    (f) => Math.abs(window.roomProbe().yaw) > 0.1 && window.roomProbe().frame > f + 1,
    (await state()).frame,
  );
  const turned = await state();
  assert.ok(turned.pitch <= 0.9 && turned.pitch >= 0.25 && Math.abs(turned.distance - 6) < 0.001);
  console.log({ stopped, turned });
  await capture('orbit');
  await page.evaluate(() =>
    document
      .querySelector('canvas')
      .getContext('webgl2')
      .getExtension('WEBGL_lose_context')
      .loseContext(),
  );
  await page.getByRole('alert').waitFor();
  const hd = await browser.newPage({ viewport: { width: 800, height: 500 }, deviceScaleFactor: 2 });
  await hd.goto(base + entry);
  await hd.waitForFunction(() => document.querySelector('canvas')?.width === 1200);
  assert.equal(await hd.evaluate(() => typeof window.roomProbe), 'undefined');
  await hd.setViewportSize({ width: 390, height: 844 });
  await hd.getByText(/clavier physique/i).waitFor();
  if (process.argv[2]) await hd.screenshot({ path: `${process.argv[2]}/mobile.png` });
  await hd.close();
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.getContext = () => null;
  });
  await page.reload();
  await page.getByRole('alert').filter({ hasText: 'WebGL' }).waitFor();
  await capture('fallback');
  assert.deepEqual(errors, []);
  const legacy = await browser.newPage();
  await legacy.route('**/feed', (r) => r.fulfill({ status: 403 }));
  assert.equal((await legacy.goto(base + '/hub-room/hermes-room.html')).status(), 200);
  await legacy.locator('#root > *').first().waitFor();
  console.log(
    'PASS: movement, edge, blur, orbit, resize, DPR, mobile, WebGL loss/absence, network, local 2D (feed denied)',
  );
} finally {
  await browser?.close();
  await server.close();
}
