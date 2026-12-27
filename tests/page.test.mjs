// Runs the real page in headless Chrome on a folder of test photos and saves the STL.
// Usage: node tests/page.test.mjs PHOTODIR[,PHOTODIR2] OUT.stl [S,VOX]   (from the repository root, needs playwright and Chrome)
// A second folder is a second object position. EVERY=2 uses every second photo. The debug images are saved beside the STL.
import http from 'http';import fs from 'fs';import path from 'path';import {chromium} from 'playwright';
const [dir,out,detail='256,150']=process.argv.slice(2);const T={'.html':'text/html','.js':'text/javascript','.wasm':'application/wasm'};
const s=http.createServer((q,r)=>{const f='.'+(q.url==='/'?'/index.html':q.url.split('?')[0]);try{const b=fs.readFileSync(f);r.setHeader('content-type',T[path.extname(f)]||'application/octet-stream');r.end(b)}catch{r.statusCode=404;r.end()}}).listen(0);
const b=await chromium.launch({channel:'chrome',args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});const p=await b.newPage({viewport:{width:1100,height:900},acceptDownloads:true});
p.on('pageerror',e=>console.log('ERR',e.message));p.on('console',m=>{if(m.type()==='error')console.log(m.text())});await p.goto(`http://localhost:${s.address().port}/`);await p.waitForFunction(()=>window.scanReady);

await p.evaluate(v=>{const o=new Option('t',v);detail.append(o);detail.value=v},detail);
for(const [i,d] of dir.split(',').entries()){if(i)await p.click('#turn');await p.setInputFiles('#files',fs.readdirSync(d).filter(f=>f.endsWith('.jpg')).filter((_,k)=>k%(process.env.EVERY||1)===0).map(f=>path.join(d,f)))}
await p.click('#go');let t=Date.now();for(;;){await new Promise(r=>setTimeout(r,2000));const x=await p.evaluate(()=>[step.textContent,bar.value,msg.textContent]);if(x[0]==='Finished'||x[0]==='Stopped'){console.log(x);break}if(Date.now()-t>1500e3){console.log('timeout',x);break}}
console.log(await p.evaluate(()=>[log.textContent,dims.textContent,vol.textContent,tips.innerText,warn.innerText].join('\n')));
if(await p.isVisible('#stl')){const [d]=await Promise.all([p.waitForEvent('download'),p.click('#stl')]);await d.saveAs(out)}
if(await p.isVisible('#savedebug')){const [d]=await Promise.all([p.waitForEvent('download'),p.click('#savedebug')]);await d.saveAs(out.replace(/\.stl$/,'')+'-debug.zip')}
if(process.env.SHOT)await p.screenshot({path:process.env.SHOT,fullPage:true});
const ok=await p.isVisible('#stl');await b.close();process.exit(ok?0:1)
