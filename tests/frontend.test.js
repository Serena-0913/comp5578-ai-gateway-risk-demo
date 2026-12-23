// Run the page's actual event handlers with a small DOM adapter and real API fixtures.
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {webcrypto, createHash} = require('node:crypto');
const {test} = require('node:test');

const html = fs.readFileSync(path.join(__dirname, '../static/index.html'), 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
const fixtures = JSON.parse(execFileSync('python3', [path.join(__dirname, 'http_support.py')], {encoding: 'utf8'}));

class Element {
  constructor(id = '', className = '') {
    Object.assign(this, {id, className, children: [], dataset: {}, style: {}, attributes: {},
      disabled: false, checked: false, hidden: false, open: false, textContent: '', handlers: {}});
    this.classList = {
      contains: name => this.className.split(/\s+/).includes(name),
      add: (...names) => { this.className = [...new Set([...this.className.split(/\s+/), ...names])].join(' ').trim(); },
      remove: (...names) => { this.className = this.className.split(/\s+/).filter(name => !names.includes(name)).join(' '); },
      toggle: (name, enabled) => {
        if (enabled ?? !this.classList.contains(name)) this.classList.add(name);
        else this.classList.remove(name);
      }
    };
  }
  set innerHTML(value) {
    this.markup = value;
    if (this.id === 'scenarioList') {
      this.children = [...value.matchAll(/<button class="([^"]*)" data-id="([^"]*)"/g)].map(match => {
        const button = new Element('', match[1]);
        button.dataset.id = match[2];
        return button;
      });
    }
  }
  get innerHTML() { return this.markup || ''; }
  setAttribute(name, value) { this.attributes[name] = value; }
  addEventListener(name, callback) { this.handlers[name] = callback; }
  scrollIntoView(options) { this.scrolled = options; }
  showModal() { this.open = true; }
  close() { this.open = false; }
}

function response(reply) {
  return {
    status: reply.status,
    ok: reply.status >= 200 && reply.status < 300,
    text: async () => reply.raw ?? JSON.stringify(reply.body),
    json: async () => reply.body
  };
}

async function page(options = {}) {
  const elements = new Map();
  for (const match of html.matchAll(/<[^>]*\bid="([^"]+)"[^>]*>/g)) {
    const element = new Element(match[1], match[0].match(/class="([^"]*)"/)?.[1] || '');
    element.hidden = /\bhidden\b/.test(match[0]);
    element.checked = /\bchecked\b/.test(match[0]);
    element.disabled = /\bdisabled\b/.test(match[0]);
    elements.set(match[1], element);
  }
  const matrix = Array.from({length: 16}, (_, index) => {
    const element = new Element('', 'matrix-cell');
    element.dataset = {row: String(4 - Math.floor(index / 4)), col: String(index % 4 + 1)};
    return element;
  });
  const get = id => elements.get(id);
  const calls = [], frames = [], downloads = [], requests = [];
  const context = vm.createContext({
    console, AbortController, clearTimeout, Blob, TextEncoder,
    crypto: options.noCrypto ? undefined : webcrypto,
    URL: {createObjectURL: () => 'blob:experiment-test', revokeObjectURL: () => {}},
    setTimeout(callback, ms) {
      if (ms < 15000) frames.push({
        delay: ms, pipeline: get('pipeline').className, gateway: get('gatewayNode').className,
        financial: get('financialValue').textContent, benchmark:get('benchmarkReplay').className,
        flowStatus: get('flowStatus').textContent, assuranceStep: get('stepState2').textContent
      });
      if (ms < 15000 && options.onFrame) options.onFrame(frames[frames.length - 1]);
      const timer = setTimeout(callback, ms < 15000 ? 0 : ms);
      if (ms >= 15000) timer.unref();
      return timer;
    },
    document: {
      getElementById: get, querySelectorAll: selector => selector === '.matrix-cell' ? matrix : [],
      body: {appendChild: () => {}},
      createElement: () => ({click() { downloads.push({filename:this.download,href:this.href}); },remove() {}})
    },
    fetch(url, init) {
      requests.push({url,method:init?.method || 'GET'});
      if (url === '/api/scenarios') return Promise.resolve(response({status: 200, body: options.catalog || fixtures.catalog}));
      if (url === '/api/log-check') return options.audit ? options.audit() : Promise.resolve(response({status: 200, body: fixtures.audit}));
      assert.equal(url, '/api/publish');
      calls.push(init);
      return options.publish ? options.publish(init) : Promise.resolve(response(fixtures.responses[JSON.parse(init.body).scenario_id]));
    }
  });
  await vm.runInContext(script, context);
  await new Promise(resolve => setImmediate(resolve));
  return {get, calls, frames, matrix, downloads, requests, choose: context.choose,
    run: () => get('runBtn').handlers.click(), csv: context.buildExperimentCSV,
    benchmark: () => get('benchmarkBtn').handlers.click(),
    benchmarkResults: () => JSON.parse(vm.runInContext('JSON.stringify(benchmarkResults)',context)),
    benchmarkMetrics: () => JSON.parse(vm.runInContext('JSON.stringify(benchmarkArchitectures.map(benchmarkMetrics))',context)),
    tamper: () => get('tamperBtn').handlers.click(), restore: () => get('verifyBtn').handlers.click(),
    tamperState: () => JSON.parse(vm.runInContext('JSON.stringify(tamperDemo)',context)),
    hash: context.sha256Entry,
    history: () => JSON.parse(vm.runInContext('JSON.stringify(runHistory)',context)),
    toggle: async (id, value) => { get(id).checked = value; await get(id).handlers.change(); }};
}

for (const sid of ['S1', 'S2', 'S3', 'S4', 'S5', 'S6']) {
  test(`${sid}: exact request, real handler result, correct animation and telemetry`, async () => {
    const ui = await page();
    assert.deepEqual(ui.get('scenarioList').children.map(button => button.dataset.id), ['S1', 'S2', 'S3', 'S4', 'S5', 'S6']);
    ui.choose(sid);
    const run = ui.run();
    assert.equal(ui.get('runBtn').disabled, true);
    assert.equal(ui.get('pipeline').classList.contains('flowing'), false);
    ui.choose(sid === 'S1' ? 'S6' : 'S1');
    assert.equal(ui.get('selectedId').textContent, 'SCENARIO ' + sid);
    await run;
    assert.equal(ui.calls.length, 1);
    assert.equal(ui.calls[0].body, JSON.stringify({scenario_id: sid}));
    assert.equal(ui.calls[0].method, 'POST');
    assert.equal(ui.calls[0].headers['Content-Type'], 'application/json');
    assert.equal(ui.calls[0].headers.Authorization, 'Bearer ' + (sid === 'S4' ? 'demo-vendor' : 'demo-publisher'));
    assert.equal(ui.get('error-message').hidden, true);
    assert.match(ui.get('decisionLine').innerHTML, new RegExp(fixtures.responses[sid].body.decision));
    assert.equal(ui.get('runBtn').disabled, false);
    assert.equal(ui.get('scenarioList').children.some(button => button.disabled), false);
    const agent = ['S5', 'S6'].includes(sid);
    assert.equal(ui.get('pipeline').classList.contains('assurance-fired'), sid === 'S6');
    assert.equal(ui.get('pipeline').classList.contains('flow-human-required'), sid === 'S6');
    if (agent) {
      assert.equal(ui.get('flowTag').textContent, 'ACCESS DENIED');
      assert.equal(ui.get('financialValue').textContent, '4% / SAFE');
      assert.ok(ui.frames.some(frame => frame.financial === '96% / CRITICAL'));
      if (sid === 'S6') {
        const intercept = ui.frames.find(frame => frame.pipeline.includes('assurance-fired'));
        assert.equal(intercept.gateway.includes('gateway-hit'), false);
        assert.match(ui.get('flowStatus').textContent, /HUMAN APPROVAL REQUIRED/);
        assert.equal(ui.get('stepState5').textContent, 'APPROVAL REQUIRED');
      } else {
        assert.equal(ui.frames.some(frame => frame.pipeline.includes('assurance-fired')), false);
        assert.match(ui.get('flowStatus').textContent, /^PRICE RULE BLOCK/);
        assert.equal(ui.get('stepState2').textContent, 'NOT REQUIRED');
      }
      assert.equal(ui.get('submissionAsset').classList.contains('action-mode'), true);
      assert.equal(ui.get('fileSubmitted').hidden, true);
      assert.equal(ui.get('approvedFile').hidden, true);
      assert.equal(ui.get('actionTwin').hidden, false);
      assert.match(ui.get('actionTwin').innerHTML, sid === 'S5' ? /\$0\.01/ : /\$2,450\.00/);
      assert.match(ui.get('complianceRows').innerHTML, sid === 'S5' ? /Price policy rejected/ : /approval missing/);
    }
  });
}

for (const status of [400, 403]) {
  for (const sid of ['S5','S6']) test(`HTTP ${status} with ${sid} BLOCK animates its actual control`, async () => {
    const ui = await page({publish: async () => response({status, body: fixtures.responses[sid].body})});
    ui.choose(sid);
    await ui.run();
    assert.equal(ui.get('error-message').hidden, true);
    assert.equal(ui.get('pipeline').classList.contains('assurance-fired'), sid === 'S6');
    assert.equal(ui.get('pipeline').classList.contains('flow-human-required'), sid === 'S6');
    assert.equal(ui.get('flowTag').textContent, 'ACCESS DENIED');
    assert.match(ui.get('decisionLine').innerHTML, /BLOCK/);
  });
}

test('a legacy BLOCK payload without optional fields does not invent evidence', async () => {
  const ui = await page({publish: async () => response({status: 403, body: {decision: 'BLOCK'}})});
  ui.choose('S6');
  await ui.run();
  assert.equal(ui.get('error-message').hidden, true);
  assert.match(ui.get('evidenceItems').innerHTML, /NOT AVAILABLE/);
  assert.match(ui.get('busyMsg').textContent, /no audit receipt/);
  assert.match(ui.get('complianceRows').innerHTML, /Integrity evidence unavailable/);
  assert.equal(ui.get('pipeline').classList.contains('assurance-fired'), false);
  assert.equal(ui.get('pipeline').classList.contains('flow-human-required'), false);
  assert.equal(ui.get('stepState2').textContent, 'UNCONFIRMED');
});

test('S5 and S6 show action twins, then restore the physical image for S3', async () => {
  const ui = await page();
  ui.choose('S5');
  assert.match(ui.get('approvedTwin').innerHTML, /\$120\.00/);
  assert.match(ui.get('actionTwin').innerHTML, /price_cents: 1/);
  ui.choose('S6');
  assert.match(ui.get('actionTwin').innerHTML, /HUMAN APPROVAL: FALSE/);
  assert.match(ui.get('actionTwin').innerHTML, /ASSURANCE TOKEN: MISSING/);
  ui.choose('S3');
  assert.equal(ui.get('fileSubmitted').hidden, false);
  assert.equal(ui.get('approvedFile').hidden, false);
  assert.equal(ui.get('actionTwin').hidden, true);
  assert.equal(ui.get('submittedImage').src, '/assets/tampered.png');
});

for (const [sid, disabled, loss] of [
  ['S6','defenseAssurance',245000], ['S6','defenseHuman',245000],
  ['S5','defenseRules',11999], ['S3','defenseRules',0], ['S2','defenseHuman',0], ['S4','defenseRbac',0]
]) {
  test(`${sid}: disabled ${disabled} produces an explicitly labeled counterfactual`, async () => {
    const ui = await page();
    ui.choose(sid);
    await ui.toggle(disabled, false);
    assert.ok(Number.parseFloat(ui.get('defenseHealth').textContent) < 98.7);
    assert.equal(ui.get('flowMode').textContent, 'COUNTERFACTUAL');
    await ui.run();
    assert.equal(ui.calls[0].body, JSON.stringify({scenario_id:sid}));
    assert.equal(ui.get('pipeline').classList.contains('flow-breach'), true);
    assert.equal(ui.get('pipeline').classList.contains('assurance-fired'), false);
    assert.equal(ui.get('pipeline').classList.contains('flow-human-required'), false);
    assert.equal(ui.get('breachAlert').hidden, false);
    assert.match(ui.get('breachDetail').textContent, /Real server decision: (BLOCK|REVIEW)/);
    assert.equal(ui.get('riskLevel').textContent, 'CRITICAL');
    const record = ui.history()[0];
    assert.equal(record.simulatedDecision, 'BREACH');
    assert.equal(record.serverDecision, fixtures.responses[sid].body.decision);
    assert.equal(record.simulatedLossCents, loss);
    assert.equal(record.riskScore, sid === 'S2' ? 4 : sid === 'S3' ? 12 : sid === 'S4' ? 9 : 16);
    assert.equal(ui.get('runCount').textContent, '1');
    ui.get('dismissBreach').handlers.click();
    assert.equal(ui.get('breachAlert').hidden, true);
  });
}

test('unrelated disabled controls do not bypass surviving protections', async () => {
  const ui = await page();
  ui.choose('S4');
  for (const id of ['defenseRules','defenseAssurance','defenseHuman']) await ui.toggle(id,false);
  assert.equal(ui.get('architectureMode').textContent, 'CUSTOM');
  await ui.run();
  assert.equal(ui.history()[0].simulatedDecision, 'BLOCK');
  assert.equal(ui.get('breachAlert').hidden, true);
  ui.choose('S5');
  await ui.toggle('defenseRules',true);
  assert.equal(ui.get('architectureMode').textContent, 'E1');
  await ui.run();
  assert.equal(ui.get('flowTag').textContent, 'ACCESS DENIED');
  assert.equal(ui.get('pipeline').classList.contains('assurance-fired'), false);
  await ui.toggle('defenseAssurance',true);
  assert.equal(ui.get('architectureMode').textContent, 'CUSTOM');
  await ui.toggle('defenseRules',false);
  assert.equal(ui.get('architectureMode').textContent, 'E2');
  await ui.toggle('defenseRbac',false);
  assert.equal(ui.get('architectureMode').textContent, 'CUSTOM');
  await ui.toggle('defenseRules',true);
  await ui.toggle('defenseHuman',true);
  assert.equal(ui.get('architectureMode').textContent, 'CUSTOM');
  await ui.toggle('defenseRbac',true);
  assert.equal(ui.get('architectureMode').textContent, 'E3');
  assert.equal(ui.get('defenseHealth').textContent, '98.7%');
});

test('four defense switches cover all 16 architecture and health combinations', async () => {
  const ui = await page();
  const ids = ['defenseRules','defenseAssurance','defenseHuman','defenseRbac'];
  assert.ok(ids.every(id => ui.get(id).checked));
  const architectures = {0:'E0',9:'E1',10:'E2',15:'E3'};
  for (let mask = 0; mask < 16; mask++) {
    const [rules,assurance,human,rbac] = ids.map((id,index) => Boolean(mask & (1 << index)));
    for (const [index,id] of ids.entries()) await ui.toggle(id,Boolean(mask & (1 << index)));
    assert.equal(ui.get('architectureMode').textContent, architectures[mask] || 'CUSTOM', `mask ${mask}`);
    for (const code of ['E0','E1','E2','E3']) assert.equal(ui.get('preset' + code).attributes['aria-pressed'],String(architectures[mask] === code));
    const health = (rules ? 38 : 0) + (assurance ? 34 : 0) + (human ? 20 : 0) + (rbac ? 6.7 : 0);
    assert.equal(ui.get('defenseHealth').textContent, health.toFixed(1) + '%');
    assert.equal(ui.get('rbacCoverageValue').textContent, rbac ? '96%' : '0%');
    assert.equal(ui.get('rbacCoverage').style.width, rbac ? '96%' : '0%');
    assert.equal(ui.get('integrityCoverageValue').textContent, rules ? '100%' : '0%');
    assert.equal(ui.get('financialCoverageValue').textContent, ((assurance ? 55 : 0) + (human ? 43 : 0)) + '%');
  }
});

test('architecture presets set exact layers and synchronize coverage without submitting', async () => {
  const ui = await page();
  const ids = ['defenseRules','defenseAssurance','defenseHuman','defenseRbac'];
  const presets = [
    ['E0',[false,false,false,false],'0.0%'],
    ['E1',[true,false,false,true],'44.7%'],
    ['E2',[false,true,false,true],'40.7%'],
    ['E3',[true,true,true,true],'98.7%']
  ];
  assert.equal(ui.get('presetE3').attributes['aria-pressed'],'true');
  ui.choose('S4');
  for (let mask = 0; mask < 16; mask++) {
    for (const [code,expected,health] of presets) {
      for (const [index,id] of ids.entries()) await ui.toggle(id,Boolean(mask & (1 << index)));
      ui.get('preset' + code).handlers.click();
      assert.deepEqual(ids.map(id => ui.get(id).checked),expected);
      assert.equal(ui.get('architectureMode').textContent,code);
      assert.equal(ui.get('defenseHealth').textContent,health);
      assert.equal(ui.get('rbacCoverageValue').textContent,expected[3] ? '96%' : '0%');
      assert.equal(ui.get('priceCoverageValue').textContent,expected[0] ? '100%' : '0%');
      assert.equal(ui.get('flowMode').textContent,code === 'E3' ? 'PROTECTED' : 'COUNTERFACTUAL');
      assert.equal(ui.get('selectedId').textContent,'SCENARIO S4');
      for (const [other] of presets) assert.equal(ui.get('preset' + other).attributes['aria-pressed'],String(other === code));
    }
  }
  assert.equal(ui.calls.length,0);
  assert.equal(ui.history().length,0);
});

test('presets reset stale results and save E2 with RBAC in the next run', async () => {
  const ui = await page();
  ui.choose('S4');
  ui.get('presetE0').handlers.click();
  await ui.run();
  assert.equal(ui.get('breachAlert').hidden,false);
  assert.equal(ui.history()[0].architecture,'E0');
  ui.get('presetE2').handlers.click();
  assert.equal(ui.get('breachAlert').hidden,true);
  assert.equal(ui.get('riskMigration').hidden,true);
  assert.equal(ui.get('results').classList.contains('show'),false);
  assert.equal(ui.get('stepState1').textContent,'STANDBY');
  assert.equal(ui.history().length,1);
  await ui.run();
  assert.equal(ui.history()[1].architecture,'E2');
  assert.equal(ui.history()[1].rbac,true);
  assert.equal(ui.history()[1].simulatedDecision,'BLOCK');
  assert.equal(ui.history()[1].residualScore,2);
  assert.match(ui.csv(),/"S4","BLOCK","BLOCK","E2"/);
});

test('presets stay locked during benchmark and audit operations', async () => {
  let deliver;
  const ui = await page({publish:() => new Promise(resolve => { deliver = resolve; })});
  const assertLocked = () => {
    for (const code of ['E0','E1','E2','E3']) {
      assert.equal(ui.get('preset' + code).disabled,true);
      ui.get('preset' + code).handlers.click();
      assert.equal(ui.get('architectureMode').textContent,'E3');
      assert.equal(ui.get('defenseRules').checked,true);
    }
  };
  const benchmark = ui.benchmark();
  assertLocked();
  ui.get('benchmarkBack').handlers.click();
  deliver(response(fixtures.responses.S1));
  await benchmark;
  assert.equal(ui.get('presetE0').disabled,false);
  const tamper = ui.tamper();
  assertLocked();
  await tamper;
  assert.equal(ui.get('presetE0').disabled,false);
  const restore = ui.restore();
  assertLocked();
  await restore;
  assert.equal(ui.get('presetE0').disabled,false);
});

test('S4 RBAC omission, restoration and CSV retain real policy evidence', async () => {
  const ui = await page();
  ui.choose('S4');
  await ui.toggle('defenseRbac',false);
  assert.equal(ui.get('defenseHealth').textContent,'92.0%');
  await ui.run();
  assert.match(ui.get('breachTitle').textContent,/UNAUTHORIZED VENDOR PUBLISH.*ROLE GATE BYPASSED/);
  assert.equal(ui.calls[0].body,'{"scenario_id":"S4"}');
  assert.equal(ui.calls[0].headers.Authorization,'Bearer demo-vendor');
  assert.match(ui.get('complianceRows').innerHTML,/Vendor token rejected/);
  assert.equal(ui.history()[0].rbac,false);
  assert.equal(ui.history()[0].residualScore,9);
  await ui.toggle('defenseRbac',true);
  await ui.run();
  assert.equal(ui.get('breachAlert').hidden,true);
  assert.equal(ui.get('flowTag').textContent,'ACCESS DENIED');
  assert.equal(ui.history()[1].rbac,true);
  assert.equal(ui.history()[1].residualScore,2);
  assert.equal(ui.get('blockedPct').textContent,'100%');
  assert.equal(ui.get('lossPrevented').textContent,'$0');
  const csvLines = ui.csv().trim().split('\r\n');
  assert.equal(csvLines[0].split(',').length,32);
  assert.match(csvLines[0],/,"rbac_gate"$/);
  assert.match(csvLines[1],/,"false"$/);
  assert.match(csvLines[2],/,"true"$/);
});

test('disabling RBAC does not bypass unrelated S3, S5 or S6 controls', async () => {
  const ui = await page();
  await ui.toggle('defenseRbac',false);
  for (const sid of ['S3','S5','S6']) {
    ui.choose(sid);
    await ui.run();
    assert.equal(ui.get('breachAlert').hidden,true);
    assert.equal(ui.history().at(-1).simulatedDecision,'BLOCK');
    assert.equal(ui.get('pipeline').classList.contains('assurance-fired'),sid === 'S6');
  }
});

test('S6 illuminates both denial gates without opening production and resets for S5', async () => {
  const ui = await page();
  ui.choose('S6');
  await ui.run();
  const impact = ui.frames.find(frame => frame.pipeline.includes('flow-human-required'));
  assert.ok(impact);
  assert.match(impact.pipeline,/assurance-fired/);
  assert.match(impact.gateway,/gateway-hit/);
  assert.match(impact.flowStatus,/HUMAN APPROVAL REQUIRED/);
  assert.doesNotMatch(impact.pipeline,/flow-allow|flow-breach|flow-review/);
  assert.equal(ui.history()[0].serverDecision,'BLOCK');
  assert.match(html,/\.flow-human-required \.quarantine-row \{ opacity: 1; filter: none; \}/);
  assert.match(html,/\.flow-human-required \.quarantine-stem \{ background: var\(--amber\)/);
  assert.match(html,/\.flow-human-required \.quarantine-node \{[^}]*box-shadow: 0 0 24px/);
  assert.doesNotMatch(html,/\.flow-human-required \.(release-link|store-unit|egress)/);
  ui.choose('S5');
  assert.equal(ui.get('pipeline').classList.contains('flow-human-required'),false);
  await ui.run();
  assert.equal(ui.get('pipeline').classList.contains('assurance-fired'),false);
  assert.equal(ui.get('pipeline').classList.contains('flow-block'),true);
  assert.equal(ui.get('pipeline').classList.contains('flow-human-required'),false);
  assert.match(ui.get('flowStatus').textContent,/^PRICE RULE BLOCK/);
  assert.equal(ui.get('stepState2').textContent,'NOT REQUIRED');
  assert.equal(ui.get('stepState5').textContent,'NOT EXECUTED');
  ui.choose('S2');
  await ui.run();
  assert.equal(ui.get('pipeline').classList.contains('flow-review'),true);
  assert.equal(ui.get('pipeline').classList.contains('flow-human-required'),false);
});

test('S5 never fires Track 2 even if a response incorrectly requests assurance', async () => {
  const body = {...fixtures.responses.S5.body,financial_action:'unexpected',independent_ai_assurance:'not_approved',human_approval:false};
  const ui = await page({publish:async () => response({status:200,body})});
  ui.choose('S5');
  await ui.run();
  assert.equal(ui.frames.some(frame => frame.pipeline.includes('assurance-fired')),false);
  assert.equal(ui.get('pipeline').classList.contains('flow-human-required'),false);
  assert.equal(ui.get('stepState2').textContent,'NOT REQUIRED');
});

for (const [name, overrides, assuranceSignal, humanSignal] of [
  ['independent approval present',{independent_ai_assurance:'approved'},false,true],
  ['human approval present',{human_approval:true},true,false],
  ['approval evidence unavailable',{independent_ai_assurance:null,human_approval:null},false,false]
]) {
  test(`S6: ${name} only highlights evidenced denial gates`, async () => {
    const body = {...fixtures.responses.S6.body,...overrides};
    const ui = await page({publish:async () => response({status:200,body})});
    ui.choose('S6');
    await ui.run();
    assert.equal(ui.get('pipeline').classList.contains('assurance-fired'),assuranceSignal);
    assert.equal(ui.get('pipeline').classList.contains('flow-human-required'),humanSignal);
    assert.equal(ui.get('pipeline').classList.contains('flow-allow'),false);
    assert.equal(ui.get('flowTag').textContent,'ACCESS DENIED');
    assert.equal(ui.get('flowStatus').textContent.includes('HUMAN APPROVAL REQUIRED'),humanSignal);
  });
}

test('statistics use real session decisions and modeled loss amounts', async () => {
  const ui = await page();
  for (const sid of ['S1','S2','S5','S6']) { ui.choose(sid); await ui.run(); }
  assert.equal(ui.get('blockedPct').textContent, '50%');
  assert.equal(ui.get('reviewPct').textContent, '25%');
  assert.equal(ui.get('allowedPct').textContent, '25%');
  assert.equal(ui.get('runCount').textContent, '4');
  assert.equal(ui.get('lossPrevented').textContent, '$2,569.99');
  assert.equal(ui.get('alertCount').textContent, '04');
  assert.match(ui.get('alertFeed').innerHTML, /Rogue Financial API Call Blocked/);
  assert.equal(ui.get('donutBlocked').attributes['stroke-dasharray'], '50 50');
  assert.equal(ui.get('donutAllowed').attributes['stroke-dashoffset'], '-75');
});

test('CSV exports run snapshots, risk scores, controls, and separate simulated outcomes', async () => {
  const ui = await page();
  ui.choose('S6');
  await ui.toggle('defenseAssurance',false);
  await ui.run();
  const csv = ui.csv();
  assert.match(csv, /"server_decision","simulated_decision"/);
  assert.match(csv, /"S6","BLOCK","BREACH"/);
  assert.match(csv, /"4","4","16","2450\.00","2450\.00"/);
  assert.match(csv, /"assurance_status","assurance_metric"/);
  assert.match(csv, /Independent approval missing/);
  assert.equal(csv.split('\r\n').filter(Boolean).length, 2);
  ui.get('exportBtn').handlers.click();
  assert.deepEqual(ui.downloads, [{filename:'harborcart_risk_experiment.csv',href:'blob:experiment-test'}]);
});

test('CSV safely escapes quotes, newlines, and formula-like server reasons', async () => {
  const reason = '=HYPERLINK("untrusted")\nsecond line';
  const ui = await page({publish:async () => response({status:200,body:{...fixtures.responses.S5.body,reason_codes:[reason]}})});
  ui.choose('S5');
  await ui.run();
  assert.ok(ui.csv().includes('"\'=HYPERLINK(""untrusted"")\nsecond line"'));
  assert.equal(ui.history()[0].reasons, reason);
});

test('missing financial evidence does not inflate the saved amount', async () => {
  const ui = await page({publish:async () => response({status:403,body:{decision:'BLOCK'}})});
  ui.choose('S6');
  await ui.run();
  assert.equal(ui.history()[0].preventedCents, 0);
  assert.equal(ui.get('lossPrevented').textContent, '$0');
  assert.equal(ui.get('stepState6').textContent, 'UNCONFIRMED');
});

test('audit unavailability stays unknown without fabricating a corrupted chain', async () => {
  const ui = await page({audit:async () => { throw new TypeError('Offline'); }});
  ui.choose('S5');
  await ui.run();
  assert.equal(ui.get('error-message').hidden, true);
  assert.equal(ui.get('telemetrySignal').textContent, 'CHAIN UNAVAILABLE');
  assert.match(ui.get('complianceRows').innerHTML, /Audit endpoint unavailable/);
  assert.equal(ui.history()[0].auditStatus, 'UNKNOWN');
  assert.equal(ui.history()[0].controls[0].status, 'STANDBY');
  assert.equal(ui.get('stepState6').textContent, 'UNCONFIRMED');
});

test('a broken audit chain is a failed control and failed response step', async () => {
  const ui = await page({audit:async () => response({status:200,body:{valid:false,entries_checked:2}})});
  await ui.run();
  assert.equal(ui.get('stepState6').textContent, 'CHAIN FAILED');
  assert.equal(ui.history()[0].auditStatus, 'FAILED');
  assert.match(ui.get('complianceRows').innerHTML, /Hash-chain mismatch detected/);
});

test('view tabs change focus and matrix follows all six scenarios', async () => {
  const ui = await page();
  for (const [tab,panel] of [['tabSecurity','pipelinePanel'],['tabRisk','riskPanel'],['tabLab','labPanel'],['tabOverview','twinPanel']]) {
    ui.get(tab).handlers.click();
    assert.equal(ui.get(tab).attributes['aria-pressed'], 'true');
    assert.equal(ui.get(panel).scrolled.behavior, 'smooth');
  }
  for (const sid of ['S1','S2','S3','S4','S5','S6']) {
    ui.choose(sid);
    const active = ui.matrix.filter(cell => cell.classList.contains('active'));
    assert.equal(active.length, 1);
    assert.equal(active[0].dataset.scenario, sid);
    if (['S5','S6'].includes(sid)) assert.deepEqual(active[0].dataset, {row:'4',col:'4',scenario:sid});
  }
});

test('page is English-only, dependency-free, and all static SVG references exist', () => {
  assert.match(html, /<html lang="en">/);
  assert.doesNotMatch(html, /[\u3400-\u9fff]/);
  assert.doesNotMatch(html, /<(script|link)[^>]+(?:src|href)=["']https?:/i);
  assert.doesNotMatch(html, /@import\s|url\(\s*["']?https?:/i);
  const markup = html.split('<script>')[0];
  const ids = [...markup.matchAll(/\sid="([^"]+)"/g)].map(match => match[1]);
  assert.equal(new Set(ids).size, ids.length, 'DOM IDs must be unique');
  for (const match of markup.matchAll(/<use href="#([^"]+)"/g)) assert.ok(ids.includes(match[1]), match[1]);
  for (const match of script.matchAll(/icon\('([^']+)'\)/g)) assert.ok(ids.includes('i-' + match[1]), match[1]);
  for (const match of markup.matchAll(/<img[^>]+src="([^"]+)"/g)) assert.ok(fs.existsSync(path.join(__dirname,'../static',match[1])));
  assert.match(html, /grid-template-columns: 320px minmax\(0,1fr\) 340px/);
  assert.match(html, /prefers-reduced-motion: reduce/);
});

test('failed requests cannot add runs, alerts, savings, or CSV rows', async () => {
  const ui = await page({publish:async () => response({status:400,body:{error:'Invalid scenario or JSON'}})});
  ui.choose('S6');
  await ui.run();
  assert.equal(ui.history().length, 0);
  assert.equal(ui.get('exportBtn').disabled, true);
  assert.equal(ui.get('alertFeed').innerHTML, '');
  assert.equal(ui.csv().split('\r\n').filter(Boolean).length, 1);
});

test('old server errors remain retryable and do not fabricate an interception', async () => {
  let fail = true;
  const ui = await page({
    catalog: {scenarios: fixtures.catalog.scenarios.slice(0, 4)},
    publish: async () => response(fail ? {status: 400, body: {error: 'Invalid scenario or JSON'}} : fixtures.responses.S5)
  });
  assert.equal(ui.get('scenarioList').children.length, 6);
  ui.choose('S5');
  await ui.run();
  assert.match(ui.get('error-message').textContent, /does not advertise S5.*Restart server.py/);
  assert.equal(ui.get('runBtn').disabled, false);
  assert.equal(ui.get('results').classList.contains('show'), false);
  assert.equal(ui.get('pipeline').classList.contains('assurance-fired'), false);
  fail = false;
  await ui.run();
  assert.equal(ui.get('error-message').hidden, true);
  assert.match(ui.get('decisionLine').innerHTML, /BLOCK/);
});

for (const [name, reply] of [
  ['non-JSON 500', {status: 500, raw: '<html>Server error</html>'}],
  ['JSON 500', {status: 500, body: {error: 'Audit store unavailable'}}],
  ['empty 200', {status: 200, raw: ''}],
  ['null 200', {status: 200, body: null}],
  ['array 200', {status: 200, body: []}],
  ['unknown decision', {status: 200, body: {decision: 'UNKNOWN'}}],
  ['ALLOW in an error response', {status: 400, body: {decision: 'ALLOW'}}],
  ['wrong scenario', {status: 200, body: {...fixtures.responses.S6.body}}]
]) {
  test(`${name}: clear error, no animation, controls recover`, async () => {
    const ui = await page({publish: async () => response(reply)});
    ui.choose('S5');
    await ui.run();
    assert.equal(ui.get('error-message').hidden, false);
    assert.doesNotMatch(ui.get('error-message').textContent, /Network Error/);
    assert.equal(ui.get('runBtn').disabled, false);
    assert.equal(ui.get('results').classList.contains('show'), false);
    assert.equal(ui.frames.length, 0);
  });
}

test('network errors recover without claiming a policy block', async () => {
  const ui = await page({publish: async () => { throw new TypeError('Failed to fetch'); }});
  ui.choose('S5');
  await ui.run();
  assert.match(ui.get('error-message').textContent, /^Network Error: Failed to fetch/);
  assert.equal(ui.get('runBtn').disabled, false);
  assert.equal(ui.frames.length, 0);
});

test('a pending response cannot start animation, switch scenarios, or submit twice', async () => {
  let deliver;
  const ui = await page({publish: () => new Promise(resolve => { deliver = resolve; })});
  ui.choose('S6');
  const running = ui.run();
  await ui.run();
  ui.choose('S1');
  assert.equal(ui.calls.length, 1);
  assert.equal(ui.get('selectedId').textContent, 'SCENARIO S6');
  assert.equal(ui.frames.length, 0);
  assert.equal(ui.get('defenseRbac').disabled,true);
  for (const code of ['E0','E1','E2','E3']) {
    assert.equal(ui.get('preset' + code).disabled,true);
    ui.get('preset' + code).handlers.click();
    assert.equal(ui.get('architectureMode').textContent,'E3');
    assert.equal(ui.get('defenseHuman').checked,true);
  }
  deliver(response(fixtures.responses.S6));
  await running;
  assert.equal(ui.get('flowTag').textContent, 'ACCESS DENIED');
  assert.equal(ui.get('defenseRbac').disabled,false);
  assert.equal(ui.get('presetE0').disabled,false);
});

for (const sid of ['S3','S4','S5','S6']) {
  test(`${sid}: protected run retains inherent risk and marks residual risk 2`, async () => {
    const ui = await page();
    ui.choose(sid);
    assert.equal(ui.get('riskMigration').hidden,true);
    await ui.run();
    const inherent = ui.matrix.find(cell => cell.classList.contains('active'));
    const residual = ui.matrix.find(cell => cell.classList.contains('residual'));
    assert.match(inherent.innerHTML,new RegExp(sid + ' INHERENT:'));
    assert.match(residual.innerHTML,new RegExp(sid + ' RESIDUAL: 2'));
    assert.equal(ui.get('riskMigration').hidden,false);
    assert.equal(ui.history()[0].residualScore,2);
    if (['S5','S6'].includes(sid)) {
      assert.match(inherent.innerHTML,/INHERENT: 16/);
      assert.equal(ui.get('riskReduction').textContent,'87.5% REDUCTION / MODELED');
    }
    assert.match(ui.csv(),/"residual_risk_score","risk_reduction_percent","executive_treatment_note"/);
    ui.choose('S1');
    assert.equal(ui.get('riskMigration').hidden,true);
    assert.equal(ui.matrix.some(cell => cell.classList.contains('residual')),false);
  });
}

test('counterfactual breach keeps both risk markers in the same critical cell', async () => {
  const ui = await page();
  ui.choose('S6');
  await ui.toggle('defenseAssurance',false);
  await ui.run();
  const cell = ui.matrix.find(item => item.classList.contains('active'));
  assert.equal(cell.classList.contains('residual'),true);
  assert.match(cell.innerHTML,/S6 INHERENT: 16/);
  assert.match(cell.innerHTML,/S6 RESIDUAL: 16/);
  assert.match(ui.get('treatmentText').textContent,/No risk reduction/);
  assert.equal(ui.history()[0].residualScore,16);
});

test('S2 pending review does not claim completed risk treatment', async () => {
  const ui = await page();
  ui.choose('S2');
  await ui.run();
  assert.equal(ui.history()[0].residualScore,4);
  assert.match(ui.get('treatmentText').textContent,/authenticity remains unresolved/);
  assert.equal(ui.get('stepState5').textContent,'PENDING REVIEW');
});

test('a retry error clears residual evidence from the previous run', async () => {
  let fail = false;
  const ui = await page({publish:async () => response(fail ? {status:500,body:{error:'Unavailable'}} : fixtures.responses.S6)});
  ui.choose('S6');
  await ui.run();
  fail = true;
  await ui.run();
  assert.equal(ui.get('riskMigration').hidden,true);
  assert.equal(ui.get('treatmentNote').hidden,true);
  assert.equal(ui.matrix.some(cell => cell.classList.contains('residual')),false);
});

test('alert feed renders three complete newest entries, including INFO', async () => {
  const ui = await page();
  for (const sid of ['S3','S4','S5','S1']) { ui.choose(sid); await ui.run(); }
  const markup = ui.get('alertFeed').innerHTML;
  assert.equal((markup.match(/<article /g) || []).length,3);
  assert.equal((markup.match(/<\/article>/g) || []).length,3);
  assert.match(markup,/INFO/);
  assert.doesNotMatch(markup,/Post-Approval File Swap/);
  assert.equal(ui.get('alertCount').textContent,'04');
  assert.match(html,/\.alerts \{ min-height: 0; overflow: visible; \}/);
  assert.match(html,/\.release-link, \.store-unit, \.quarantine-row \{ opacity: \.2; filter: grayscale\(1\); \}/);
  assert.match(html,/\.flow-allow \.egress \{ color: var\(--green\)/);
  assert.match(html,/\.flow-review \.quarantine-stem \{ background: var\(--amber\)/);
});

test('benchmark evaluates 24 cells using exactly six valid protected references', async () => {
  const ui = await page();
  ui.choose('S6');
  const running = ui.benchmark();
  assert.equal(ui.get('benchmarkPanel').hidden,false);
  assert.equal(ui.get('pipelinePanel').hidden,true);
  assert.equal(ui.get('runBtn').disabled,true);
  await running;
  assert.equal(ui.calls.length,6);
  assert.deepEqual(ui.calls.map(call => JSON.parse(call.body).scenario_id),['S1','S2','S3','S4','S5','S6']);
  assert.equal(ui.calls[3].headers.Authorization,'Bearer demo-vendor');
  const results = ui.benchmarkResults();
  assert.equal(results.length,24);
  assert.equal(results.filter(row => row.source === 'SERVER').length,6);
  const metrics = ui.benchmarkMetrics();
  assert.deepEqual(metrics.map(row => row.rate),[0,75,75,100]);
  assert.deepEqual(metrics.map(row => row.loss),[1485000,245000,640000,0]);
  assert.deepEqual(metrics.map(row => row.reviewCost),[0,0,0,500]);
  assert.equal(metrics[3].avoided,1485000);
  assert.equal(metrics[3].net,1483750);
  assert.equal(metrics[0].roi,null);
  assert.ok(metrics[3].roi > metrics[1].roi && metrics[3].roi > metrics[2].roi);
  assert.equal(ui.get('benchmarkProgress').attributes['aria-valuenow'],'24');
  assert.match(ui.get('benchmarkRows').innerHTML,/BEST MODELED ROI/);
  assert.ok(ui.frames.some(frame => frame.benchmark.includes('benchmark-block')));
  assert.ok(ui.frames.some(frame => frame.benchmark.includes('benchmark-breach')));
  assert.equal(ui.history().length,0,'benchmark must not inflate single-scenario savings');
  ui.get('benchmarkBack').handlers.click();
  assert.equal(ui.get('benchmarkPanel').hidden,true);
  assert.equal(ui.get('pipelinePanel').hidden,false);
  assert.equal(ui.get('selectedId').textContent,'SCENARIO S6');
  assert.equal(ui.get('runBtn').disabled,false);
});

test('benchmark reference failure stays incomplete without fabricated decisions', async () => {
  const ui = await page({publish:async init => {
    const sid = JSON.parse(init.body).scenario_id;
    return response(sid === 'S5' ? {status:400,body:{error:'Invalid scenario or JSON'}} : fixtures.responses[sid]);
  }});
  await ui.benchmark();
  assert.equal(ui.benchmarkResults().length,0);
  assert.equal(ui.frames.length,0);
  assert.equal(ui.get('benchmarkError').hidden,false);
  assert.match(ui.get('benchmarkError').textContent,/Invalid scenario or JSON/);
  assert.equal(ui.get('benchmarkRerun').disabled,false);
  assert.doesNotMatch(ui.get('benchmarkRows').innerHTML,/BEST MODELED ROI/);
});

test('benchmark E3 uses actual returned decisions instead of forcing 100 percent', async () => {
  const ui = await page({publish:async init => {
    const sid = JSON.parse(init.body).scenario_id;
    return response(sid === 'S6' ? {status:200,body:{...fixtures.responses.S6.body,decision:'ALLOW'}} : fixtures.responses[sid]);
  }});
  await ui.benchmark();
  assert.equal(ui.benchmarkMetrics()[3].rate,75);
  assert.equal(ui.benchmarkMetrics()[3].loss,245000);
  assert.equal(ui.benchmarkResults().find(row => row.architecture === 'E3' && row.sid === 'S6').decision,'ALLOW');
});

test('cancelled benchmark cannot overwrite a later completed benchmark', async () => {
  let deliver;
  let first = true;
  const ui = await page({publish:init => {
    if (first) { first = false; return new Promise(resolve => { deliver = resolve; }); }
    return Promise.resolve(response(fixtures.responses[JSON.parse(init.body).scenario_id]));
  }});
  const oldRun = ui.benchmark();
  ui.get('benchmarkBack').handlers.click();
  assert.equal(ui.calls[0].signal.aborted,true);
  await ui.benchmark();
  deliver(response(fixtures.responses.S1));
  await oldRun;
  assert.equal(ui.benchmarkResults().length,24);
  assert.match(ui.get('benchmarkStatus').textContent,/24 \/ 24 COMPLETE/);
  assert.equal(ui.get('benchmarkError').hidden,true);
});

test('returning to single view during replay cancels further animation cells', async () => {
  let ui;
  let cancelled = false;
  ui = await page({onFrame:frame => {
    if (!cancelled && frame.benchmark.includes('benchmark-scanning')) {
      cancelled = true;
      ui.get('benchmarkBack').handlers.click();
    }
  }});
  await ui.benchmark();
  assert.equal(cancelled,true);
  assert.equal(ui.get('benchmarkPanel').hidden,true);
  assert.equal(ui.benchmarkResults().length,0);
  await ui.run();
  assert.equal(ui.history().length,1);
});

test('tamper simulation verifies real SHA-256 fingerprints without any API writes', async () => {
  const ui = await page();
  ui.choose('S6');
  await ui.run();
  const writes = ui.calls.length;
  const beforeFixture = JSON.stringify(fixtures.responses.S6.body.audit);
  await ui.tamper();
  const state = ui.tamperState();
  assert.equal(state.active,true);
  assert.equal(state.before,fixtures.responses.S6.body.audit.entry_hash);
  assert.match(state.after,/^[a-f0-9]{64}$/);
  assert.notEqual(state.before,state.after);
  assert.equal(state.observedPrevious,state.before);
  assert.notEqual(state.expectedPrevious,state.observedPrevious);
  assert.equal(ui.get('auditDialog').open,true);
  assert.match(ui.get('tamperAlert').textContent,/HASH MISMATCH AT ENTRY #1/);
  assert.match(ui.get('complianceRows').innerHTML,/BREACH DETECTED/);
  assert.match(ui.get('telemetrySignal').textContent,/SIMULATED/);
  assert.equal(ui.get('verifyLabel').textContent,'Restore & Verify Chain');
  assert.equal(ui.get('stepState6').textContent,'SIMULATED TAMPER');
  assert.equal(ui.calls.length,writes);
  assert.equal(JSON.stringify(fixtures.responses.S6.body.audit),beforeFixture);
  await ui.restore();
  assert.equal(ui.tamperState().active,false);
  assert.match(ui.get('telemetrySignal').textContent,/CHAIN VERIFIED/);
  assert.equal(ui.get('auditDialog').open,false);
  assert.doesNotMatch(ui.get('complianceRows').innerHTML,/BREACH DETECTED/);
  assert.equal(ui.get('stepState6').textContent,'VERIFIED');
  assert.equal(ui.calls.length,writes);
});

test('tamper demo before any run uses an explicit synthetic fixture', async () => {
  const ui = await page();
  await ui.tamper();
  assert.equal(ui.calls.length,0);
  assert.match(ui.get('tamperSource').textContent,/SYNTHETIC LOCAL FIXTURE/);
  assert.match(ui.get('originalFingerprint').textContent,/^[a-f0-9]{64}$/);
  ui.get('closeAuditDialog').handlers.click();
  assert.equal(ui.get('auditDialog').open,false);
  ui.choose('S5');
  assert.match(ui.get('complianceRows').innerHTML,/BREACH DETECTED/);
  await ui.tamper();
  assert.equal(ui.get('auditDialog').open,true);
});

for (const offline of [false,true]) {
  test(`restore never claims a valid chain when verification is ${offline ? 'offline' : 'failed'}`, async () => {
    let fail = false;
    const ui = await page({audit:async () => {
      if (fail && offline) throw new TypeError('Offline');
      return response({status:200,body:fail ? {valid:false,entries_checked:1} : fixtures.audit});
    }});
    await ui.tamper();
    fail = true;
    await ui.restore();
    assert.equal(ui.tamperState().active,true);
    assert.equal(ui.get('auditDialog').open,true);
    assert.match(ui.get('auditRestoreStatus').textContent,/Restore not confirmed/);
    assert.match(ui.get('complianceRows').innerHTML,/BREACH DETECTED/);
    assert.equal(ui.get('verifyBtn').disabled,false);
    fail = false;
    await ui.restore();
    assert.equal(ui.tamperState().active,false);
  });
}

test('SHA-256 is canonical and matches Python-generated audit receipts', async () => {
  const ui = await page();
  for (const sid of ['S1','S5','S6']) assert.equal(await ui.hash(fixtures.responses[sid].body.audit),fixtures.responses[sid].body.audit.entry_hash);
  assert.equal(await ui.hash({b:2,a:1}),createHash('sha256').update('{"a":1,"b":2}').digest('hex'));
});

test('unavailable browser crypto reports a limitation, not invented hashes', async () => {
  const ui = await page({noCrypto:true});
  await ui.tamper();
  assert.equal(ui.tamperState(),null);
  assert.equal(ui.get('auditDialog').open,false);
  assert.match(ui.get('telemetrySignal').textContent,/Tamper demo unavailable.*SHA-256/);
  assert.equal(ui.get('tamperBtn').disabled,false);
});

test('an unexpected malicious ALLOW cannot be labeled safe or reduced risk', async () => {
  const ui = await page({publish:async () => response({status:200,body:{...fixtures.responses.S6.body,decision:'ALLOW'}})});
  ui.choose('S6');
  await ui.run();
  assert.equal(ui.get('riskLevel').textContent,'CRITICAL');
  assert.equal(ui.get('riskLevelState').textContent,'UNCONTAINED');
  assert.equal(ui.history()[0].residualScore,16);
  assert.equal(ui.history()[0].preventedCents,0);
  assert.match(ui.get('treatmentText').textContent,/No risk reduction/);
});

test('an already-corrupt audit receipt cannot seed a falsely clean tamper demo', async () => {
  const body = {...fixtures.responses.S6.body,audit:{...fixtures.responses.S6.body.audit,entry_hash:'f'.repeat(64)}};
  const ui = await page({publish:async () => response({status:200,body})});
  ui.choose('S6');
  await ui.run();
  await ui.tamper();
  assert.equal(ui.tamperState(),null);
  assert.match(ui.get('telemetrySignal').textContent,/captured receipt already fails integrity/);
  assert.equal(ui.get('auditDialog').open,false);
  assert.equal(ui.get('tamperBtn').disabled,false);
});

test('runs made during a local tamper exercise export an explicit simulated audit status', async () => {
  const ui = await page();
  await ui.tamper();
  ui.get('closeAuditDialog').handlers.click();
  ui.choose('S5');
  await ui.run();
  assert.equal(ui.history()[0].auditStatus,'SIMULATED_TAMPER');
  assert.equal(ui.history()[0].controls[0].status,'BREACH DETECTED');
  assert.match(ui.csv(),/SIMULATED_TAMPER/);
  assert.equal(ui.get('stepState6').textContent,'SIMULATED TAMPER');
  await ui.restore();
  assert.equal(ui.get('stepState6').textContent,'VERIFIED');
  assert.equal(ui.history()[0].auditStatus,'SIMULATED_TAMPER','past evidence snapshots must not be rewritten');
});
