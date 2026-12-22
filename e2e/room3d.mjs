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
  for (const [width, height] of [
    [390, 844],
    [1366, 768],
    [2560, 1440],
    [1440, 900],
  ]) {
    await page.setViewportSize({ width, height });
    await page.waitForFunction((f) => window.roomProbe().frame > f + 1, (await state()).frame);
    const gates = page.locator(
      '.portal, .salomon-route, .pingouin-route, .toufiq-route, .ruel-route, .sourcing-route',
    );
    assert.equal(await gates.count(), 6);
    assert.ok(
      await gates.evaluateAll((buttons) => {
        const bounds = buttons.map((button) => button.getBoundingClientRect());
        return (
          buttons.every((button) => button.disabled) &&
          bounds.every(
            (r) =>
              r.width > 0 &&
              r.height > 0 &&
              r.left >= 0 &&
              r.right <= innerWidth &&
              r.top >= 0 &&
              r.bottom <= innerHeight,
          ) &&
          bounds.every((a) =>
            bounds.every(
              (b) =>
                a === b ||
                a.right <= b.left ||
                b.right <= a.left ||
                a.bottom <= b.top ||
                b.bottom <= a.top,
            ),
          )
        );
      }),
    );
    await capture(`gates-${width}`);
  }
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
    [390, 844],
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
  const destination = page.locator('.salomon-route');
  const crossing = page.locator('.crossing');
  const canvas = await page.locator('canvas').elementHandle();
  await page.keyboard.press('e');
  assert.ok(await portal.isDisabled());
  assert.ok(await destination.isDisabled());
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
  assert.ok(await portal.isEnabled());
  assert.ok(await destination.isDisabled());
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
    assert.equal(await destination.count(), 0);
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
  // Confirm the media change at the timing viewport before resizing and forcing GC.
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.waitForFunction(() => matchMedia('(prefers-reduced-motion: no-preference)').matches);
  await page.getByText('Effets · Oui').waitFor();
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
  assert.ok(await toggle.isEnabled());
  assert.equal(await destination.count(), 1);
  await timingViewport({ width: 390, height: 844 });
  assert.ok(await portal.isEnabled());
  assert.ok(await destination.isDisabled());
  await capture('observatoire-390');
  const mobileZoom = (await state()).zoom;
  await portal.click();
  await page.locator('main[data-zone="observatoire"]:not([inert])').waitFor();
  await settle();
  assert.equal(await destination.count(), 0);
  await portal.click();
  await page.locator('main[data-zone="belvedere"]:not([inert])').waitFor();
  await settle();
  const restoredWest = await state();
  assert.equal(restoredWest.zoom, mobileZoom);
  const poseKeys = ['x', 'z', 'yaw', 'pitch', 'distance', 'facing'];
  for (const k of poseKeys) assert.equal(restoredWest[k], saved[k], k);
  assert.deepEqual(await transfers(), ['false']);
  await page.keyboard.down('d');
  await page.waitForFunction(() => window.roomProbe().x > -0.5);
  await page.keyboard.up('d');
  await settle();
  assert.ok(await portal.isDisabled());
  assert.ok(await destination.isDisabled());
  await page.keyboard.down('d');
  await page.waitForFunction(() => window.roomProbe().x > 2.05);
  await page.keyboard.up('d');
  await settle();
  const east = await state();
  assert.ok(saved.x < -2 && east.x > 2);
  console.log('distinct gates', { west: saved, east });
  for (const [width, height] of [
    [1440, 900],
    [1366, 768],
    [2560, 1440],
    [390, 844],
  ]) {
    await timingViewport({ width, height });
    assert.ok(await portal.isDisabled());
    assert.ok(await destination.isEnabled());
    assert.ok(await page.locator('.pingouin-route').isDisabled());
    await capture(`portal-${width}`);
    const zoom = (await state()).zoom;
    await destination.click();
    await page.locator('main[data-zone="salomon"]:not([inert])').waitFor();
    await settle();
    await page.getByText(/Salomon non confirmé/).waitFor();
    assert.equal(await destination.count(), 0);
    assert.match(await portal.innerText(), /Retour au Belvédère/);
    await capture(`zone-${width}`);
    await page.locator('.arbitrations').click();
    await dialog.getByText('Salomon non confirmé').waitFor();
    await page.keyboard.press('e');
    await frozen();
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await portal.click();
    await page.locator('main[data-zone="belvedere"]:not([inert])').waitFor();
    await settle();
    const restored = await state();
    for (const k of poseKeys) assert.equal(restored[k], east[k], k);
    assert.equal(restored.zoom, zoom);
    assert.ok(await portal.isDisabled());
    assert.ok(await destination.isEnabled());
    assert.deepEqual(await transfers(), ['false']);
    await capture(`return-${width}`);
  }
  assert.deepEqual(
    await page.evaluate(() => window.locks),
    Array.from({ length: 16 }, () => [true, false]).flat(),
  );
  await timingViewport(desktop);
  const workshopGate = page.locator('.pingouin-route');
  await page.keyboard.down('a');
  await page.waitForFunction(() => window.roomProbe().x < 0.1);
  await page.keyboard.up('a');
  await page.keyboard.down('w');
  await page.waitForFunction(() => window.roomProbe().z < 1.65);
  await page.keyboard.up('w');
  await settle();
  const center = await state();
  for (const [width, height] of [
    [1440, 900],
    [1366, 768],
    [2560, 1440],
    [390, 844],
  ]) {
    await timingViewport({ width, height });
    const zoom = (await state()).zoom;
    assert.ok(await workshopGate.isEnabled());
    assert.ok(await destination.isDisabled());
    assert.ok(await portal.isDisabled());
    await capture(`pingouin-portal-${width}`);
    await workshopGate.evaluate((button) => {
      button.click();
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyE' }));
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }));
    });
    await page.locator('main[data-zone="pingouin"]:not([inert])').waitFor();
    await settle();
    assert.equal((await state()).z, -1);
    assert.equal(await replay.count(), 0);
    await page.locator('.workshop').filter({ hasText: 'Flux partiel' }).click();
    await dialog.getByText(/activité non confirmée/).waitFor();
    await page.keyboard.press('e');
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await portal.click();
    await page.locator('main[data-zone="belvedere"]:not([inert])').waitFor();
    await settle();
    const back = await state();
    for (const key of poseKeys) assert.equal(back[key], center[key], key);
    assert.equal(back.zoom, zoom);
    assert.deepEqual(await transfers(), ['false']);
    await capture(`pingouin-return-${width}`);
  }
  assert.deepEqual(
    await page.evaluate(() => window.locks.slice(32)),
    Array.from({ length: 8 }, () => [true, false]).flat(),
  );
  console.log('PASS Pingouin: 4 exact returns, exclusive gates, one controller, no replay');
  const studioSizes = [
    [1440, 900],
    [1366, 768],
    [2560, 1440],
    [390, 844],
  ];
  const studioGate = page.locator('.toufiq-route');
  assert.ok(await studioGate.isDisabled());
  await page.keyboard.down('w');
  await page.waitForFunction(() => window.roomProbe().z < -2.35);
  await page.keyboard.up('w');
  await settle();
  const north = await state();
  for (const [width, height] of studioSizes) {
    await timingViewport({ width, height });
    const zoom = (await state()).zoom;
    assert.ok(await studioGate.isEnabled());
    for (const gate of [portal, destination, workshopGate]) assert.ok(await gate.isDisabled());
    await capture(`toufiq-portal-${width}`);
    await studioGate.evaluate((button) => {
      button.click();
      for (const code of ['KeyE', 'KeyW'])
        window.dispatchEvent(new KeyboardEvent('keydown', { code }));
    });
    await page.locator('main[data-zone="toufiq"]:not([inert])').waitFor();
    await settle();
    assert.equal((await state()).z, -1);
    assert.equal(await replay.count(), 0);
    await page.locator('.workshop').filter({ hasText: 'Flux partiel' }).click();
    await dialog.getByText(/activité non confirmée/).waitFor();
    await page.keyboard.press('e');
    await frozen();
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await portal.click();
    await page.locator('main[data-zone="belvedere"]:not([inert])').waitFor();
    await settle();
    const back = await state();
    for (const key of poseKeys) assert.equal(back[key], north[key], key);
    assert.equal(back.zoom, zoom);
    assert.deepEqual(await transfers(), ['false']);
    await capture(`toufiq-return-${width}`);
  }
  assert.deepEqual(
    await page.evaluate(() => window.locks.slice(48)),
    Array.from({ length: 8 }, () => [true, false]).flat(),
  );
  console.log('PASS Toufiq: 4 exact returns, exclusive gates, one controller, no replay', north);
  const towerGate = page.locator('.ruel-route');
  assert.ok(await towerGate.isDisabled());
  // The saved camera is angled east. Recenter before passing the two north seats.
  if (north.x > 0.1) {
    await page.keyboard.down('a');
    await page.waitForFunction(() => window.roomProbe().x < 0.1);
    await page.keyboard.up('a');
  }
  await page.keyboard.down('w');
  await page.waitForFunction(() => window.roomProbe().z < -5.35);
  await page.keyboard.up('w');
  await settle();
  const towerPose = await state();
  for (const [width, height] of studioSizes) {
    await timingViewport({ width, height });
    const zoom = (await state()).zoom;
    assert.ok(await towerGate.isEnabled());
    for (const gate of [portal, destination, workshopGate, studioGate])
      assert.ok(await gate.isDisabled());
    await capture(`ruel-portal-${width}`);
    await towerGate.evaluate((button) => {
      button.click();
      for (const code of ['KeyE', 'KeyW'])
        window.dispatchEvent(new KeyboardEvent('keydown', { code }));
    });
    await page.locator('main[data-zone="ruel"]:not([inert])').waitFor();
    await settle();
    assert.equal((await state()).z, -1);
    assert.equal(await replay.count(), 0);
    await page.locator('.workshop').filter({ hasText: 'Flux partiel' }).click();
    await dialog.getByText(/activité non confirmée/).waitFor();
    await page.keyboard.press('e');
    await frozen();
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await portal.click();
    await page.locator('main[data-zone="belvedere"]:not([inert])').waitFor();
    await settle();
    const back = await state();
    for (const key of poseKeys) assert.equal(back[key], towerPose[key], key);
    assert.equal(back.zoom, zoom);
    assert.deepEqual(await transfers(), ['false']);
    await capture(`ruel-return-${width}`);
  }
  assert.deepEqual(
    await page.evaluate(() => window.locks.slice(64)),
    Array.from({ length: 8 }, () => [true, false]).flat(),
  );
  console.log('PASS Ruel: 4 exact returns, exclusive gates, one controller, no replay', towerPose);
  const lineGate = page.locator('.sourcing-route');
  assert.ok(await lineGate.isDisabled());
  await page.keyboard.down('w');
  await page.waitForFunction(() => window.roomProbe().z < -6.2);
  await page.keyboard.up('w');
  await page.keyboard.down('d');
  await page.waitForFunction(() => window.roomProbe().x > 2.85);
  await page.keyboard.up('d');
  await settle();
  const linePose = await state();
  const limitNote =
    'le feed ne sépare pas technique et sourcing ; aucune étape métier n’est inférée';
  for (const [width, height] of studioSizes) {
    await timingViewport({ width, height });
    const zoom = (await state()).zoom;
    assert.ok(await lineGate.isEnabled());
    for (const gate of [portal, destination, workshopGate, studioGate, towerGate])
      assert.ok(await gate.isDisabled());
    await capture(`sourcing-portal-${width}`);
    await lineGate.evaluate((button) => {
      button.click();
      for (const code of ['KeyE', 'KeyW'])
        window.dispatchEvent(new KeyboardEvent('keydown', { code }));
    });
    await page.locator('main[data-zone="sourcing"]:not([inert])').waitFor();
    await settle();
    assert.equal((await state()).z, -1);
    assert.equal(await replay.count(), 0);
    await page.locator('.workshop').filter({ hasText: limitNote }).click();
    await dialog.getByText(/Flux partiel/).waitFor();
    await page.keyboard.press('e');
    await frozen();
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await portal.click();
    await page.locator('main[data-zone="belvedere"]:not([inert])').waitFor();
    await settle();
    const back = await state();
    for (const key of poseKeys) assert.equal(back[key], linePose[key], key);
    assert.equal(back.zoom, zoom);
    assert.deepEqual(await transfers(), ['false']);
    await capture(`sourcing-return-${width}`);
  }
  assert.deepEqual(
    await page.evaluate(() => window.locks.slice(80)),
    Array.from({ length: 8 }, () => [true, false]).flat(),
  );
  console.log(
    'PASS Sourcing: 4 exact returns, exclusive gates, one controller, no replay',
    linePose,
  );
  await timingViewport(desktop);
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
  hd.on('pageerror', (e) => errors.push(e.message));
  let fixture = null;
  hd.on('websocket', (ws) => errors.push(ws.url()));
  await hd.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin === base && route.request().method() === 'GET') {
      if (url.pathname === '/hub-room-3d/feed')
        return route.fulfill(
          fixture
            ? { json: { ...fixture, generated_at: Math.floor(Date.now() / 1000) - fixture.delay } }
            : { status: 403 },
        );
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
  const decision = {
    id: 'QA-1',
    title: 'QA · Choix de palette <img src=x onerror=alert(1)>',
    status: 'blocked',
    heartbeat_state: 'not-applicable',
    block: { kind: 'needs_input', reason: 'Evan : ambre ou cuivre ? <script>1</script>' },
  };
  const agent = {
    assignee: 'default',
    avatar_id: 1,
    visual_status: 'blocked',
    running_proven: false,
    cards: [
      decision,
      {
        ...decision,
        id: 'QA-2',
        title: 'QA · Export',
        block: { kind: 'capability', reason: 'Moteur indisponible' },
      },
    ],
  };
  fixture = {
    delay: 0,
    refresh_seconds: 10,
    boards: [
      {
        id: 'qa',
        label: 'QA · Simulation',
        source_state: 'ok',
        message: null,
        agents: [
          agent,
          { ...agent, assignee: 'seo', avatar_id: 2, cards: [{ ...decision, id: 'QA-3' }] },
        ],
      },
    ],
  };
  await hd.reload();
  await hd.getByText('Hermes', { exact: true }).waitFor();
  // The feed can render before the R3F effect has subscribed to keydown.
  await hd.locator('canvas[data-player-ready]').waitFor();
  assert.equal(await hd.locator('canvas').count(), 1);
  assert.equal(await hd.evaluate(() => typeof window.roomProbe), 'undefined');
  await hd.keyboard.down('d');
  await hd.locator('.salomon-route:enabled').waitFor();
  await hd.keyboard.up('d');
  assert.ok(await hd.locator('.portal').isDisabled());
  await hd.locator('.salomon-route').click();
  await hd.locator('.arbitrations').filter({ hasText: '1 décision attend Evan' }).click();
  const panel = hd.getByRole('dialog', { name: 'Salomon · Arbitrages' });
  await panel.getByText('Blocage technique').waitFor();
  assert.equal(await panel.locator('article').count(), 2);
  const first = await panel.locator('article').first().innerText();
  for (const text of ['QA · Simulation', 'blocked', decision.title, decision.block.reason])
    assert.ok(first.includes(text));
  assert.equal(await panel.locator('img,script').count(), 0);
  for (const [width, height] of [
    [1440, 900],
    [1366, 768],
    [2560, 1440],
    [390, 844],
  ]) {
    await hd.setViewportSize({ width, height });
    assert.ok(await panel.locator('.detail').evaluate((el) => el.scrollWidth <= el.clientWidth));
    if (process.argv[2])
      await hd.screenshot({ path: `${process.argv[2]}/panel-${width}.png`, scale: 'css' });
  }
  agent.cards = [];
  await panel.getByText(/Aucune décision/).waitFor();
  assert.equal(await panel.locator('article').count(), 0);
  agent.cards = [decision];
  fixture.delay = 60;
  await panel.getByText(/Flux périmé/).waitFor();
  assert.equal(await panel.locator('.decision').count(), 0);
  await panel.getByRole('button', { name: 'Fermer' }).click();
  await panel.waitFor({ state: 'hidden' });
  console.log(
    'PASS Salomon: 4 exact returns, single controller, QA decision, technical, hostile, empty, stale',
  );
  // Local QA fixture only. Duplicate card identities, distinct proof and hostile text.
  const tech = {
    ...agent,
    assignee: 'sourcing',
    running_proven: true,
    cards: [
      decision,
      {
        ...decision,
        title: 'QA · Indexation',
        status: 'running',
        heartbeat_state: 'live',
        block: null,
      },
      { ...decision, title: 'QA · Contrôle', status: 'review', block: null },
      { ...decision, title: 'QA · File', status: 'ready', block: null },
    ],
  };
  fixture.delay = 0;
  fixture.boards[0].agents = [tech];
  await hd.setViewportSize({ width: 1440, height: 900 });
  await hd.reload();
  await hd.locator('canvas[data-player-ready]').waitFor();
  await hd.keyboard.down('w');
  await hd.locator('.pingouin-route:enabled').waitFor();
  await hd.keyboard.up('w');
  await hd.keyboard.press('e');
  const workshop = hd.getByRole('dialog', { name: 'Pingouin · Atelier technique' });
  const summary = hd.locator('.workshop');
  await summary
    .filter({ hasText: 'Actifs : 1 · En revue : 1 · Bloqués : 1 · Non confirmés : 1' })
    .waitFor();
  for (const [width, height] of [
    [1440, 900],
    [1366, 768],
    [2560, 1440],
    [390, 844],
  ]) {
    await hd.setViewportSize({ width, height });
    await hd.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    assert.ok(
      await hd.evaluate(() => {
        const nav = document.querySelector('nav').getBoundingClientRect();
        const header = document.querySelector('header').getBoundingClientRect();
        return nav.left >= header.right + 4 || nav.top >= header.bottom + 4;
      }),
    );
    if (process.argv[2])
      await hd.screenshot({
        path: `${process.argv[2]}/pingouin-zone-${width}.png`,
        scale: 'css',
        style: 'nav small::before { content: "QA · Simulation / "; }',
      });
    await summary.click();
    await workshop.waitFor();
    assert.equal(await workshop.locator('article').count(), 4);
    const text = await workshop.innerText();
    for (const word of [
      'QA · Simulation',
      'Actif prouvé',
      'En revue',
      'Bloqué',
      'Non confirmé',
      'ready',
      'Flux :',
      decision.title,
      decision.block.kind,
      decision.block.reason,
    ])
      assert.ok(text.includes(word), word);
    assert.equal(await workshop.locator('img,script,.decision,a').count(), 0);
    assert.ok(await workshop.locator('.detail').evaluate((el) => el.scrollWidth <= el.clientWidth));
    if (process.argv[2])
      await hd.screenshot({ path: `${process.argv[2]}/pingouin-panel-${width}.png`, scale: 'css' });
    await hd.keyboard.press('Escape');
    await workshop.waitFor({ state: 'hidden' });
  }
  await summary.click();
  const originals = tech.cards;
  tech.cards = [];
  await workshop.getByText(/Aucune carte Pingouin/).waitFor();
  assert.equal(await workshop.locator('article').count(), 0);
  fixture.boards[0].agents = [];
  await workshop.getByText(/Pingouin absent/).waitFor();
  fixture.boards[0].agents = [tech];
  tech.cards = originals;
  fixture.delay = 60;
  await workshop.getByText(/Flux périmé/).waitFor();
  assert.equal(
    await workshop.locator('article strong').filter({ hasText: 'Non confirmé' }).count(),
    4,
  );
  assert.doesNotMatch(await summary.innerText(), /Actifs/);
  console.log('PASS Pingouin QA: four states, duplicate IDs, hostile, empty, absent, expired');
  // QA · Simulation only: intercepted GET, never a business write.
  const design = {
    ...tech,
    assignee: 'toufiq',
    cards: [
      decision,
      { ...originals[1], title: 'QA · Parcours mobile' },
      { ...originals[2], title: 'QA · Maquette' },
      { ...originals[3], title: 'QA · Campagne' },
    ],
  };
  async function checkWorkshop(zone, title, profile, alias, empty, absent) {
    fixture.delay = 0;
    fixture.boards[0].agents = [profile, { ...profile, assignee: alias, avatar_id: 2 }];
    await hd.reload();
    await hd.locator('canvas[data-player-ready]').waitFor();
    await hd.keyboard.down('w');
    if (zone === 'sourcing') {
      await hd.locator('.ruel-route:enabled').waitFor();
      await hd.keyboard.up('w');
      await hd.keyboard.down('d');
    }
    await hd.locator(`.${zone}-route:enabled`).waitFor();
    if (zone === 'sourcing') await hd.keyboard.up('d');
    await hd.keyboard.up('w');
    await hd.keyboard.press('e');
    const studio = hd.getByRole('dialog', { name: title });
    await summary
      .filter({ hasText: 'Actifs : 1 · En revue : 1 · Bloqués : 1 · Non confirmés : 1' })
      .waitFor();
    for (const [width, height] of studioSizes) {
      await hd.setViewportSize({ width, height });
      await hd.waitForFunction((w) => document.querySelector('canvas').width === w * 1.5, width);
      assert.ok(
        await hd.evaluate(() => {
          const nav = document.querySelector('nav').getBoundingClientRect();
          const header = document.querySelector('header').getBoundingClientRect();
          return nav.left >= header.right + 4 || nav.top >= header.bottom + 4;
        }),
      );
      if (process.argv[2])
        await hd.screenshot({
          path: `${process.argv[2]}/${zone}-zone-${width}.png`,
          scale: 'css',
          style: 'nav small::before { content: "QA · Simulation / "; }',
        });
      await summary.click();
      await studio.waitFor();
      assert.equal(await studio.locator('article').count(), 4);
      assert.deepEqual(await studio.locator('article strong').allTextContents(), [
        'Actif prouvé',
        'En revue',
        'Bloqué',
        'Non confirmé',
      ]);
      const text = await studio.innerText();
      if (zone === 'sourcing') assert.ok(text.includes(limitNote));
      for (const word of [
        'local / QA · Simulation',
        'ready',
        'Flux :',
        decision.title,
        decision.block.kind,
        decision.block.reason,
      ])
        assert.ok(text.includes(word), word);
      assert.equal(await studio.locator('img,script,.decision,a').count(), 0);
      assert.ok(await studio.locator('.detail').evaluate((el) => el.scrollWidth <= el.clientWidth));
      if (process.argv[2])
        await hd.screenshot({
          path: `${process.argv[2]}/${zone}-panel-${width}.png`,
          scale: 'css',
        });
      await hd.keyboard.press('Escape');
      await studio.waitFor({ state: 'hidden' });
    }
    await summary.click();
    const proofs = profile.cards;
    profile.cards = [];
    await studio.getByText(empty).waitFor();
    assert.equal(await studio.locator('article').count(), 0);
    fixture.boards[0].agents = [];
    await studio.getByText(absent).waitFor();
    fixture.boards[0].agents = [profile];
    profile.cards = proofs;
    if (zone === 'ruel' || zone === 'sourcing') {
      profile.cards = [...proofs, { ...proofs[1], status: 'running', heartbeat_state: 'stale' }];
      await studio.getByText(/Flux partiel/).waitFor();
      assert.deepEqual(
        await studio.locator('article strong').allTextContents(),
        Array(5).fill('Non confirmé'),
      );
      profile.cards = proofs;
    }
    fixture.delay = 60;
    await studio.getByText(/Flux périmé/).waitFor();
    assert.deepEqual(
      await studio.locator('article strong').allTextContents(),
      Array(4).fill('Non confirmé'),
    );
    assert.doesNotMatch(await summary.innerText(), /Actifs/);
    console.log(
      `PASS ${alias} QA: raw profile, four states, duplicates, hostile, empty, absent, expired`,
    );
  }
  await checkWorkshop(
    'toufiq',
    'Toufiq · Studio création & UX',
    design,
    'Toufiq',
    /Aucune carte Toufiq/,
    /Toufiq absent.*historique/,
  );
  const seo = {
    ...tech,
    assignee: 'seo',
    cards: [
      decision,
      ...originals.slice(1).map((card) => ({ ...card, title: `QA · Simulation · ${card.status}` })),
    ],
  };
  await checkWorkshop(
    'ruel',
    'Ruel · Tour SEO',
    seo,
    'Ruel',
    /Aucune carte Ruel/,
    /Ruel absent du flux/,
  );
  // QA · Simulation: intentionally the very same raw queue as Pingouin.
  await checkWorkshop(
    'sourcing',
    'Sourcing · Ligne de qualification',
    tech,
    'Sourcing',
    /Aucune carte Sourcing/,
    /Sourcing absent du flux/,
  );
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
