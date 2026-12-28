// Surface reconstruction in WebGL2: mat segmentation, coarse hull, PatchMatch stereo, volumetric fusion.
import { MW, MH, SX, SY, SQ, PAGE, drawMat } from './mat.js';
import { sortPixels } from './outline.js';
import { joinCamera } from './register.js';
const VS = `#version 300 es
void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.-1.,0,1);}`;
const HEAD = `#version 300 es
precision highp float;precision highp int;precision highp sampler2D;precision highp sampler2DArray;precision highp sampler3D;
`;
// Virtual camera of a view: same centre, turned towards the object, no distortion. uR rows = world->camera.
const FS_WARP = HEAD + `#define HMW ${(MW / 2).toFixed(1)}
#define HMH ${(MH / 2).toFixed(1)}
#define SQ ${SQ.toFixed(1)}
#define BN vec2(${SX - 1}.,${SY - 1}.)
uniform sampler2D uPhoto,uMat,uBump;uniform mat3 uR,uRo;uniform vec3 uC;uniform vec4 uKo;uniform vec2 uDist,uSize,uMatScale;uniform float uF,uS,uWin,uRmax;layout(location=0) out vec4 o;layout(location=1) out vec4 oC;
vec3 ray(vec2 p){return vec3((p-.5*uS)/uF,1.)*uR;}
vec3 color(vec2 p){vec3 c=uRo*ray(p);if(c.z<=0.)return vec3(-1);vec2 q=c.xy/c.z;float r=dot(q,q);if(r>uRmax)return vec3(-1);q*=1.+r*(uDist.x+uDist.y*r);
 vec2 uv=(q*uKo.xy+uKo.zw+.5)/uSize;if(any(lessThan(uv,vec2(0)))||any(greaterThan(uv,vec2(1))))return vec3(-1);
 return textureLod(uPhoto,uv,max(0.,log2(uKo.x/uF))).rgb;}
float photo(vec2 p){return dot(color(p),vec3(.299,.587,.114));}
float mat(vec2 p,out float ok){vec3 d=ray(p);ok=0.;if(d.z>=-1e-4)return 0.;float t=-uC.z/d.z;vec2 m=(uC.xy+d.xy*t)/uMatScale;
 for(int i=0;i<2;i++){vec2 b=vec2(m.x+HMW,HMH-m.y)/SQ-.5;t=(textureLod(uBump,b/BN,0.).r-uC.z)/d.z;m=(uC.xy+d.xy*t)/uMatScale;} // the paper is not quite flat
 if(abs(m.x)>${(PAGE[0] / 2 - 1).toFixed(1)}||abs(m.y)>${(PAGE[1] / 2 - 1).toFixed(1)})return 0.;ok=1.;
 vec2 uv=vec2(m.x,-m.y)/vec2(${MW.toFixed(1)},${MH.toFixed(1)})+.5;if(any(lessThan(uv,vec2(0)))||any(greaterThan(uv,vec2(1))))return 1.;
 return textureLod(uMat,uv,max(0.,log2(8.*t/uF))).r;}
// does the photo around p look like the printed mat, up to local brightness?
float match(vec2 p,float g,float t0,float win,float nmin,float emax){float w=0.,a=0.,b=0.,aa=0.,bb=0.,ab=0.;
  for(int j=-4;j<=4;j++)for(int i=-4;i<=4;i++){vec2 q=p+vec2(i,j)*win;float k,m=mat(q,k),h=photo(q);if(k>0.&&h>=0.){w++;a+=m;b+=h;aa+=m*m;bb+=h*h;ab+=m*h;}}
  if(w<41.)return 0.;a/=w;b/=w;aa=aa/w-a*a;bb=bb/w-b*b;ab=ab/w-a*b;if(aa<.015||bb<.0004)return 0.;
  return ab/sqrt(aa*bb)>nmin&&abs(g-(b+ab/aa*(t0-a)))/sqrt(bb)<emax?1.:0.;}
void main(){vec2 p=gl_FragCoord.xy;float g=photo(p),bg=0.,ok;oC=vec4(max(color(p),0.),0);if(g>=0.){float t0=mat(p,ok);if(ok>0.)oC.a=(1.+254.*t0)/255.;
 if(ok>0.){bg=match(p,g,t0,uWin,.86,.6);if(bg==0.)bg=match(p,g,t0,uWin*2.4,.86,.45);if(bg==0.)bg=match(p,g,t0,max(1.,uWin*.5),.9,.5);}}
 o=vec4(max(g,0.),bg,g>=0.?(ok>0.?1.:.6):0.,1);}`;
const FS_HALF = HEAD + `uniform sampler2DArray uImg;uniform int uI;uniform float uS;out vec4 o;void main(){o=textureLod(uImg,vec3(gl_FragCoord.xy/uS,uI),0.);o.g=o.g>.6?1.:0.;}`;
const FS_MASK = HEAD + `uniform sampler2D uWas,uBg;out vec4 o;void main(){ivec2 p=ivec2(gl_FragCoord.xy);o=texelFetch(uWas,p,0);o.g=texelFetch(uBg,p,0).r;}`;
const VIEWS = `uniform mat3 uRs[N];uniform vec3 uCs[N];uniform float uFs[N];uniform float uS;
vec3 proj(int i,vec3 X){vec3 c=uRs[i]*(X-uCs[i]);return vec3(c.xy/c.z*uFs[i]+.5*uS,c.z);}
`;
// Several slices of the volume lie side by side in one picture, so the slow read back happens rarely.
const SLICES = `uniform ivec3 uN3;uniform vec3 uO;uniform float uH;uniform int uZ;
vec3 voxel(){ivec2 g=ivec2(gl_FragCoord.xy),c=g/uN3.xy;return uO+(vec3(g-c*uN3.xy,uZ+c.y*uN3.z+c.x)+.5)*uH;} // uN3.z: slices per row
`;
const FS_HULL = n => HEAD + `#define N ${n}\n` + VIEWS + `${SLICES}uniform sampler2DArray uImg;out vec4 o;
void main(){vec3 X=voxel();float seen=0.,bg=0.,on=0.,k=0.,w=0.;
 for(int i=0;i<N;i++){vec3 p=proj(i,X);if(p.z<=0.||any(lessThan(p.xy,vec2(0)))||any(greaterThanEqual(p.xy,vec2(uS))))continue;vec4 t=texelFetch(uImg,ivec3(p.xy,i),0);if(t.b<.5)continue;seen++;if(t.g>.5)bg++;else if(t.g>.3)w++;else if(t.g>.1)k++;if(t.b>.8)on++;}
 if(k>=2.&&w>=2.)bg+=min(k,2.*w); // black on black and white on white: nothing is there, see outline.js
 o=vec4(seen/255.,bg/255.,on/255.,1);}`;
const FS_RANGE = HEAD + `uniform mat3 uR;uniform vec3 uC,uO;uniform float uF,uS,uH;uniform sampler3D uHull;uniform sampler2DArray uImg;uniform int uI;out vec4 o;
void main(){vec3 d=vec3((gl_FragCoord.xy-.5*uS)/uF,1.)*uR,sz=vec3(textureSize(uHull,0))*uH;vec3 a=(uO-uC)/d,b=(uO+sz-uC)/d,mn=min(a,b),mx=max(a,b);
 float t0=max(max(mn.x,mn.y),max(mn.z,0.)),t1=min(mx.x,min(mx.y,mx.z));o=vec4(0);vec4 im=texelFetch(uImg,ivec3(gl_FragCoord.xy,uI),0);
 if(t1<=t0||im.g>.5||im.b<.5)return;float n=0.,f=0.;for(int i=0;i<256;i++){float t=t0+(float(i)+.5)*uH*.7;if(t>t1)break;if(texture(uHull,(uC+d*t-uO)/sz).r>.4){if(n==0.)n=t;f=t;}}
 if(n>0.)o=vec4(n-uH,f+uH,1,1);}`;
// state: xyz = plane normal in the reference camera, w = depth. cost in the second target.
const FS_PM = HEAD + `uniform sampler2D uState,uCost,uRange;uniform sampler2DArray uImg;uniform mat3 uRel[6];uniform vec3 uTr[6];uniform float uFs[6];uniform int uIdx[6];uniform int uRef,uN,uIter,uInit;uniform float uF,uS;
layout(location=0) out vec4 oS;layout(location=1) out vec4 oC;
uint sd;float rnd(){sd=sd*747796405u+2891336453u;uint w=((sd>>((sd>>28u)+4u))^sd)*277803737u;return float((w>>22u)^w)/4294967296.;}
float lum(vec2 p,int l){return textureLod(uImg,vec3(p/uS,l),0.).r;}
float rv[36];vec3 rr[36];float rw[36];float ra,rb,cf,pd;uniform sampler2D uPrior;uniform float uHas;vec4 nd[8];uniform float uNoise,uSmooth,uNear,uH;float near;
void prep(vec2 p){float c=lum(p,uRef);float sw=0.;ra=0.;rb=0.;int k=0;vec2 gx=vec2(0),xx=vec2(1e-6);for(int j=0;j<6;j++)for(int i=0;i<6;i++){vec2 q=vec2(i,j)*2.-5.;float v=lum(p+q,uRef);float w=textureLod(uImg,vec3((p+q)/uS,uRef),0.).g>.5||texelFetch(uRange,clamp(ivec2(p+q),ivec2(0),ivec2(uS)-1),0).y<=0.?0.:exp(-abs(v-c)*5.-dot(q,q)/50.);
  rv[k]=v;rw[k]=w;rr[k]=vec3((p+q-.5*uS)/uF,1.);sw+=w;ra+=w*v;rb+=w*v*v;gx+=w*(v-c)*q;xx+=w*q*q;k++;}
 for(int i=0;i<36;i++)rw[i]/=sw;ra/=sw;rb=max(0.,rb/sw-ra*ra);gx=gx*gx/xx/sw;float re=max(0.,rb-gx.x-gx.y);cf=re/(re+uNoise);near=texelFetch(uRange,ivec2(p),0).x+uH; // smooth shading is no detail
 pd=0.;if(uHas>0.){vec4 h=texelFetch(uPrior,ivec2(p*uHas),0);if(h.w>0.)pd=dot(h.xyz,vec3(((floor(p*uHas)+.5)/uHas-.5*uS)/uF,1.))*h.w/dot(h.xyz,vec3((p-.5*uS)/uF,1.));}
 for(int k=0;k<8;k++){ivec2 q=ivec2(p)+(k<4?1:4)*ivec2((k&3)==0?1:(k&3)==1?-1:0,(k&3)==2?1:(k&3)==3?-1:0);nd[k]=vec4(0);if(any(lessThan(q,ivec2(0)))||any(greaterThanEqual(q,ivec2(uS)))||uInit==1)continue;
  float D=texelFetch(uState,q,0).w;if(D<=0.)continue;nd[k]=vec4((vec2(q)+.5-.5*uS)/uF,D,exp(-abs(texelFetch(uImg,ivec3(q,uRef),0).r-c)*15.));}}
// how far the plane h is from the depths next door, in pixels
float rough(vec2 p,vec4 h){float nx=dot(h.xyz,vec3((p-.5*uS)/uF,1.))*h.w,a=0.,w=1e-3;for(int k=0;k<8;k++){vec4 n=nd[k];if(n.w<=0.)continue;float d=nx/dot(h.xyz,vec3(n.xy,1.));a+=n.w*(d<=0.?1.:min(1.,abs(d-n.z)*uF/n.z/(k<4?1.:3.)));w+=n.w;}
 float d=nx/dot(h.xyz,vec3((p-.5*uS)/uF,1.));return uNear*(1.-cf)*clamp((d-near)/20.,0.,1.)+uSmooth*(1.-.7*cf)*(a/w+(pd>0.?.5*min(1.,abs(d-pd)*uF/pd/4.):0.));}
float cost(vec2 p,vec4 h){vec3 r0=vec3((p-.5*uS)/uF,1.);float nx=dot(h.xyz,r0)*h.w;if(nx>-1e-3*h.w)return 2.;float cs[6];
 for(int s=0;s<6;s++){cs[s]=2.;if(s>=uN)continue;mat3 H=uRel[s]*nx+outerProduct(uTr[s],h.xyz);float a=0.,b=0.,c=0.;bool bad=false;
  vec3 z0=H*r0;if(z0.z*nx<=0.){continue;}
  for(int i=0;i<36;i++){vec3 q=H*rr[i];float v=lum(q.xy/q.z*uFs[s]+.5*uS,uIdx[s]);a+=rw[i]*v;b+=rw[i]*v*v;c+=rw[i]*v*rv[i];}
  vec2 e=z0.xy/z0.z*uFs[s]+.5*uS;if(any(lessThan(e,vec2(5)))||any(greaterThan(e,vec2(uS-5.))))continue;
  b-=a*a;c-=a*ra;cs[s]=1.-c/sqrt(max(b,1e-9)*max(rb,1e-9)+1e-10);}
 // mean of the best half of the source views, tolerates occlusion
 for(int i=0;i<3;i++)for(int j=i+1;j<6;j++)if(cs[j]<cs[i]){float t=cs[i];cs[i]=cs[j];cs[j]=t;}
 float m=uN>=5?(cs[0]+cs[1]+cs[2])/3.:(cs[0]+cs[1])/2.;return m>=2.?m:mix(.4,m,cf);} // a plain patch tells nothing
vec3 rndN(vec3 r0){vec3 n=normalize(vec3(rnd(),rnd(),rnd())*2.-1.);return dot(n,r0)>0.?-n:n;}
void main(){vec2 p=gl_FragCoord.xy;ivec2 ip=ivec2(p);vec2 rg=texelFetch(uRange,ip,0).xy;if(rg.y<=0.){oS=vec4(0);oC=vec4(2);return;}
 sd=uint(ip.x)*1973u+uint(ip.y)*9277u+uint(uIter)*26699u+uint(uRef)*7919u;rnd();rnd();vec3 r0=vec3((p-.5*uS)/uF,1.);prep(p);vec4 b;float bc;
 if(uInit==1){bc=9.;if(uHas>0.){ // start from the smaller picture
  for(int k=0;k<5;k++){vec2 q=floor(p*uHas+(k==0?vec2(0):vec2((k&1)*2-1,(k&2)-1)*.5));if(any(lessThan(q,vec2(0)))||any(greaterThanEqual(q,vec2(uS*uHas))))continue;vec4 h=texelFetch(uPrior,ivec2(q),0);if(h.w<=0.)continue;
   float dd=dot(h.xyz,vec3(((q+.5)/uHas-.5*uS)/uF,1.))*h.w/dot(h.xyz,r0);if(dd<rg.x||dd>rg.y)continue;h.w=dd;float c=cost(p,h);if(c<bc){bc=c;b=h;}}
  if(bc<2.){oS=b;oC=vec4(bc,cf,0,0);return;}}
  for(int i=0;i<5;i++){vec4 h=vec4(rndN(r0),mix(rg.x,rg.y,rnd()*rnd()));float c=cost(p,h);if(c<bc){bc=c;b=h;}}oS=b;oC=vec4(bc);return;}
 b=texelFetch(uState,ip,0);float bp=texelFetch(uCost,ip,0).r;bc=bp+rough(p,b);int far=uIter%2==0?5:3;
 for(int k=0;k<8;k++){ivec2 d=k<4?ivec2(k==0?1:k==1?-1:0,k==2?1:k==3?-1:0):ivec2(k<6?far:-far,(k&1)==0?far:-far);ivec2 q=ip+d;if(any(lessThan(q,ivec2(0)))||any(greaterThanEqual(q,ivec2(uS))))continue;
  vec4 h=texelFetch(uState,q,0);if(h.w<=0.)continue;float nx=dot(h.xyz,vec3((vec2(q)+.5-.5*uS)/uF,1.))*h.w,dd=nx/dot(h.xyz,r0);if(dd<rg.x||dd>rg.y)continue;h.w=dd;float c=cost(p,h),t=c+rough(p,h);if(t<bc){bc=t;bp=c;b=h;}}
 float sc=pow(.45,float(uIter));for(int k=0;k<4;k++){vec4 h=b;if(k!=1)h.w+=(rnd()*2.-1.)*(rg.y-rg.x)*.25*sc*(k==3?.1:1.);if(k!=0){h.xyz=normalize(h.xyz+(vec3(rnd(),rnd(),rnd())*2.-1.)*(k==3?.15:.8)*max(sc,.08));}
  if(h.w<rg.x||h.w>rg.y||dot(h.xyz,r0)>=0.)continue;float c=cost(p,h),t=c+rough(p,h);if(t<bc){bc=t;bp=c;b=h;}}
 oS=b;oC=vec4(bp,cf,0,0);}`;
// packs depth minus centre distance and normal weight; drops weak matches
const FS_PACK = HEAD + `#define HMW ${(MW / 2).toFixed(1)}
#define HMH ${(MH / 2).toFixed(1)}
uniform sampler2D uState,uCost,uRange,uBump;uniform mat3 uR;uniform vec3 uC;uniform float uF,uS,uD0;out vec4 o;void main(){ivec2 p=ivec2(gl_FragCoord.xy);vec4 h=texelFetch(uState,p,0);float c=texelFetch(uCost,p,0).r;
 vec3 X=uC+vec3((gl_FragCoord.xy-.5*uS)/uF,1.)*h.w*uR;float up=X.z-textureLod(uBump,(vec2(X.x+HMW,HMH-X.y)/${SQ.toFixed(1)}-.5)/vec2(${SX - 1}.,${SY - 1}.),0.).r; // height above the paper
 vec3 r=normalize(vec3((gl_FragCoord.xy-.5*uS)/uF,1.));float w=clamp(-dot(r,h.xyz),0.,1.);float cf=texelFetch(uCost,p,0).g;w=c<.45&&h.w>0.&&w>.12?w*(1.-c)*mix(.12,1.,cf)*step(.7,up):0.;o=vec4(h.w-uD0,w,0,1);}`;
const FS_CHECK = n => HEAD + `#define N ${n}\n` + VIEWS + `uniform sampler2DArray uDep;uniform float uD0[N];uniform int uRef;uniform int uIdx[6];uniform int uN;out vec4 o;
vec3 back(int i,vec2 p,float d){return uCs[i]+(vec3((p-.5*uS)/uFs[i],1.)*d)*uRs[i];}
void main(){vec4 t=texelFetch(uDep,ivec3(gl_FragCoord.xy,uRef),0);o=vec4(0,0,0,1);if(t.g<=0.)return;float d=t.r+uD0[uRef];vec3 X=back(uRef,gl_FragCoord.xy,d);float n=1.,s=d;
 for(int k=0;k<uN;k++){int i=uIdx[k];vec3 q=proj(i,X);if(any(lessThan(q.xy,vec2(0)))||any(greaterThanEqual(q.xy,vec2(uS))))continue;vec4 e=texelFetch(uDep,ivec3(q.xy,i),0);if(e.g<=0.)continue;
  vec3 b=proj(uRef,back(i,floor(q.xy)+.5,e.r+uD0[i]));float l=t.g<.2?2.:1.;if(abs(b.z-d)<2.*l*d/uFs[uRef]&&distance(b.xy,gl_FragCoord.xy)<1.7*l){n++;s+=b.z;}}
 if(n>=3.)o=vec4(s/n-uD0[uRef],t.g*min(n-2.,3.),0,1);}`;
const FS_FUSE = n => HEAD + `#define N ${n}\n` + VIEWS + `${SLICES}uniform sampler2DArray uImg,uDep;uniform float uD0[N],uT;layout(location=0) out vec4 o;layout(location=1) out vec4 oG;
void main(){vec3 X=voxel();float s=0.,w=0.,fr=0.,bg=0.,k=0.,w2=0.,seen=0.,g=0.,gw=0.;
 for(int i=0;i<N;i++){vec3 p=proj(i,X);if(p.z<=0.||any(lessThan(p.xy,vec2(1)))||any(greaterThanEqual(p.xy,vec2(uS-1.))))continue;ivec3 q=ivec3(p.xy,i);vec4 im=texelFetch(uImg,q,0);if(im.b<.5)continue;seen++;
  vec4 d=texelFetch(uDep,q,0);float e=d.r+uD0[i]-p.z;if(im.g>.5)bg++;else if(d.g<=0.||e>-uT){if(im.g>.3)w2++;else if(im.g>.1)k++;} // a surface in front says nothing about the mat
  if(d.g<=0.)continue;if(e>uT)fr+=d.g;else if(e>-uT){s+=d.g*e/uT;w+=d.g;float v=d.g*max(0.,1.-abs(e)/uH);g+=v*im.r;gw+=v;}}
 if(k>=2.&&w2>=2.)bg+=min(k,2.*w2);
 o=vec4(s,w,fr,min(bg,127.)+128.*min(seen,3.));oG=vec4(g,gw,0,1);}`;

// Browsers slow timers down to one per second in a hidden tab, but not messages.
const pause = () => new Promise(r => { if (!document.hidden) return setTimeout(r, 2); const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); });
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const T3 = R => [R[0], R[3], R[6], R[1], R[4], R[7], R[2], R[5], R[8]]; // row major <-> column major
export class Recon {
  constructor(canvas) {
    const gl = this.gl = canvas.getContext('webgl2', { antialias: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('This browser has no WebGL2, which the 3D step needs.');
    if (!gl.getExtension('EXT_color_buffer_float')) throw new Error('This graphics driver cannot write floating point textures.');
    gl.getExtension('OES_texture_float_linear'); this.fb = gl.createFramebuffer(); this.vao = gl.createVertexArray(); gl.bindVertexArray(this.vao); this.progs = new Map(); this.tex = new Set();
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.disable(gl.DITHER);
    this.none = this.tex2(gl.RGBA32F, 1, 1); const c = new OffscreenCanvas(MW * 8, MH * 8); drawMat(c.getContext('2d'), 8);
    this.mat = this.make(gl.TEXTURE_2D, gl.LINEAR_MIPMAP_LINEAR); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, c); gl.generateMipmap(gl.TEXTURE_2D);
  }
  get maxViews() { const gl = this.gl; return Math.min(120, Math.floor((gl.getParameter(gl.MAX_FRAGMENT_UNIFORM_VECTORS) - 24) / 6)); }
  get gpuName() { const e = this.gl.getExtension('WEBGL_debug_renderer_info'); return this.gl.getParameter(e ? e.UNMASKED_RENDERER_WEBGL : this.gl.RENDERER); }
  make(target, filter) { const gl = this.gl, t = gl.createTexture(); this.tex.add(t); gl.bindTexture(target, t); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, filter], [gl.TEXTURE_MAG_FILTER, filter === gl.NEAREST ? filter : gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE]]) gl.texParameteri(target, k, v); return t; }
  free(...ts) { for (const t of ts) { this.gl.deleteTexture(t); this.tex.delete(t); } }
  arr(fmt, S, n, filter) { const gl = this.gl, t = this.make(gl.TEXTURE_2D_ARRAY, filter); gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, fmt, S, S, n); return t; }
  tex2(fmt, w, h) { const gl = this.gl, t = this.make(gl.TEXTURE_2D, gl.NEAREST); gl.texStorage2D(gl.TEXTURE_2D, 1, fmt, w, h); return t; }
  prog(src) {
    if (this.progs.has(src)) return this.progs.get(src);
    const gl = this.gl, p = gl.createProgram();
    for (const [t, s] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, src]]) { const h = gl.createShader(t); gl.shaderSource(h, s); gl.compileShader(h); if (!gl.getShaderParameter(h, gl.COMPILE_STATUS)) throw new Error('Shader: ' + gl.getShaderInfoLog(h)); gl.attachShader(p, h); }
    gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('Shader link: ' + gl.getProgramInfoLog(p));
    const u = {}; for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) { const a = gl.getActiveUniform(p, i), n = a.name.replace('[0]', ''); u[n] = { loc: gl.getUniformLocation(p, a.name), type: a.type }; }
    const r = { p, u }; this.progs.set(src, r); return r;
  }
  use(src, un) {
    const gl = this.gl, { p, u } = this.prog(src); gl.useProgram(p); let unit = 0;
    for (const [k, v] of Object.entries(un)) {
      const a = u[k]; if (!a) continue;
      switch (a.type) {
        case gl.FLOAT: gl.uniform1fv(a.loc, [].concat(v)); break; case gl.INT: gl.uniform1iv(a.loc, [].concat(v)); break;
        case gl.INT_VEC3: gl.uniform3iv(a.loc, v); break; case gl.FLOAT_VEC2: gl.uniform2fv(a.loc, v); break; case gl.FLOAT_VEC3: gl.uniform3fv(a.loc, v); break; case gl.FLOAT_VEC4: gl.uniform4fv(a.loc, v); break; case gl.FLOAT_MAT3: gl.uniformMatrix3fv(a.loc, false, v); break;
        default: gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(a.type === gl.SAMPLER_3D ? gl.TEXTURE_3D : a.type === gl.SAMPLER_2D_ARRAY ? gl.TEXTURE_2D_ARRAY : gl.TEXTURE_2D, v); gl.uniform1i(a.loc, unit++);
      }
    }
  }
  target(w, h, ...ts) { // each target: texture or [array texture, layer]
    const gl = this.gl; gl.bindFramebuffer(gl.FRAMEBUFFER, this.fb);
    for (let i = 0; i < 2; i++) { const t = ts[i], a = gl.COLOR_ATTACHMENT0 + i; if (Array.isArray(t)) gl.framebufferTextureLayer(gl.FRAMEBUFFER, a, t[0], 0, t[1]); else gl.framebufferTexture2D(gl.FRAMEBUFFER, a, gl.TEXTURE_2D, t || null, 0); }
    gl.drawBuffers(ts.map((_, i) => gl.COLOR_ATTACHMENT0 + i)); gl.viewport(0, 0, w, h);
  }
  async draw(w, h, tile) { // small tiles keep slow graphics chips below the driver's time limit
    const gl = this.gl; if (!tile) { gl.drawArrays(gl.TRIANGLES, 0, 3); return; }
    gl.enable(gl.SCISSOR_TEST);
    for (let y = 0; y < h; y += tile) for (let x = 0; x < w; x += tile) { gl.scissor(x, y, tile, tile); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.flush(); }
    gl.disable(gl.SCISSOR_TEST); await this.sync();
  }
  async sync() {
    const gl = this.gl, s = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0); gl.flush();
    for (;;) { const r = gl.clientWaitSync(s, 0, 0); if (r === gl.WAIT_FAILED || gl.isContextLost()) throw new Error('The graphics driver reset. Try a lower detail setting.'); if (r !== gl.TIMEOUT_EXPIRED) break; await pause(); }
    gl.deleteSync(s);
  }
  aim(cams, target, radius, S) { // virtual cameras looking at a sphere
    return cams.map(c => {
      const d = target.map((v, i) => v - c.C[i]), L = Math.hypot(...d), z = d.map(v => v / L); let x = cross(z, [0, 0, 1]); if (Math.hypot(...x) < .05) x = [c.R[0], c.R[1], c.R[2]];
      const k = dot(x, z); x = x.map((v, i) => v - k * z[i]); const n = Math.hypot(...x); x = x.map(v => v / n); const y = cross(z, x);
      return { C: c.C, R: [...x, ...y, ...z], f: S / 2 / Math.tan(Math.asin(Math.min(.95, radius / L))), D: L };
    });
  }
  async warp(cams, vc, S, getPhoto, matScale, tick) {
    const gl = this.gl, img = this.arr(gl.RGB10_A2, S, cams.length, gl.LINEAR), raw = this.tex2(gl.RGB10_A2, S, S), col = this.tex2(gl.RGBA8, S, S), mask = this.tex2(gl.R8, S, S), px = new Uint8Array(S * S * 4), bg = new Uint8Array(S * S), bump = this.bump ??= this.make(gl.TEXTURE_2D, gl.LINEAR); gl.bindTexture(gl.TEXTURE_2D, bump);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, SX - 1, SY - 1, 0, gl.RED, gl.FLOAT, new Float32Array(cams[0].bump ?? (SX - 1) * (SY - 1)));
    for (let i = 0; i < cams.length; i++) {
      const c = cams[i], v = vc[i], b = await getPhoto(c.view), ph = this.make(gl.TEXTURE_2D, gl.LINEAR_MIPMAP_LINEAR);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, b); gl.generateMipmap(gl.TEXTURE_2D); b.close?.();
      this.use(FS_WARP, { uPhoto: ph, uMat: this.mat, uBump: bump, uR: T3(v.R), uRo: T3(c.R), uC: v.C, uKo: [c.f, c.f, c.cx, c.cy], uDist: [c.k1, c.k2], uSize: [c.w, c.h], uMatScale: matScale, uRmax: (Math.hypot(c.w, c.h) / 2 / c.f) ** 2 * 1.3, uF: v.f, uS: S, uWin: Math.max(1, 5 / 4 * v.f / v.D) });
      this.target(S, S, raw, col); await this.draw(S, S, 256); this.free(ph);
      gl.readBuffer(gl.COLOR_ATTACHMENT0); gl.readPixels(0, 0, S, S, gl.RGBA, gl.UNSIGNED_BYTE, px); for (let q = 0; q < bg.length; q++) bg[q] = px[4 * q + 1] > 127 ? 1 : 0;
      gl.readBuffer(gl.COLOR_ATTACHMENT1); gl.readPixels(0, 0, S, S, gl.RGBA, gl.UNSIGNED_BYTE, px); gl.readBuffer(gl.COLOR_ATTACHMENT0); const kind = sortPixels(px, bg, S);
      gl.bindTexture(gl.TEXTURE_2D, mask); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, S, S, gl.RED, gl.UNSIGNED_BYTE, kind); this.use(FS_MASK, { uWas: raw, uBg: mask }); this.target(S, S, [img, i]); await this.draw(S, S); tick?.(i + 1, cams.length);
    }
    this.free(raw, col, mask); return img;
  }
  viewU(vc, S) { return { uRs: vc.flatMap(v => T3(v.R)), uCs: vc.flatMap(v => v.C), uFs: vc.map(v => v.f), uS: S, uD0: vc.map(v => v.D) }; }
  sheet(n) { const cols = Math.max(1, Math.floor(1024 / n[0])), rows = Math.max(1, Math.min(Math.floor(1024 / n[1]), Math.ceil(n[2] / cols))); return { cols, per: cols * rows, w: cols * n[0], h: rows * n[1] }; }
  async hull(vc, img, S, O, n, h) { // voxels not ruled out by the visible mat -> Uint8 grid
    const gl = this.gl, p = this.sheet(n), t = this.tex2(gl.RGBA8, p.w, p.h), out = new Uint8Array(n[0] * n[1] * n[2]), buf = new Uint8Array(p.w * p.h * 4), need = Math.max(2, Math.round(vc.length * .06));
    for (let z0 = 0; z0 < n[2]; z0 += p.per) {
      this.use(FS_HULL(vc.length), { ...this.viewU(vc, S), uImg: img, uO: O, uH: h, uZ: z0, uN3: [n[0], n[1], p.cols] }); this.target(p.w, p.h, t); await this.draw(p.w, p.h, 256);
      gl.readPixels(0, 0, p.w, p.h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
      for (let z = z0; z < Math.min(n[2], z0 + p.per); z++) for (let y = 0, o = z * n[0] * n[1]; y < n[1]; y++) for (let x = 0, i = 4 * ((Math.floor((z - z0) / p.cols) * n[1] + y) * p.w + (z - z0) % p.cols * n[0]); x < n[0]; x++, i += 4) out[o++] = buf[i] >= vc.length * .5 && buf[i + 1] < need && buf[i + 2] >= 3 ? 1 : 0;
    }
    this.free(t); return out;
  }
  async half(img, S, n) { // all pictures at half the size
    const gl = this.gl, t = this.arr(gl.RGB10_A2, S, n, gl.LINEAR); for (let i = 0; i < n; i++) { this.use(FS_HALF, { uImg: img, uI: i, uS: S }); this.target(S, S, [t, i]); await this.draw(S, S); } return t;
  }
  neighbours(vc, i, target) {
    const dir = vc.map(v => { const d = v.C.map((c, k) => c - target[k]), L = Math.hypot(...d); return d.map(x => x / L); });
    return vc.map((_, j) => ({ j, a: Math.acos(Math.min(1, dot(dir[i], dir[j]))) * 180 / Math.PI })).filter(e => e.j !== i && e.a > 4 && e.a < 50).sort((p, q) => Math.abs(p.a - 16) - Math.abs(q.a - 16)).slice(0, 6).map(e => e.j);
  }
  async depth(vc, img, S, target, hull, O, n, h, tick, iters = 3) {
    const gl = this.gl, N = vc.length, dep = this.arr(gl.RG16F, S, N, gl.NEAREST), out = this.arr(gl.RG16F, S, N, gl.NEAREST), nb = vc.map((_, i) => this.neighbours(vc, i, target));
    const vol = this.make(gl.TEXTURE_3D, gl.LINEAR); gl.texImage3D(gl.TEXTURE_3D, 0, gl.R8, ...n, 0, gl.RED, gl.UNSIGNED_BYTE, hull.map(v => v * 255));
    // The large shape is found on small pictures and refined on larger ones.
    const levels = [{ S, img }]; while (levels[0].S > 160 && levels.length < 4) { const s = levels[0].S >> 1; levels.unshift({ S: s, img: await this.half(levels[0].img, s, N) }); }
    for (const l of levels) Object.assign(l, { rg: this.tex2(gl.RGBA32F, l.S, l.S), st: [0, 1].map(() => this.tex2(gl.RGBA32F, l.S, l.S)), co: [0, 1].map(() => this.tex2(gl.RG32F, l.S, l.S)), tile: 128 });
    const six = (a, f) => [0, 1, 2, 3, 4, 5].flatMap(k => f(a[k] ?? a[0])), rounds = k => k ? iters : 8;
    for (let i = 0; i < N; i++) {
      const v = vc[i], s = nb[i], rel = j => { const A = vc[j].R, B = v.R, M = []; for (let c = 0; c < 3; c++) for (let r = 0; r < 3; r++) M.push(A[r * 3] * B[c * 3] + A[r * 3 + 1] * B[c * 3 + 1] + A[r * 3 + 2] * B[c * 3 + 2]); return M; };
      const tr = j => { const A = vc[j].R, d = v.C.map((c, q) => c - vc[j].C[q]); return [0, 1, 2].map(r => dot(A.slice(r * 3, r * 3 + 3), d)); }; let prior = null, scale = 0;
      if (s.length >= 2) for (const [q, l] of levels.entries()) {
        const { st, co, rg } = l, z = l.S / S, n1 = rounds(q); this.use(FS_RANGE, { uR: T3(v.R), uC: v.C, uO: O, uF: v.f * z, uS: l.S, uH: h, uHull: vol, uImg: l.img, uI: i }); this.target(l.S, l.S, rg); await this.draw(l.S, l.S);
        for (let k = 0; k <= n1; k++) {
          this.use(FS_PM, { uState: st[k & 1], uCost: co[k & 1], uRange: rg, uPrior: prior ?? this.none, uHas: scale, uImg: l.img, uRel: six(s, rel), uTr: six(s, tr), uFs: six(s, j => [vc[j].f * z]), uIdx: six(s, j => [j]), uRef: i, uN: s.length, uNoise: 6e-5 * (512 / l.S) ** 1.7, uSmooth: .3, uNear: .3, uH: h, uIter: k + (q ? 3 : 0), uInit: k ? 0 : 1, uF: v.f * z, uS: l.S });
          this.target(l.S, l.S, st[1 - (k & 1)], co[1 - (k & 1)]); const t0 = performance.now(); await this.draw(l.S, l.S, l.tile); if (performance.now() - t0 < 150) l.tile = Math.min(l.tile * 2, l.S);
        }
        prior = st[1 - (n1 & 1)]; l.cost = co[1 - (n1 & 1)]; scale = .5;
      }
      tick?.(i + 1, N); const { rg, cost } = levels[levels.length - 1];
      this.target(S, S, [dep, i]); if (prior) { this.use(FS_PACK, { uState: prior, uCost: cost, uRange: rg, uF: v.f, uS: S, uD0: v.D, uR: T3(v.R), uC: v.C, uBump: this.bump ?? this.none }); this.target(S, S, [dep, i]); await this.draw(S, S); } else { gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); }
    }
    for (let i = 0; i < N; i++) { this.use(FS_CHECK(N), { ...this.viewU(vc, S), uDep: dep, uRef: i, uIdx: six(nb[i], j => [j ?? 0]), uN: nb[i].length }); this.target(S, S, [out, i]); await this.draw(S, S); }
    await this.sync(); this.free(dep, vol, ...levels.flatMap((l, k) => [l.rg, ...l.st, ...l.co, ...(k < levels.length - 1 ? [l.img] : [])])); return out;
  }
  points(vc, dep, S) { // every measured pixel as a point on the mat, x y z x y z ...
    const gl = this.gl, buf = new Float32Array(S * S * 4), out = [];
    for (const [i, v] of vc.entries()) {
      this.target(S, S, [dep, i]); gl.readPixels(0, 0, S, S, gl.RGBA, gl.FLOAT, buf); const R = v.R;
      for (let q = 0; q < S * S; q++) if (buf[4 * q + 1] > 0) { const d = buf[4 * q] + v.D, x = (q % S + .5 - S / 2) / v.f * d, y = (((q / S) | 0) + .5 - S / 2) / v.f * d; out.push(v.C[0] + R[0] * x + R[3] * y + R[6] * d, v.C[1] + R[1] * x + R[4] * y + R[7] * d, v.C[2] + R[2] * x + R[5] * y + R[8] * d); }
    }
    return out;
  }
  // sets: [{vc, img, dep, T?}], one per object position; T = {R, t} moves that position into the common frame.
  // Returns the votes of all photos per voxel, see field.js, and on request the brightness (-1: not measured).
  async fuse(sets, S, O, n, h, trunc, tick, wantGray) {
    const gl = this.gl, p = this.sheet(n), t = this.tex2(gl.RGBA16F, p.w, p.h), tg = wantGray ? this.tex2(gl.RGBA16F, p.w, p.h) : null, m = n[0] * n[1], N = m * n[2], many = sets.length > 1, buf = new Float32Array(p.w * p.h * 4);
    const [s, ww, fr, b, below] = [0, 0, 0, 0, 0].map(() => new Float32Array(N)), seen = new Uint8Array(N), [gs, gw] = wantGray ? [new Float32Array(N), new Float32Array(N)] : [], views = sets.map(s => this.viewU(s.T ? s.vc.map(v => joinCamera(s.T, v)) : s.vc, S));
    for (let z0 = 0; z0 < n[2]; z0 += p.per) {
      const each = f => { for (let z = z0; z < Math.min(n[2], z0 + p.per); z++) for (let y = 0, o = z * m; y < n[1]; y++) for (let x = 0, i = 4 * ((Math.floor((z - z0) / p.cols) * n[1] + y) * p.w + (z - z0) % p.cols * n[0]); x < n[0]; x++, i += 4) f(o++, i, x, y, z); };
      for (const [k, q] of sets.entries()) {
        this.use(FS_FUSE(q.vc.length), { ...views[k], uImg: q.img, uDep: q.dep, uO: O, uH: h, uZ: z0, uN3: [n[0], n[1], p.cols], uT: trunc }); this.target(p.w, p.h, ...(tg ? [t, tg] : [t])); await this.draw(p.w, p.h, 128);
        gl.readBuffer(gl.COLOR_ATTACHMENT0); gl.readPixels(0, 0, p.w, p.h, gl.RGBA, gl.FLOAT, buf); each((o, i) => { s[o] += buf[i]; ww[o] += buf[i + 1]; fr[o] += buf[i + 2]; const c = Math.floor(buf[i + 3] / 128); b[o] += buf[i + 3] - 128 * c; if (c >= 3) seen[o] = 1; });
        if (tg) { gl.readBuffer(gl.COLOR_ATTACHMENT1); gl.readPixels(0, 0, p.w, p.h, gl.RGBA, gl.FLOAT, buf); gl.readBuffer(gl.COLOR_ATTACHMENT0); each((o, i) => { gs[o] += buf[i]; gw[o] += buf[i + 1]; }); }
        const T = q.T; if (many || O[2] < 0) each((o, i, x, y, z) => { // nothing lies below the mat, in any position
          const X = O[0] + (x + .5) * h, Y = O[1] + (y + .5) * h, Z = O[2] + (z + .5) * h, zz = T ? T.R[2] * (X - T.t[0]) + T.R[5] * (Y - T.t[1]) + T.R[8] * (Z - T.t[2]) : Z; below[o] = Math.max(below[o], (-zz - (many ? .3 : 0)) / trunc); });
      } tick?.(Math.min(n[2], z0 + p.per), n[2]);
    }
    this.free(t, ...(tg ? [tg] : [])); return { s, ww, fr, b, seen, below, gray: gs?.map((v, i) => gw[i] > .2 ? v / gw[i] : -1) };
  }
  async picture(tex, layer, S, paint) { // debug image: paint(pixels of a layer, output bytes)
    const gl = this.gl, depth = paint === 'depth', px = depth ? new Float32Array(S * S * 4) : new Uint8Array(S * S * 4), out = new Uint8ClampedArray(S * S * 4); this.target(S, S, [tex, layer]); gl.readPixels(0, 0, S, S, gl.RGBA, depth ? gl.FLOAT : gl.UNSIGNED_BYTE, px);
    if (depth) { const v = []; for (let i = 0; i < px.length; i += 4) if (px[i + 1] > 0) v.push(px[i]); v.sort((a, b) => a - b); const lo = v[Math.floor(v.length * .02)] ?? 0, hi = v[Math.floor(v.length * .98)] ?? 1; for (let i = 0; i < px.length; i += 4) { const t = Math.max(0, Math.min(1, (px[i] - lo) / (hi - lo || 1))), on = px[i + 1] > 0; for (let k = 0; k < 3; k++) out[i + k] = on ? 255 * Math.max(0, Math.min(1, 1.5 - Math.abs(4 * (1 - t) - 3 + k))) : 0; out[i + 3] = 255; } }
    else for (let i = 0; i < px.length; i += 4) { const g = px[i], bg = px[i + 1] > 127, no = px[i + 2] < 100; out[i] = no ? 40 : bg ? g * .5 + 127 : g; out[i + 1] = no ? 40 : bg ? g * .5 : g; out[i + 2] = no ? 60 : bg ? g * .5 : g; out[i + 3] = 255; }
    const c = new OffscreenCanvas(S, S); c.getContext('2d').putImageData(new ImageData(out, S, S), 0, 0); return c.convertToBlob({ type: 'image/jpeg', quality: .85 });
  }
  dispose() { this.free(...this.tex); }
}
