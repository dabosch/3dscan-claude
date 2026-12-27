# Distance between a scan and the true shape, in mm. Usage: compare.py scan.stl truth.stl
# Needs: numpy open3d trimesh scipy
import sys,numpy as np,trimesh,open3d as o3d
t=trimesh.load(sys.argv[2]); m=trimesh.load(sys.argv[1])
if isinstance(m,trimesh.PointCloud): P=np.asarray(m.vertices)
else:
  m.merge_vertices(); print('watertight',m.is_watertight,'bodies',m.body_count,'tris',len(m.faces),'vol',round(m.volume),'truth',round(t.volume),'ext',m.extents.round(2),t.extents.round(2)); P=m.sample(60000)
def d(P,M):
  S=o3d.t.geometry.RaycastingScene();S.add_triangles(o3d.core.Tensor(M.vertices.astype(np.float32)),o3d.core.Tensor(M.faces.astype(np.uint32)));return S.compute_signed_distance(o3d.core.Tensor(P.astype(np.float32))).numpy() if M.is_watertight else S.compute_distance(o3d.core.Tensor(P.astype(np.float32))).numpy()
P=P[P[:,2]>.5]; e=d(P,t); Q=t.sample(60000); Q=Q[Q[:,2]>.5]
c=d(Q,m) if not isinstance(m,trimesh.PointCloud) else __import__('scipy.spatial',fromlist=['x']).cKDTree(P).query(Q)[0]
for n,x in(('scan->truth',e),('truth->scan',c)): print(n,'signed mean %.2f'%x.mean(),'median|e| %.2f  90%% %.2f  95%% %.2f  max %.2f mm'%(*np.percentile(abs(x),[50,90,95]),abs(x).max()))
