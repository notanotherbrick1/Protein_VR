"""Build coarse surface meshes + animation rig for the RQC WebXR app.

Reference frame: human collided disome 7QVP (lead = alpha, collided = beta).
Other entries are superposed onto it:
  7ZUW (yeast RQT on lead ribosome)  -> 18S of lead
  3J92 (rabbit 60S-NEMF-Listerin)    -> 28S of lead
Free-standing complexes (6OA9, 6MSB, AlphaFold models) are placed schematically.
"""
import json, sys
import numpy as np, gemmi, trimesh, fast_simplification
from scipy import ndimage
from scipy.spatial import cKDTree
from skimage import measure
from skimage.graph import route_through_array

PDB = "pdb/"   # pasta com os .cif.gz do PDB e a subpasta af/
OUT = sys.argv[1] if len(sys.argv) > 1 else "assets"

def load(f):
    st = gemmi.read_structure(PDB + f); st.setup_entities()
    st.remove_hydrogens(); st.remove_ligands_and_waters(); return st

def xyz(chains):
    pts = [a.pos.tolist() for ch in chains for r in ch for a in r]
    return np.array(pts, float).reshape(-1, 3)

def T(t):
    return np.array(t.mat.tolist()), np.array(t.vec.tolist())

def app(t, X):
    R, v = t; return X @ R.T + v

def sup(fixed_ch, mov_ch, ptype=gemmi.PolymerType.Rna):
    s = gemmi.calculate_superposition(fixed_ch.get_polymer(), mov_ch.get_polymer(), ptype, gemmi.SupSelect.CaP)
    print(f"   superposition n={s.count} rmsd={s.rmsd:.2f}")
    return T(s.transform)

def hexc(h):
    h = h.lstrip("#"); return np.array([int(h[i:i+2], 16) for i in (0, 2, 4)], np.uint8)

# ---------------------------------------------------------------- load
print("loading")
H = load("7QVP.cif.gz"); m = H[0]
d7 = gemmi.cif.read(PDB + "7QVP.cif.gz").sole_block()
desc = {r[0]: r[1].strip("'\"") for r in d7.find("_entity.", ["id", "pdbx_description"])}
def edesc(ch):
    return desc[H.get_entity_of(ch.get_polymer()).name]

lead_rRNA60 = ["L5"]; coll_rRNA60 = ["L6"]
# assign 5.8S / 5S by proximity to the 28S
c5 = xyz([m["L5"]]).mean(0); c6 = xyz([m["L6"]]).mean(0)
for nm in ["L1", "L7", "L8", "L9"]:
    c = xyz([m[nm]]).mean(0)
    (lead_rRNA60 if np.linalg.norm(c - c5) < np.linalg.norm(c - c6) else coll_rRNA60).append(nm)
lead60p = [ch.name for ch in m if ch.name[0] == "L" and "RNA" not in edesc(ch)]
coll60p = [ch.name for ch in m if ch.name[0] == "M"]
lead40p = [ch.name for ch in m if ch.name[0] == "S" and ch.name not in ("S2", "S3")]
coll40p = [ch.name for ch in m if ch.name[0] == "R"]
print("lead rRNA60", lead_rRNA60, "coll rRNA60", coll_rRNA60, len(lead60p), len(coll60p), len(lead40p), len(coll40p))

# ---------------------------------------------------------------- display frame
lead_all = xyz([m[c] for c in lead60p + lead40p + lead_rRNA60 + ["S2"]])
coll_all = xyz([m[c] for c in coll60p + coll40p + coll_rRNA60 + ["S3"]])
lead40c = xyz([m[c] for c in lead40p + ["S2"]]).mean(0)
lead60c = xyz([m[c] for c in lead60p + lead_rRNA60]).mean(0)
origin = lead_all.mean(0)
ex = lead_all.mean(0) - coll_all.mean(0); ex /= np.linalg.norm(ex)       # collided -> lead (5'->3')
ey = lead40c - lead60c; ey -= ex * (ey @ ex); ey /= np.linalg.norm(ey)    # 60S -> 40S = up
ez = np.cross(ex, ey)
RD = np.vstack([ex, ey, ez])           # rows = new axes
def D(X): return (np.asarray(X) - origin) @ RD.T

# ---------------------------------------------------------------- superposed entries
print("7ZUW -> lead 18S"); W = load("7ZUW.cif.gz"); tW = sup(m["S2"], W[0]["2"])
print("3J92 -> lead 28S"); Q = load("3J92.cif.gz"); tQ = sup(m["L5"], Q[0]["5"])

# ---------------------------------------------------------------- surface builder
def surface(X, colors, spacing=2.0, sigma=1.7, target=20000, level_frac=0.33, name=""):
    X = np.asarray(X, float)
    lo = X.min(0) - 4 * sigma - 2 * spacing; hi = X.max(0) + 4 * sigma + 2 * spacing
    shape = np.ceil((hi - lo) / spacing).astype(int) + 1
    idx = np.floor((X - lo) / spacing).astype(int)
    grid = np.zeros(shape, np.float32)
    np.add.at(grid, (idx[:, 0], idx[:, 1], idx[:, 2]), 1.0)
    grid = ndimage.gaussian_filter(grid, sigma / spacing, mode="constant")
    vals = grid[idx[:, 0], idx[:, 1], idx[:, 2]]
    level = level_frac * np.median(vals)
    v, f, _, _ = measure.marching_cubes(grid, level=level, spacing=(spacing,) * 3)
    v = v + lo
    # keep only big connected pieces (drop specks)
    mesh = trimesh.Trimesh(v, f, process=True)
    parts = mesh.split(only_watertight=False)
    if len(parts) > 1:
        big = max(len(p.faces) for p in parts)
        parts = [p for p in parts if len(p.faces) > 0.02 * big or len(p.faces) > 300]
        mesh = trimesh.util.concatenate(parts)
    nf0 = len(mesh.faces)
    if nf0 > target:
        vv, ff = fast_simplification.simplify(mesh.vertices.astype(np.float32), mesh.faces.astype(np.int32),
                                              target_reduction=1 - target / nf0)
        mesh = trimesh.Trimesh(vv, ff, process=True)
    trimesh.smoothing.filter_taubin(mesh, iterations=6)
    _, nn = cKDTree(X).query(mesh.vertices)
    vc = np.concatenate([colors[nn], np.full((len(nn), 1), 255, np.uint8)], 1)
    mesh.visual = trimesh.visual.ColorVisuals(mesh, vertex_colors=vc)
    print(f"  {name:14s} atoms={len(X):7d} faces {nf0:7d} -> {len(mesh.faces):6d}")
    return mesh

def colarr(groups):
    """groups: list of (coords, hex) -> (X, colors)"""
    X = np.vstack([g[0] for g in groups])
    C = np.vstack([np.repeat(hexc(g[1])[None], len(g[0]), 0) for g in groups])
    return X, C

components = {}   # name -> dict(mesh, pivot)
def add(name, X, C, **kw):
    mesh = surface(X, C, name=name, **kw)
    piv = np.asarray(X).mean(0)
    mesh.apply_translation(-piv)
    components[name] = dict(mesh=mesh, pivot=piv.tolist())

P = {}  # rig points
COL = dict(r40="#EFE3C6", p40="#C99B6E", r60="#A9CBEA", p60="#4F86C6",
           cr40="#DAD5CC", cp40="#A99B88", cr60="#BCCCDB", cp60="#7D97B5",
           us10="#E0479E", trna="#8EDB6A", trna2="#B9D9A8", rqt3="#8E5BD6", rqt2="#C48DF5",
           rqt4="#5B3C9E", znf="#FF5A6E", ub="#FFD23F", nemf="#18A6A0", ltn1="#E63946",
           vcp="#3BB273", npl4="#A7D8C3", ank="#F4A261", rp19="#B56576", cp20="#6D597A")

print("building surfaces")
# lead 40S / 60S
X40 = [(D(xyz([m["S2"]])), COL["r40"]), (D(xyz([m[c] for c in lead40p])), COL["p40"])]
X, C = colarr(X40); add("lead40S", X, C, spacing=2.5, sigma=2.2, target=60000)
X60 = [(D(xyz([m[c] for c in lead_rRNA60])), COL["r60"]), (D(xyz([m[c] for c in lead60p])), COL["p60"])]
X, C = colarr(X60); add("lead60S", X, C, spacing=2.5, sigma=2.2, target=80000)
lead60_atoms = X.copy()
# collided 40S (uS10 = RPS20 'RU', eS10 = RPS10 'RK' highlighted) / 60S
others = [c for c in coll40p if c not in ("RU", "RK")]
X, C = colarr([(D(xyz([m["S3"]])), COL["cr40"]), (D(xyz([m[c] for c in others])), COL["cp40"]),
               (D(xyz([m["RU"], m["RK"]])), COL["us10"])])
add("coll40S", X, C, spacing=2.5, sigma=2.2, target=45000)
X, C = colarr([(D(xyz([m[c] for c in coll_rRNA60])), COL["cr60"]), (D(xyz([m[c] for c in coll60p])), COL["cp60"])])
add("coll60S", X, C, spacing=2.5, sigma=2.2, target=50000)

# tRNAs (lead P/P = B4, lead E/E = CC; collided B5, D5)
def ch_center(names): return D(xyz([m[n] for n in names])).mean(0)
lead_c = ch_center(lead60p); coll_c = ch_center(coll60p)
for nm, col, tgt in [("B4", "#FFFFFF", "tRNA_P"), ("CC", "#FFFFFF", "tRNA_E"),
                     ("B5", "#FFFFFF", "coll_tRNA1"), ("D5", "#FFFFFF", "coll_tRNA2")]:
    Xt = D(xyz([m[nm]])); add(tgt, Xt, np.repeat(hexc(col)[None], len(Xt), 0), spacing=1.5, sigma=1.5, target=3500)
    print("   ", nm, "->", tgt, "dist lead %.0f coll %.0f" % (np.linalg.norm(Xt.mean(0) - lead_c), np.linalg.norm(Xt.mean(0) - coll_c)))

# P-site tRNA anchor: A76 O3' (CCA end) of lead P tRNA
ptr = m["B4"]; last = ptr[len(ptr) - 1]
a = last.find_atom("O3'", "*") or last[0]
PTC = D(np.array([a.pos.tolist()]))[0]; P["ptc"] = PTC.tolist()
print("PTC (P-tRNA 3' end) res", last.name, last.seqid.num)

# A-site tRNA (approximation): rotate P-site tRNA about its 3' end so elbow shifts by ~E->P elbow distance
XP = D(xyz([ptr])); XE = D(xyz([m["CC"]]))
el_P = XP.mean(0); el_E = XE.mean(0)
shift = el_P - el_E; dist = np.linalg.norm(shift)
r = el_P - PTC
axis = np.cross(r, shift); axis /= np.linalg.norm(axis)
theta = 2 * np.arcsin(min(0.95, dist / (2 * np.linalg.norm(r))))
K = np.array([[0, -axis[2], axis[1]], [axis[2], 0, -axis[0]], [-axis[1], axis[0], 0]])
Rrot = np.eye(3) + np.sin(theta) * K + (1 - np.cos(theta)) * K @ K
XA = (XP - PTC) @ Rrot.T + PTC + shift / dist * 6.0
add("tRNA_A", XA, np.repeat(hexc("#FFFFFF")[None], len(XA), 0), spacing=1.5, sigma=1.5, target=3500)
P["A_rot"] = Rrot.tolist(); P["A_shift"] = (shift / dist * 6.0).tolist()
print("  A-tRNA elbow displacement %.1f A (E->P %.1f)" % (np.linalg.norm(XA.mean(0) - el_P), dist))

# mRNA path (P atoms) : collided segment A5 then lead segment A4 (5'->3')
def Patoms(ch):
    return D(np.array([r.find_atom("P", "*").pos.tolist() for r in ch if r.find_atom("P", "*")]))
P["mrna_coll"] = Patoms(m["A5"]).tolist(); P["mrna_lead"] = Patoms(m["A4"]).tolist()

# RQT (yeast, 7ZUW) on lead 40S
for ch, nm, col, tgt in [("CA", "RQT_ASCC3", COL["rqt3"], 26000), ("CB", "RQT_ASCC2", COL["rqt2"], 6000),
                         ("CC", "RQT_TRIP4", COL["rqt4"], 4000)]:
    Xr = D(app(tW, xyz([W[0][ch]])))
    add(nm, Xr, np.repeat(hexc(col)[None], len(Xr), 0), spacing=2.0, sigma=1.8, target=tgt)

# collided ribosome ubiquitination sites (first modeled residues; human uS10 K4/K8 tail is disordered)
def ca(chn, i=0):
    r = m[chn][i]; return D(np.array([r.find_atom("CA", "*").pos.tolist()]))[0]
P["uS10_anchor"] = ca("RU").tolist(); P["eS10_anchor"] = ca("RK").tolist()
P["coll_40S_center"] = D(xyz([m[c] for c in coll40p] + [m["S3"]])).mean(0).tolist()
P["lead_RACK1"] = D(xyz([m["Sg"]])).mean(0).tolist()

# 3J92: NEMF + Listerin + nascent chain on the lead 60S
Xn = D(app(tQ, xyz([Q[0]["u"], Q[0]["v"]]))); add("NEMF", Xn, np.repeat(hexc(COL["nemf"])[None], len(Xn), 0), spacing=1.8, sigma=1.7, target=12000)
Xl = D(app(tQ, xyz([Q[0][c] for c in "wxyz0"]))); add("LTN1", Xl, np.repeat(hexc(COL["ltn1"])[None], len(Xl), 0), spacing=1.8, sigma=1.7, target=16000)
nc = Q[0]["1"]
P["nc_3J92"] = D(app(tQ, np.array([r.find_atom("CA", "*").pos.tolist() for r in nc if r.find_atom("CA", "*")]))).tolist()
P["ltn1_ring_region"] = D(app(tQ, xyz([Q[0]["0"]]))).mean(0).tolist()    # Listerin C-terminal residues 1730-1765 (RING region)
P["ltn1_nterm"] = D(app(tQ, xyz([Q[0]["w"]]))).mean(0).tolist()

# ---------------------------------------------------------------- exit tunnel path through the lead 60S
print("tunnel")
exit_names = {"uL23": "60S ribosomal protein L23a", "uL29": "60S ribosomal protein L35", "eL39": "60S ribosomal protein L39",
              "uL24": "KOW domain-containing"}
ex_chs = [m[c] for c in lead60p if any(edesc(m[c]) == v or (v.startswith("KOW") and edesc(m[c]).startswith(v)) for v in exit_names.values())]
print("  exit ring chains", [c.name for c in ex_chs])
ring = D(xyz(ex_chs)).mean(0)
sp = 1.5
lo = lead60_atoms.min(0) - 20; hi = lead60_atoms.max(0) + 20
shape = np.ceil((hi - lo) / sp).astype(int) + 1
occ = np.zeros(shape, bool)
ii = np.floor((lead60_atoms - lo) / sp).astype(int); occ[ii[:, 0], ii[:, 1], ii[:, 2]] = True
occ = ndimage.binary_dilation(occ, iterations=1)
clear = ndimage.distance_transform_edt(~occ) * sp
# exit point: the empty voxel nearest the ring centroid that is outside the subunit (clearance >= 10 A)
gi = lambda p: tuple(np.clip(np.round((np.asarray(p) - lo) / sp).astype(int), 0, shape - 1))
cand = np.argwhere(clear >= 12)
cpos = cand * sp + lo
start_v = gi(PTC)
# exit target: candidate open voxel nearest to ring centroid, then step further out
j = np.argmin(np.linalg.norm(cpos - ring, axis=1)); end_v = tuple(cand[j])
ncw = np.array(P["nc_3J92"])            # residues 10..24 ; C-terminus (24) is nearest the PTC
if np.linalg.norm(ncw[-1] - PTC) > np.linalg.norm(ncw[0] - PTC): ncw = ncw[::-1]
ncw = ncw[::-1]                         # now ordered PTC-proximal -> distal
grid_pos = np.indices(shape).transpose(1, 2, 3, 0) * sp + lo
near_end = np.linalg.norm(grid_pos - (np.array(end_v) * sp + lo), axis=-1) < 45
cost = 1.0 / (np.minimum(clear, 6.0) ** 2 + 0.05)
cost[(clear > 9.0) & ~near_end] = 50.0   # open solvent is expensive except at the exit vestibule
cost[occ] = 1e4
way = [start_v] + [gi(p) for p in ncw[[0, len(ncw)//2, -1]]] + [end_v]
segs = []
for a_, b_ in zip(way[:-1], way[1:]):
    pth, _ = route_through_array(cost, a_, b_, fully_connected=True, geometric=True)
    segs.append(np.array(pth) if not segs else np.array(pth)[1:])
path = np.vstack(segs) * sp + lo
print("  tunnel path voxels", len(path), "length %.0f A" % np.sum(np.linalg.norm(np.diff(path, axis=0), axis=1)))
# smooth
from scipy.ndimage import gaussian_filter1d
path_s = np.vstack([gaussian_filter1d(path[:, k], 3, mode="nearest") for k in range(3)]).T
path_s[0] = PTC
P["tunnel"] = path_s[::2].tolist() + [path_s[-1].tolist()]
# outward normal at exit: away from the 60S centroid, blended with last path direction
c60 = lead60_atoms.mean(0)
outward = path_s[-1] - c60; outward /= np.linalg.norm(outward)
lastdir = path_s[-1] - path_s[-8]; lastdir /= np.linalg.norm(lastdir)
nrm = outward + lastdir; nrm /= np.linalg.norm(nrm)
P["exit"] = path_s[-1].tolist(); P["exit_dir"] = nrm.tolist()
ncp = np.array(P["nc_3J92"]); dpath = cKDTree(path_s).query(ncp)[0]
print("  3J92 nascent chain CA distance to computed tunnel path: mean %.1f max %.1f A" % (dpath.mean(), dpath.max()))
print("  min clearance along path %.1f A" % min(clear[gi(p)] for p in path_s[5:-5]))

# ---------------------------------------------------------------- schematic placements
def rot_from_to(a, b):
    a = a / np.linalg.norm(a); b = b / np.linalg.norm(b); v = np.cross(a, b); c = a @ b
    if np.linalg.norm(v) < 1e-8: return np.eye(3) if c > 0 else -np.eye(3)
    Kx = np.array([[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]])
    return np.eye(3) + Kx + Kx @ Kx * (1 / (1 + c))

# ZNF598 (AlphaFold, pLDDT>=70, residues 27-285)
def af_conf(f, rng, cut=70):
    s = gemmi.read_structure(PDB + "af/" + f); ch = s[0][0]
    return np.array([a.pos.tolist() for r in ch if rng[0] <= r.seqid.num <= rng[1] and r[0].b_iso >= cut for a in r])
Xz = af_conf("AF-Q86UK7.cif", (27, 160)); Xz -= Xz.mean(0)
# place at collision interface: between collided uS10/eS10 and lead RACK1, pushed outward from the disome axis
site = (np.array(P["uS10_anchor"]) + np.array(P["eS10_anchor"])) / 2
mid = (site + np.array(P["lead_RACK1"])) / 2
outw = mid - (lead_c + coll_c) / 2; outw -= ex * 0; outw /= np.linalg.norm(outw)
allrib = np.vstack([D(lead_all), D(coll_all)]); kt = cKDTree(allrib)
pos = mid.copy()
rad = np.max(np.linalg.norm(Xz, axis=1))
for k in range(200):
    dmin = kt.query(Xz + pos)[0].min()
    if dmin > 4: break
    pos = pos + outw * 2.0
Xz = Xz + pos
add("ZNF598", Xz, np.repeat(hexc(COL["znf"])[None], len(Xz), 0), spacing=1.8, sigma=1.7, target=8000)
print("  ZNF598 extent %.0f A, offset from site %.0f A" % (2 * rad, np.linalg.norm(pos - site)))
P["znf_site"] = site.tolist()

# Ubiquitin template (1UBQ) — exported once, instanced in JS
U = load("1UBQ.cif.gz"); Xu = xyz([U[0]["A"]])
g76 = U[0]["A"][len(U[0]["A"]) - 1]
k63 = [r for r in U[0]["A"] if r.seqid.num == 63][0].find_atom("NZ", "*").pos.tolist()
k48 = [r for r in U[0]["A"] if r.seqid.num == 48][0].find_atom("NZ", "*").pos.tolist()
cterm = g76.find_atom("C", "*").pos.tolist()
cu = Xu.mean(0)
add("Ub", Xu - cu, np.repeat(hexc(COL["ub"])[None], len(Xu), 0), spacing=1.2, sigma=1.4, target=1500)
P["ub_cterm"] = (np.array(cterm) - cu).tolist(); P["ub_k63"] = (np.array(k63) - cu).tolist(); P["ub_k48"] = (np.array(k48) - cu).tolist()

# ANKZF1 (AlphaFold pLDDT>=70, residues 192-353) — docks at the 60S A-site / PTC region
Xk = af_conf("AF-Q9H8Y5.cif", (192, 353)); Xk -= Xk.mean(0)
up = ey  # interface faces +y after the 40S leaves
ank_pos = (PTC + np.array(components["tRNA_A"]["pivot"])) / 2
k60 = cKDTree(np.vstack([lead60_atoms, XP]))
for k in range(200):
    if k60.query(Xk + ank_pos)[0].min() > 3.5: break
    ank_pos = ank_pos + np.array([0, 1.0, 0]) * 1.5
Xk = Xk + ank_pos
P["ank_dock"] = ank_pos.tolist()
add("ANKZF1", Xk, np.repeat(hexc(COL["ank"])[None], len(Xk), 0), spacing=1.8, sigma=1.7, target=6000)

# VCP/Cdc48-Npl4 (6OA9): pore axis aligned with the tunnel exit direction, Npl4 facing the ribosome
V = load("6OA9.cif.gz")
Xh = xyz([V[0][c] for c in "ABCDEF"]); Xg = xyz([V[0]["G"]])
cen = Xh.mean(0)
u, s_, vt = np.linalg.svd(Xh - cen); ax = vt[2]   # hexamer normal = smallest-variance axis
if (Xg.mean(0) - cen) @ ax < 0: ax = -ax       # ax points D2 -> Npl4 (cis side)
Rv = rot_from_to(ax, -nrm)                     # Npl4 side should face back toward the ribosome
vcp_dock = np.array(P["exit"]) + nrm * 140.0
Xh2 = (Xh - cen) @ Rv.T + vcp_dock; Xg2 = (Xg - cen) @ Rv.T + vcp_dock
add("VCP", Xh2, np.repeat(hexc(COL["vcp"])[None], len(Xh2), 0), spacing=2.0, sigma=1.8, target=30000)
add("NPL4", Xg2, np.repeat(hexc(COL["npl4"])[None], len(Xg2), 0), spacing=2.0, sigma=1.8, target=6000)
P["vcp_axis"] = (-nrm).tolist(); P["vcp_center"] = vcp_dock.tolist()
P["vcp_cis"] = (vcp_dock - nrm * 45).tolist(); P["vcp_trans"] = (vcp_dock + nrm * 60).tolist()

# 26S proteasome (6MSB): placed beyond VCP, 19S facing VCP
R = load("6MSB.cif.gz")
rp = [c for c in "UVWXYZabcdefABCDEF"]; cp = [c for c in "GHIJKLMNOPQRSTghijklmnopqrst"]
Xrp = xyz([R[0][c] for c in rp]); Xcp = xyz([R[0][c] for c in cp])
cen = np.vstack([Xrp, Xcp]).mean(0)
ax = Xrp.mean(0) - Xcp.mean(0); ax /= np.linalg.norm(ax)      # 20S -> 19S
side = np.cross(nrm, np.array([0, 1.0, 0])); side /= np.linalg.norm(side)
dirP = np.array([1.0, -0.3, 0.1]); dirP /= np.linalg.norm(dirP)
prot_pos = vcp_dock + nrm * 60.0 + dirP * 300.0
toward_vcp = vcp_dock - prot_pos; toward_vcp /= np.linalg.norm(toward_vcp)
Rp = rot_from_to(ax, toward_vcp)
Xrp2 = (Xrp - cen) @ Rp.T + prot_pos; Xcp2 = (Xcp - cen) @ Rp.T + prot_pos
add("P19S", Xrp2, np.repeat(hexc(COL["rp19"])[None], len(Xrp2), 0), spacing=2.2, sigma=2.0, target=40000)
add("P20S", Xcp2, np.repeat(hexc(COL["cp20"])[None], len(Xcp2), 0), spacing=2.2, sigma=2.0, target=24000)
# pore entry (19S top, along axis) and 20S far end
proj = (np.vstack([Xrp2, Xcp2]) - prot_pos) @ toward_vcp
P["prot_center"] = prot_pos.tolist(); P["prot_axis"] = toward_vcp.tolist()
P["prot_entry"] = (prot_pos + toward_vcp * (proj.max() - 10)).tolist()
P["prot_exit"] = (prot_pos + toward_vcp * (proj.min() + 5)).tolist()
P["prot_mid20S"] = Xcp2.mean(0).tolist()

# ---------------------------------------------------------------- export
import os
os.makedirs(OUT, exist_ok=True)
scene = trimesh.Scene()
tot = 0
for nm, cpt in components.items():
    tf = np.eye(4); tf[:3, 3] = cpt["pivot"]
    scene.add_geometry(cpt["mesh"], node_name=nm, geom_name=nm, transform=tf)
    tot += len(cpt["mesh"].faces)
glb = scene.export(file_type="glb", include_normals=True)
open(os.path.join(OUT, "rqc_scene.glb"), "wb").write(glb)
P["pivots"] = {k: v["pivot"] for k, v in components.items()}
P["frame"] = dict(origin_7QVP=origin.tolist(), axes_rows=RD.tolist())
json.dump(P, open(os.path.join(OUT, "rig.json"), "w"), indent=0, default=lambda o: o.tolist())
print("total faces", tot, "glb MB %.1f" % (len(glb) / 1e6))
