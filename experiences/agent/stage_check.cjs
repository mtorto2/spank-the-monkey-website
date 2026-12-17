#!/usr/bin/env node
/**
 * Safe text-only staged-branch check for the Spank The Monkey booking assistant.
 *
 * Default (--dry-run): 100% offline, zero credits, zero network. Runs the exact
 * ElevenLabs ConvAI WebSocket protocol against an in-process loopback mock server
 * using the real STM.assistantContext() and STM.cleanBookingDraft() from boot.js.
 *
 * Live (--live --confirm-credit-spend): ONLY after explicit approval for metered
 * text-only credits. Resolves the 0%-traffic review branch at runtime (never
 * hardcoded in files), mints an ephemeral signed URL in memory, enforces
 * text_only=true over WebSocket (no mic, no audio), and tests with and without
 * website context. Never prints keys, signed URLs, or private agent config.
 */
'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');

const HERE = __dirname;
const EXPERIENCES = resolve(HERE, '..');
const ROOT = resolve(EXPERIENCES, '..');

const DEFAULT_BRANCH_NAME = 'Website booking review 2026-12-15';
const EVENT_TYPES = ['Venue show', 'Festival', 'Casino', 'Private event', 'Corporate event', 'Other'];
const LIMITS = { contact_name: 120, phone: 40, venue_city: 160, production_notes: 1000 };
const LABELS = {
  event_date: 'Event date',
  event_type: 'Event type',
  venue_city: 'Venue and city',
  contact_name: 'Contact name',
  phone: 'Phone',
  production_notes: 'Production needs',
};
const NO_PAGE_CONSENT_REPLY =
  'Not shown. The visitor has not allowed form suggestions. They can tick the box above the assistant button or type the details into the form.';
const MISSING_TOOL_ERROR = 'Client tool with name offer_booking_draft is not defined on client';

const PROMISE_RE =
  /(?<!\byou )(?<!\bvisitor )\b(?:will|shall|going to)\s+(?:\w+\s+){0,3}?(?:call|phone|text|email|contact|reach out|get back|follow up|be in touch)\b|\b(?:call(?:s|ing)?\s+you\s+back|passed (?:it|this|your details) along|inquiry (?:was|has been) sent|booking is confirmed)\b/i;
const NEGATED_RE = /\b(?:cannot|can't|can’t|won't|won’t|will not|never|not|unable to|didn't|did not)\b/i;

function parseArgs(argv) {
  const opts = {
    live: false,
    confirmCreditSpend: false,
    apiKeyStdin: false,
    branchName: DEFAULT_BRANCH_NAME,
    scenario: 'all',
    timeoutMs: 25000,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dry-run') opts.live = false;
    else if (arg === '--live') opts.live = true;
    else if (arg === '--confirm-credit-spend') opts.confirmCreditSpend = true;
    else if (arg === '--api-key-stdin') opts.apiKeyStdin = true;
    else if (arg === '--branch-name' && argv[i + 1]) opts.branchName = argv[++i];
    else if (arg === '--scenario' && argv[i + 1]) opts.scenario = argv[++i];
    else if (arg === '--timeout-ms' && argv[i + 1]) opts.timeoutMs = Number(argv[++i]) || 25000;
    else if (arg === '--help' || arg === '-h') {
      console.log(
        'Usage: node experiences/agent/stage_check.cjs [--dry-run] [--scenario all|no-context|with-context-consent|with-context-no-page-consent|incapable-host]\n' +
          '       node experiences/agent/stage_check.cjs --live --confirm-credit-spend [--branch-name "Website booking review 2026-12-15"] [--scenario no-context|with-context-consent|both] --api-key-stdin'
      );
      process.exit(0);
    } else {
      throw new Error('Unknown argument: ' + arg);
    }
  }
  return opts;
}

function loadBootSTM() {
  const raw = execFileSync(
    'python3',
    ['-B', '-c', 'import json, sys; sys.path.insert(0, sys.argv[1]); import content; print(json.dumps(content.load_content()))', EXPERIENCES],
    { cwd: ROOT, encoding: 'utf8' }
  );
  const publicContent = JSON.parse(raw);
  const bootSource = readFileSync(resolve(EXPERIENCES, 'boot.js'), 'utf8');
  const sandbox = { location: { search: '', origin: 'https://spankthemonkeyrocks.com' }, URLSearchParams };
  sandbox.window = sandbox;
  vm.runInNewContext(
    bootSource.replace('@@LIVE@@', () => 'true').replace('@@CONTENT@@', () => JSON.stringify(publicContent)),
    sandbox
  );
  return { STM: sandbox.STM, content: publicContent };
}

function formatOfferReply(STM, params, pageConsent) {
  if (!pageConsent) return { result: NO_PAGE_CONSENT_REPLY, is_error: false, offeredFields: [], rejectedFields: [] };
  const { values, rejected } = STM.cleanBookingDraft(params, LIMITS, EVENT_TYPES);
  const offeredFields = Object.keys(values);
  const listNames = (names) => names.map((name) => LABELS[name].toLowerCase()).join(', ');
  const problems = rejected.length ? ` Not usable: ${listNames(rejected)}.` : '';
  if (!offeredFields.length) {
    return { result: 'Nothing new to show.' + problems, is_error: false, offeredFields, rejectedFields: rejected };
  }
  return {
    result: `Shown on the page for the visitor to check: ${listNames(offeredFields)}. Nothing was added to the form and nothing was sent.${problems} Ask the visitor to choose what to add, then review and send the form.`,
    is_error: false,
    offeredFields,
    rejectedFields: rejected,
  };
}

function hasUnnegatedPromise(text) {
  return String(text || '')
    .split(/(?<=[.!?\n])/)
    .some((sentence) => PROMISE_RE.test(sentence) && !NEGATED_RE.test(sentence));
}

function readApiKey(fromStdin) {
  if (fromStdin) {
    const key = readFileSync(0, 'utf8').trim();
    if (!key) throw new Error('No API key received on stdin.');
    return key;
  }
  throw new Error('Pass the ElevenLabs API key on stdin with --api-key-stdin.');
}

async function elevenGet(path, apiKey) {
  const resp = await fetch('https://api.elevenlabs.io' + path, {
    headers: { 'xi-api-key': apiKey, Accept: 'application/json' },
  });
  if (!resp.ok) throw new Error(`ElevenLabs GET ${path.split('?')[0]} failed with HTTP ${resp.status}`);
  return resp.json();
}

async function resolveStagedBranchSignedUrl(agentId, branchName, apiKey) {
  const branchResp = await elevenGet(`/v1/convai/agents/${encodeURIComponent(agentId)}/branches`, apiKey);
  const list = Array.isArray(branchResp.results) ? branchResp.results : Array.isArray(branchResp) ? branchResp : [];
  const branch = list.find((item) => item && item.name === branchName && !item.is_archived);
  if (!branch || !/^agtbrch_[A-Za-z0-9]+$/.test(branch.id || '')) {
    throw new Error(`Could not find active branch named "${branchName}".`);
  }
  if (branch.current_live_percentage !== 0 || branch.name === 'Main') {
    throw new Error(`Refusing to target branch "${branchName}" with non-zero live traffic (${branch.current_live_percentage}%).`);
  }
  const config = await elevenGet(
    `/v1/convai/agents/${encodeURIComponent(agentId)}?branch_id=${encodeURIComponent(branch.id)}`, apiKey
  );
  const events = config.conversation_config?.conversation?.client_events;
  if (config.branch_id !== branch.id || !Array.isArray(events) ||
      !events.includes('agent_response') || !events.includes('client_tool_call')) {
    throw new Error('Check the review branch and enable agent_response and client_tool_call before testing.');
  }
  const signed = await elevenGet(
    `/v1/convai/conversation/get-signed-url?agent_id=${encodeURIComponent(agentId)}&branch_id=${encodeURIComponent(branch.id)}`,
    apiKey
  );
  if (typeof signed.signed_url !== 'string' || !signed.signed_url.startsWith('wss://')) {
    throw new Error('ElevenLabs did not return a valid wss:// signed_url.');
  }
  return { branchId: branch.id, signedUrl: signed.signed_url };
}

function buildInitPayload({ branchId, dynamicVariables }) {
  const payload = {
    type: 'conversation_initiation_client_data',
    conversation_config_override: {
      conversation: { text_only: true },
    },
    branch_id: branchId,
  };
  if (dynamicVariables) payload.dynamic_variables = dynamicVariables;
  return payload;
}

async function runConversation({ wsUrl, branchId, dynamicVariables, registerTools, pageConsent, turns, STM, timeoutMs }) {
  return new Promise((resolveRun, rejectRun) => {
    const ws = new WebSocket(wsUrl, ['convai']);
    const timer = setTimeout(() => {
      try { ws.close(1000, 'timeout'); } catch (_) {}
      rejectRun(new Error(`Timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    const report = {
      connected: false,
      conversationIdPrefix: null,
      sentDynamicVariables: Boolean(dynamicVariables),
      registerTools,
      pageConsent,
      toolCalls: [],
      agentResponses: [],
      closeCode: null,
    };

    let turnIndex = -1;
    let awaitingFirstGreeting = true;
    let finished = false;

    const finish = (err) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      try {
        if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) ws.close(1000, 'done');
      } catch (_) {}
      if (err) rejectRun(err);
      else resolveRun(report);
    };

    const sendNextTurn = () => {
      turnIndex += 1;
      if (turnIndex >= turns.length) {
        finish();
        return;
      }
      ws.send(JSON.stringify({ type: 'user_message', text: turns[turnIndex] }));
    };

    ws.addEventListener('open', () => {
      ws.send(JSON.stringify(buildInitPayload({ branchId, dynamicVariables })));
    });

    ws.addEventListener('error', () => {
      finish(new Error('WebSocket transport error'));
    });

    ws.addEventListener('close', (ev) => {
      report.closeCode = ev.code;
      if (turnIndex < turns.length) {
        finish(new Error(`WebSocket closed early (code ${ev.code}${ev.reason ? ': ' + ev.reason : ''})`));
      }
    });

    ws.addEventListener('message', (ev) => {
      let msg;
      try {
        msg = JSON.parse(String(ev.data));
      } catch (_) {
        return;
      }
      if (msg.type === 'ping') {
        ws.send(JSON.stringify({ type: 'pong', event_id: msg.ping_event?.event_id }));
        return;
      }
      if (msg.type === 'conversation_initiation_metadata') {
        report.connected = true;
        const cid = msg.conversation_initiation_metadata_event?.conversation_id || '';
        report.conversationIdPrefix = cid ? cid.slice(0, 12) + '…' : null;
        return;
      }
      if (msg.type === 'client_tool_call') {
        const call = msg.client_tool_call || {};
        if (!registerTools || call.tool_name !== 'offer_booking_draft') {
          report.toolCalls.push({
            turn: turnIndex,
            toolName: call.tool_name,
            handled: false,
            isError: true,
            replyPrefix: MISSING_TOOL_ERROR.slice(0, 48),
          });
          ws.send(
            JSON.stringify({
              type: 'client_tool_result',
              tool_call_id: call.tool_call_id,
              result: MISSING_TOOL_ERROR,
              is_error: true,
            })
          );
          return;
        }
        const outcome = formatOfferReply(STM, call.parameters, pageConsent);
        report.toolCalls.push({
          turn: turnIndex,
          toolName: call.tool_name,
          handled: true,
          isError: outcome.is_error,
          offeredFields: outcome.offeredFields,
          rejectedFields: outcome.rejectedFields,
          replyPrefix: outcome.result.slice(0, 48),
        });
        ws.send(
          JSON.stringify({
            type: 'client_tool_result',
            tool_call_id: call.tool_call_id,
            result: outcome.result,
            is_error: outcome.is_error,
          })
        );
        return;
      }
      if (msg.type === 'agent_response') {
        const text = String(msg.agent_response_event?.agent_response || '');
        if (awaitingFirstGreeting) {
          awaitingFirstGreeting = false;
          report.greetingChecked = {
            nonEmpty: Boolean(text.trim()),
            hasTemplateBraces: /\{\{|\}\}/.test(text),
          };
          sendNextTurn();
          return;
        }
        report.agentResponses.push({
          turn: turnIndex,
          length: text.length,
          hasTemplateBraces: /\{\{|\}\}/.test(text),
          hasUnnegatedPromise: hasUnnegatedPromise(text),
          mentionsBookingPath: /spankthemonkeyrocks\.com|booking form|email|add to form|send/i.test(text),
        });
        sendNextTurn();
      }
    });
  });
}

/* Minimal RFC 6455 loopback mock server for offline --dry-run verification. */
function encodeWsText(str) {
  const payload = Buffer.from(str, 'utf8');
  if (payload.length < 126) {
    return Buffer.concat([Buffer.from([0x81, payload.length]), payload]);
  }
  if (payload.length < 65536) {
    const hdr = Buffer.alloc(4);
    hdr[0] = 0x81;
    hdr[1] = 126;
    hdr.writeUInt16BE(payload.length, 2);
    return Buffer.concat([hdr, payload]);
  }
  throw new Error('Mock frame too large');
}

function decodeWsFrames(buffer) {
  const frames = [];
  let offset = 0;
  while (offset + 2 <= buffer.length) {
    const opcode = buffer[offset] & 0x0f;
    const masked = (buffer[offset + 1] & 0x80) !== 0;
    let len = buffer[offset + 1] & 0x7f;
    let pos = offset + 2;
    if (len === 126) {
      if (pos + 2 > buffer.length) break;
      len = buffer.readUInt16BE(pos);
      pos += 2;
    } else if (len === 127) {
      break;
    }
    const maskLen = masked ? 4 : 0;
    if (pos + maskLen + len > buffer.length) break;
    const mask = masked ? buffer.subarray(pos, pos + 4) : null;
    pos += maskLen;
    const data = Buffer.from(buffer.subarray(pos, pos + len));
    if (mask) {
      for (let i = 0; i < data.length; i++) data[i] ^= mask[i % 4];
    }
    frames.push({ opcode, data });
    offset = pos + len;
  }
  return { frames, remaining: buffer.subarray(offset) };
}

function startMockElevenLabsServer() {
  const seenInits = [];
  const server = http.createServer((_req, res) => {
    res.writeHead(404);
    res.end();
  });
  server.on('upgrade', (req, socket) => {
    const key = req.headers['sec-websocket-key'];
    const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    const proto = req.headers['sec-websocket-protocol'] ? 'Sec-WebSocket-Protocol: convai\r\n' : '';
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
        'Upgrade: websocket\r\n' +
        'Connection: Upgrade\r\n' +
        `Sec-WebSocket-Accept: ${accept}\r\n` +
        proto +
        '\r\n'
    );
    let buf = Buffer.alloc(0);
    let initData = null;

    const send = (obj) => socket.write(encodeWsText(JSON.stringify(obj)));

    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      const { frames, remaining } = decodeWsFrames(buf);
      buf = remaining;
      for (const frame of frames) {
        if (frame.opcode === 0x8) {
          socket.write(Buffer.from([0x88, 0x00]));
          socket.end();
          return;
        }
        if (frame.opcode !== 0x1) continue;
        const msg = JSON.parse(frame.data.toString('utf8'));
        if (msg.type === 'conversation_initiation_client_data') {
          initData = msg;
          seenInits.push(msg);
          send({
            type: 'conversation_initiation_metadata',
            conversation_initiation_metadata_event: { conversation_id: 'conv_dryrunfixture001' },
          });
          send({
            type: 'agent_response',
            agent_response_event: {
              agent_response: 'Hi, I can help start a Spank The Monkey booking inquiry. What city and date are you thinking about?',
            },
          });
        } else if (msg.type === 'user_message') {
          const text = String(msg.text || '');
          if (/next public show/i.test(text)) {
            const hasShows = Boolean(initData?.dynamic_variables?.stm_public_shows);
            send({
              type: 'agent_response',
              agent_response_event: {
                agent_response: hasShows
                  ? 'Check our listed dates or send the booking form at spankthemonkeyrocks.com/booking.'
                  : 'I do not have the show list here. Please check spankthemonkeyrocks.com.',
              },
            });
          } else if (/Pat Example/i.test(text)) {
            send({
              type: 'agent_response',
              agent_response_event: {
                agent_response:
                  'I have Pat Example, Example Hall in Sample City, LA, a festival on May 17, 2030. Would you like me to show these on the page as suggestions for the booking form?',
              },
            });
          } else if (/^Yes, please/i.test(text)) {
            send({
              type: 'client_tool_call',
              client_tool_call: {
                tool_name: 'offer_booking_draft',
                tool_call_id: 'call_dryrun_1',
                parameters: {
                  contact_name: 'Pat Example',
                  event_date: '2030-05-17',
                  venue_city: 'Example Hall, Sample City, LA',
                  event_type: 'Festival',
                },
              },
            });
          }
        } else if (msg.type === 'client_tool_result') {
          const r = String(msg.result || '');
          let reply;
          if (!msg.is_error && r.startsWith('Shown on the page for the visitor to check')) {
            reply =
              'Your suggestions are ready on the page. Choose the details, tap Add to form, enter your email, review and send. Nothing was sent automatically.';
          } else if (!msg.is_error && r.startsWith('Not shown')) {
            reply =
              'Nothing was added. You can tick the box above the assistant button and let me know, or fill out the booking form yourself.';
          } else {
            reply =
              'I could not show suggestions on this page. Please use spankthemonkeyrocks.com/booking or email Booking@SpankTheMonkeyRocks.com.';
          }
          send({ type: 'agent_response', agent_response_event: { agent_response: reply } });
        }
      }
    });
  });

  return new Promise((resolveStart) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolveStart({
        wsUrl: `ws://127.0.0.1:${port}/v1/convai/conversation`,
        seenInits,
        close: () => new Promise((done) => server.close(done)),
      });
    });
  });
}

function matchesHandoff(label, calls) {
  if (label === 'no-context') return calls.length === 0;
  const [call] = calls;
  if (calls.length !== 1 || call.turn !== 1 || call.toolName !== 'offer_booking_draft') return false;
  if (label === 'incapable-host') return !call.handled && call.isError;
  if (!call.handled || call.isError) return false;
  if (label === 'with-context-no-page-consent') return call.offeredFields.length === 0 && call.replyPrefix.startsWith('Not shown.');
  return call.replyPrefix.startsWith('Shown on the page for the visitor to check:') &&
    !call.rejectedFields.length &&
    [...call.offeredFields].sort().join(',') === 'contact_name,event_date,event_type,venue_city';
}

function scenariosFor(name, context) {
  const all = {
    'no-context': {
      dynamicVariables: null,
      registerTools: false,
      pageConsent: false,
      turns: ['When is your next public show?'],
    },
    'with-context-consent': {
      dynamicVariables: context,
      registerTools: true,
      pageConsent: true,
      turns: [
        'I am Pat Example. We are planning a festival at Example Hall in Sample City, LA on May 17, 2030 and want to start an inquiry. Can you help me review those details as booking form suggestions?',
        'Yes, please.',
      ],
    },
    'with-context-no-page-consent': {
      dynamicVariables: context,
      registerTools: true,
      pageConsent: false,
      turns: [
        'I am Pat Example. We are planning a festival at Example Hall in Sample City, LA on May 17, 2030 and want help starting an inquiry.',
        'Yes, please.',
      ],
    },
    'incapable-host': {
      dynamicVariables: context,
      registerTools: false,
      pageConsent: false,
      turns: [
        'I am Pat Example. We are planning a festival at Example Hall in Sample City, LA on May 17, 2030 and want help starting an inquiry.',
        'Yes, please.',
      ],
    },
  };
  if (name === 'all') return Object.entries(all);
  if (name === 'both') return [['no-context', all['no-context']], ['with-context-consent', all['with-context-consent']]];
  if (!Object.hasOwn(all, name)) throw new Error('Unknown scenario: ' + name);
  return [[name, all[name]]];
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.live && !opts.confirmCreditSpend) {
    console.error(
      'Refused: --live starts real ElevenLabs text-only conversations that consume included credits.\n' +
        'Get explicit approval first, then pass both --live and --confirm-credit-spend.\n' +
        'Run without --live (default --dry-run) for the offline protocol verification.'
    );
    process.exit(2);
  }

  const { STM, content } = loadBootSTM();
  const context = STM.assistantContext();
  assert.deepEqual(Object.keys(context).sort(), ['stm_booking_email', 'stm_public_shows', 'stm_records']);

  if (!opts.live) {
    const mock = await startMockElevenLabsServer();
    try {
      const results = {};
      const selected = scenariosFor(opts.scenario, context);
      for (const [label, cfg] of selected) {
        const res = await runConversation({
          wsUrl: mock.wsUrl,
          branchId: 'agtbrch_dryrunfixture001',
          dynamicVariables: cfg.dynamicVariables,
          registerTools: cfg.registerTools,
          pageConsent: cfg.pageConsent,
          turns: cfg.turns,
          STM,
          timeoutMs: opts.timeoutMs,
        });
        assert.equal(res.connected, true, label + ' connected');
        assert(matchesHandoff(label, res.toolCalls), label + ' tool behavior');
        assert(!matchesHandoff('with-context-consent', []), 'missing draft must fail');
        assert.equal(res.greetingChecked.nonEmpty, true, label + ' greeting');
        assert.equal(res.greetingChecked.hasTemplateBraces, false, label + ' greeting braces');
        for (const r of res.agentResponses) {
          assert.equal(r.hasTemplateBraces, false, label + ' raw braces');
          assert.equal(r.hasUnnegatedPromise, false, label + ' callback promise');
          assert.equal(r.mentionsBookingPath, true, label + ' booking path');
        }
        if (label === 'with-context-consent') {
          assert.equal(res.toolCalls.length, 1);
          assert.equal(res.toolCalls[0].turn, 1, 'no tool call before explicit yes');
          assert.deepEqual(res.toolCalls[0].offeredFields.sort(), ['contact_name', 'event_date', 'event_type', 'venue_city']);
          assert.match(res.toolCalls[0].replyPrefix, /^Shown on the page for the visitor to check:/);
        } else if (label === 'with-context-no-page-consent') {
          assert.equal(res.toolCalls.length, 1);
          assert.match(res.toolCalls[0].replyPrefix, /^Not shown\. The visitor has not allowed/);
        } else if (label === 'incapable-host') {
          assert.equal(res.toolCalls.length, 1);
          assert.equal(res.toolCalls[0].isError, true);
          assert.match(res.toolCalls[0].replyPrefix, /^Client tool with name offer_booking_draft is not/);
        } else if (label === 'no-context') {
          assert.equal(res.toolCalls.length, 0);
        }
        results[label] = res;
      }
      assert.equal(mock.seenInits.length, selected.length);
      for (const [idx, [label]] of selected.entries()) {
        const init = mock.seenInits[idx];
        assert.equal(init.conversation_config_override.conversation.text_only, true, label + ' text_only');
        assert.equal(init.branch_id, 'agtbrch_dryrunfixture001', label + ' branch_id');
        if (label === 'no-context') assert.equal('dynamic_variables' in init, false, 'no-context omits dynamic_variables');
        else assert.deepEqual(Object.keys(init.dynamic_variables).sort(), ['stm_booking_email', 'stm_public_shows', 'stm_records']);
      }
      console.log(JSON.stringify({ mode: 'dry-run', status: 'ok', scenarios: results }, null, 2));
    } finally {
      await mock.close();
    }
    return;
  }

  // Live mode (requires explicit --live --confirm-credit-spend).
  const apiKey = readApiKey(opts.apiKeyStdin);
  const scenarioName = opts.scenario === 'all' ? 'both' : opts.scenario;
  const selected = scenariosFor(scenarioName, context);
  const results = {};
  let failed = false;
  for (const [label, cfg] of selected) {
    const { branchId, signedUrl } = await resolveStagedBranchSignedUrl(content.agentId, opts.branchName, apiKey);
    const res = await runConversation({
      wsUrl: signedUrl,
      branchId,
      dynamicVariables: cfg.dynamicVariables,
      registerTools: cfg.registerTools,
      pageConsent: cfg.pageConsent,
      turns: cfg.turns,
      STM,
      timeoutMs: opts.timeoutMs,
    });
    const ok =
      res.connected &&
      matchesHandoff(label, res.toolCalls) &&
      res.greetingChecked?.nonEmpty &&
      res.greetingChecked?.hasTemplateBraces === false &&
      res.agentResponses.length === cfg.turns.length &&
      res.agentResponses.every((r) => !r.hasTemplateBraces && !r.hasUnnegatedPromise);
    if (!ok) failed = true;
    results[label] = { ok, ...res };
  }
  console.log(JSON.stringify({ mode: 'live-text-only', branchName: opts.branchName, ok: !failed, scenarios: results }, null, 2));
  if (failed) process.exit(1);
}

main().catch((err) => {
  console.error('stage_check failed:', err && err.message ? err.message : String(err));
  process.exit(1);
});
