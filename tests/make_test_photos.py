# Renders 36 simulated phone photos of an object with known dimensions on the marker mat, plus truth.stl and gt.json.
# Usage: make_test_photos.py OUTDIR textured|plain SHARD SHARDS [side]
# With 'side' the object lies on its side, to scan the underside. It has a pocket underneath in both positions when POCKET=1 is set.
#  (run all shards, e.g. 0 4 .. 3 4, in parallel)
# Needs: numpy opencv-contrib-python-headless open3d trimesh manifold3d
import numpy as np, cv2, open3d as o3d, trimesh, sys, json, os
out,kind=sys.argv[1:3]; os.makedirs(out,exist_ok=True)
SX,SY,SQ,MK=9,13,20.,15.; PX=20
D=cv2.aruco.getPredefinedDictionary(cv2.aruco.DICT_5X5_100)
B=cv2.aruco.CharucoBoard((SX,SY),SQ,MK,D)
mat=B.generateImage((int(SX*SQ*PX),int(SY*SQ*PX)))
mat=cv2.GaussianBlur(mat,(5,5),1).astype(np.float32)/255*0.82+0.05
# object: 60x40x30 body, 24mm boss 15 high, 12mm cross hole, 45deg-chamfer corner, side sphere
bx=trimesh.creation.box((60,40,30)); bx.apply_translation((0,0,15))
c=trimesh.creation.cylinder(12,15.5,sections=128); c.apply_translation((-12,0,37.25))
h=trimesh.creation.cylinder(6,60,sections=96); h.apply_transform(trimesh.transformations.rotation_matrix(np.pi/2,(1,0,0))); h.apply_translation((17,0,17))
s=trimesh.creation.icosphere(4,9); s.apply_translation((20,4,30))
w=trimesh.creation.box((30,60,30)); w.apply_transform(trimesh.transformations.rotation_matrix(np.pi/4,(0,1,0))); w.apply_translation((-38.5,0,34))
o=trimesh.boolean.union([bx,c,s],engine='manifold'); o=trimesh.boolean.difference([o,h,w],engine='manifold')
side=len(sys.argv)>5 and sys.argv[5]=='side'
if os.environ.get('POCKET'):
  q=trimesh.creation.box((22,14,12)); q.apply_translation((-8,4,0)); o=trimesh.boolean.difference([o,q],engine='manifold')
if side: P=trimesh.transformations.rotation_matrix(np.radians(130),(0,0,1))@trimesh.transformations.translation_matrix((0,22,20))@trimesh.transformations.rotation_matrix(np.pi/2,(1,0,0))
else: P=np.eye(4)
R0=trimesh.transformations.rotation_matrix(np.radians(17),(0,0,1)); T0=trimesh.transformations.translation_matrix((4,-6,0))@R0; TP=T0@P; IT=T0@np.linalg.inv(TP); o.apply_transform(TP); print('bounds',o.bounds); o.export(out+'/truth.stl')
print('truth',o.is_watertight,o.volume,o.extents)
S=o3d.t.geometry.RaycastingScene(); S.add_triangles(o3d.core.Tensor(o.vertices.astype(np.float32)),o3d.core.Tensor(o.faces.astype(np.uint32)))
rng=np.random.default_rng(1); G=rng.random((64,64,64)).astype(np.float32)
def noise(p,f):
  q=p*f; i=np.floor(q).astype(int); t=q-i; t=t*t*(3-2*t); r=0
  for a in range(8):
    d=np.array([a&1,a>>1&1,a>>2]); j=(i+d)&63; r=r+G[j[:,0],j[:,1],j[:,2]]*np.prod(np.where(d,t,1-t),1)
  return r
W,H=2000,1500; K=dict(f=1500.,cx=1009.,cy=742.,k1=0.05,k2=-0.08)
v,u=np.mgrid[0:H*2,0:W*2].astype(np.float32); xd=((u+.5)/2-.5-K['cx'])/K['f']; yd=((v+.5)/2-.5-K['cy'])/K['f']; x,y=xd.copy(),yd.copy()
for _ in range(8):
  r=x*x+y*y; g=1+K['k1']*r+K['k2']*r*r; x=xd/g; y=yd/g
dirs=np.stack([x,y,np.ones_like(x)],-1).reshape(-1,3)
views=[(e,a*360/n+off) for e,n,off in ((24,16,0),(50,16,11),(76,4,20)) for a in range(n)]
L=np.array([.35,-.5,.8],np.float32); L/=np.linalg.norm(L); poses=[]
shard,nsh=map(int,sys.argv[3:5]); G=rng.random((64,64,64)).astype(np.float32)
for k,(e,a) in enumerate(views):
  rng=np.random.default_rng(100+k)
  e,a=np.radians([e+rng.normal(0,3),a+rng.normal(0,4)]); d=260+rng.normal(0,12); tgt=np.array([0,0,14])+rng.normal(0,5,3)
  C=tgt+d*np.array([np.cos(e)*np.cos(a),np.cos(e)*np.sin(a),np.sin(e)]); z=(tgt-C)/np.linalg.norm(tgt-C); X=np.cross(z,[0,0,1]); X/=np.linalg.norm(X)
  R=np.stack([X,np.cross(z,X),z]); poses.append(dict(R=R.tolist(),C=C.tolist())); fk=1+rng.normal(0,.002)
  if k%nsh!=shard: continue
  Ls=[l/np.linalg.norm(l) for l in L+rng.normal(0,.05,(3,3))]; parts=[]
  for ch in range(0,len(dirs),W*2*250):
   dl=dirs[ch:ch+W*2*250]*np.array([1/fk,1/fk,1],np.float32); dw=(dl@R.astype(np.float32)); Cf=C.astype(np.float32)
   rays=np.concatenate([np.broadcast_to(Cf,dw.shape),dw],1); h=S.cast_rays(o3d.core.Tensor(rays)); t=h['t_hit'].numpy(); n=h['primitive_normals'].numpy()
   tm=-Cf[2]/dw[:,2]; col=np.full(len(t),.35,np.float32); hit=np.isfinite(t)&(t>0); p=Cf+dw*np.where(hit,t,tm)[:,None]
   fl=~hit&(tm>0); mx=(p[:,0]+90)*PX; my=(130-p[:,1])*PX; m=fl&(mx>=0)&(my>=0)&(mx<mat.shape[1]-1)&(my<mat.shape[0]-1); col[m]=mat[my[m].astype(int),mx[m].astype(int)]
   pap=fl&~m&(abs(p[:,0])<105)&(abs(p[:,1])<148.5); col[pap]=.87
   ph=(p[hit]@IT[:3,:3].T+IT[:3,3]).astype(np.float32) # texture sticks to the object
   if kind=='textured': alb=.18+.6*(.35*noise(ph,.5)+.35*noise(ph+9,1.3)+.3*noise(ph+5,2.7))
   else: alb=.52+.03*(noise(ph,1.5)-.5)
   col[hit]=alb
   near=hit|(fl&(np.hypot(p[:,0],p[:,1])<130)); nn=np.where(hit[:,None],n,np.array([0,0,1],np.float32)); nn=nn*np.where((nn*dw).sum(1)>0,-1,1)[:,None]
   sh=np.zeros(len(t),np.float32); q=(p+nn*.02)[near]
   for j in range(3):
     l=Ls[j]; sr=np.concatenate([q,np.broadcast_to(l,q.shape)],1).astype(np.float32); sh[near]+=(~S.test_occlusions(o3d.core.Tensor(sr)).numpy())/3
   sh[~near]=1; I=col*(.55+.1*nn[:,2]+.45*sh*np.clip(nn@L,0,1))
   if True: # mild gloss
     hv=L-dw/np.linalg.norm(dw,axis=1,keepdims=True); hv/=np.linalg.norm(hv,axis=1,keepdims=True); I+=np.where(hit,.12*sh*np.clip((nn*hv).sum(1),0,1)**30,0)
   parts.append(I)
  I=np.concatenate(parts)
  im=I.reshape(H,2,W,2).mean((1,3)); im=cv2.GaussianBlur(im,(0,0),.6)*(1+rng.normal(0,.04)); im=np.clip(im,0,1)**(1/2.2)*255+rng.normal(0,2.2,im.shape)
  c3=np.stack([im*.97,im,im*1.02],-1); cv2.imwrite(f'{out}/{k:03d}.jpg',np.clip(c3,0,255).astype(np.uint8),[1,92])
if shard==0: json.dump(dict(K=K,poses=poses,toFirst=IT.tolist()),open(out+'/gt.json','w'))
