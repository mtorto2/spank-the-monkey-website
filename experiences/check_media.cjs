// Silent interaction test. Never start the media engine, request a mic, or contact a vendor.
const {chromium,webkit}=require('playwright');
const assert=require('node:assert/strict');
const {resolve,sep}=require('node:path');
const {existsSync}=require('node:fs');
const site=resolve(__dirname,'build/candidate');
const online=process.env.READ_PUBLIC==='1';
async function check(browser,width,host) {
  const ctx=await browser.newContext({viewport:{width,height:width<600?844:900},hasTouch:width<600,isMobile:width<600,
    colorScheme:'dark',reducedMotion:'reduce',deviceScaleFactor:width<600?2:1,permissions:[]});
  try {
    const issues=[];
    await ctx.route('**/*',route=>{
      const r=route.request(),url=new URL(r.url()),file=resolve(site,'.'+(url.pathname==='/'?'/index.html':url.pathname));
      if(url.protocol==='blob:' && url.origin===host && r.resourceType()==='image') return route.continue();
      if(url.origin===host && r.method()==='GET' && ['document','image','font','stylesheet'].includes(r.resourceType()) &&
        file.startsWith(site+sep) && existsSync(file))
        return online ? route.continue() : route.fulfill({path:file});
      issues.push([url.pathname,r.resourceType()]);return route.abort();
    });
    await ctx.addInitScript(()=>{
      window.playRequests=[];
      HTMLMediaElement.prototype.play=function(){playRequests.push(this.getAttribute('src'));return Promise.resolve()};
    });
    const page=await ctx.newPage();
    page.on('pageerror',e=>issues.push(e.message.slice(0,100)));
    page.on('response',r=>{if(r.status()>=400)issues.push(r.status())});
    page.setDefaultTimeout(20000);
    const shot=async name=>{
      assert(await page.evaluate(()=>drawer.scrollWidth<=drawer.clientWidth+1));
      if(process.env.SHOTS) await page.screenshot({path:resolve(process.env.SHOTS,browser.browserType().name()+width+'-'+name+'.jpg'),type:'jpeg',quality:88,scale:'css'});
    };
    await page.goto(host+'/#photos');
    await page.waitForSelector('.stm-photo img');
    const photos=page.locator('.stm-photo img');
    assert.equal(await photos.count(),5);
    assert.match(await photos.first().getAttribute('src'),/heath-bw/);
    assert.equal(await page.locator('.stm-photo figcaption,.stm-photo img[src*="crowd"],.stm-photo img[src*="boudin"]').count(),0);
    await photos.last().scrollIntoViewIfNeeded();
    await page.waitForFunction(()=>[...document.querySelectorAll('.stm-photo img')].every(i=>i.naturalWidth));
    await page.evaluate(()=>drawer.scrollTop=0);
    await shot('photos');
    for(const [panel,key,path] of [['video','video','assets/video/spank-promo-2023.mp4'],['booking','assistantIntro','assets/booking-agent-intro.mp4']]){
      await page.goto(host+'/#'+panel);
      const play=page.locator('[data-play="'+key+'"]');
      await play.waitFor();
      await play.evaluate(b=>b.scrollIntoView({block:'center'}));
      await play.locator('img').evaluate(i=>i.decode());
      assert.equal(await page.locator('video,audio,elevenlabs-convai').count(),0);
      await shot(panel);
      const count=await page.evaluate(()=>playRequests.length);
      await play.click();
      const v=page.locator('video');
      await v.waitFor();
      assert(await v.evaluate(v=>v.controls&&v.playsInline&&!v.autoplay&&v.preload==='none'));
      assert.equal((await v.getAttribute('src')).split('?')[0],path);
      assert.equal(await page.evaluate(()=>playRequests.length),count+1);
      assert.equal(ctx.pages().length,1);
      assert.equal(await page.locator('elevenlabs-convai').count(),0);
      await shot(panel+'-expanded');
      await page.click('#panelBar [data-home]');
      await page.waitForSelector('#home');
      assert.equal(await page.locator('video').count(),0);
    }
    await page.goto(host+'/#barricade');
    const frame=page.frameLocator('#room iframe');
    await frame.locator('.crowd').waitFor();
    assert.equal(await frame.locator('.crowd .more figure').count(),1);
    assert.equal(await frame.locator('img[alt*="daytime festival"]').count(),0);
    assert.deepEqual(issues,[]);
    console.log(browser.browserType().name(),width,host,'photos, promo, intro, cleanup, Barricade OK');
  } finally {await ctx.close()}
}
(async()=>{
 for(const [engine,widths] of [[webkit,online?[390]:[390,320,1440]],[chromium,online?[1440]:[390,1440]]]){
   const browser=await engine.launch({args:engine===chromium?['--mute-audio']:[]});
   try { for(const width of widths)await check(browser,width,'https://'+(width===1440?'www.':'')+'spankthemonkeyrocks.com') }
   finally {await browser.close()}
 }
})().catch(e=>{console.error(e);process.exitCode=1});
