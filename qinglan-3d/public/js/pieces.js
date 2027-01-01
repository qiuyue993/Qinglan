import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

// All 32 pieces are generated locally from high-resolution turned profiles,
// rounded rings, beads and sculpted extrusions. There are no external models
// or texture atlases; the matte materials are intentionally free of specular
// highlights so the carved forms read through diffuse light alone.

export const PIECE_HEIGHTS = {
  p: 0.82,
  n: 1.05,
  r: 0.98,
  b: 1.24,
  q: 1.35,
  k: 1.62,
};

const LATHE_SEGMENTS = 64;

function lathe(profile, segments = LATHE_SEGMENTS) {
  const pts = profile.map(([r, y]) => new THREE.Vector2(Math.max(0.0001, r), y));
  return new THREE.LatheGeometry(pts, segments);
}

function sphere(r, x, y, z, sx = 1, sy = 1, sz = 1, widthSegments = 32, heightSegments = 20) {
  const g = new THREE.SphereGeometry(r, widthSegments, heightSegments);
  g.scale(sx, sy, sz);
  g.translate(x, y, z);
  return g;
}

function smallSphere(r, x, y, z, sx = 1, sy = 1, sz = 1) {
  return sphere(r, x, y, z, sx, sy, sz, 16, 10);
}

function roundedBox(w, h, d, x, y, z, opts = {}) {
  const { radius = 0.02, rx = 0, ry = 0, rz = 0, segments = 3 } = opts;
  const g = new RoundedBoxGeometry(w, h, d, segments, Math.min(radius, Math.min(w, h, d) * 0.48));
  if (rx) g.rotateX(rx);
  if (ry) g.rotateY(ry);
  if (rz) g.rotateZ(rz);
  g.translate(x, y, z);
  return g;
}

function torus(radius, tube, x, y, z, radialSegments = 14, tubularSegments = 64) {
  const g = new THREE.TorusGeometry(radius, tube, radialSegments, tubularSegments);
  g.rotateX(Math.PI / 2);
  g.translate(x, y, z);
  return g;
}

// A layered turned plinth shared by all six pieces. The profiles are sampled
// densely enough that 64 lathe segments produce a clean rounded silhouette.
function baseProfile(r) {
  return [
    [0, 0],
    [r * 0.66, 0],
    [r * 0.80, 0.006],
    [r * 0.90, 0.020],
    [r * 0.96, 0.040],
    [r * 0.985, 0.064],
    [r, 0.090],
    [r * 0.995, 0.118],
    [r * 0.975, 0.144],
    [r * 0.94, 0.162],
    [r * 0.90, 0.175],
    [r * 0.84, 0.186],
    [r * 0.78, 0.198],
    [r * 0.71, 0.216],
    [r * 0.64, 0.236],
    [r * 0.57, 0.252],
  ];
}

function addBaseBead(parts, r) {
  parts.push(torus(r * 0.735, r * 0.046, 0, 0.208, 0));
}

// A slim outward-leaning coronet ray, tipped with a small bead.
function addCoronetTip(parts, angle, radial, baseY, tilt, coneRadius, coneHeight, tipRadius) {
  const dir = new THREE.Vector3(Math.cos(angle) * tilt, 1, Math.sin(angle) * tilt).normalize();
  const base = new THREE.Vector3(Math.cos(angle) * radial, baseY, Math.sin(angle) * radial);
  const cone = new THREE.ConeGeometry(coneRadius, coneHeight, 18, 1);
  cone.translate(0, coneHeight / 2, 0);
  cone.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir));
  cone.translate(base.x, base.y, base.z);
  parts.push(cone);
  const tipOffset = coneHeight + tipRadius * 0.2;
  parts.push(sphere(
    tipRadius,
    base.x + dir.x * tipOffset,
    base.y + dir.y * tipOffset,
    base.z + dir.z * tipOffset,
    1, 1, 1, 20, 14,
  ));
}

function buildPawn() {
  const main = [lathe([
    ...baseProfile(0.25),
    [0.147, 0.262], [0.122, 0.286], [0.102, 0.33], [0.092, 0.376],
    [0.091, 0.402], [0.103, 0.432], [0.129, 0.454], [0.16, 0.469],
    [0.184, 0.482], [0.191, 0.496], [0.181, 0.508], [0.15, 0.516],
    [0.118, 0.521],
  ])];
  addBaseBead(main, 0.25);
  main.push(torus(0.176, 0.013, 0, 0.49, 0));
  main.push(sphere(0.158, 0, 0.651, 0, 1, 1.07, 1));
  return [main];
}

function buildRook() {
  const main = [lathe([
    ...baseProfile(0.285),
    [0.172, 0.262], [0.145, 0.292], [0.12, 0.34], [0.106, 0.395],
    [0.107, 0.43], [0.12, 0.475], [0.145, 0.52], [0.176, 0.558],
    [0.207, 0.586], [0.232, 0.605], [0.247, 0.624], [0.248, 0.642],
    [0.234, 0.657], [0.222, 0.668],
    [0.222, 0.7], [0.225, 0.76], [0.231, 0.812], [0.238, 0.847],
    [0.241, 0.865], [0.233, 0.878], [0.213, 0.88], [0.195, 0.867],
    [0.187, 0.843], [0.183, 0.80], [0.16, 0.784], [0, 0.777],
  ])];
  addBaseBead(main, 0.285);
  main.push(torus(0.243, 0.016, 0, 0.64, 0));
  main.push(torus(0.214, 0.011, 0, 0.867, 0));

  // Eight rounded merlons with a slight taper make the castle crown read
  // clearly even in a matte, shadow-free render.
  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4;
    main.push(roundedBox(0.064, 0.126, 0.098, Math.cos(a) * 0.207, 0.919, Math.sin(a) * 0.207, {
      radius: 0.016, ry: -a, segments: 4,
    }));
  }
  return [main];
}

function buildBishop() {
  const main = [lathe([
    ...baseProfile(0.28),
    [0.17, 0.262], [0.132, 0.292], [0.104, 0.34], [0.09, 0.395],
    [0.088, 0.44], [0.098, 0.49], [0.123, 0.535], [0.156, 0.57],
    [0.19, 0.594], [0.213, 0.612], [0.222, 0.63], [0.211, 0.648],
    [0.176, 0.66], [0.137, 0.666], [0.118, 0.688], [0.134, 0.738],
    [0.168, 0.80], [0.198, 0.87], [0.214, 0.93], [0.216, 0.968],
    [0.205, 1.004], [0.178, 1.039], [0.138, 1.068], [0.096, 1.088],
    [0.064, 1.101], [0.047, 1.114], [0.046, 1.130], [0.052, 1.142],
  ])];
  addBaseBead(main, 0.28);
  main.push(torus(0.218, 0.015, 0, 0.638, 0));
  main.push(torus(0.137, 0.011, 0, 0.676, 0));
  main.push(torus(0.05, 0.011, 0, 1.126, 0));
  main.push(sphere(0.06, 0, 1.175, 0, 1, 1.05, 1));

  // The traditional diagonal mitre cut on both faces.
  const detail = [];
  for (const side of [-1, 1]) {
    detail.push(roundedBox(0.024, 0.155, 0.048, 0.015, 0.925, side * 0.202, {
      radius: 0.009, rz: -0.62, segments: 3,
    }));
  }
  return [main, detail];
}

function buildKnight() {
  const main = [lathe([
    ...baseProfile(0.285),
    [0.172, 0.262], [0.15, 0.286], [0.16, 0.304], [0.19, 0.318],
    [0.216, 0.332], [0.229, 0.348], [0.214, 0.36], [0.178, 0.366],
    [0.135, 0.37],
  ])];
  addBaseBead(main, 0.285);
  main.push(torus(0.223, 0.014, 0, 0.348, 0));

  // Sculpted horse head and arched neck in side profile. The silhouette is
  // centred on its bounds so the chest joins the turned base cleanly.
  const s = new THREE.Shape();
  s.moveTo(-0.205, 0.295);
  s.bezierCurveTo(-0.30, 0.39, -0.315, 0.55, -0.252, 0.69);
  s.bezierCurveTo(-0.22, 0.77, -0.168, 0.86, -0.105, 0.94);
  s.bezierCurveTo(-0.09, 0.94, -0.076, 0.962, -0.064, 0.98);
  s.bezierCurveTo(-0.056, 0.95, -0.04, 0.91, -0.015, 0.862);
  s.bezierCurveTo(0.0, 0.89, 0.026, 0.93, 0.048, 0.952);
  s.bezierCurveTo(0.06, 0.92, 0.068, 0.885, 0.088, 0.848);
  s.bezierCurveTo(0.13, 0.812, 0.198, 0.75, 0.278, 0.675);
  s.bezierCurveTo(0.348, 0.61, 0.43, 0.587, 0.475, 0.556);
  s.bezierCurveTo(0.522, 0.535, 0.532, 0.49, 0.508, 0.462);
  s.bezierCurveTo(0.486, 0.438, 0.448, 0.435, 0.412, 0.446);
  s.bezierCurveTo(0.372, 0.456, 0.342, 0.47, 0.314, 0.492);
  s.bezierCurveTo(0.288, 0.452, 0.255, 0.417, 0.236, 0.386);
  s.bezierCurveTo(0.21, 0.35, 0.2, 0.316, 0.224, 0.295);
  s.closePath();

  const depth = 0.25;
  const bevel = 0.034;
  const head = new THREE.ExtrudeGeometry(s, {
    depth,
    steps: 1,
    curveSegments: 18,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: 0.028,
    bevelSegments: 4,
  });
  head.computeBoundingBox();
  const hb = head.boundingBox;
  const cx = (hb.min.x + hb.max.x) / 2;
  const cy = (hb.min.y + hb.max.y) / 2;
  const cz = (hb.min.z + hb.max.z) / 2;
  const shiftX = -cx - 0.035;
  const shiftY = 0.66 - cy;
  head.translate(shiftX, shiftY, -cz);
  main.push(head);

  const detail = [];
  // Carved mane ridge running down the back of the neck. It is slightly
  // thicker than the head so it shows on both sides without any gloss.
  const m = new THREE.Shape();
  m.moveTo(-0.185, 0.36);
  m.bezierCurveTo(-0.265, 0.46, -0.272, 0.57, -0.225, 0.68);
  m.bezierCurveTo(-0.195, 0.765, -0.15, 0.84, -0.105, 0.90);
  m.bezierCurveTo(-0.125, 0.84, -0.155, 0.77, -0.18, 0.70);
  m.bezierCurveTo(-0.215, 0.60, -0.205, 0.49, -0.135, 0.39);
  m.closePath();
  const mane = new THREE.ExtrudeGeometry(m, {
    depth: 0.33,
    steps: 1,
    curveSegments: 14,
    bevelEnabled: true,
    bevelThickness: 0.022,
    bevelSize: 0.018,
    bevelSegments: 3,
  });
  mane.translate(shiftX, shiftY, -cz);
  detail.push(mane);

  // Eyes and nostrils are small inlaid details on both faces.
  const faceZ = depth / 2 + bevel;
  for (const side of [-1, 1]) {
    detail.push(smallSphere(0.026, 0.19 + shiftX, 0.76 + shiftY, side * (faceZ - 0.002), 1, 1, 0.65));
    detail.push(smallSphere(0.012, 0.456 + shiftX, 0.512 + shiftY, side * (faceZ - 0.004), 1, 1, 0.55));
    detail.push(roundedBox(0.085, 0.014, 0.028, 0.445 + shiftX, 0.46 + shiftY, side * (faceZ - 0.002), {
      radius: 0.007, rz: -0.24, segments: 2,
    }));
  }
  return [main, detail];
}

function buildQueen() {
  const main = [lathe([
    ...baseProfile(0.305),
    [0.18, 0.262], [0.145, 0.296], [0.114, 0.35], [0.098, 0.405],
    [0.092, 0.46], [0.095, 0.515], [0.108, 0.575], [0.134, 0.632],
    [0.166, 0.682], [0.2, 0.72], [0.228, 0.748], [0.246, 0.768],
    [0.25, 0.787], [0.235, 0.802], [0.198, 0.812], [0.15, 0.818],
    [0.132, 0.83], [0.13, 0.848], [0.16, 0.882], [0.2, 0.93],
    [0.24, 0.985], [0.275, 1.045], [0.3, 1.1], [0.311, 1.142],
    [0.302, 1.17], [0.278, 1.188], [0.25, 1.188], [0.218, 1.165],
    [0.19, 1.125], [0.168, 1.08], [0.145, 1.04], [0, 1.022],
  ])];
  addBaseBead(main, 0.305);
  main.push(torus(0.242, 0.016, 0, 0.791, 0));
  main.push(torus(0.133, 0.012, 0, 0.834, 0));
  main.push(torus(0.282, 0.014, 0, 1.174, 0));
  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4;
    main.push(sphere(0.038, Math.cos(a) * 0.238, 1.211, Math.sin(a) * 0.238, 1, 1, 1, 24, 16));
    addCoronetTip(main, a, 0.276, 1.178, 0.46, 0.033, 0.115, 0.025);
  }
  main.push(sphere(0.064, 0, 1.26, 0, 1, 1.06, 1));
  return [main];
}

function buildKing() {
  const main = [lathe([
    ...baseProfile(0.32),
    [0.19, 0.262], [0.15, 0.298], [0.118, 0.355], [0.102, 0.415],
    [0.096, 0.48], [0.1, 0.55], [0.112, 0.62], [0.132, 0.675],
    [0.168, 0.73], [0.205, 0.77], [0.235, 0.795], [0.255, 0.818],
    [0.25, 0.84], [0.225, 0.854], [0.19, 0.862], [0.142, 0.866],
    [0.132, 0.88], [0.138, 0.898], [0.17, 0.94], [0.208, 0.99],
    [0.248, 1.045], [0.283, 1.1], [0.305, 1.145], [0.31, 1.178],
    [0.298, 1.204], [0.27, 1.218], [0.24, 1.214], [0.21, 1.19],
    [0.187, 1.152], [0.168, 1.11], [0.143, 1.068], [0, 1.043],
  ])];
  addBaseBead(main, 0.32);
  main.push(torus(0.25, 0.017, 0, 0.831, 0));
  main.push(torus(0.25, 0.013, 0, 0.886, 0));
  main.push(torus(0.286, 0.015, 0, 1.19, 0));
  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4;
    main.push(sphere(0.031, Math.cos(a) * 0.244, 1.235, Math.sin(a) * 0.244, 1, 1, 1, 24, 16));
  }
  main.push(sphere(0.06, 0, 1.278, 0, 1, 1.04, 1));
  // Rounded cross with small finials at the three exposed ends.
  main.push(roundedBox(0.086, 0.265, 0.08, 0, 1.455, 0, { radius: 0.022, segments: 4 }));
  main.push(roundedBox(0.21, 0.086, 0.08, 0, 1.472, 0, { radius: 0.022, segments: 4 }));
  main.push(smallSphere(0.017, 0, 1.596, 0));
  main.push(smallSphere(0.017, -0.112, 1.472, 0));
  main.push(smallSphere(0.017, 0.112, 1.472, 0));
  return [main];
}

const BUILDERS = {
  p: buildPawn,
  r: buildRook,
  n: buildKnight,
  b: buildBishop,
  q: buildQueen,
  k: buildKing,
};

const geometryCache = new Map();

function prepareForMerge(geometry) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  g.clearGroups();
  return g;
}

function getGeometry(type) {
  if (geometryCache.has(type)) return geometryCache.get(type);
  const [mainParts, detailParts = []] = BUILDERS[type]();
  const main = mergeGeometries(mainParts.map(prepareForMerge), false);
  const detail = detailParts.length ? mergeGeometries(detailParts.map(prepareForMerge), false) : null;
  const entry = { main, detail };
  geometryCache.set(type, entry);
  return entry;
}

export function createPieceFactory(materials) {
  return {
    build(color, type) {
      const { main, detail } = getGeometry(type);
      const group = new THREE.Group();
      group.userData.isPiece = true;
      group.userData.color = color;
      group.userData.type = type;

      const mainMesh = new THREE.Mesh(main, color === 'w' ? materials.light : materials.dark);
      group.add(mainMesh);

      if (detail) {
        const detailMesh = new THREE.Mesh(detail, color === 'w' ? materials.lightDetail : materials.darkDetail);
        group.add(detailMesh);
      }
      // Show the horse's profile from both player views, facing left from the
      // white side just like a traditional Staunton set.
      if (type === 'n') group.rotation.y = Math.PI;
      return group;
    },
  };
}
