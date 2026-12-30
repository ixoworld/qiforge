// A disposable, synthetic MCP App host for local browser testing only.
import { createServer } from 'node:http';
import { once } from 'node:events';
import process from 'node:process';
import { runtime, plan } from './local-runtime.mjs';

const host = await runtime();
const client = await host.connect();
const runId = 'local-review';
const call = (name, args) => client.callTool({ name, arguments: args });
const { tools } = await client.listTools();
const uri = tools.find((t) => t.name === 'oracle_status')._meta.ui.resourceUri;
const app = (await client.readResource({ uri })).contents[0].text;
const opened = await call('oracle_apply', { plan, runId });
if (opened.isError) throw Error('Preview failed');
const html = `<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>QiForge Studio · Local simulation</title>
<style>body{margin:0}iframe{border:0;display:block;width:100%;height:100dvh}</style>
<iframe title="Studio review" sandbox="allow-scripts"></iframe>
<script>
const frame=document.querySelector('iframe');
function send(message){frame.contentWindow.postMessage({jsonrpc:'2.0',...message},'*')}
async function tool(name,args){
const r=await fetch('/call',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name,args})});
if(!r.ok)throw Error(); return r.json();
}
addEventListener('message',async e=>{
 if(e.source!==frame.contentWindow||e.origin!=='null'||e.data?.jsonrpc!=='2.0')return;
 const {method,id,params}=e.data;
 try{
 if(method==='ui/initialize')send({id,result:{protocolVersion:'2026-01-26',hostInfo:{name:'Studio local',version:'1'},hostCapabilities:{serverTools:{}},hostContext:{displayMode:'inline'}}});
 else if(method==='ui/notifications/initialized')send({method:'ui/notifications/tool-result',params:await tool('oracle_status',{runId:'local-review'})});
 else if(method==='tools/call')send({id,result:await tool(params.name,params.arguments)});
 else if(id!==undefined) send({id,error:{code:-32601,message:'Unknown method'}});
 }catch{send({id,error:{code:-32603,message:'Request unavailable'}})}
});
frame.srcdoc=${JSON.stringify(app).replaceAll('<', '\\u003c')};
</script></html>`;
let origin;
const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'none'; frame-src 'self'; connect-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
  );
  const deny = () => res.writeHead(403).end();
  if ('http://' + req.headers.host !== origin) return deny();
  if (req.method === 'GET' && req.url === '/')
    return res
      .writeHead(200, { 'Content-Type': 'text/html;charset=utf-8' })
      .end(html);
  if (
    req.url !== '/call' ||
    req.method !== 'POST' ||
    req.headers.origin !== origin ||
    req.headers['content-type'] !== 'application/json'
  )
    return deny();
  try {
    let body = '';
    for await (const part of req) {
      body += part;
      if (body.length > 1024) return deny();
    }
    const { name, args } = JSON.parse(body);
    if (
      !['oracle_status', 'oracle_cancel', 'oracle_resume'].includes(name) ||
      args?.runId !== runId
    )
      return deny();
    const result = await call(name, args);
    res
      .writeHead(200, { 'Content-Type': 'application/json' })
      .end(JSON.stringify(result));
  } catch {
    deny();
  }
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
origin = 'http://127.0.0.1:' + server.address().port;
process.stdout.write(origin + '/\n');
async function close() {
  server.close();
  await host.close();
}
process.once('SIGINT', close);
process.once('SIGTERM', close);
