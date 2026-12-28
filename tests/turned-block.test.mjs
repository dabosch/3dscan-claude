// Joins two simulated positions of a symmetric block. The patterned one must be found exactly, the plain one must be reported as unsure.
// Usage: node tests/turned-block.test.mjs
import {prepare,register} from '../src/register.js';
let seed=3;const rnd=()=>(seed=(seed*1103515245+12345)%2147483648)/2147483648,cells=Float32Array.from({length:32768},rnd);const pat=p=>{const q=p.map(v=>((Math.floor(v/4)%32)+32)%32);return cells[q[2]*1024+q[1]*32+q[0]]};
const box=[25,17,11],h=.8,sd=p=>{const d=p.map((v,k)=>Math.abs(v)-box[k]);return Math.hypot(...d.map(v=>Math.max(v,0)))+Math.min(0,Math.max(...d))};
function scan(R,t,textured){const O=[-36,-36,-3*h],n=[90,90,74],N=n[0]*n[1]*n[2],f=new Float32Array(N),w=new Float32Array(N),gray=new Float32Array(N).fill(-1),pts=[];const inv=p=>{const v=p.map((x,k)=>x-t[k]);return[0,1,2].map(i=>R[i]*v[0]+R[3+i]*v[1]+R[6+i]*v[2])};
 for(let k=0,o=0;k<n[2];k++)for(let j=0;j<n[1];j++)for(let i=0;i<n[0];i++,o++){const p=[i,j,k].map((v,q)=>O[q]+(v+.5)*h),q=inv(p),d=p[2]<0?Math.max(-p[2],sd(q)):sd(q);f[o]=Math.max(-1,Math.min(1,d/2.4));w[o]=Math.abs(d)<2.4&&p[2]>1?1:.15;if(Math.abs(d)<.8&&p[2]>1){gray[o]=textured?pat(q)+rnd()*.3:.5+rnd()*.05;if(Math.abs(d)<.4)pts.push(...p)}}
 return prepare({f,w,gray,b:f.map(v=>v>0?9:0),n,O,h,trunc:2.4,pts:new Float32Array(pts)})}
const I=[1,0,0,0,1,0,0,0,1],c=Math.cos(.7),s=Math.sin(.7),R=[c,0,s, s,0,-c, 0,1,0];// on its side, turned
let bad=0;for(const tex of [true,false]){const A=scan(I,[0,0,11],tex),B=scan(R,[3,-2,17],tex),m=await register(A,B),RT=[0,1,2].flatMap(i=>[0,1,2].map(j=>R[3*j+i]));const tr=m.R.reduce((a,v,i)=>a+v*RT[i],0),err=Math.acos(Math.max(-1,Math.min(1,(tr-1)/2)))*180/Math.PI;if(tex?err>1||m.unsure:!m.unsure)bad=1;console.log(tex?'patterned block':'plain block','rot err',(Math.acos(Math.max(-1,Math.min(1,(tr-1)/2)))*180/Math.PI).toFixed(2),'corr',m.corr.toFixed(2),'unsure',m.unsure,m.tries.map(x=>x.map(v=>v.toFixed(3)).join('/')).slice(0,5).join(' '))}
process.exit(bad)
