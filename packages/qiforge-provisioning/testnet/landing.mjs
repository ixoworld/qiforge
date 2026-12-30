import { consentPage } from '../src/consent-view.ts';
const { crypto, Response } = globalThis;

// The camera preview can fetch this page repeatedly. The browser alone sees
// the fragment. Never auto-submit or include the ticket in the markup.
export function landing() {
  const nonce = crypto.randomUUID().replaceAll('-', '');
  return new Response(
    consentPage(`
 <h1>Review a sample service</h1>
 <p>Sign in to review Qi Cold Chain on testnet. Nothing will be signed, published or paid.</p>
 <section><h2>Before you continue</h2>
 <p>Auth Hub shares your account email with Studio. Studio discards it immediately.</p>
 <p id="missing">Scan the original QR code in a browser with JavaScript enabled. If the link has expired, request a new code.</p>
 <form method="post" action="" autocomplete="off" hidden>
 <input type="hidden" name="ticket">
 <button type="submit">Continue to Auth Hub</button>
 </form></section>
 <script nonce="${nonce}">
 (()=>{
   const ticket=location.hash.slice(1);
   history.replaceState(null,'',location.pathname);
   if (!/^[A-Za-z0-9_-]{43}$/.test(ticket)) return;
   const form=document.querySelector('form');
   document.getElementById('missing').hidden=true;
   form.hidden=false;
   form.addEventListener('submit',()=>{
     form.elements.ticket.value=ticket;
     form.querySelector('button').disabled=true;
   },{once:true});
 })();
 </script>`),
    {
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'private, no-store',
        // Chromium drops Origin for form POSTs under no-referrer. The POST's
        // redirect response sets no-referrer before leaving the Studio origin.
        'Referrer-Policy': 'same-origin',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; form-action https:; frame-ancestors 'none'; base-uri 'none'`,
      },
    },
  );
}
