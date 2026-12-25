import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {copyFile,mkdir,mkdtemp,readFile,readdir,writeFile} from 'node:fs/promises';
import {createServer} from 'node:net';
import {resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

async function until(read, message) {
  const end = Date.now() + 30000;
  while (Date.now() < end) {
    const value = await read();
    if (value) return value;
    await delay(125);
  }
  throw Error(message);
}

const server = createServer();
await new Promise((done, fail) => server.once('error', fail).listen(0, '127.0.0.1', done));
const {port} = server.address();
await new Promise(done => server.close(done));
await mkdir(resolve('desktop/.build'),{recursive:true});
const standalone = await mkdtemp(resolve('desktop/.build/standalone-'));
const exe = resolve(standalone,'Bareboard.exe');
await copyFile(process.env.BAREBOARD_TEST_APP || 'desktop/dist/Bareboard.exe',exe);
assert.deepEqual(await readdir(standalone),['Bareboard.exe']);
assert.ok((await readFile(exe)).includes(await readFile('dist/index.html')),'Embedded HTML is stale');
const profile = await mkdtemp(resolve('desktop/.build/webview2-smoke-profile-'));
const child = spawn(exe, [], {
  cwd:standalone,
  windowsHide:true,
  env:{...process.env, WEBVIEW2_USER_DATA_FOLDER:profile,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:`--remote-debugging-port=${port} --remote-debugging-address=127.0.0.1`}
});
let ws;
try {
  const target = await until(async () => {
    const response = await fetch(`http://127.0.0.1:${port}/json/list`, {signal:AbortSignal.timeout(500)}).catch(()=>null);
    if (response?.ok) return (await response.json()).find(page=>page.url==='https://bareboard.example/index.html');
  }, 'The extracted app did not serve its embedded HTML');
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((done, fail)=> {
    ws.addEventListener('open', done, {once:true});
    ws.addEventListener('error', fail, {once:true});
  });
  const requests = new Map();
  let counter = 0;
  const errors = [];
  ws.addEventListener('message', ({data}) => {
    const response = JSON.parse(data);
    if (response.method === 'Runtime.exceptionThrown') errors.push(response.params.exceptionDetails.text);
    const reply = requests.get(response.id);
    if (!reply) return;
    requests.delete(response.id);
    if (response.error) reply.reject(Error(response.error.message));
    else reply.resolve(response.result);
  });
  const send = (method, params={}) => new Promise((resolve, reject) => {
    const id = ++counter;
    requests.set(id, {resolve, reject});
    ws.send(JSON.stringify({id, method, params}));
  });
  const evaluate = async expression => {
    const reply = await send('Runtime.evaluate', {expression,returnByValue:true});
    if (reply.exceptionDetails) throw Error(reply.exceptionDetails.text);
    return reply.result.value;
  };
  await send('Runtime.enable');
  await until(()=>evaluate('document.querySelector("#board-title")?.textContent === "Atlas Controller" && document.querySelector("#minimap")'), 'Demo UI failed to load');
  const probe = await readFile(new URL('./smoke-signals.js',import.meta.url),'utf8');
  const signals = await send('Runtime.evaluate', {expression:probe,awaitPromise:true,returnByValue:true});
  assert.ok(!signals.exceptionDetails,signals.result.description);
  console.log('Signal analysis',signals.result.value);
  const {root} = await send('DOM.getDocument');
  const {nodeId} = await send('DOM.querySelector', {nodeId:root.nodeId, selector:'input[type=file]:not([webkitdirectory])'});
  assert.ok(nodeId, 'File input missing');
  const sample = resolve(profile,'top.gtl');
  await writeFile(sample, '%FSLAX24Y24*%\n%MOMM*%\n%ADD10C,0.50*%\nD10*\nX000000Y000000D02*\nX200000Y150000D01*\nM02*\n');
  await send('DOM.setFileInputFiles',{nodeId,files:[sample]});
  await until(()=>evaluate('document.querySelector("#project-format")?.textContent.includes("GERBER") && document.querySelector("#layer-count")?.textContent === "1"'), 'Gerber file did not load');
  if(process.argv[2]){
    await send('DOM.setFileInputFiles',{nodeId,files:[resolve(process.argv[2])]});
    await until(()=>evaluate('document.querySelector("#project-format")?.textContent === "ODB++" && Number(document.querySelector("#layer-count")?.textContent)>0'), 'ODB++ file did not load');
    console.log('Imported ODB++ layers:',await evaluate('document.querySelector("#layer-count").textContent'));
  }
  const zoom = await evaluate('document.querySelector("#zoom-level")?.textContent');
  await evaluate(`(() => {
    const canvas = document.querySelector('#board');
    const bounds = canvas.getBoundingClientRect();
    canvas.dispatchEvent(new WheelEvent('wheel', {
      deltaY:-90, clientX:bounds.x+bounds.width/2, clientY:bounds.y+bounds.height/2, cancelable:true
    }));
  })()`);
  await until(async()=>await evaluate('document.querySelector("#zoom-level")?.textContent') !== zoom,'Zoom controls did not update');
  assert.deepEqual(errors, []);
  assert.deepEqual(await readdir(standalone),['Bareboard.exe']);
  console.log('Standalone EXE served the demo, imported Gerber, and handled zoom.');
} finally {
  ws?.close();
  child.kill();
}
