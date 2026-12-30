import type { AuthorityRequest, Plan, Action } from './contracts.js';
import type { ConsentEffect } from './consent.js';

const esc = (s: string) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
const amount = (value: number) =>
  Math.floor(value / 1000000) +
  '.' +
  String(value % 1000000)
    .padStart(6, '0')
    .replace(/0{1,4}$/, '');
export function consentPage(body: string) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Review plan · QiForge Studio</title><style>
*{box-sizing:border-box}body{margin:0;background:#f3f6f6;color:#112e34;font:16px/1.5 system-ui,sans-serif}
main{width:min(680px,100%);padding:24px 16px 56px;margin:auto;overflow-wrap:anywhere}
header,footer,.row{display:flex;align-items:center;justify-content:space-between;gap:12px}
header{margin-bottom:28px;font-weight:700}header span{color:#145451;background:#d5ece8;padding:5px 10px;border-radius:20px;font-size:13px}
h1{font-size:clamp(26px,5vw,36px);line-height:1.16;letter-spacing:-.035em;margin:6px 0 12px}
h2{font-size:18px;margin:0 0 12px}h3{font-size:16px;margin:0}p{margin:6px 0 10px;color:#466166}
article,section,details{background:white;border:1px solid #d7e1e2;padding:18px;border-radius:16px;margin-top:14px}
article{background:#102f35;color:white;border:none}article small{color:#c5dedf}article strong{font-size:26px;display:block;font-variant-numeric:tabular-nums}
small{font-size:14px;color:#486267}code{font:13px/1.55 monospace;display:block;margin:3px 0 10px;white-space:pre-wrap}
.row{border-top:1px solid #dfe7e7;padding:12px 0;align-items:start}.row span{font-size:14px;text-align:right;flex-shrink:0}
details details{border:0;border-top:1px solid #dfe7e7;border-radius:0;padding:10px 0;margin:5px 0}details details summary{font-weight:500}li{margin:6px 0}ul,ol{padding-left:20px}summary{cursor:pointer;font-weight:650}details div{margin-top:14px}
form{margin-top:24px}button{min-height:48px;cursor:pointer;border:1px solid #a5b8ba;background:white;border-radius:12px;color:#112e34;font:600 16px system-ui;padding:10px 15px}button:last-child{background:#006b63;color:white;flex:1;border-color:#006b63}
:focus-visible{outline:3px solid #1d64ba;outline-offset:3px}
</style></head><body><main><header>QiForge Studio <span>Pandora · Testnet</span></header>${body}</main></body></html>`;
}
const names: Record<Action['kind'], string> = {
  fund: 'Fund the Oracle',
  register: 'Register the entity and its keys',
  matrix: 'Set up the Matrix account and room',
  'publish-domain': 'Store private documents and publish the proof and link',
  'publish-service': 'Publish the service and both cards',
  deploy: 'Deploy the public Workers',
};
export function reviewPlan(
  p: Plan,
  r: AuthorityRequest,
  steps: ConsentEffect[],
  csrf: string,
) {
  const { deployment: d } = p;
  const has = (kind: Action['kind']) => p.actions.some((a) => a.kind === kind);
  const funding = p.actions.find((a) => a.kind === 'fund')?.amountUixo ?? 0;
  return `<small>OWNER REVIEW · ${esc(p.profile.orgName)}</small><h1>${esc(p.profile.name)}</h1><p>${esc(p.profile.description)}</p>
  <article><small>Maximum chain spend</small><strong>${amount(r.maxSpendUixo)} test IXO</strong>
  <small>${amount(funding)} funding + up to ${amount(r.maxSpendUixo - funding)} in fees</small></article>
  <section><h2>Accounts</h2><small>Owner</small><code>${esc(p.ownerDid)}</code><small>Oracle${has('fund') ? ' · funding recipient' : ''}</small><code>${esc(p.oracleDid)}</code>
  <small>Agent</small><code>${esc(r.agentDid)}</code><small>Audience</small><code>${esc(r.audience)}</code></section>
  <section><h2>Requested actions</h2>${p.actions.map((a) => `<div class="row"><h3>${names[a.kind]}</h3><span>Fee ≤ ${amount(a.maxFeeUixo)} IXO</span></div>`).join('')}
  ${has('deploy') ? `<small>Cloudflare account</small><code>${d.accountId}</code><small>Public endpoints</small><code>${d.oracleWorker}.${d.subdomain}.workers.dev<br>${d.mcpWorker}.${d.subdomain}.workers.dev</code><p>Hosting costs are separate and unquoted.</p>` : ''}
  ${p.domain ? '<p>Only the VFS link, proof and review metadata become public. The three documents must remain private.</p>' : ''}</section>
  ${has('publish-service') ? `<section><h2>Public offer</h2>${p.services.map((s) => `<h3>${esc(s.name)} · ${s.price.amount} PAY</h3><code>${esc(s.id)}</code><p>${esc(s.description)}</p><strong>Delivery</strong><p>${esc(s.deliverables)}</p><ul>${s.doneMeans.map((t) => '<li>' + esc(t) + '</li>').join('')}</ul>`).join('')}</section>` : ''}
  ${steps.length ? `<details><summary>Execution order · ${steps.length} steps</summary><div>${steps.map((e, i) => `<details><summary>${i + 1}. ${esc(e.step.replace(/[._-]+/g, ' ').replace(/^./, (s) => s.toUpperCase()))}</summary><small>Action · ${esc(e.actionId)}</small>${e.publicDetails ? '<code>' + esc(e.publicDetails) + '</code>' : ''}<small>Input fingerprint</small><code>${e.inputDigest}</code></details>`).join('')}</div></details>` : '<p>Plan preview only. No execution schedule is bound.</p>'}
  <details><summary>Plan and file fingerprints</summary><div><small>Run · ${r.chainId}</small><code>${r.runId}</code><small>Plan</small><code>${r.planDigest}</code>
  ${[...Object.entries(p.artifacts), ...Object.entries(p.domain?.documents ?? {}).map(([k, v]) => [k + '.md', v])].map(([k, v]) => `<small>${k}</small><code>${v}</code>`).join('')}</div></details>
  <form method="post" action="/consent/review/${r.runId}"><input type="hidden" name="csrf" value="${csrf}"><strong>Review expires ${new Date(r.expiresAt * 1000).toUTCString()}</strong>
  <p>Approve only this plan. This decision does not sign transactions or grant access to your keys.</p>
  <footer><button name="decision" value="cancel">Cancel</button><button name="decision" value="approve">Approve plan</button></footer></form>`;
}
