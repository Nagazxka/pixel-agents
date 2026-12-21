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
    if (
      route.request().method() === 'GET' &&
      url.origin === base &&
      (url.pathname === entry || url.pathname.startsWith('/hub-room-3d/assets/'))
    )
      return route.continue();
    errors.push(url.pathname);
    return route.abort();
  });
  await page.addInitScript(() => {
    window.transfers = [];
    new MutationObserver((changes) => {
      for (const change of changes)
        for (const node of change.addedNodes) {
          if (node instanceof HTMLElement && node.matches('.transmission'))
            window.transfers.push(node.dataset.replay);
        }
    }).observe(document, { subtree: true, childList: true });
  });
  // Step the actual QA clock: software rasterization can take longer than the impact.
  const epoch = Date.now();
  await page.clock.install({ time: new Date(epoch) });
  await page.clock.pauseAt(new Date(epoch + 2000));
  await page.goto(base + entry + '?qa');
  const state = () => page.evaluate(() => window.roomProbe());
  for (let i = 0; i < 20 && !(await page.evaluate(() => window.roomProbe?.()?.frame > 1)); i++) {
    await page.clock.fastForward(100);
    await page.waitForTimeout(100);
  }
  assert.ok((await state()).frame > 1);
  async function capture(name) {
    if (process.argv[2]) await page.screenshot({ path: `${process.argv[2]}/${name}.png` });
  }
  await page.getByText('QA · Simulation').waitFor();
  await page.waitForFunction(() => document.querySelectorAll('.tag').length === 7);
  const effect = page.locator('.transmission');
  await page.clock.fastForward(4100);
  await effect.waitFor({ timeout: 8000 });
  assert.match(await effect.innerText(), /QA-07/);
  assert.match(await effect.innerText(), /Nova → Lune/);
  await page.clock.fastForward(50);
  await page.clock.fastForward(1200);
  await capture('transmission');
  await page.clock.fastForward(900);
  await capture('smash');
  await page.clock.fastForward(980);
  await capture('impact');
  await page.clock.resume();
  await effect.waitFor({ state: 'hidden' });
  await page.waitForTimeout(3100);
  const transfers = () => page.evaluate(() => window.transfers);
  assert.deepEqual(await transfers(), ['false']);
  await capture('desktop');
  const dialog = page.getByRole('dialog');
  const replay = page.getByRole('button', { name: 'Rejouer en local' });
  await replay.click();
  await effect.filter({ hasText: /Replay local.*QA-07/ }).waitFor();
  await page.locator('nav button').first().click();
  await dialog.waitFor();
  await effect.waitFor({ state: 'hidden' });
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  await replay.click();
  await effect.waitFor();
  const toggle = page.getByRole('button', { name: /Effets/ });
  await toggle.click();
  await effect.waitFor({ state: 'hidden' });
  assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
  assert.equal(await replay.count(), 0);
  await toggle.click();
  assert.deepEqual(await transfers(), ['false', 'true', 'true']);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.reload();
  await page.getByText(/Mouvement réduit/).waitFor();
  await page.waitForTimeout(5600);
  assert.deepEqual(await transfers(), []);
  assert.ok(await toggle.isDisabled());
  await capture('reduced');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.keyboard.down('w');
  await page.waitForFunction(() => window.roomProbe().z < 3.7);
  await page.keyboard.up('w');
  // Hit the avatar below its DOM label, not the roster or a test-only API.
  const tag = await page.locator('.tag').filter({ hasText: 'Nova' }).boundingBox();
  await page.mouse.click(tag.x + tag.width / 2, tag.y + tag.height + 50);
  await dialog.getByText('En attente du nuancier').waitFor();
  assert.ok((await dialog.innerText()).includes('<img src=x onerror=alert(1)>'));
  assert.equal(await dialog.locator('img').count(), 0);
  await capture('hologramme');
  async function frozen() {
    const p = await state();
    await page.keyboard.down('w');
    await page.mouse.move(10, 300);
    await page.mouse.down();
    await page.mouse.move(190, 400);
    await page.mouse.up();
    await page.waitForFunction((f) => window.roomProbe().frame > f + 2, p.frame);
    await page.keyboard.up('w');
    const q = await state();
    assert.deepEqual([p.x, p.z, p.yaw, p.pitch], [q.x, q.z, q.yaw, q.pitch]);
  }
  await frozen();
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  const board = await page.locator('.tag.board').boundingBox();
  await page.mouse.click(board.x + board.width / 2, board.y + board.height + 12);
  await dialog.getByText('Atelier solaire').first().waitFor();
  await capture('kanban');
  await frozen();
  await dialog.getByRole('button', { name: 'Fermer' }).click();
  await dialog.waitFor({ state: 'hidden' });
  const start = await state();
  assert.deepEqual(await transfers(), []);
  console.log({ base, start });
  const cdp = await page.context().newCDPSession(page);
  console.log('JS heap', await cdp.send('Runtime.getHeapUsage'));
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
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.reload();
  await page.waitForFunction(() => window.roomProbe?.()?.frame > 2);
  await replay.waitFor();
  const portal = page.locator('.portal');
  const crossing = page.locator('.crossing');
  const canvas = await page.locator('canvas').elementHandle();
  await page.keyboard.press('e');
  assert.ok(await portal.isDisabled());
  await page.keyboard.down('a');
  await page.waitForFunction(() => window.roomProbe().x < -2.05);
  await page.keyboard.up('a');
  await page.mouse.move(640, 380);
  await page.mouse.down();
  await page.mouse.move(664, 395);
  await page.mouse.up();
  async function settle() {
    await page.waitForFunction((f) => window.roomProbe().frame > f + 1, (await state()).frame);
    assert.equal(await page.locator('canvas').count(), 1);
    assert.ok(await canvas.evaluate((c) => c === document.querySelector('canvas')));
    assert.equal((await state()).controllers, 1);
  }
  await settle();
  const saved = await state();
  assert.ok(saved.yaw !== 0 && saved.pitch !== 0.32);
  await capture('portal');
  await page.evaluate(() => {
    window.durations = [];
    window.tunnels = [];
    window.locks = [];
    let since;
    // Observe only the lock, not sibling updates that could restart the stopwatch.
    new MutationObserver((changes) => {
      for (const change of changes) {
        const locked = change.oldValue === null;
        window.locks.push(locked);
        if (locked) {
          since = performance.now();
          window.tunnels.push(document.querySelector('.crossing')?.dataset.tunnel);
        } else {
          window.durations.push(performance.now() - since);
        }
      }
    }).observe(document.querySelector('main'), {
      attributeFilter: ['inert'],
      attributeOldValue: true,
    });
  });
  async function heap() {
    await cdp.send('HeapProfiler.collectGarbage');
    return (await cdp.send('Runtime.getHeapUsage')).usedSize;
  }
  const beforeHeap = await heap();
  // Step one outbound trip per mode; keep the other four passages in real time.
  const stepped = [1250, null, null, null, 260, null];
  const wallLimit = 4000;
  const desktop = page.viewportSize();
  async function timingViewport(size) {
    await page.setViewportSize(size);
    await settle();
  }
  for (let i = 0; i < 3; i++) {
    // Keep visual comparisons at full size, bound SwiftShader work for live timers.
    if (i === 1) await timingViewport({ width: 800, height: 500 });
    if (i === 2) {
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.getByText(/Mouvement réduit/).waitFor();
    }
    const duration = stepped[2 * i];
    if (duration) await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 2000)));
    await page.keyboard.press('e');
    if (duration) {
      await crossing.waitFor({ timeout: wallLimit });
      await page.keyboard.press('e');
      await page.keyboard.down('w');
      const half = duration / 2;
      await page.clock.fastForward(half - 1);
      assert.equal(await page.locator('main[inert][data-zone="belvedere"]').count(), 1);
      if (!i) await capture('tunnel');
      await page.clock.fastForward(1);
      await page.locator('main[inert][data-zone="observatoire"]').waitFor({ timeout: wallLimit });
      await page.keyboard.press('e');
      await page.clock.fastForward(half - 1);
      assert.equal(await page.locator('main[inert][data-zone="observatoire"]').count(), 1);
      await page.clock.fastForward(1);
      await crossing.waitFor({ state: 'detached', timeout: wallLimit });
      assert.equal(await page.locator('main[inert]').count(), 0);
      await page.clock.resume();
    }
    await crossing.waitFor({ state: 'hidden', timeout: wallLimit });
    await settle();
    if (duration) await page.keyboard.up('w');
    assert.equal(await page.locator('main').getAttribute('data-zone'), 'observatoire');
    assert.equal(await page.locator('.tag').count(), 1);
    const arrived = await state();
    assert.deepEqual([arrived.x, arrived.z, arrived.yaw, arrived.pitch], [0, 0, 0, 0.38]);
    if (!i) {
      await capture('destination');
      await page.locator('.tag.board').click();
      await dialog.getByText('Atelier solaire').first().waitFor();
      await page.keyboard.press('e');
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
      assert.equal(await crossing.count(), 0);
      await page.keyboard.down('d');
      await page.waitForFunction(() => window.roomProbe().x > 0.4);
      await page.keyboard.up('d');
      await timingViewport({ width: 800, height: 500 });
    }
    await portal.click();
    await crossing.waitFor({ state: 'hidden', timeout: wallLimit });
    await settle();
    assert.equal(await page.locator('main').getAttribute('data-zone'), 'belvedere');
    const restored = await state();
    console.log('return', i, restored);
    for (const k of ['x', 'z', 'yaw', 'pitch', 'distance', 'facing'])
      assert.ok(Math.abs(saved[k] - restored[k]) < 1e-6, k);
    assert.deepEqual(await transfers(), ['false']);
    if (!i) {
      await timingViewport(desktop);
      await capture('return');
    }
  }
  await timingViewport(desktop);
  const durations = await page.evaluate(() => window.durations);
  console.log('portal', { saved, durations, beforeHeap, afterHeap: await heap() });
  assert.equal(durations.length, 6);
  assert.deepEqual(await page.evaluate(() => window.tunnels), [
    'true',
    'true',
    'true',
    'true',
    'false',
    'false',
  ]);
  assert.deepEqual(
    await page.evaluate(() => window.locks),
    stepped.flatMap(() => [true, false]),
  );
  durations.forEach((ms, i) => {
    if (stepped[i]) assert.equal(ms, stepped[i]);
    // Live DOM commits include SwiftShader stalls. Keep the existing wall watchdog.
    else assert.ok(ms >= (i < 4 ? 1200 : 240) && ms < wallLimit, `trip ${i}: ${ms} ms`);
  });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.getByText('Effets · Oui').waitFor();
  await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 2000)));
  await page.keyboard.press('e');
  await crossing.waitFor();
  await page.evaluate(() =>
    document
      .querySelector('canvas')
      .getContext('webgl2')
      .getExtension('WEBGL_lose_context')
      .loseContext(),
  );
  await page.getByRole('alert').waitFor();
  await page.clock.resume();
  assert.equal(await crossing.count(), 0);
  assert.equal(await page.locator('canvas').count(), 0);
  const hd = await browser.newPage({ viewport: { width: 800, height: 500 }, deviceScaleFactor: 2 });
  hd.on('websocket', (ws) => errors.push(ws.url()));
  await hd.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin === base && route.request().method() === 'GET') {
      if (url.pathname === '/hub-room-3d/feed') return route.fulfill({ status: 403 });
      if (url.pathname === entry || url.pathname.startsWith('/hub-room-3d/assets/'))
        return route.continue();
    }
    errors.push(url.pathname);
    return route.abort();
  });
  await hd.goto(base + entry);
  await hd.getByText('Accès refusé').waitFor();
  await hd.waitForFunction(() => document.querySelector('canvas')?.width === 1200);
  assert.equal(await hd.evaluate(() => typeof window.roomProbe), 'undefined');
  await hd.setViewportSize({ width: 390, height: 844 });
  await hd.goto(base + entry + '?qa');
  await hd.waitForFunction(() => window.roomProbe?.()?.frame > 2);
  await hd.getByText(/clavier physique/i).waitFor();
  assert.ok(await hd.evaluate(() => document.body.scrollWidth <= innerWidth));
  assert.ok(
    await hd.evaluate(
      () =>
        document.querySelector('nav').getBoundingClientRect().top >=
        document.querySelector('header').getBoundingClientRect().bottom + 4,
    ),
  );
  if (process.argv[2]) await hd.screenshot({ path: `${process.argv[2]}/mobile.png`, scale: 'css' });
  await hd.locator('summary').click();
  await hd.getByRole('button', { name: /Vega.*Sans siège/ }).click();
  await hd
    .getByRole('dialog')
    .getByText(/Aucune carte/)
    .waitFor();
  await hd.keyboard.press('Escape');
  await hd.locator('nav button').first().click();
  assert.ok(await hd.locator('.detail').evaluate((el) => el.scrollWidth <= el.clientWidth));
  if (process.argv[2])
    await hd.screenshot({ path: `${process.argv[2]}/mobile-kanban.png`, scale: 'css' });
  await hd.close();
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.getContext = () => null;
  });
  await page.reload();
  await page.getByRole('alert').filter({ hasText: 'WebGL' }).waitFor();
  await capture('fallback');
  assert.deepEqual(errors, []);
  const legacy = await browser.newPage();
  legacy.on('websocket', (ws) => errors.push(ws.url()));
  await legacy.route('**/*', (r) => {
    const url = new URL(r.request().url());
    if (
      url.origin === base &&
      r.request().method() === 'GET' &&
      url.pathname.startsWith('/hub-room/')
    ) {
      if (url.pathname === '/hub-room/feed') return r.fulfill({ status: 403 });
      return r.continue();
    }
    errors.push(url.pathname);
    return r.abort();
  });
  assert.equal((await legacy.goto(base + '/hub-room/hermes-room.html')).status(), 200);
  await legacy.locator('#root > *').first().waitFor();
  assert.deepEqual(errors, []);
  console.log(
    'PASS: QA avatar + board hit, hostile text, input lock, Escape, close, movement, edge, blur, orbit, resize, DPR, overflow profile, mobile Kanban, WebGL loss/absence, network, local 2D (feed denied)',
  );
} finally {
  await browser?.close();
  await server.close();
}
