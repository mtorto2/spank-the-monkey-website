// No browser, no third-party script. Verify that only accepted inquiries qualify as leads.
const vm = require('node:vm');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const source = readFileSync(join(__dirname,'boot.js'),'utf8');
const publicData = JSON.parse(readFileSync(join(__dirname,'content.json'),'utf8'));
for (const live of [false, true]) {
  const calls = [], events = [];
  const sandbox = {
    location: {search:'?utm_medium=social&utm_source=facebook&utm_campaign=private&fbclid=123'},
    URLSearchParams, CustomEvent: class {constructor(name,{detail}) {events.push(detail);}},
    dispatchEvent() {}, fbq(...args) {calls.push(args);}
  };
  sandbox.window = sandbox;
  vm.runInNewContext(source.replace('@@LIVE@@',String(live)).replace('@@CONTENT@@',JSON.stringify(publicData)),sandbox);
  const {STM} = sandbox;
  STM.content.shows = [
    {isoDate:'2001-04-03', venue:'Old', city:'Town, LA'},
    {isoDate:'2099-01-08', venue:'New', city:'City, LA', notes:'private'}
  ];
  const details = STM.assistantContext();
  assert.equal(details.stm_public_shows, '2099-01-08 · New · City, LA');
  assert.doesNotMatch(JSON.stringify(details),/private|agentId|formspree|utm_/);
  STM.track('landing_view');
  assert.equal(calls.length,0);
  sandbox.stmMarketingConsent = true;
  STM.room = 'barricade';
  STM.track('experience_view');
  STM.track('booking_submit_attempt');
  STM.track('booking_submit_failure');
  STM.track('booking_submit_success');
  assert.deepEqual(calls.map(args=>args.slice(0,2)),live ? [['trackCustom','ChooseExperience'],['track','Lead']] : []);
  assert.doesNotMatch(JSON.stringify(events),/private|fbclid|email|phone|agentId/);
  assert.equal(events[1].props.utm_source,'facebook');
  assert.equal(events[1].props.experience,'barricade');
  sandbox.fbq = () => {throw new Error('unavailable');};
  assert.doesNotThrow(() => STM.track('booking_submit_success'));
}

// Attribution retention across tab reloads, first experience vs active theme,
// assistant opening vs actual use, safe FormData fields, and duplicate Lead prevention.
{
  const store = new Map();
  const sessionStorage = {
    getItem: k => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: k => { store.delete(k); }
  };
  const bootWith = (search, live = true) => {
    const calls = [], events = [];
    const sandbox = {
      location: {search},
      sessionStorage,
      URLSearchParams,
      CustomEvent: class {constructor(name, {detail}) {events.push(detail);}},
      dispatchEvent() {},
      fbq(...args) {calls.push(args);}
    };
    sandbox.window = sandbox;
    vm.runInNewContext(source.replace('@@LIVE@@', String(live)).replace('@@CONTENT@@', JSON.stringify(publicData)), sandbox);
    return {sandbox, STM: sandbox.STM, calls, events};
  };

  // Plain visit writes nothing to sessionStorage.
  bootWith('');
  assert.equal(store.size, 0);

  // Allowlisted campaign link persists; unapproved values & click IDs are stripped.
  const first = bootWith('?utm_source=flyer&utm_medium=qr&utm_campaign=tear-here&fbclid=bad&gclid=bad&note=secret');
  first.STM.noteExperience('tear-here');
  first.STM.room = 'tear-here';
  first.STM.noteAssistant('opened');
  assert.equal(first.STM.attribution().assistant_opened, true);
  assert.equal(first.STM.attribution().assistant_used, false);
  assert.equal(first.STM.attribution().assistant_state, 'opened');

  // Subsequent navigation in the same tab without query params retains campaign & first_experience.
  const second = bootWith('');
  second.sandbox.stmMarketingConsent = true;
  second.STM.noteExperience('barricade'); // Must not overwrite first_experience!
  second.STM.room = 'barricade';
  assert.equal(second.STM.attribution().utm_source, 'flyer');
  assert.equal(second.STM.attribution().utm_medium, 'qr');
  assert.equal(second.STM.attribution().utm_campaign, 'tear-here');
  assert.equal(second.STM.attribution().first_experience, 'tear-here');
  assert.equal(second.STM.attribution().experience, 'barricade');
  assert.equal(second.STM.attribution().booking_theme, 'barricade');

  // Assistant actual use advances monotonically and never triggers Lead.
  second.STM.noteAssistant('requested');
  second.STM.track('booking_agent_session_requested');
  assert.equal(second.STM.attribution().assistant_used, false);
  second.STM.noteAssistant('used');
  second.STM.noteAssistant('opened'); // Must not regress.
  second.STM.track('booking_agent_draft_offered');
  assert.equal(second.STM.attribution().assistant_state, 'used');
  assert.equal(second.STM.attribution().assistant_used, true);
  assert.equal(second.calls.length, 0);

  // Returning to home sets booking_theme back to neutral while preserving first_experience.
  second.STM.room = '';
  assert.equal(second.STM.attribution().booking_theme, 'neutral');
  assert.equal(second.STM.attribution().first_experience, 'tear-here');
  second.STM.room = 'barricade';
  assert.deepEqual(JSON.parse(JSON.stringify(second.STM.inquiryAttribution())), {
    utm_source: 'flyer',
    utm_medium: 'qr',
    utm_campaign: 'tear-here',
    booking_theme: 'barricade',
    first_experience: 'tear-here',
    assistant_interaction: 'used'
  });

  // An in-flight inquiry keeps the room at submit time, even after navigating away.
  second.STM.track('booking_submit_attempt');
  second.STM.room = 'big-screen';
  assert.equal(second.STM.track('booking_submit_success', {conversionId: 'sub_1'}), true);
  assert.equal(second.calls.find(c => c[1] === 'Lead')[2].booking_theme, 'barricade');
  assert.equal(second.STM.track('booking_submit_success', {conversionId: 'sub_1'}), false);
  assert.equal(second.calls.filter(c => c[1] === 'Lead').length, 1);
  assert.equal(second.events.filter(e => e.eventName === 'booking_submit_success').length, 1);
  assert.doesNotMatch(JSON.stringify([second.events, second.calls, [...store.entries()]]), /bad|secret|fbclid|gclid/);

  // Tampered sessionStorage values are rejected on reload.
  store.set('stm-attribution-v2', JSON.stringify({
    campaigns: {utm_source: 'evil', utm_campaign: 'facebook', fbclid: '123'},
    first_experience: 'not-a-room',
    assistant_state: 'hacked'
  }));
  const clean = bootWith('');
  assert.deepEqual(JSON.parse(JSON.stringify(clean.STM.inquiryAttribution())), {
    booking_theme: 'neutral',
    first_experience: 'none',
    assistant_interaction: 'none'
  });
}
console.log('Local event, attribution and consent checks passed');
