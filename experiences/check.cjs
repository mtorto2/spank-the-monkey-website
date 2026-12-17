// File-only integration checks. Playwright is supplied by the QA host via NODE_PATH.
const {chromium, webkit} = require('playwright');
const {pathToFileURL} = require('node:url');
const {resolve} = require('node:path');
const assert = require('node:assert/strict');
const paths = ['house-lights-down','monkey-see','tear-here','liner-notes','barricade','big-screen'];

async function check(browser, path, width, shots) {
  const phone = width < 600;
  const context = await browser.newContext({
    viewport: {width, height: width === 320 ? 680 : phone ? 844 : 900},
    colorScheme: 'dark', reducedMotion: 'reduce', isMobile: phone, hasTouch: phone,
    deviceScaleFactor: phone ? 2 : 1, locale: 'en-US', timezoneId: 'America/Chicago'
  });
  try {
    const issues = [];
    await context.route(/^https?:/i, request => { issues.push('External request'); return request.abort(); });
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    page.on('pageerror', e => issues.push(e.message.slice(0,140)));
    page.on('console', m => { if (m.type() === 'error') issues.push(m.text().slice(0,120)); });
    await page.clock.setFixedTime(new Date('2026-12-13T17:00:00Z'));
    const url = pathToFileURL(resolve(__dirname,path)).href + '?utm_source=facebook&utm_medium=social&utm_campaign=heath&fbclid=ignored';
    await page.goto(url);
    const inline = path.includes('inline');
    const host = inline ? page.frames()[1] : page.mainFrame();
    const click = selector => host.locator(selector).first().click();
    const active = () => host.evaluate(() => [STM.room, STM.panel]);
    const snap = async name => {
      if (shots) await page.screenshot({path:resolve(shots,browser.browserType().name()+width+name+'.jpg'),type:'jpeg',quality:86,scale:'css'});
    };
    await host.waitForSelector('#home [data-room]');
    assert.equal(await host.evaluate(() => STM.live),false);
    assert.deepEqual(await host.evaluate(() => STM.upcoming().map(s=>s.isoDate)),["2027-01-08", "2027-01-16", "2027-02-19", "2027-02-27", "2027-03-19", "2027-04-10", "2027-04-17", "2027-05-08", "2027-05-28", "2027-06-26"]);
    assert.equal(await host.locator('audio,video,elevenlabs-convai,script[src]').count(),0);
    await host.evaluate(() => { window.events=[]; addEventListener('spank:track', e=>events.push(e.detail)); });
    await host.evaluate(()=>document.fonts.ready);
    assert.equal(await host.locator('#home .arc,#home .note,.stm-photo figcaption').count(),0);
    await snap('home');
    assert.equal(await host.evaluate(() => home.scrollWidth > home.clientWidth+1), false);
    await click('#home [data-panel=booking]');
    assert.equal(await host.getAttribute('.stm-booking', 'data-theme'), 'neutral');
    await snap('booking');
    await host.fill('[name=event_date]', '2027-10-10');
    await host.fill('[name=venue_city]', 'Example Hall');
    await host.selectOption('[name=event_type]', 'Festival');
    await click('[data-next=contact]');
    await host.fill('[name=contact_name]', 'Example Buyer');
    await host.fill('[name=email]', 'example@example.invalid');
    await click('[data-next=review]');
    assert(await host.isDisabled('[data-submit]'));
    assert.match(await host.innerText('[data-review]'),/Example Hall/);
    await snap('review');
    await click('[data-step=review] [data-back=event]');
    await click('[data-close-panel]');
    for(const [index,slug] of paths.entries()){
      await click('#home [data-room="'+(index+1)+'"]');
      assert.deepEqual(await active(),[slug,'']);
      const inner = await (await host.waitForSelector('#room iframe')).contentFrame();
      await inner.waitForSelector('body');
      await inner.waitForFunction(()=>document.body.innerText.length>20);
      assert.equal(await inner.locator('audio,video,elevenlabs-convai,script[src]').count(),0);
      assert.equal(await inner.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false,slug);
      if (shots) {await page.waitForTimeout(260);await snap(index+1);}
      assert.equal(await inner.locator('form,figcaption,.credit,.plate,.band-note,.arch,#lensNote,#cap').count(),0);
      // Test the actual postMessage bridge from each sandbox, including CTAs
      // that only appear after a gesture or a page turn in the themed UI.
      await inner.locator('[data-panel=booking]').first().evaluate(b => b.click());
      await host.waitForSelector('#booking');
      assert.deepEqual(await active(),[slug,'booking']);
      assert.equal(await host.getAttribute('.stm-booking','data-theme'),slug);
      assert.equal(await host.getAttribute('#drawer','data-booking-theme'),slug);
      assert.equal(await host.evaluate(()=>drawer.scrollWidth>drawer.clientWidth+1),false,slug+' booking overflow');
      assert.equal(await host.inputValue('[name=venue_city]'),'Example Hall');
      assert.equal(await host.evaluate(()=>STM.attribution().first_experience),'house-lights-down');
      assert.equal(await host.evaluate(()=>STM.attribution().booking_theme),slug);
      if (shots && width === 390 && path === 'review.html') await snap('book-'+slug);
      await click('[data-close-panel]');
      await host.waitForSelector('#room');
      assert.deepEqual(await active(),[slug,'']);
      await click('#room [data-panel=shows]');
      assert.equal(await host.locator('.stm-show').count(),10);
      await click('[data-close-panel]');
      await click('#room [data-home]');
    }
    await click('#home [data-room="5"]');
    for(const name of ['music','photos','video']){
      await click('#room [data-panel=menu]');
      await click('#menu [data-panel='+name+']');
      assert(await host.isVisible('[data-library='+name+']'));
      await host.waitForFunction(section => {
        const image = document.querySelector('[data-library='+section+'] img');
        return image.complete && image.naturalWidth > 0;
      }, name);
      await snap(name);
      await click('[data-close-panel]');
      await host.waitForSelector('#menu');
      await click('[data-close-panel]');
    }
    const events=await host.evaluate(()=>window.events);
    assert(events.some(e=>e.eventName==='experience_view' && e.props.experience==='barricade'));
    assert.doesNotMatch(JSON.stringify(events),/Example Hall|Example Buyer|example.invalid|ignored|2027-10/);
    if (!inline) {
      assert.equal(events[0].props.utm_source,'facebook');
      await page.goto(url+'#big-screen/booking');
      await host.waitForSelector('#booking');
      assert.deepEqual(await active(),['big-screen','booking']);
      assert.equal(await host.getAttribute('.stm-booking','data-theme'),'big-screen');
      for (const [now, count] of [['2027-01-09T05:59Z',10],['2027-01-09T06:00Z',9],['2027-06-27T04:59Z',1],['2027-06-27T05:00Z',0]]) {
        await page.clock.setFixedTime(new Date(now));
        await page.reload();
        assert.equal(await host.evaluate(()=>STM.upcoming().length),count);
      }
    }
    assert.deepEqual(issues,[]);
    console.log(browser.browserType().name(),width,path,'OK');
  } finally { await context.close(); }
}

async function checkComparison(browser, width, shots) {
  const phone = width < 600;
  const context = await browser.newContext({
    viewport: {width, height: width === 320 ? 680 : phone ? 844 : 900},
    colorScheme: 'dark', reducedMotion: 'reduce', isMobile: phone, hasTouch: phone,
    deviceScaleFactor: phone ? 2 : 1, locale: 'en-US', timezoneId: 'America/Chicago'
  });
  try {
    const issues = [];
    await context.route(/^https?:/i, request => { issues.push('External request'); return request.abort(); });
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    page.on('pageerror', e => issues.push(e.message.slice(0,140)));
    page.on('console', m => { if (m.type() === 'error') issues.push(m.text().slice(0,120)); });
    await page.goto(pathToFileURL(resolve(__dirname,'build/booking-themes.html')).href);
    await page.waitForSelector('.stm-booking');
    await page.evaluate(() => document.fonts.ready);
    assert.equal(await page.evaluate(() => STM.live), false);
    assert.equal(await page.locator('audio,video,elevenlabs-convai,script[src]').count(), 0);
    for (const slug of ['neutral', ...paths]) {
      await page.click(`[data-pick="${slug}"]`);
      assert.equal(await page.getAttribute('.stm-booking', 'data-theme'), slug);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false, 'cmp overflow ' + slug);
      if (shots && width === 390) await page.screenshot({path: resolve(shots, `${browser.browserType().name()}-cmp-${slug}.png`), fullPage: false});
    }
    for (const st of ['event', 'contact', 'review', 'error', 'confirmed', 'draft']) {
      await page.click(`[data-state="${st}"]`);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false, 'cmp state ' + st);
      if (shots && width === 390 && (st === 'review' || st === 'error' || st === 'confirmed' || st === 'draft')) {
        await page.screenshot({path: resolve(shots, `${browser.browserType().name()}-cmp-state-${st}.png`), fullPage: false});
      }
    }
    assert.deepEqual(issues, []);
    console.log(browser.browserType().name(), width, 'build/booking-themes.html OK');
  } finally { await context.close(); }
}

(async()=>{
  await Promise.all([chromium,webkit].map(async engine => {
    const browser=await engine.launch({args:engine===chromium?['--mute-audio']:[],
      env:{...process.env,PULSE_SERVER:'unix:/nonexistent',GST_AUDIO_SINK:'fakesink'}});
    try {
      for (const [file,width] of [['review.html',390],['build/inline.html',360],['build/preview/index.html',1440],['review.html',320]]) {
        await check(browser,file,width,process.env.SHOTS);
      }
      for (const width of [320, 390, 1440]) {
        await checkComparison(browser, width, process.env.SHOTS);
      }
    } finally { await browser.close(); }
  }));
})().catch(error=>{console.error(error);process.exitCode=1});
