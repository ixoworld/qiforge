// Static, credential-free MCP App. Only the embedding host can invoke tools.
export const reviewHtml = String.raw`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <meta name="referrer" content="no-referrer" />
    <meta
      http-equiv="Content-Security-Policy"
      content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"
    />
    <title>Review simulation · QiForge Studio</title>
    <style>
      * {
        box-sizing: border-box;
      }
      :root {
        color-scheme: light;
        --ink: #102e32;
        --accent: #006c65;
        --muted: #486466;
        --line: #d6e3e1;
        --pale: #e7f4f1;
      }
      body {
        margin: 0;
        background: #f4f8f7;
        color: var(--ink);
        font:
          15px/1.5 system-ui,
          sans-serif;
        overflow-wrap: anywhere;
      }
      main {
        max-width: 1020px;
        margin: auto;
        padding: 22px clamp(14px, 4vw, 40px) 32px;
      }
      header,
      .row,
      .brand,
      footer,
      .tools {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        flex-wrap: wrap;
      }
      header {
        border-bottom: 1px solid var(--line);
        padding-bottom: 18px;
        margin-bottom: 24px;
      }
      .brand {
        font-weight: 720;
        letter-spacing: -0.04em;
        font-size: 18px;
        gap: 9px;
      }
      svg {
        color: var(--accent);
      }
      .badge {
        background: #d3efea;
        color: #075749;
        padding: 5px 11px;
        border-radius: 20px;
        font-size: 12px;
        font-weight: 700;
      }
      h1,
      h2,
      p {
        margin: 0;
      }
      h1 {
        font-size: clamp(26px, 4vw, 38px);
        line-height: 1.15;
        letter-spacing: -0.04em;
        margin: 4px 0 9px;
      }
      h2 {
        font-size: 17px;
        letter-spacing: -0.02em;
      }
      p,
      small {
        color: var(--muted);
      }
      small {
        font-size: 13px;
        display: block;
      }
      .eyebrow {
        font-weight: 700;
        letter-spacing: 0.12em;
        font-size: 11px;
        text-transform: uppercase;
      }
      .grid {
        display: grid;
        grid-template-columns: minmax(0, 1.55fr) minmax(0, 1fr);
        gap: 18px;
        align-items: start;
        margin: 22px 0;
      }
      article,
      section,
      details,
      dialog {
        border: 1px solid var(--line);
        border-radius: 15px;
        background: white;
        padding: 20px;
      }
      article {
        background: #103638;
        color: white;
        border: 0;
        margin-bottom: 14px;
      }
      article p,
      article small {
        color: #cef0ea;
      }
      article strong {
        display: block;
        font-size: 29px;
        letter-spacing: -0.04em;
        margin: 4px 0;
      }
      article small {
        margin-top: 12px;
        padding-top: 12px;
        border-top: 1px solid #486364;
      }
      ol {
        list-style: none;
        padding: 0;
        margin: 12px 0 0;
      }
      li {
        display: grid;
        grid-template-columns: 30px minmax(0, 1fr) auto;
        gap: 10px;
        align-items: start;
        padding: 14px 0;
        border-top: 1px solid var(--line);
      }
      li:last-child {
        padding-bottom: 0;
      }
      .num {
        border-radius: 50%;
        background: #edf2f1;
        text-align: center;
        font-weight: 650;
        line-height: 30px;
        font-size: 13px;
      }
      li b {
        display: block;
        font-size: 14px;
      }
      li em {
        font-style: normal;
        text-align: right;
        color: var(--muted);
        font-size: 12px;
        font-weight: 650;
      }
      li.current .num {
        background: var(--ink);
        color: white;
      }
      li.done .num {
        background: #cef2e6;
        color: #00664d;
      }
      li.done em {
        color: #00664d;
      }
      li.failed em,
      .danger {
        color: #a22e21;
      }
      progress {
        display: block;
        width: 100%;
        height: 7px;
        margin: 16px 0 6px;
        border: 0;
        accent-color: var(--accent);
      }
      details {
        padding: 14px 16px;
      }
      details + details {
        margin-top: 10px;
      }
      summary {
        font-weight: 650;
        cursor: pointer;
      }
      details p,
      details code {
        display: block;
        margin-top: 9px;
        font-size: 13px;
      }
      code {
        overflow-wrap: anywhere;
        white-space: normal;
        color: var(--ink);
      }
      footer {
        border-top: 1px solid var(--line);
        padding-top: 16px;
      }
      .tools {
        justify-content: flex-start;
      }
      button {
        color: var(--ink);
        font: inherit;
        font-size: 14px;
        font-weight: 650;
        padding: 0 15px;
        min-height: 44px;
        background: white;
        border: 1px solid #baccca;
        border-radius: 10px;
        cursor: pointer;
      }
      button:hover {
        background: var(--pale);
      }
      button.primary {
        background: var(--accent);
        color: white;
        border-color: var(--accent);
      }
      button.primary:hover {
        background: #00564e;
      }
      button:disabled {
        opacity: 0.55;
        cursor: default;
      }
      button:focus-visible,
      summary:focus-visible {
        outline: 3px solid #1882cf;
        outline-offset: 3px;
      }
      dialog {
        color: inherit;
        max-width: min(420px, 92vw);
      }
      dialog::backdrop {
        background: #0b2e3480;
      }
      dialog p {
        margin: 14px 0;
      }
      #message {
        margin-top: 14px;
        font-weight: 550;
      }
      [hidden] {
        display: none !important;
      }
      @media (max-width: 680px) {
        .grid {
          display: flex;
          flex-direction: column-reverse;
          gap: 12px;
        }
        .grid > * {
          width: 100%;
        }
        section,
        article {
          padding: 16px;
        }
        header {
          margin-bottom: 18px;
        }
        .tools,
        footer {
          justify-content: stretch;
        }
        footer button,
        .tools {
          flex: auto;
        }
        li {
          grid-template-columns: 30px 1fr;
        }
        li em {
          grid-column: 2;
          text-align: left;
        }
        li {
          row-gap: 3px;
        }
        .badge {
          font-size: 11px;
        }
      }
    </style>
  </head>
  <body>
    <main>
      <header>
        <div class="brand">
          <svg viewBox="0 0 32 32" width="30" height="30" aria-hidden="true">
            <circle cx="15" cy="15" r="12" stroke="currentColor" stroke-width="4" fill="none" />
            <path d="M17 17L29 29" stroke="#1db6a1" stroke-width="5" stroke-linecap="round" />
          </svg>
          QiForge Studio
        </div>
        <span class="badge">Pandora · Simulation</span>
      </header>
      <div id="run" hidden>
        <p class="eyebrow" id="phase"></p>
        <h1 id="name"></h1>
        <p id="service"></p>
        <div class="grid">
          <section>
            <div class="row">
              <h2>Run progress</h2>
              <small id="count"></small>
            </div>
            <progress id="progress" aria-label="Steps verified"></progress>
            <ol id="steps" aria-label="Provisioning steps"></ol>
          </section>
          <aside>
            <article>
              <p class="eyebrow">Planned maximum</p>
              <strong id="budget"></strong>
              <p id="split"></p>
              <small>
                Actual spend is zero. This simulation cannot sign, transfer funds or publish.
              </small>
            </article>
            <details>
              <summary>Authority and recovery</summary>
              <p id="authority"></p>
              <p>
                Before funding, prove key recovery and rotation. Each provider requires its own
                authority. Keep recovery material outside Studio.
              </p>
              <p id="owner"></p>
              <code id="handoff"></code>
            </details>
            <details>
              <summary>What becomes public</summary>
              <p id="disclosure"></p>
            </details>
            <details>
              <summary>Plan details and changes</summary>
              <p id="runLabel"></p>
              <code id="digest"></code>
              <p id="changes"></p>
              <p>
                To edit the plan, change the source file and run the following commands with a new ID.
                The existing run stays unchanged.
              </p>
              <code>qiforge-studio plan --file plan.json</code>
              <code>qiforge-studio apply --file plan.json --run-id new-id</code>
            </details>
          </aside>
        </div>
      </div>
      <footer>
        <button id="refresh" hidden>Refresh</button>
        <div class="tools" id="controls" hidden>
          <button id="cancel" class="danger">Cancel run</button>
          <button id="pause">Pause</button>
          <button id="resume" class="primary">Simulate next step</button>
        </div>
      </footer>
      <p role="status" aria-live="polite" id="message">Waiting for a Studio run from the host…</p>
    </main>
    <dialog id="confirm" aria-labelledby="confirmTitle">
      <h2 id="confirmTitle">Cancel this simulation?</h2>
      <p>This stops the run permanently. Verified steps remain in the history.</p>
      <div class="tools">
        <button id="keep">Keep run</button>
        <button id="stop" class="danger">Confirm cancellation</button>
      </div>
    </dialog>
    <script>
      'use strict';
      const el = (id) => document.getElementById(id);
      const titles = {
        fund: 'Fund the Oracle',
        register: 'Register the Oracle',
        matrix: 'Set up Matrix',
        'publish-service': 'Publish the offer',
        'publish-domain': 'Save the private domain',
        deploy: 'Deploy Workers',
      };
      const labels = {
        planned: 'Requested',
        'awaiting-consent': 'Owner review requested',
        executing: 'In progress',
        reconciling: 'Checking outcome',
        paused: 'Paused',
        failed: 'Failed',
        disputed: 'Verification failed',
        cancelled: 'Cancelled',
        completed: 'Completed',
        verified: 'Verified',
        queued: 'Queued',
        verifying: 'Verifying',
      };
      let target = null,
        run = null,
        busy = null,
        paused = false,
        stale = false,
        serial = 1;
      const send = (msg) => window.parent.postMessage({ jsonrpc: '2.0', ...msg }, target || '*');
      const announce = (text) => {
        el('message').textContent = text;
      };
      const amount = (value) => {
        const whole = Math.floor(value / 1000000).toLocaleString('en');
        const fraction = String(value % 1000000)
          .padStart(6, '0')
          .replace(/0+$/, '');
        return fraction ? whole + '.' + fraction : whole;
      };
      const terminal = () => ['cancelled', 'completed', 'disputed', 'failed'].includes(run.state);
      function controls() {
        const waiting = run.state === 'awaiting-consent';
        el('refresh').hidden = false;
        el('controls').hidden = terminal();
        el('pause').hidden = paused || waiting;
        el('resume').hidden = waiting;
        el('resume').textContent = paused
          ? 'Resume'
          : run.nextAction === 'reconcile'
            ? 'Check outcome'
            : 'Simulate next step';
        el('refresh').disabled = Boolean(busy);
        el('cancel').disabled =
          el('pause').disabled =
          el('resume').disabled =
            Boolean(busy) || stale || run.nextAction === 'wait-for-writer';
      }
      function display(next) {
        const review = next?.review;
        const n = (v) => Number.isSafeInteger(v) && v >= 0;
        const steps = next?.steps;
        const digest = (value) => typeof value === 'string' && /^sha256:[0-9a-f]{64}$/.test(value);
        const validName = (value) =>
          typeof value === 'string' && value.length > 0 && value.length <= 1024;
        const services = review?.services;
        if (
          !validName(review?.name) ||
          !Array.isArray(services) ||
          !services.length ||
          services.length > 20 ||
          !services.every((s) => validName(s.name) && n(s.pricePay)) ||
          typeof review.domain !== 'boolean' ||
          !Array.isArray(next?.receiptDigests) ||
          !next.receiptDigests.every(digest)
        )
          throw Error();
        if (
          next?.mode !== 'simulation' ||
          next.version !== 1 ||
          review?.chainId !== 'pandora-8' ||
          typeof next.runId !== 'string' ||
          !/^[a-z0-9][a-z0-9-]{0,62}$/.test(next.runId) ||
          !digest(next.planDigest) ||
          !/^did:ixo:ixo1[a-z0-9]{38}$/.test(review.ownerDid) ||
          !n(next.revision) ||
          !Object.hasOwn(labels, next.state) ||
          ![
            review.fundingUixo,
            review.feesUixo,
            review.pricePay,
            review.fundingUixo + review.feesUixo,
          ].every(n) ||
          !Array.isArray(steps) ||
          !steps.length ||
          steps.length > 6 ||
          !Array.isArray(review.actions) ||
          review.actions.length !== steps.length ||
          next.receiptDigests.length > steps.length ||
          !review.actions.every(
            (a, i) =>
              Object.hasOwn(titles, a.kind) &&
              n(a.maxFeeUixo) &&
              steps[i]?.actionId === a.id &&
              Object.hasOwn(labels, steps[i]?.state),
          )
        )
          throw Error();
        if (
          review.actions.reduce((total, a) => total + a.maxFeeUixo, 0) !== review.feesUixo ||
          steps.some((s, i) => (s.state === 'verified') !== i < next.receiptDigests.length) ||
          ![
            'resume',
            'request-owner-review',
            'reconcile',
            'wait-for-writer',
            'none',
            'inspect-conflict',
          ].includes(next.nextAction)
        )
          throw Error();
        if (
          run &&
          (next.runId !== run.runId ||
            next.planDigest !== run.planDigest ||
            review.ownerDid !== run.review.ownerDid ||
            next.revision < run.revision)
        )
          throw Error();
        if (el('confirm').open) el('confirm').close();
        const old = run;
        run = next;
        stale = false;
        el('run').hidden = false;
        el('phase').textContent = 'Testnet / ' + labels[run.state];
        el('name').textContent = review.name;
        el('service').textContent = services
          .map((s) => s.name + ' · ' + s.pricePay + ' PAY')
          .join(' / ');
        el('budget').textContent = amount(review.fundingUixo + review.feesUixo) + ' test IXO';
        el('split').textContent =
          amount(review.fundingUixo) + ' funding + up to ' + amount(review.feesUixo) + ' in fees';
        el('count').textContent = next.receiptDigests.length + ' of ' + steps.length + ' verified';
        el('progress').max = steps.length;
        el('progress').value = next.receiptDigests.length;
        el('steps').replaceChildren();
        for (const [i, step] of steps.entries()) {
          const a = review.actions[i];
          const row = document.createElement('li');
          row.className =
            step.state === 'verified'
              ? 'done'
              : step.state === 'queued'
                ? ''
                : ['failed', 'disputed'].includes(step.state)
                  ? 'failed'
                  : 'current';
          const index = document.createElement('span'),
            copy = document.createElement('div'),
            title = document.createElement('b'),
            desc = document.createElement('small'),
            state = document.createElement('em');
          index.textContent = i + 1;
          index.className = 'num';
          title.textContent = titles[a.kind];
          desc.textContent = 'Fee cap ' + amount(a.maxFeeUixo) + ' test IXO';
          if (a.kind === 'publish-domain')
            desc.textContent +=
              ' · Private VFS documents for domain context. ' +
              (step.state === 'verified'
                ? 'Simulated check passed. No files written.'
                : 'No access granted. Check status before retrying.');
          copy.append(title, desc);
          state.textContent = labels[step.state];
          row.append(index, copy, state);
          el('steps').append(row);
        }
        el('authority').textContent =
          'Simulation only. Live actions require a verified grant or direct owner signature. Unsupported actions always require a signature.';
        el('owner').textContent = 'Owner · ' + review.ownerDid;
        el('handoff').textContent =
          run.state === 'awaiting-consent' ? 'Review reference · studio:review:' + run.runId : '';
        el('disclosure').textContent =
          'A live service publishes the Oracle identity and offer. ' +
          (review.domain
            ? 'Only the proof and link to private VFS documents are public.'
            : 'No private domain is included.');
        el('runLabel').textContent = 'Run ' + run.runId + ' · revision ' + run.revision;
        el('digest').textContent = run.planDigest;
        el('changes').textContent = old
          ? 'Plan unchanged. ' +
            (old.revision === run.revision
              ? 'Revision unchanged.'
              : 'Revision ' + old.revision + ' → ' + run.revision + '.')
          : 'First review of this plan.';
        controls();
        announce(
          terminal()
            ? labels[run.state] + '.'
            : run.nextAction === 'wait-for-writer'
              ? 'An operation is pending. Refresh before retrying.'
              : run.state === 'awaiting-consent'
                ? 'Owner review required. Ask the host for the private handoff.'
                : paused
                  ? 'Paused in this view. Other clients can still advance.'
                  : 'Each step requires an explicit request. Refresh to check for changes.',
        );
      }
      function failed() {
        if (!run) return announce('Run unavailable. Reopen a verified Studio run.');
        if (el('confirm').open) el('confirm').close();
        stale = true;
        el('run').hidden = true;
        controls();
        el('controls').hidden = true;
        announce('Unable to verify this run. Check your account and refresh before continuing.');
      }
      function invoke(action) {
        if (!run || busy || !target || ((stale || terminal()) && action !== 'status')) return;
        const id = ++serial;
        const args = { runId: run.runId };
        if (action !== 'status') args.revision = run.revision;
        busy = id;
        controls();
        announce('Checking the run…');
        send({ id, method: 'tools/call', params: { name: 'oracle_' + action, arguments: args } });
        setTimeout(() => {
          if (busy === id) {
            busy = null;
            failed();
          }
        }, 15000);
      }
      el('pause').onclick = () => {
        paused = true;
        controls();
        announce('Paused in this view. Other clients can still advance.');
        el('resume').focus();
      };
      el('resume').onclick = () => {
        if (paused) {
          paused = false;
          controls();
          announce('Ready. Choose a step to continue.');
        } else invoke('resume');
      };
      el('refresh').onclick = () => invoke('status');
      el('cancel').onclick = () => el('confirm').showModal();
      el('keep').onclick = () => el('confirm').close();
      el('stop').onclick = () => {
        el('confirm').close();
        invoke('cancel');
      };
      if (window.parent !== window) {
        window.addEventListener('message', (event) => {
          if (
            event.source !== window.parent ||
            !event.origin ||
            event.origin === 'null' ||
            (target && target !== event.origin)
          )
            return;
          const msg = event.data;
          if (msg?.jsonrpc !== '2.0') return;
          if (!target) {
            if (msg.id !== 1 || msg.result?.protocolVersion !== '2026-01-26' || msg.error) return;
            target = event.origin;
            send({ method: 'ui/notifications/initialized', params: {} });
            return;
          }
          try {
            if (msg.method === 'ui/notifications/tool-result' && !busy)
              display(msg.params?.structuredContent);
            else if (busy && msg.id === busy) {
              busy = null;
              if (msg.error || msg.result?.isError) throw Error();
              display(msg.result?.structuredContent);
            }
          } catch {
            failed();
          }
        });
        send({
          id: 1,
          method: 'ui/initialize',
          params: {
            appInfo: { name: 'QiForge Studio', version: '1.0.0' },
            appCapabilities: {},
            protocolVersion: '2026-01-26',
          },
        });
      } else announce('Open this review in a Studio-compatible MCP host.');
    </script>
  </body>
</html>
`;
