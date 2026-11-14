import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';

const file=new URL('../dist/index.html',import.meta.url);
await readFile(file).catch(error=>{
  if(error.code==='ENOENT') { console.error('Run npm run build first.'); process.exit(1); }
  throw error;
});
const server=createServer(async (request,response)=>{
  if(!['GET','HEAD'].includes(request.method)) { response.writeHead(405).end(); return; }
  if(!['/','/index.html'].includes(request.url.split('?')[0])) { response.writeHead(404).end(); return; }
  try {
    const html=await readFile(file);
    response.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'});
    response.end(request.method==='HEAD'?undefined:html);
  } catch { response.writeHead(500).end('Build output is unavailable.'); }
});
server.listen(Number(process.env.BAREBOARD_PORT||process.env.TRACEVIEW_PORT||4173),'127.0.0.1',()=>{
  console.log('Bareboard ready at http://127.0.0.1:'+server.address().port);
});
