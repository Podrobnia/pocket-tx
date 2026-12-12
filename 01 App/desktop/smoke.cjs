'use strict';

// Run with Node after building. PLAYWRIGHT_CORE_PATH may point to a local
// playwright-core installation. An optional argument selects a copied EXE.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { access, mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { _electron: electron } = require(process.env.PLAYWRIGHT_CORE_PATH || 'playwright-core');

const executablePath = path.resolve(process.argv[2] || path.join(__dirname, '../dist/POCKET TX/POCKET TX.exe'));
const origin = 'https://pocket-tx.invalid';
const placeId = 'iron-gym-dobrich';
const placeName = 'Iron Gym';
const note = 'Afternoon workout in Dobrich.';
const time = '17:30';

async function main() {
  await access(executablePath);
  const root = await mkdtemp(path.join(tmpdir(), 'POCKET TX Desktop '));
  const data = path.join(root, 'accounts');
  const profile = path.join(root, 'profile');
  const env = {...process.env, POCKET_TX_DATA_DIR:data, POCKET_TX_PROFILE_DIR:profile};
  delete env.ELECTRON_RUN_AS_NODE;
  const errors = [];
  let application;

  async function launch() {
    application = await electron.launch({executablePath, cwd:root, env, timeout:30000});
    const page = await application.firstWindow();
    page.setDefaultTimeout(12000);
    page.on('pageerror', error => errors.push(error.message));
    await page.locator('#result-list article').first().waitFor();
    assert.equal(new URL(page.url()).origin, origin);
    assert.ok(await application.evaluate(({app}) => app.isPackaged));
    assert.equal(await page.locator('meta[name="pocket-tx-version"]').getAttribute('content'),
      await application.evaluate(({app}) => app.getVersion()));
    assert.equal(await page.evaluate(() => typeof window.require), 'undefined');
    return page;
  }

  try {
    let page = await launch();
    await page.locator('#language label[lang="en"]').click();
    assert.equal(await page.evaluate(() => typeof window.PocketWindowsLocation?.watch), 'function');
    await page.locator('#nav-transport').click();
    await page.locator('#trip-open').click();
    await page.locator('[name=trip-start][value=pin] + span').click();
    const accept = page.locator('[data-pin=use]');
    assert.ok(await accept.isDisabled());
    await page.locator('#route-pin-map canvas').click();
    await page.locator('.dm-picked').waitFor();
    await accept.click();
    const point = await page.locator('#trip-pin-coords').innerText();
    assert.match(point,/^43\.\d+, 27\.\d+$/);
    await page.locator('#trip-edit-pin').click();
    await page.locator('#route-pin-map').press('ArrowRight');
    await page.locator('#route-pin-map').press('Enter');
    await page.locator('#route-pin-dialog footer [data-pin=cancel]').click();
    assert.equal(await page.locator('#trip-pin-coords').innerText(),point);
    assert.equal(await page.evaluate(()=>window.PocketGPS.current()),null);
    await page.locator('[name=trip-start][value=place] + span').click();
    for (const [prefix,code,id] of [['origin','136','41663'],['destination','55','41582']]) {
      await page.locator('#'+prefix+'-place-trigger').click();
      await page.locator('#'+prefix+'-place-search').fill(code);
      await page.locator('#'+prefix+'-place-results [data-id="bus-stop-'+id+'"]').click();
    }
    await page.locator('#trip-date').fill('2026-12-14');
    await page.locator('#trip-time').fill('09:45');
    await page.locator('#trip-mode').selectOption('bus');
    await page.locator('#journey-submit').click();
    await page.locator('.trip-overview').waitFor();
    assert.equal(await page.locator('.trip-steps .bus').count(),2);
    await page.locator('[data-trip=show]').first().click();
    await page.locator('#map.dm-routing').waitFor();
    await page.locator('[data-guide=next]').click();
    assert.match(await page.locator('.guide-text').innerText(),/Walk to/);
    await page.locator('[data-guide=end]').click();
    await page.locator('#nav-explore').click();
    await page.locator('#result-list [data-save="dobrich-art-gallery"]').click();
    await page.locator('#nav-saved').click();
    await page.locator('#saved-guest').waitFor();
    assert.equal(await page.locator('#result-list article').count(), 1);
    assert.equal(await page.locator('dialog[open]').count(), 0);
    await page.locator('#nav-explore').click();
    await page.locator('[data-filter="fitness"]').click();
    const expand = page.locator('#map-fullscreen');
    await expand.click();
    await page.waitForFunction(() => {
      const box = document.querySelector('#map canvas').getBoundingClientRect();
      return document.fullscreenElement === document.documentElement &&
        box.x === 0 && box.y === 0 && box.width === innerWidth && box.height === innerHeight;
    });
    assert.equal(await page.locator('#nav-explore').isVisible(), false);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.fullscreenElement);
    await page.locator('#nav-explore').waitFor();
    assert.equal(await expand.getAttribute('aria-label'), 'Full-screen map');
    assert.equal(await page.locator('[data-filter="fitness"]').getAttribute('aria-pressed'), 'true');
    const pin = page.locator('#map .dm-fitness[data-place-id="' + placeId + '"]');
    await pin.click();
    assert.equal(await page.locator('#dialog-title').innerText(), placeName);
    assert.equal(new URL(await page.locator('#dialog .actions a.primary').getAttribute('href')).hostname, 'www.google.com');
    await page.locator('[data-journal-place="' + placeId + '"]').click();
    await page.locator('[data-journal="switch-auth"]').click();
    await page.locator('#journal-auth [name="username"]').fill('desktop-test');
    await page.locator('#journal-auth [name="password"]').fill(randomUUID());
    await page.locator('#journal-auth [type="submit"]').click();
    await page.locator('#journal-edit [name="notes"]').fill(note);
    await page.locator('.journal-stars label').filter({has:page.locator('input[value="4"]')}).click();
    await page.locator('#journal-edit [type="submit"]').click();
    await page.locator('.journal-note').waitFor();
    await page.locator('[data-journal="close"]').click();
    const bookmark = page.locator('#dialog [data-save="' + placeId + '"]');
    await bookmark.click();
    await page.locator('#dialog [data-save][aria-pressed="true"]').waitFor();
    assert.equal(await page.evaluate(() => localStorage.getItem('dobrich-atlas:saved:v1')), null);
    await page.locator('[data-plan-place="' + placeId + '"]').click();
    const date = await page.locator('#planner-date').inputValue();
    await page.locator('#planner-time').fill(time);
    await page.locator('.planner-add [type="submit"]').click();
    await page.locator('.planner-stop').waitFor();
    await access(path.join(data, 'accounts.sqlite'));

    await application.close();
    application = null;
    page = await launch();
    await page.locator('#nav-saved').click();
    await page.locator('#saved-account').waitFor();
    assert.equal(await page.locator('#saved-username').innerText(), 'desktop-test');
    assert.equal(await page.locator('#result-list article').count(), 1);
    assert.equal(await page.locator('#result-list .spot-title').innerText(), placeName);
    await page.locator('#nav-journal').click();
    assert.equal(await page.locator('.journal-entry h3').innerText(), placeName);
    assert.equal(await page.locator('.journal-note').innerText(), note);
    assert.equal(await page.locator('.journal-score').innerText(), '4/5');
    await page.locator('[data-journal="close"]').click();
    await page.locator('#nav-planner').click();
    await page.locator('#planner-date').fill(date);
    assert.equal(await page.locator('.planner-stop-name').innerText(), placeName);
    assert.match(await page.locator('.planner-time').innerText(), /17:30|5:30\s*PM/i);
    await page.locator('[data-plan=logout]').click();
    await page.locator('#saved-guest').waitFor();
    assert.equal(await page.locator('#saved-count').isVisible(), false);
    assert.equal(await page.locator('#result-list article, #map .dm-pin, [data-save][aria-pressed=true]').count(), 0);
    const loopbackLoads = await page.evaluate(() => performance.getEntriesByType('resource')
      .filter(entry => ['localhost','127.0.0.1','[::1]'].includes(new URL(entry.name).hostname))
      .map(entry => entry.name));
    assert.deepEqual(loopbackLoads, []);
    assert.deepEqual(errors, []);
    process.stdout.write('Desktop route planning, guest and account saves, map, journal, planner and sign-out passed across two launches.\n');
  } finally {
    try { if (application) await application.close(); }
    finally { await rm(root, {recursive:true, force:true, maxRetries:6, retryDelay:200}); }
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
