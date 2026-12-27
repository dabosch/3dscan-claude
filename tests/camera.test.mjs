// Runs the camera view in headless Chrome with a video file as the camera. Usage: node tests/camera.test.mjs VIDEO.mjpeg [SHOT.png] [SECONDS]
// Set BUILD=out.stl to also build the 3D model from the captured photos.
import http from 'http';import fs from 'fs';import path from 'path';import {chromium} from 'playwright';
const [vid,shot,secs='60']=process.argv.slice(2);const T={'.html':'text/html','.js':'text/javascript','.wasm':'application/wasm'};
const s=http.createServer((q,r)=>{const f='.'+(q.url==='/'?'/index.html':q.url.split('?')[0]);try{const b=fs.readFileSync(f);r.setHeader('content-type',T[path.extname(f)]||'application/octet-stream');r.end(b)}catch{r.statusCode=404;r.end()}}).listen(0);
const b=await chromium.launch({channel:'chrome',args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream','--use-file-for-fake-video-capture='+vid]});
const c=await b.newContext({viewport:{width:412,height:860}}),p=await c.newPage();p.on('pageerror',e=>console.log('ERR',e.message));const url=`http://localhost:${s.address().port}/`;await p.goto(url);await p.waitForFunction(()=>window.scanReady);
await p.click('#shoot');const say={};let last='';for(const t=Date.now();Date.now()-t<secs*1000;){await p.waitForTimeout(150);const x=await p.evaluate(()=>[camSay.textContent,camCount.textContent]);say[x[0]]=(say[x[0]]||0)+1;last=x[1]}
if(shot)await p.screenshot({path:shot});console.log(last,say);await p.click('#camStop');await p.waitForTimeout(300);const n=await p.evaluate(()=>count.textContent);console.log('after done:',n);
await p.reload();await p.waitForFunction(()=>window.scanReady);await p.waitForTimeout(500);const m=await p.evaluate(()=>count.textContent);console.log('after reload:',m);
if(process.env.BUILD){await p.evaluate(()=>{const o=new Option('t','256,150');detail.append(o);detail.value='256,150'});await p.click('#go');await p.waitForFunction(()=>/Finished|Stopped/.test(step.textContent),null,{timeout:1200000,polling:2000});console.log(await p.evaluate(()=>[step.textContent,msg.textContent,log.textContent].join('\n')));if(await p.isVisible('#stl')){const [d]=await Promise.all([p.waitForEvent('download'),p.click('#stl')]);await d.saveAs(process.env.BUILD)}}
await b.close();process.exit(parseInt(n)>0&&parseInt(m)===parseInt(n)?0:1)
