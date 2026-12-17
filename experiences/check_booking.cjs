// Candidate booking checks at the real origins. Every request is answered from disk or a mock,
// so nothing reaches the site, Formspree, unpkg or ElevenLabs.
// Build first with: python3 experiences/build.py --candidate
const {chromium, webkit} = require('playwright');
const {existsSync} = require('node:fs');
const {resolve, sep} = require('node:path');
const assert = require('node:assert/strict');
const site = resolve(__dirname, 'build/candidate');
const APEX = 'https://spankthemonkeyrocks.com', WWW = 'https://www.spankthemonkeyrocks.com';
const FORM = 'https://formspree.io/f/myeyyvae';
const WIDGET = 'https://unpkg.com/@elevenlabs/convai-widget-embed@0.33.1/dist/index.js';
const buyer = {contact_name: 'Example Buyer', email: 'buyer@example.invalid'};
const visible = {event_date: '2027-10-10', venue_city: 'Example Hall', event_type: 'Festival'};
const offer = {contact_name: 'Suggested Person', phone: '318-555-0100', event_date: '2027-11-12',
  venue_city: 'Suggested Club, Monroe, LA', event_type: 'casino', production_notes: 'Needs PA <b>and</b> lights'};
// Follows the real @elevenlabs/convai-widget-core 0.33.1 contract:
// agent-id takes precedence over signed-url; elevenlabs-convai:call dispatches
// a bubbling, composed event whose detail.config the page may mutate.
const stub = `customElements.define('elevenlabs-convai', class extends HTMLElement {
  connectedCallback() {
    window.widgets = (window.widgets || 0) + 1;
    this.addEventListener('elevenlabs-agent:expand', e => { window.collapsed = e.detail.action; });
  }
  disconnectedCallback() { window.ended = (window.ended || 0) + 1; }
  start() {
    const attrs = {
      agentId: this.getAttribute('agent-id'),
      signedUrl: this.getAttribute('signed-url'),
      overrideTextOnly: this.getAttribute('override-text-only'),
      dynamicVariables: this.getAttribute('dynamic-variables')
    };
    const config = {
      connectionSource: attrs.agentId ? 'agent-id' : (attrs.signedUrl ? 'signed-url' : 'none'),
      dynamicVariables: attrs.dynamicVariables ? JSON.parse(attrs.dynamicVariables) : undefined,
      textOnly: attrs.overrideTextOnly === 'true',
      overrides: { conversation: { textOnly: attrs.overrideTextOnly === 'true' ? true : undefined } },
      clientTools: { existingVendorTool: () => 'ok' }
    };
    const event = new CustomEvent('elevenlabs-convai:call', {bubbles: true, composed: true, detail: {config}});
    this.dispatchEvent(event);
    this.lastConfig = event.detail.config;
    this.tools = event.detail.config.clientTools || {};
  }
});`;
const json = (status, body) => ({status, contentType: 'application/json', headers: {'access-control-allow-origin': '*'}, body: JSON.stringify(body)});
const accepted = json(200, {ok: true, next: '/thanks'});

async function open(browser, origin, {width = 390, reply = () => accepted, widget = true, query = '', hash = '#booking', path = '/', consent = true, init = null} = {}) {
  const context = await browser.newContext({
    viewport: {width, height: width < 600 ? 844 : 900}, colorScheme: 'dark', isMobile: width < 600, hasTouch: width < 600,
    deviceScaleFactor: width < 600 ? 2 : 1, locale: 'en-US', timezoneId: 'America/Chicago', serviceWorkers: 'block'
  });
  const log = {posts: [], widget: 0, unexpected: [], errors: []};
  const pendingRoutes = [];
  await context.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.href === FORM && request.method() === 'POST') {
      log.posts.push(request.postData() || '');
      const answer = await reply(log.posts.length);
      return answer ? route.fulfill(answer) : route.abort('failed');
    }
    if (url.href === WIDGET) {
      log.widget++;
      if (widget === 'broken') {
        return route.fulfill({contentType: 'text/javascript', headers: {'access-control-allow-origin': '*'}, body: 'window.brokenWidgetScript = true;'});
      }
      if (widget === 'hang' && log.widget === 1) {
        return new Promise(done => pendingRoutes.push(() => route.abort('aborted').catch(() => {}).finally(done)));
      }
      return widget === true || (typeof widget === 'number' && log.widget > widget) || (widget === 'hang' && log.widget > 1)
        ? route.fulfill({contentType: 'text/javascript', headers: {'access-control-allow-origin': '*'}, body: stub}) : route.abort('failed');
    }
    const rel = url.pathname.endsWith('/') ? url.pathname + 'index.html' : url.pathname;
    const file = resolve(site, '.' + rel);
    if (url.origin === origin && file.startsWith(site + sep) && existsSync(file)) return route.fulfill({path: file});
    if (!url.pathname.endsWith('favicon.ico')) log.unexpected.push(url.origin);
    return route.abort();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  page.on('pageerror', error => log.errors.push(error.message));
  await page.clock.install({time: new Date('2026-12-15T17:00:00Z')});
  await page.addInitScript((marketingConsent) => {
    window.events = [];
    addEventListener('spank:track', event => events.push(event.detail));
    window.stmMarketingConsent = marketingConsent;
    window.pixel = [];
    window.fbq = (...args) => pixel.push(args);
  }, consent);
  if (init) await page.addInitScript(init);
  await page.goto(origin + path + query + hash);
  await page.waitForSelector('#booking:not([hidden])');
  const releasePending = async () => { while (pendingRoutes.length) await pendingRoutes.pop()(); };
  return {page, context, log, releasePending, async finish() {
    const said = await page.evaluate(() => JSON.stringify([events, pixel]));
    assert.doesNotMatch(said, /Example|Suggested|buyer@|318-555|2027-1|Needs PA/, 'analytics carries no visitor detail');
    assert.deepEqual(log.unexpected, []);
    assert.deepEqual(log.errors, []);
    await releasePending();
    await context.close();
  }};
}
const text = (page, part) => page.locator(part).innerText();
const count = (page, name) => page.evaluate(name => events.filter(event => event.eventName === name).length, name);
async function toReview(page) {
  await page.fill('[name=event_date]', visible.event_date);
  await page.selectOption('[name=event_type]', visible.event_type);
  await page.fill('[name=venue_city]', visible.venue_city);
  await page.click('[data-next=contact]');
  await page.fill('[name=contact_name]', buyer.contact_name);
  await page.fill('[name=email]', buyer.email);
  await page.click('[data-next=review]');
}
const shot = (page, name) => process.env.SHOTS
  && page.screenshot({path: resolve(process.env.SHOTS, `${page.context().browser().browserType().name()}-${name}.png`)});

const tests = {
  async 'other origins stay inert'(browser) {
    for (const origin of ['http://spankthemonkeyrocks.com', 'https://staging.spankthemonkeyrocks.com', 'https://spankthemonkeyrocks.com.example.invalid']) {
      const {page, log, finish} = await open(browser, origin);
      assert.equal(await page.evaluate(() => STM.live), false, origin);
      await toReview(page);
      assert(await page.isDisabled('[data-submit]') && await page.isDisabled('[data-open-agent]') && await page.isDisabled('[data-draft-consent]'));
      await page.evaluate(() => document.querySelector('.stm-booking form').requestSubmit());
      assert.deepEqual([log.posts.length, log.widget], [0, 0]);
      await finish();
    }
  },
  async 'www accepts one inquiry however often it is tapped'(browser) {
    let release;
    const held = new Promise(done => { release = done; });
    const {page, log, finish} = await open(browser, WWW, {reply: () => held.then(() => accepted)});
    await toReview(page);
    await page.evaluate(() => {
      const form = document.querySelector('.stm-booking form');
      for (let i = 0; i < 3; i++) form.requestSubmit();
    });
    assert.match(await text(page, '[data-status]'), /Sending/);
    assert.equal(await count(page, 'booking_submit_success'), 0);
    release();
    await page.waitForSelector('[data-status][data-kind=success]');
    assert.match(await text(page, '[data-status]'), /not booked until the band confirms/);
    await page.evaluate(() => document.querySelector('.stm-booking form').requestSubmit());
    assert.equal(log.posts.length, 1);
    for (const value of [...Object.values(visible), ...Object.values(buyer)]) assert(log.posts[0].includes(value), 'missing ' + value);
    assert.equal(await count(page, 'booking_submit_success'), 1);
    assert.deepEqual(await page.evaluate(() => [sessionStorage.length, pixel.filter(args => args[1] === 'Lead').length]), [0, 1]);
    assert.equal(log.widget, 0, 'the form never loads the assistant');
    await shot(page, 'sent');
    await finish();
  },
  async 'refusals and lost replies recover without a false claim'(browser) {
    const replies = [
      json(422, {error: 'x', errors: [{field: 'email', code: 'TYPE_EMAIL', message: '<img src=x>'}, {field: 'nope', message: 'x'}]}),
      json(429, {error: 'x'}), null, json(500, {}), json(200, {}), accepted
    ];
    const {page, log, finish} = await open(browser, APEX, {reply: number => replies[number - 1]});
    const send = async pattern => {
      await page.click('[data-submit]');
      await page.waitForFunction(() => !document.querySelector('[data-submit]').disabled);
      assert.match(await text(page, '[data-status]'), pattern);
      const {top, bottom} = await page.evaluate(() => document.querySelector('[data-status]').getBoundingClientRect().toJSON());
      assert(top >= 46 && bottom <= 844, 'the outcome is on screen');
      assert.equal(await page.inputValue('[name=email]'), buyer.email);
    };
    await toReview(page);
    await send(/not sent\. Please check: email\./);
    assert.equal(await page.getAttribute('[name=email]', 'aria-invalid'), 'true');
    assert(await page.isVisible('[data-step=contact]'));
    await page.click('[data-next=review]');
    await send(/was not sent/);
    assert.equal(await text(page, '[data-submit]'), 'Send inquiry');
    for (let i = 0; i < 3; i++) {
      await send(/could not confirm/);
      assert.equal(await text(page, '[data-submit]'), 'Send again');
    }
    await shot(page, 'unconfirmed');
    await page.reload();
    await page.waitForSelector('#booking:not([hidden])');
    assert.match(await text(page, '[data-status]'), /could not confirm/, 'the warning survives a reload');
    assert.equal(await page.evaluate(() => sessionStorage.getItem('stm-booking-attempt-v1')), '1');
    await page.click('[data-return]');
    assert(await page.isVisible('[data-step=review]'));
    assert.match(await text(page, '[data-status]'), /could not confirm/);
    await page.context().setOffline(true);
    await page.click('[data-submit]');
    assert.match(await text(page, '[data-status]'), /offline/);
    assert.equal(log.posts.length, 5);
    await page.context().setOffline(false);
    assert.equal(await count(page, 'booking_submit_success'), 0);
    await page.click('[data-submit]');
    await page.waitForSelector('[data-status][data-kind=success]');
    assert.equal(log.posts.length, 6);
    await finish();
  },
  async 'a stalled reply or a filled trap is never called sent'(browser) {
    const {page, log, finish} = await open(browser, APEX, {reply: number => number === 1 ? new Promise(() => {}) : accepted});
    await toReview(page);
    await page.click('[data-submit]');
    await page.clock.fastForward(21000);
    await page.waitForFunction(() => !document.querySelector('[data-submit]').disabled);
    assert.match(await text(page, '[data-status]'), /could not confirm/);
    await page.evaluate(() => { document.querySelector('[name=_gotcha]').value = 'autofill'; });
    await page.click('[data-submit]');
    await page.waitForFunction(() => !document.querySelector('[data-submit]').disabled);
    assert.match(await text(page, '[data-status]'), /could not confirm/);
    assert.equal(log.posts.length, 2);
    assert.equal(await count(page, 'booking_submit_success'), 0);
    await finish();
  },
  async 'the assistant only offers details the visitor then adds'(browser) {
    const {page, log, finish} = await open(browser, APEX);
    const call = input => page.evaluate(input => document.querySelector('elevenlabs-convai').tools.offer_booking_draft(input), input);
    const values = () => page.evaluate(() => Object.fromEntries(new FormData(document.querySelector('.stm-booking form'))));
    assert.match(await text(page, '[data-agent]'), /send the form or email us.*can’t send an inquiry, arrange a callback or confirm a date/);
    assert.equal(await page.isChecked('[data-draft-consent]'), false);
    const notice = page.locator('#stm-ai-disclosure');
    assert(await notice.isVisible());
    assert.match(await notice.innerText(), /recording.*ElevenLabs.*model providers.*browser ID/i);
    assert.equal(await page.getAttribute('[data-open-agent]', 'aria-describedby'), 'stm-ai-disclosure');
    await page.fill('[name=venue_city]', visible.venue_city);
    assert.equal(log.widget, 0);
    await page.click('[data-open-agent]');
    await page.waitForFunction(() => window.widgets === 1);
    const element = page.locator('elevenlabs-convai');
    assert.equal(await element.getAttribute('signed-url'), null);
    assert.equal(await element.getAttribute('override-text-only'), null);
    assert.deepEqual(Object.keys(JSON.parse(await element.getAttribute('dynamic-variables'))).sort(), ['stm_booking_email', 'stm_public_shows', 'stm_records']);
    assert.deepEqual(await element.evaluate(node => { node.start(); return Object.keys(node.tools).sort(); }), ['existingVendorTool', 'offer_booking_draft']);

    const before = await values();
    assert.match(await call(offer), /^Not shown/);
    assert(await page.isHidden('[data-draft]'));
    await page.check('[data-draft-consent]');
    assert(await page.isHidden('[data-draft]'), 'a refused offer is not kept');
    const answer = await call({...offer, email: 'x@example.invalid', set_length: '90'});
    // The agent prompt branches on how these replies begin. Change both together.
    assert.match(answer, /^Shown on the page for the visitor to check: .*Nothing was added to the form and nothing was sent/);
    assert.doesNotMatch(answer, /Suggested|318|2027|Needs PA|example/i);
    assert.deepEqual(await values(), before, 'an offer never changes the form');
    assert.equal(await page.evaluate(() => window.collapsed), 'collapse');
    assert.equal(await page.locator('[data-draft-list] input').count(), 6);
    assert.equal(await page.isChecked('[data-draft-list] [value=venue_city]'), false, 'replacing an answer needs a tap');
    assert.match(await text(page, '[data-draft-list]'), /Replaces: Example Hall/);
    assert.match(await text(page, '[data-draft-list]'), /<b>and<\/b>/, 'shown as text');
    assert.doesNotMatch(await page.evaluate(() => JSON.stringify({...sessionStorage, ...localStorage})), /Suggested|318-555/);
    await shot(page, 'draft');

    // Manual uncheck survives an unrelated edit; typing into a field unchecks its suggestion.
    await page.uncheck('[data-draft-list] [value=phone]');
    await page.fill('[name=event_date]', visible.event_date);
    assert.equal(await page.isChecked('[data-draft-list] [value=event_date]'), false);
    assert.equal(await page.isChecked('[data-draft-list] [value=phone]'), false, 'manual uncheck survives unrelated form edit');
    await page.check('[data-draft-list] [value=phone]');
    await page.click('[data-draft-add]');
    assert.deepEqual(await values(), {...before, event_date: visible.event_date, venue_city: visible.venue_city, event_type: 'Casino',
      contact_name: offer.contact_name, phone: offer.phone, production_notes: offer.production_notes});
    assert(await page.isVisible('[data-step=contact]'), 'the visitor still supplies the email');
    assert.match(await text(page, '[data-status]'), /Nothing has been sent/);

    assert.match(await call({phone: offer.phone}), /^Nothing new to show/);
    assert.match(await call({phone: '318-555-0199', event_date: 'soon'}), /Not usable: event date\./);
    await page.click('[data-draft-discard]');
    assert.equal((await values()).phone, offer.phone);
    await call({phone: '318-555-0199'});
    await page.uncheck('[data-draft-consent]');
    assert(await page.isHidden('[data-draft]'), 'withdrawing consent clears pending details');
    await page.fill('[name=email]', buyer.email);
    await page.click('[data-return]');
    assert(await page.isVisible('[data-step=review]'));
    assert.equal(log.posts.length, 0, 'the assistant never sends');

    await page.click('[data-close-panel]');
    await page.waitForFunction(() => window.ended === 1);
    assert.equal(await page.locator('elevenlabs-convai').count(), 0, 'leaving ends the session');
    await page.evaluate(() => { location.hash = '#booking'; });
    await page.click('[data-open-agent]');
    await page.waitForFunction(() => window.widgets === 2);
    await page.click('[data-open-agent]');
    await page.waitForFunction(() => window.ended === 2);
    assert.equal(log.widget, 1, 'the loader runs once');
    await page.click('[data-return]');
    await page.click('[data-submit]');
    await page.waitForSelector('[data-status][data-kind=success]');
    assert(log.posts[0].includes(offer.phone));
    await finish();
  },
  async 'the form survives a blocked, broken, or stalled assistant and an incapable host'(browser) {
    const {page, log, finish} = await open(browser, WWW, {widget: 1});
    await page.click('[data-open-agent]');
    await page.waitForSelector('[data-widget] a');
    assert.match(await text(page, '[data-agent-status]'), /did not load\. The form still works/);
    await page.click('[data-open-agent]');
    await page.waitForFunction(() => window.widgets === 1);
    await toReview(page);
    await page.click('[data-submit]');
    await page.waitForSelector('[data-status][data-kind=success]');
    assert.deepEqual([log.posts.length, log.widget], [1, 2]);
    await finish();

    // Script returns 200 but never registers elevenlabs-convai -> honest fallback, no crash.
    const broken = await open(browser, APEX, {widget: 'broken'});
    await broken.page.click('[data-open-agent]');
    await broken.page.waitForSelector('[data-widget] a');
    assert.match(await text(broken.page, '[data-agent-status]'), /did not load\. The form still works/);
    await broken.finish();

    // Script hangs past 12s -> timeout fallback, and retry succeeds cleanly.
    const hung = await open(browser, APEX, {widget: 'hang'});
    await hung.page.click('[data-open-agent]');
    assert.match(await text(hung.page, '[data-agent-status]'), /Loading AI assistant/);
    await hung.page.clock.fastForward(13000);
    await hung.page.waitForSelector('[data-widget] a');
    assert.match(await text(hung.page, '[data-agent-status]'), /did not load\. The form still works/);
    await hung.releasePending();
    await hung.page.click('[data-open-agent]');
    await hung.page.waitForFunction(() => window.widgets === 1);
    await hung.finish();

    // Incapable browser (no WebSocket) -> assistant disabled cleanly, form still submits.
    const incapable = await open(browser, APEX, {init: () => { window.WebSocket = undefined; }});
    assert(await incapable.page.isDisabled('[data-open-agent]'));
    assert(await incapable.page.isDisabled('[data-draft-consent]'));
    assert.match(await text(incapable.page, '[data-agent-status]'), /cannot run the AI assistant/);
    await toReview(incapable.page);
    await incapable.page.click('[data-submit]');
    await incapable.page.waitForSelector('[data-status][data-kind=success]');
    await incapable.finish();
  },
  async 'isolated branch test mode targets staged branches without exposing public URL hooks'(browser) {
    // URL query parameters must never hijack or pin a branch on the public site.
    const pub = await open(browser, APEX, {
      query: '?branch_id=agtbrch_fake999&signed_url=wss%3A%2F%2Fapi.elevenlabs.io%2Fv1%2Fconvai%2Fconversation&text_only=true'
    });
    await pub.page.click('[data-open-agent]');
    await pub.page.waitForFunction(() => window.widgets === 1);
    const pubState = await pub.page.evaluate(() => {
      const node = document.querySelector('elevenlabs-convai');
      node.start();
      return {
        agentId: node.getAttribute('agent-id'),
        signedUrl: node.getAttribute('signed-url'),
        overrideTextOnly: node.getAttribute('override-text-only'),
        connectionSource: node.lastConfig.connectionSource,
        branchId: node.lastConfig.branchId ?? null,
        textOnly: node.lastConfig.textOnly
      };
    });
    assert.equal(pubState.connectionSource, 'agent-id');
    assert.equal(pubState.signedUrl, null);
    assert.equal(pubState.overrideTextOnly, null);
    assert.equal(pubState.branchId, null);
    assert.equal(pubState.textOnly, false);
    await pub.finish();

    // Valid ephemeral in-memory test config: omits agent-id when signed-url is set (0.33.1 contract),
    // enforces text-only, supports omitting context and tools for old-widget/incapable-host gates.
    const staged = await open(browser, APEX, {
      init: () => {
        window.STM_ASSISTANT_TEST = {
          signedUrl: 'wss://api.elevenlabs.io/v1/convai/conversation?agent_id=agent_test&conversation_signature=sig_test',
          branchId: 'agtbrch_testbranch01',
          textOnly: true,
          includeContext: false,
          registerTools: false
        };
      }
    });
    await staged.page.click('[data-open-agent]');
    await staged.page.waitForFunction(() => window.widgets === 1);
    const stagedState = await staged.page.evaluate(() => {
      const node = document.querySelector('elevenlabs-convai');
      node.start();
      return {
        agentId: node.getAttribute('agent-id'),
        signedUrl: node.getAttribute('signed-url'),
        overrideTextOnly: node.getAttribute('override-text-only'),
        dynamicVariablesAttr: node.getAttribute('dynamic-variables'),
        connectionSource: node.lastConfig.connectionSource,
        branchId: node.lastConfig.branchId,
        textOnly: node.lastConfig.textOnly,
        overrideConvTextOnly: node.lastConfig.overrides?.conversation?.textOnly,
        hasDynamicVarsInConfig: 'dynamicVariables' in node.lastConfig && node.lastConfig.dynamicVariables !== undefined,
        hasOfferTool: Object.hasOwn(node.tools, 'offer_booking_draft')
      };
    });
    assert.equal(stagedState.agentId, null, 'agent-id must be omitted so 0.33.1 uses signed-url');
    assert.match(stagedState.signedUrl, /^wss:\/\/api\.elevenlabs\.io\/v1\/convai\/conversation/);
    assert.equal(stagedState.connectionSource, 'signed-url');
    assert.equal(stagedState.overrideTextOnly, 'true');
    assert.equal(stagedState.dynamicVariablesAttr, null);
    assert.equal(stagedState.branchId, 'agtbrch_testbranch01');
    assert.equal(stagedState.textOnly, true);
    assert.equal(stagedState.overrideConvTextOnly, true);
    assert.equal(stagedState.hasDynamicVarsInConfig, false);
    assert.equal(stagedState.hasOfferTool, false);
    await staged.finish();

    // Untrusted signedUrl / malformed branchId in STM_ASSISTANT_TEST are rejected.
    const evil = await open(browser, APEX, {
      init: () => {
        window.STM_ASSISTANT_TEST = {
          signedUrl: 'wss://evil.example/v1/convai/conversation',
          branchId: 'not-a-branch'
        };
      }
    });
    await evil.page.click('[data-open-agent]');
    await evil.page.waitForFunction(() => window.widgets === 1);
    const evilState = await evil.page.evaluate(() => {
      const node = document.querySelector('elevenlabs-convai');
      node.start();
      return {
        signedUrl: node.getAttribute('signed-url'),
        connectionSource: node.lastConfig.connectionSource,
        branchId: node.lastConfig.branchId ?? null
      };
    });
    assert.equal(evilState.signedUrl, null);
    assert.equal(evilState.connectionSource, 'agent-id');
    assert.equal(evilState.branchId, null);
    await evil.finish();
  },
  async 'the chat can cover the screen and the page never scrolls sideways'(browser) {
    for (const width of [320, 390, 1440]) {
      const {page, finish} = await open(browser, APEX, {width});
      await page.click('[data-open-agent]');
      await page.waitForFunction(() => window.widgets === 1);
      await page.check('[data-draft-consent]');
      await page.evaluate(offer => { const node = document.querySelector('elevenlabs-convai'); node.start(); node.tools.offer_booking_draft(offer); }, offer);
      await page.clock.runFor(400);
      assert.equal(await page.evaluate(() => window.collapsed ?? null), width < 768 ? 'collapse' : null, 'collapse only below 768px');
      // The vendor host is position: fixed; inset: 0. An ancestor transform would shrink it to the card.
      const box = await page.evaluate(() => {
        const node = document.querySelector('elevenlabs-convai');
        node.style.cssText = 'position:fixed;inset:0';
        const {x, y, width, height} = node.getBoundingClientRect();
        node.style.cssText = '';
        return [x, y, width - innerWidth, height - innerHeight];
      });
      assert.deepEqual(box, [0, 0, 0, 0]);
      assert.equal(await page.evaluate(() => drawer.scrollWidth > drawer.clientWidth), false);
      await shot(page, 'assistant-' + width);
      await finish();
    }
  },
  async 'room themes, campaign links, assistant open vs use, consent denial and safe attribution'(browser) {
    // 1. Direct room booking campaign redirect (/booking/?utm_...#barricade) retains UTMs & sets theme.
    const {page, log, finish} = await open(browser, APEX, {
      path: '/booking/',
      query: '?utm_source=facebook&utm_medium=paid_social&utm_campaign=barricade&fbclid=blockedclick&evil=freetext',
      hash: '#barricade'
    });
    assert.equal(await page.getAttribute('.stm-booking', 'data-theme'), 'barricade');
    assert.equal(await page.getAttribute('#drawer', 'data-booking-theme'), 'barricade');
    await page.fill('[name=event_date]', visible.event_date);
    await page.selectOption('[name=event_type]', visible.event_type);
    await page.fill('[name=venue_city]', visible.venue_city);

    // 2. Navigating without query params to another room retains campaign + first_experience + shared draft.
    await page.goto(APEX + '/#liner-notes/booking');
    await page.waitForSelector('#booking:not([hidden])');
    assert.equal(await page.getAttribute('.stm-booking', 'data-theme'), 'liner-notes');
    assert.equal(await page.inputValue('[name=venue_city]'), visible.venue_city);
    const attrMid = await page.evaluate(() => STM.attribution());
    assert.equal(attrMid.utm_source, 'facebook');
    assert.equal(attrMid.utm_medium, 'paid_social');
    assert.equal(attrMid.utm_campaign, 'barricade');
    assert.equal(attrMid.first_experience, 'barricade');
    assert.equal(attrMid.booking_theme, 'liner-notes');

    // 3. Direct neutral booking resets theme to neutral while preserving draft & first_experience.
    await page.evaluate(() => { location.hash = '#booking'; });
    await page.waitForFunction(() => document.querySelector('.stm-booking').dataset.theme === 'neutral');
    assert.equal(await page.inputValue('[name=venue_city]'), visible.venue_city);
    assert.equal(await page.evaluate(() => STM.attribution().first_experience), 'barricade');
    assert.equal(await page.evaluate(() => STM.attribution().booking_theme), 'neutral');

    // 4. Switch to House Lights Down, open assistant WITHOUT starting conversation -> opened != used.
    await page.evaluate(() => { location.hash = '#house-lights-down/booking'; });
    await page.waitForFunction(() => document.querySelector('.stm-booking').dataset.theme === 'house-lights-down');
    await page.click('[data-open-agent]');
    await page.waitForFunction(() => window.widgets === 1);
    const openedState = await page.evaluate(() => STM.attribution());
    assert.equal(openedState.assistant_opened, true);
    assert.equal(openedState.assistant_used, false);
    assert.equal(openedState.assistant_state, 'opened');
    assert.equal(await page.evaluate(() => pixel.filter(a => a[1] === 'Lead').length), 0);

    // Verify fixed chat host is never trapped in any room theme.
    const fixedBox = await page.evaluate(() => {
      const node = document.querySelector('elevenlabs-convai');
      node.style.cssText = 'position:fixed;inset:0';
      const {x, y, width, height} = node.getBoundingClientRect();
      node.style.cssText = '';
      return [x, y, width - innerWidth, height - innerHeight];
    });
    assert.deepEqual(fixedBox, [0, 0, 0, 0]);

    // 5. A connection request alone proves neither a conversation nor a lead.
    await page.evaluate(() => document.querySelector('elevenlabs-convai').start());
    const usedState = await page.evaluate(() => STM.attribution());
    assert.equal(usedState.assistant_used, false);
    assert.equal(usedState.assistant_state, 'requested');
    assert.equal(await count(page, 'booking_agent_session_requested'), 1);
    assert.equal(await page.evaluate(() => pixel.filter(a => a[1] === 'Lead').length), 0);
    await page.click('[data-open-agent]'); // close assistant

    // 6. Submit and verify single Lead + safe FormData attribution + zero click IDs / free text.
    await page.click('[data-next=contact]');
    await page.fill('[name=contact_name]', buyer.contact_name);
    await page.fill('[name=email]', buyer.email);
    await page.click('[data-next=review]');
    await page.click('[data-submit]');
    await page.waitForSelector('[data-status][data-kind=success]');
    assert.equal(log.posts.length, 1);
    assert.equal(await count(page, 'booking_submit_success'), 1);
    const leads = await page.evaluate(() => pixel.filter(a => a[1] === 'Lead'));
    assert.equal(leads.length, 1);
    assert.equal(leads[0][2].first_experience, 'barricade');
    assert.equal(leads[0][2].booking_theme, 'house-lights-down');
    assert.equal(leads[0][2].utm_source, 'facebook');
    assert.equal(leads[0][2].assistant_state, 'requested');
    assert.equal(leads[0][2].assistant_used, false);
    assert.match(log.posts[0], /name="booking_theme"[\r\n]+house-lights-down/);
    assert.match(log.posts[0], /name="first_experience"[\r\n]+barricade/);
    assert.match(log.posts[0], /name="assistant_interaction"[\r\n]+requested/);
    assert.match(log.posts[0], /name="utm_source"[\r\n]+facebook/);
    assert.doesNotMatch(log.posts[0], /blockedclick|freetext|fbclid/);
    assert.doesNotMatch(await page.evaluate(() => JSON.stringify([events, pixel])), /blockedclick|freetext|fbclid/);
    await finish();

    // 7. Consent denial keeps pixel completely dormant even on accepted submission.
    const denied = await open(browser, WWW, {
      query: '?utm_source=flyer&utm_medium=qr&utm_campaign=tear-here',
      hash: '#tear-here/booking',
      consent: false
    });
    assert.equal(await denied.page.getAttribute('.stm-booking', 'data-theme'), 'tear-here');
    await toReview(denied.page);
    await denied.page.click('[data-submit]');
    await denied.page.waitForSelector('[data-status][data-kind=success]');
    assert.equal(denied.log.posts.length, 1);
    assert.equal(await count(denied.page, 'booking_submit_success'), 1);
    assert.equal(await denied.page.evaluate(() => pixel.length), 0, 'pixel stays dormant without consent');
    await denied.finish();
  }
};

(async () => {
  assert(existsSync(resolve(site, 'index.html')), 'Run python3 experiences/build.py --candidate first');
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch({args: engine === chromium ? ['--mute-audio'] : [],
      env: {...process.env, PULSE_SERVER: 'unix:/nonexistent', GST_AUDIO_SINK: 'fakesink'}});
    try {
      for (const [name, run] of Object.entries(tests)) {
        await run(browser);
        console.log(engine.name(), name, 'OK');
      }
    } finally { await browser.close(); }
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
