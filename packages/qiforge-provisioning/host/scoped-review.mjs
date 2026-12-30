// Fixed synthetic Cold Chain scenario. No signing or provider credentials.
export const scopedReviewHtml = String.raw`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <meta name="referrer" content="no-referrer" />
    <meta
      http-equiv="Content-Security-Policy"
      content="default-src 'none'; connect-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"
    />
    <title>Owner review · QiForge Studio</title>
    <style>
      * {
        box-sizing: border-box;
      }
      :root {
        color-scheme: light;
        --ink: #102e32;
        --muted: #486466;
        --teal: #006c65;
        --line: #d6e3e1;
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
        max-width: 1030px;
        margin: auto;
        padding: 20px clamp(14px, 4vw, 40px) 36px;
      }
      header,
      .row,
      .brand,
      .actions {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        flex-wrap: wrap;
      }
      header {
        padding-bottom: 18px;
        border-bottom: 1px solid var(--line);
        margin-bottom: 24px;
      }
      .brand {
        font-size: 18px;
        font-weight: 720;
        letter-spacing: -0.04em;
      }
      .badge {
        background: #d3efea;
        color: #075749;
        border-radius: 22px;
        font-weight: 700;
        padding: 5px 10px;
        font-size: 12px;
      }
      h1,
      h2,
      h3,
      p,
      ol,
      dl,
      dd {
        margin: 0;
      }
      h1 {
        font-size: clamp(27px, 4vw, 38px);
        line-height: 1.15;
        letter-spacing: -0.04em;
        margin: 3px 0 6px;
      }
      h2 {
        font-size: 21px;
        letter-spacing: -0.035em;
        line-height: 1.3;
        margin: 5px 0 9px;
      }
      p,
      small,
      dt {
        color: var(--muted);
      }
      small {
        font-size: 13px;
      }
      .label {
        font-weight: 720;
        font-size: 11px;
        letter-spacing: 0.12em;
        text-transform: uppercase;
      }
      .grid {
        display: grid;
        grid-template-columns: minmax(0, 1.5fr) minmax(0, 1fr);
        gap: 16px;
        margin: 18px 0;
        align-items: start;
      }
      article,
      aside,
      details {
        padding: 20px;
        border-radius: 16px;
        border: 1px solid var(--line);
        background: white;
      }
      aside {
        background: #103638;
        color: white;
        border: 0;
      }
      aside p,
      aside small {
        color: #cef0ea;
      }
      aside strong {
        font-size: 29px;
        letter-spacing: -0.04em;
        display: block;
        margin: 1px 0;
      }
      aside hr {
        border: 0;
        border-top: 1px solid #426261;
        margin: 13px 0;
      }
      aside small {
        display: block;
      }
      .bar {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 6px;
        margin-top: 20px;
        font-size: 13px;
        color: var(--muted);
        font-weight: 600;
      }
      .bar span {
        border-top: 5px solid #cfdddb;
        padding-top: 6px;
      }
      .bar .done {
        border-color: #5bc6b6;
      }
      .bar [aria-current] {
        color: var(--teal);
        border-color: currentColor;
      }
      #countdown {
        font-variant-numeric: tabular-nums;
      }
      #scope {
        margin-top: 12px;
        color: var(--ink);
        font-weight: 600;
      }
      #identity {
        font-size: 13px;
        background: #e7f4f1;
        margin-top: 12px;
        padding: 10px;
        border-radius: 9px;
        color: #075749;
      }
      .actions {
        margin-top: 18px;
      }
      button {
        cursor: pointer;
        background: var(--teal);
        color: white;
        padding: 10px 16px;
        border: 1px solid transparent;
        border-radius: 10px;
        min-height: 44px;
        font:
          650 14px system-ui,
          sans-serif;
      }
      #decline {
        color: #972d21;
        background: white;
        border-color: var(--line);
      }
      button:hover {
        filter: brightness(0.92);
      }
      button:disabled {
        opacity: 0.55;
        cursor: wait;
      }
      :focus-visible {
        outline: 3px solid #0871bf;
        outline-offset: 3px;
      }
      details {
        margin: 12px 0;
        padding: 14px 19px;
      }
      summary {
        font-weight: 680;
        cursor: pointer;
      }
      details p {
        margin-top: 10px;
      }
      dt {
        margin-top: 12px;
        font-size: 13px;
      }
      dd {
        font-size: 13px;
        font-family: ui-monospace, monospace;
      }
      ol {
        list-style: none;
        padding: 0;
      }
      li {
        display: grid;
        align-items: center;
        grid-template-columns: 26px 1fr auto;
        gap: 10px;
        padding: 11px 0;
        border-top: 1px solid var(--line);
      }
      li:first-child {
        margin-top: 12px;
      }
      li b {
        background: #edf3f2;
        text-align: center;
        font-size: 13px;
        line-height: 26px;
        border-radius: 50%;
      }
      li small {
        display: block;
      }
      li strong {
        color: var(--muted);
        font-size: 13px;
      }
      li.verified b {
        background: #d3efea;
        color: #075749;
      }
      li.verified strong {
        color: var(--teal);
      }
      [hidden] {
        display: none !important;
      }
      #notice {
        color: #972d21;
        margin-bottom: 12px;
      }
      @media (max-width: 680px) {
        .grid {
          grid-template-columns: minmax(0, 1fr);
          gap: 12px;
        }
        article,
        aside,
        details {
          padding: 15px;
        }
        .brand {
          font-size: 16px;
          gap: 6px;
        }
        .badge,
        .bar {
          font-size: 11px;
        }
        header {
          margin-bottom: 14px;
          padding-bottom: 12px;
        }
        button {
          flex: auto;
        }
        li {
          grid-template-columns: 26px 1fr;
          gap: 3px 9px;
        }
        li strong {
          grid-column: 2;
        }
      }
    </style>
  </head>
  <body>
    <main>
      <header>
        <div class="brand">
          <svg viewBox="0 0 32 32" width="28" height="28" aria-hidden="true">
            <circle cx="15" cy="15" r="12" stroke="#006c65" stroke-width="4" fill="none" />
            <path
              d="M17 17L29 29"
              stroke="#1db6a1"
              stroke-width="5"
              stroke-linecap="round"
            /></svg
          >QiForge Studio
        </div>
        <span class="badge">Pandora · Simulation</span>
      </header>
      <p class="label">Owner review · pandora-8</p>
      <h1>Qi Cold Chain</h1>
      <p>Cold Chain Excursion Review · 0 PAY per service</p>
      <div id="journey" class="bar" aria-label="Owner decisions">
        <span>1 · Review</span><span>2 · Identity</span><span>3 · Publish</span>
      </div>
      <div class="grid">
        <article>
          <div class="row">
            <p id="counter" class="label"></p>
            <small id="countdown"></small>
          </div>
          <h2 id="heading" tabindex="-1" aria-live="polite">Checking the run…</h2>
          <p id="copy"></p>
          <p id="identity" hidden></p>
          <p id="scope"></p>
          <p id="notice" role="alert"></p>
          <small>Synthetic data only. No real signing, spending or deployment.</small>
          <div class="actions" id="actions" hidden>
            <button id="decline">Decline</button><button id="approve"></button>
          </div>
          <button id="reload" hidden>Reload status</button>
        </article>
        <aside>
          <p class="label">Maximum for this run</p>
          <strong>0.37 test IXO</strong>
          <p>0.25 funding + up to 0.12 in fees</p>
          <hr />
          <small>Identity · 0.31 including fees</small>
          <small>Publication · 0.06 in fees only</small>
          <hr />
          <p id="progress" role="status"></p>
        </aside>
      </div>
      <details>
        <summary>Permissions and destinations</summary>
        <p>
          Each approval covers the listed operations once, for this plan and run only. Check
          recovery and key rotation before funding. Confirm the registered entity before
          publication.
        </p>
        <p>
          The profile, cards, permissions document and free service listing are public. Three
          VFS documents stay private. The chain records a link to the private domain.
        </p>
        <p>Create two Cloudflare Workers in the studio-demo subdomain.</p>
        <dl>
          <dt>MCP Worker</dt>
          <dd>studio-cold-chain-mcp-testnet</dd>
          <dt>Oracle Worker</dt>
          <dd>studio-cold-chain-oracle-testnet</dd>
          <dt>Funding recipient</dt>
          <dd>did:ixo:ixo1qgpqyqszqgpqyqszqgpqyqszqgpqyqszuzefze</dd>
          <dt>Owner</dt>
          <dd id="owner"></dd>
          <dt>Run</dt>
          <dd id="runId"></dd>
          <dt>Plan digest</dt>
          <dd id="planDigest"></dd>
        </dl>
      </details>
      <details open>
        <summary>All 20 operations</summary>
        <ol id="steps"></ol>
      </details>
    </main>
    <script>
      'use strict';
      const el = (id) => document.getElementById(id);
      const phases = ['review', 'identity', 'publish'];
      const messages = {
        review: [
          'Review the plan',
          'Check the Cold Chain service, spending limit and destinations. The next two decisions grant separate permissions for this run.',
          'Review grants no permissions.',
          'Accept plan',
        ],
        identity: [
          'Create the Oracle identity',
          'Verify recovery and rotation, fund the Oracle, create its account, set up Matrix, upload the public profile and register the entity.',
          '6 operations · Up to 0.31 test IXO',
          'Authorise identity',
        ],
        publish: [
          'Publish and deploy',
          'Publish the service and cards, link the private domain after three VFS writes and create the two Workers. This approval applies only to the verified entity below.',
          '14 operations · Up to 0.06 test IXO in fees',
          'Authorise publication',
        ],
        completed: [
          'Simulation complete',
          'All 20 operations verified across three owner decisions.',
          'Actual spend was zero.',
        ],
        declined: [
          'Run declined',
          'No more operations will run. Earlier verified steps remain recorded.',
          '',
        ],
        blocked: [
          'Run blocked',
          'The run stopped before further operations could proceed.',
          '',
        ],
      };
      let current;
      let busy = false;
      let timer;
      function stop(message) {
        clearInterval(timer);
        current = undefined;
        el('actions').hidden = true;
        el('countdown').textContent = '';
        el('notice').textContent = message;
        el('reload').hidden = false;
      }
      function clock() {
        const seconds = current.expiresAt - Math.floor(Date.now() / 1000);
        if (seconds <= 0) return stop('Review expired. Reload to check the run.');
        el('countdown').textContent =
          'Expires in ' + Math.floor(seconds / 60) + 'm ' + (seconds % 60) + 's';
      }
      function render(s) {
        const index = phases.indexOf(s.phase);
        if (
          !Object.hasOwn(messages, s.phase) ||
          !Number.isSafeInteger(s.revision) ||
          s.total !== 20 ||
          !Number.isInteger(s.verified) ||
          s.verified < 0 ||
          s.verified > 20 ||
          !Array.isArray(s.steps) ||
          s.steps.length !== 20 ||
          s.steps.some(
            (step, i) =>
              step.group !== (i < 6 ? 'identity' : 'publish') || !step.label || !step.right,
          ) ||
          !s.owner ||
          !s.planDigest ||
          !s.runId ||
          !Number.isSafeInteger(s.expiresAt) ||
          (s.phase === 'completed' && s.verified !== 20) ||
          (s.phase === 'publish' && (!s.entity || s.verified !== 6)) ||
          (index >= 0 && index < 2 && s.verified !== 0)
        )
          throw Error();
        if (
          current &&
          (s.runId !== current.runId ||
            s.owner !== current.owner ||
            s.planDigest !== current.planDigest ||
            s.revision <= current.revision ||
            JSON.stringify(s.steps) !== JSON.stringify(current.steps) ||
            (current.entity && s.entity !== current.entity))
        )
          throw Error();
        current = s;
        clearInterval(timer);
        const [heading, copy, scope, action] = messages[s.phase];
        el('counter').textContent =
          index < 0 ? 'Run status' : 'Decision ' + (index + 1) + ' of 3';
        el('heading').textContent = heading;
        el('copy').textContent = copy;
        el('scope').textContent = scope;
        el('notice').textContent = s.phase === 'blocked' ? s.reason || '' : '';
        el('progress').textContent = s.verified + ' of 20 operations verified';
        el('identity').hidden = !s.entity;
        el('identity').textContent = s.entity ? 'Verified entity · ' + s.entity : '';
        for (const field of ['owner', 'runId', 'planDigest']) el(field).textContent = s[field];
        [...el('journey').children].forEach((node, i) => {
          node.classList.toggle('done', i < index || s.phase === 'completed');
          if (i === index) node.setAttribute('aria-current', 'step');
          else node.removeAttribute('aria-current');
        });
        el('steps').replaceChildren(
          ...s.steps.map((step, i) => {
            const li = document.createElement('li');
            const number = document.createElement('b');
            const label = document.createElement('div');
            const right = document.createElement('small');
            const status = document.createElement('strong');
            number.textContent = i + 1;
            label.textContent = step.label;
            right.textContent =
              (step.group === 'identity' ? 'Identity' : 'Publication') + ' · ' + step.right;
            label.append(right);
            const verified = i < s.verified;
            li.classList.toggle('verified', verified);
            status.textContent = verified
              ? 'Verified'
              : index < 0
                ? 'Stopped'
                : step.group === s.phase
                  ? 'For approval'
                  : 'Planned';
            li.append(number, label, status);
            return li;
          }),
        );
        el('approve').textContent = action || '';
        el('actions').hidden = index < 0;
        el('countdown').textContent = '';
        if (index >= 0) {
          timer = setInterval(clock, 1000);
          clock();
        }
      }
      async function request(decision) {
        if (busy || (decision && !current)) return;
        busy = true;
        clearInterval(timer);
        el('approve').disabled = el('decline').disabled = true;
        try {
          const init = {
            cache: 'no-store',
            credentials: 'omit',
            redirect: 'error',
            signal: AbortSignal.timeout(15000),
          };
          if (decision) {
            const { revision, phase, expiresAt } = current;
            if (!phases.includes(phase) || Date.now() >= expiresAt * 1000) throw Error();
            init.method = 'POST';
            init.headers = { 'Content-Type': 'application/json' };
            init.body = JSON.stringify({ revision, phase, decision });
          }
          const response = await fetch(decision ? '/decision' : '/state', init);
          if (!response.ok) throw Error();
          const next = await response.json();
          if (
            decision &&
            next.phase !== 'blocked' &&
            next.phase !==
              (decision === 'decline'
                ? 'declined'
                : ['identity', 'publish', 'completed'][phases.indexOf(current.phase)])
          )
            throw Error();
          render(next);
          if (decision) el('heading').focus();
        } catch {
          stop('Status uncertain. Reload to check progress before making another decision.');
        } finally {
          busy = false;
          el('approve').disabled = el('decline').disabled = false;
        }
      }
      for (const id of ['approve', 'decline'])
        el(id).addEventListener('click', (event) => {
          if (event.detail <= 1) request(id);
        });
      el('reload').onclick = () => location.reload();
      request();
    </script>
  </body>
</html>`;
