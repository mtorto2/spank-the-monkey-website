// No browser and no network. Checks the release origins and the assistant's draft rules.
const vm = require('node:vm');
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const read = name => readFileSync(join(__dirname, name), 'utf8');
const content = {...JSON.parse(read('content.json')), shows: []};

function boot(live, origin = '') {
  const sandbox = {location: {search: '', origin}, URLSearchParams};
  sandbox.window = sandbox;
  vm.runInNewContext(read('boot.js').replace('@@LIVE@@', () => live).replace('@@CONTENT@@', () => JSON.stringify(content)), sandbox);
  return sandbox.STM;
}

// Evaluate the same expression the candidate build writes into the page.
const check = execFileSync('python3', ['-B', '-c', 'import build; print(build.live_check())'], {cwd: __dirname, encoding: 'utf8'});
for (const [origin, expected] of [
  ['https://spankthemonkeyrocks.com', true],
  ['https://www.spankthemonkeyrocks.com', true],
  ['http://spankthemonkeyrocks.com', false],
  ['http://www.spankthemonkeyrocks.com', false],
  ['https://spankthemonkeyrocks.com:8443', false],
  ['https://staging.spankthemonkeyrocks.com', false],
  ['https://spankthemonkeyrocks.com.example.invalid', false],
  ['https://notspankthemonkeyrocks.com', false],
  ['null', false]
]) assert.equal(boot(check, origin).live, expected, origin);

const stm = boot('true');
assert.deepEqual(Object.keys(stm.assistantContext()).sort(), ['stm_booking_email', 'stm_public_shows', 'stm_records']);

const types = ['Venue show', 'Festival', 'Other'];
const limits = {contact_name: 120, phone: 40, venue_city: 160, production_notes: 1000};
const clean = input => JSON.parse(JSON.stringify(stm.cleanBookingDraft(input, limits, types)));
assert.deepEqual(clean({
  contact_name: '  Example \n Buyer ', phone: '(318) 555-0100 ext 4', event_date: '2099-02-28',
  venue_city: 'Example‮ Hall', event_type: 'festival', production_notes: 'PA needed\r\nLoad-in at noon'
}), {values: {
  contact_name: 'Example Buyer', phone: '(318) 555-0100 ext 4', event_date: '2099-02-28',
  venue_city: 'Example Hall', event_type: 'Festival', production_notes: 'PA needed\nLoad-in at noon'
}, rejected: []});
// Unknown keys are dropped without a report. Bad values are named and never echoed.
assert.deepEqual(clean({
  email: 'buyer@example.invalid', set_length: '90', _gotcha: 'x', contact_name: {name: 'x'}, phone: 'call me',
  event_date: '2099-02-30', venue_city: 'x'.repeat(161), event_type: 'Wedding', production_notes: 'x'.repeat(1001)
}), {values: {}, rejected: ['contact_name', 'phone', 'event_date', 'venue_city', 'event_type', 'production_notes']});
for (const date of ['2001-01-01', 'tomorrow', '2099-1-1', '2099-13-01']) assert.deepEqual(clean({event_date: date}).rejected, ['event_date'], date);
for (const empty of [null, undefined, 'text', 7, [], {}, {contact_name: ' ', phone: '', event_date: null}]) {
  assert.deepEqual(clean(empty), {values: {}, rejected: []});
}
assert.deepEqual(clean(Object.create({contact_name: 'Inherited'})), {values: {}, rejected: []});

// Graceful behavior when shows/albums/limits are absent or empty.
const bareSandbox = {location: {search: '', origin: 'https://spankthemonkeyrocks.com'}, URLSearchParams};
bareSandbox.window = bareSandbox;
vm.runInNewContext(read('boot.js').replace('@@LIVE@@', () => 'true').replace('@@CONTENT@@', () => JSON.stringify({})), bareSandbox);
assert.deepEqual(JSON.parse(JSON.stringify(bareSandbox.STM.upcoming())), []);
assert.deepEqual(JSON.parse(JSON.stringify(bareSandbox.STM.assistantContext())), {
  stm_booking_email: 'Booking@SpankTheMonkeyRocks.com',
  stm_public_shows: 'No public dates posted',
  stm_records: 'No records listed',
});
assert.deepEqual(JSON.parse(JSON.stringify(bareSandbox.STM.cleanBookingDraft({contact_name: 'Buyer', event_type: 'Festival'}))), {
  values: {contact_name: 'Buyer'}, rejected: ['event_type']
});

// Public site sources must never hardcode a private branch ID, signed URL, or API key.
for (const file of ['content.json', 'boot.js', 'booking.html', 'build.py']) {
  const source = read(file);
  assert.doesNotMatch(source, /agtbrch_[A-Za-z0-9]{8,}/, file + ' must not pin a branch ID');
  assert.doesNotMatch(source, /conversation_signature=|sk_[A-Za-z0-9]{10,}/, file + ' must not contain signed URLs or keys');
}

// Stage check and booking page must stay aligned on client tool reply prefixes.
const bookingHtml = read('booking.html');
const stageCheck = read('agent/stage_check.cjs');
for (const phrase of [
  'Shown on the page for the visitor to check:',
  'Not shown. The visitor has not allowed form suggestions. They can tick the box above the assistant button or type the details into the form.',
  'Nothing new to show.'
]) {
  assert.ok(bookingHtml.includes(phrase), 'booking.html missing ' + phrase);
  assert.ok(stageCheck.includes(phrase), 'stage_check.cjs missing ' + phrase);
}

console.log('Booking origin, context, branch-safety and draft checks passed');
