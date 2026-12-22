import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { existsSync } from 'node:fs';
assert.ok(existsSync('dist/tour.html'), 'Build hors ligne manquant');
const b = await chromium.launch({
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
});
try {
  const p = await b.newPage({ viewport: { width: 960, height: 540 } });
  const errors = [];
  p.on('pageerror', (e) => errors.push(String(e)));
  p.on('request', (r) => {
    if (!r.url().startsWith('file:')) errors.push(r.url());
  });
  await p.addInitScript(() => {
    window.steps = [];
    new MutationObserver(() => {
      const step = document.querySelector('main')?.dataset.step;
      if (step && window.steps.at(-1) !== step) window.steps.push(step);
    }).observe(document, {
      subtree: true,
      attributes: true,
      childList: true,
      attributeFilter: ['data-step'],
    });
  });
  await p.goto(pathToFileURL('dist/tour.html').href);
  for (const stage of [
    '1',
    '2',
    '3',
    '4',
    '5',
    'salomon',
    'pingouin',
    'toufiq',
    'ruel',
    'sourcing',
    'observatoire',
    'fin',
  ]) {
    await p.waitForFunction((stage) => window.steps.includes(stage), stage, { timeout: 30000 });
    assert.equal(await p.locator('canvas').count(), 1);
    console.log(stage, await p.locator('h1').innerText());
    if (stage === 'fin') break;
    if (stage.length > 1) {
      await p.locator('dialog[open] h2').waitFor({ timeout: 18000 });
      assert.match(await p.locator('dialog').innerText(), /Orbite/);
      console.log(await p.locator('dialog h2').innerText());
    } else if (stage !== '2') continue;
    else await p.waitForTimeout(1150);
    await p.screenshot({ path: `dist/tour-${stage}.png` });
  }
  assert.equal(await p.evaluate(() => window.steps.length), 12);
  await p.getByText('Rejouer', { exact: true }).click();
  await p.locator('[data-step="1"]').waitFor();
  assert.deepEqual(errors, []);
  console.log('Offline OK');
} finally {
  await b.close();
}
