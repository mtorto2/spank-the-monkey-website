// Dark-mode room continuity. Only allow same-origin documents and images, never playback or forms.
const {chromium,webkit} = require('playwright');
const {resolve,sep} = require('node:path');
const {existsSync} = require('node:fs');
const assert = require('node:assert/strict');
const site = resolve(__dirname,'build/candidate');
const publicCheck = process.env.READ_PUBLIC === '1';
const rooms = {
  'big-screen':['StmJersey','rgb(255, 18, 208)'],
  'monkey-see':['StmBowlby','rgb(222, 0, 39)'],
  'house-lights-down':['StmGobo','rgb(55, 224, 90)'],
  'tear-here':['StmAnton','rgb(255, 90, 31)'],
  'liner-notes':['StmNyght','rgb(232, 108, 66)'],
  'barricade':['StmSaira','rgb(255, 212, 0)']
};
async function run(browser,width) {
  const name=browser.browserType().name();
  const host=width>700?'https://www.spankthemonkeyrocks.com':'https://spankthemonkeyrocks.com';
  const context=await browser.newContext({viewport:{width,height:width>700?920:844},deviceScaleFactor:width>700?1:2,
    isMobile:width<700,hasTouch:width<700,reducedMotion:'reduce',colorScheme:'dark',permissions:[]});
  const issues=[];
  try {
    await context.route('**/*',route=>{
      const r=route.request(),url=new URL(r.url()),file=resolve(site,'.'+(url.pathname==='/'?'/index.html':url.pathname));
      if(url.origin===host && url.protocol==='blob:' && r.resourceType()==='image')return route.continue();
      if(url.origin===host && r.method()==='GET' && ['document','image','font','stylesheet'].includes(r.resourceType())
        && file.startsWith(site+sep) && existsSync(file))return publicCheck ? route.continue() : route.fulfill({path:file});
      issues.push([url.pathname,r.resourceType()]);return route.abort();
    });
    const page=await context.newPage();
    page.setDefaultTimeout(30000);
    page.on('pageerror',e=>issues.push(e.message.substring(0,120)));
    page.on('response',r=>{if(r.status()>=400)issues.push(r.status())});
    const go=async path=>{
      await page.goto(host+'/#'+path,{waitUntil:'domcontentloaded'});
      await page.waitForFunction(hash=>[STM.room,STM.panel].filter(Boolean).join('/')===hash,path);
    };
    async function check(slug,panel){
      await page.waitForFunction(([room,section])=>STM.panel===section && STM.room===room,[slug,panel]);
      const [font,color]=rooms[slug];
      const state=await page.evaluate(async panel=>{
        const active=panel==='menu'?menu:document.querySelector('[data-library="'+panel+'"]');
        const headline=active.querySelector(panel==='menu'?'button':'h2');
        const family=getComputedStyle(headline).fontFamily.split(',')[0];
        await document.fonts.load('32px '+family);
        const cta=active.querySelector('[data-panel=booking]');
        if(panel==='menu' && getComputedStyle(active.querySelector('button'),'::after').color !== getComputedStyle(active.querySelector('.stm-kicker')).color && app.dataset.theme==='big-screen')
          throw new Error('Channel arrows lost the cyan accent');
        return {theme:app.dataset.theme,visible:active.offsetWidth>0,font:family,
          loaded:document.fonts.check('32px '+family),color:cta ? getComputedStyle(cta).backgroundColor : null,
          overflow:drawer.scrollWidth-drawer.clientWidth,media:document.querySelectorAll('video,audio,elevenlabs-convai').length};
      },panel);
      assert.deepEqual([state.theme,state.visible,state.font,state.loaded,state.color,state.media],[slug,true,font,true,["music","photos"].includes(panel)?null:color,0],JSON.stringify({name,width,slug,panel,state}));
      assert(state.overflow<=1,JSON.stringify({name,width,slug,panel,state}));
      if(process.env.SHOTS && (width===390 && name==='webkit'||slug==='big-screen' && panel==='video')){
        await page.evaluate(async()=>{await Promise.all([...document.querySelectorAll('.stm-page:not([hidden]) img')].filter(i=>i.getBoundingClientRect().top<innerHeight).map(i=>i.decode()))});
        await page.screenshot({path:resolve(process.env.SHOTS,[name,width,slug,panel].join('-')+'.jpg'),type:'jpeg',scale:'css',quality:86});
      }
    }
    // Take the actual Live route in the sandbox, and return to that same channel.
    await go('big-screen');
    const frame=page.frameLocator('#room iframe');
    await frame.locator('.key[title="Key 2"]').click();
    for(const panel of ['video','photos','music']){
      await frame.locator('#c1 [data-panel="'+panel+'"]').click();
      await check('big-screen',panel);
      await page.click('#panelBar [data-close-panel]');
      await frame.locator('#c1').waitFor({state:'visible'});
    }
    for(const slug of Object.keys(rooms)){
      for(const panel of ['menu','video','photos','music','shows']){
        await go(slug+'/'+panel);
        await check(slug,panel);
      }
      await page.click('.stm-page[data-library="shows"] [data-panel=booking]');
      await page.waitForSelector('#booking .stm-booking[data-theme="'+slug+'"]');
      await page.click('#panelBar [data-close-panel]');
      await page.waitForFunction(()=>STM.panel==='shows');
    }
    await page.click('#panelBar [data-home]');
    await page.click('#home [data-panel=video]');
    await page.waitForSelector('[data-library=video] h2');
    assert.equal(await page.getAttribute('#app','data-theme'),null);
    assert.equal(await page.locator('[data-library=video] .stm-cta').evaluate(e=>getComputedStyle(e).backgroundColor),'rgb(240, 90, 40)');
    assert.deepEqual(issues,[]);
    console.log(name,width,'30 room panels, Live/Back, booking and neutral reset passed');
  } finally {await context.close()}
}
(async()=>{
  for(const engine of [webkit,chromium]){
    const browser=await engine.launch({args:engine===chromium?['--mute-audio']:[]});
    try {
      for(const width of (publicCheck || process.env.QUICK ? (engine===webkit?[390]:[1440]) : (engine===webkit?[390,320,1440]:[390,1440])))await run(browser,width);
    } finally {await browser.close()}
  }
})().catch(e=>{console.error(e);process.exitCode=1});
