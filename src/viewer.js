// Small orbit viewer for the finished mesh.
let last = null; // the shown mesh, replaced when a simpler one is picked
export function viewer(canvas, vert, tri) {
  const gl = canvas.getContext('webgl2', { antialias: true }); if (!gl) return; last?.stop();
  const nor = new Float32Array(vert.length), lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
  for (let i = 0; i < vert.length; i++) { lo[i % 3] = Math.min(lo[i % 3], vert[i]); hi[i % 3] = Math.max(hi[i % 3], vert[i]); }
  for (let i = 0; i < tri.length; i += 3) {
    const [a, b, c] = [tri[i] * 3, tri[i + 1] * 3, tri[i + 2] * 3], u = [0, 1, 2].map(k => vert[b + k] - vert[a + k]), v = [0, 1, 2].map(k => vert[c + k] - vert[a + k]);
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]; for (const q of [a, b, c]) for (let k = 0; k < 3; k++) nor[q + k] += n[k];
  }
  const p = gl.createProgram(); for (const [t, s] of [[gl.VERTEX_SHADER, `#version 300 es
in vec3 P,N;uniform vec4 V;uniform vec3 C;uniform vec2 A;out vec3 n;vec3 r(vec3 v){float a=cos(V.x),b=sin(V.x);v=vec3(a*v.x-b*v.y,b*v.x+a*v.y,v.z);a=cos(V.y);b=sin(V.y);return vec3(v.x,b*v.y+a*v.z,-(a*v.y-b*v.z));}
void main(){vec3 q=r(P-C);n=r(N);gl_Position=vec4(q.x/V.z*A.x,q.y/V.z*A.y,-q.z/V.w,1.);}`], [gl.FRAGMENT_SHADER, `#version 300 es
precision highp float;in vec3 n;out vec4 o;void main(){vec3 m=normalize(n);float d=max(dot(m,normalize(vec3(-.4,.7,.6))),0.)*.75+max(dot(m,normalize(vec3(.7,.1,.4))),0.)*.25;o=vec4(mix(vec3(.10,.16,.27),vec3(1.,.93,.80),d),1);}`]]) { const s2 = gl.createShader(t); gl.shaderSource(s2, s); gl.compileShader(s2); gl.attachShader(p, s2); }
  gl.linkProgram(p); gl.useProgram(p);
  const all = [], buf = (n, d) => { const l = gl.getAttribLocation(p, n); const b = gl.createBuffer(); all.push(b); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, d, gl.STATIC_DRAW); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, 3, gl.FLOAT, false, 0, 0); };
  buf('P', vert); buf('N', nor); const ix = gl.createBuffer(); all.push(ix); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ix); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, tri, gl.STATIC_DRAW); gl.enable(gl.DEPTH_TEST);
  const R = Math.hypot(...hi.map((v, k) => v - lo[k])) / 2, c = lo.map((v, k) => (v + hi[k]) / 2); let az = .6, el = .6, zoom = 1.1;
  const draw = () => {
    const w = canvas.width = canvas.clientWidth * devicePixelRatio, h = canvas.height = canvas.clientHeight * devicePixelRatio, m = Math.min(w, h); gl.viewport(0, 0, w, h); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniform4f(gl.getUniformLocation(p, 'V'), az, el, R * zoom, R * 1.5); gl.uniform3fv(gl.getUniformLocation(p, 'C'), c); gl.uniform2f(gl.getUniformLocation(p, 'A'), m / w, m / h); gl.drawElements(gl.TRIANGLES, tri.length, gl.UNSIGNED_INT, 0);
  };
  const pts = new Map(); let pinch = 0;
  canvas.onpointerdown = e => { canvas.setPointerCapture(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]); pinch = 0; };
  canvas.onpointerup = canvas.onpointercancel = e => { pts.delete(e.pointerId); pinch = 0; };
  canvas.onpointermove = e => {
    const o = pts.get(e.pointerId); if (!o) return; pts.set(e.pointerId, [e.clientX, e.clientY]);
    if (pts.size === 1) { az += (e.clientX - o[0]) * .01; el = Math.max(-1.57, Math.min(1.57, el + (e.clientY - o[1]) * .01)); }
    else { const [a, b] = [...pts.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) zoom = Math.max(.1, Math.min(4, zoom * pinch / d)); pinch = d; } draw();
  };
  canvas.onwheel = e => { e.preventDefault(); zoom = Math.max(.1, Math.min(4, zoom * Math.exp(e.deltaY * .001))); draw(); };
  canvas.onkeydown = e => { const k = { ArrowLeft: [-.1, 0], ArrowRight: [.1, 0], ArrowUp: [0, -.1], ArrowDown: [0, .1] }[e.key]; if (k) { e.preventDefault(); az += k[0]; el += k[1]; draw(); } };
  const ro = new ResizeObserver(draw); ro.observe(canvas); draw(); last = { stop: () => { ro.disconnect(); all.forEach(b => gl.deleteBuffer(b)); gl.deleteProgram(p); } };
}
