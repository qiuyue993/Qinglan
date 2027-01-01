import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { createPieceFactory, PIECE_HEIGHTS } from './pieces.js';

export const BOARD_Y = 0.07;
export const FILES = 'abcdefgh';

const DRAG_LIFT = 0.5;
const TILE_SIZE = 0.962;
const CAMERA_PRESETS = {
  w: {
    position: new THREE.Vector3(0, 11.4, 11.6),
    target: new THREE.Vector3(0, 0.08, 0.36),
  },
  b: {
    position: new THREE.Vector3(0, 11.4, -11.6),
    target: new THREE.Vector3(0, 0.08, -0.36),
  },
};

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const lerp = (a, b, t) => a + (b - a) * t;

const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
const easeOutBack = (t) => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};

export function squareToWorld(square) {
  const file = square.charCodeAt(0) - 97;
  const rank = parseInt(square[1], 10) - 1;
  return { x: file - 3.5, z: 3.5 - rank };
}

function worldToSquare(x, z) {
  const file = Math.floor(x + 4);
  const rankIndex = Math.floor(4 - z);
  if (file < 0 || file > 7 || rankIndex < 0 || rankIndex > 7) return null;
  return FILES[file] + (rankIndex + 1);
}

// ---------------------------------------------------------------------------
// Procedural wood and marker textures (no external image files)
// ---------------------------------------------------------------------------

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2(ix, iy, seed) {
  let h = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263) ^ Math.imul(seed, 144665);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}

function smoothNoise(x, y, seed) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy, seed);
  const b = hash2(ix + 1, iy, seed);
  const c = hash2(ix, iy + 1, seed);
  const d = hash2(ix + 1, iy + 1, seed);
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uy);
}

function fbm(x, y, seed, octaves = 3) {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    sum += smoothNoise(x * freq, y * freq, seed + i * 19) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return sum / norm;
}

function mixRgb(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function makeWoodTexture({ palette, seed = 1, grain = 5.5, contrast = 1, size = 512, repeat = [1, 1], anisotropy = 1 }) {
  const mapCanvas = document.createElement('canvas');
  const bumpCanvas = document.createElement('canvas');
  mapCanvas.width = mapCanvas.height = size;
  bumpCanvas.width = bumpCanvas.height = size;
  const mapCtx = mapCanvas.getContext('2d');
  const bumpCtx = bumpCanvas.getContext('2d');
  const mapData = mapCtx.createImageData(size, size);
  const bumpData = bumpCtx.createImageData(size, size);
  const { base, light, dark } = palette;

  for (let py = 0; py < size; py++) {
    const ny = py / size;
    for (let px = 0; px < size; px++) {
      const nx = px / size;
      const warp = fbm(nx * 1.8 + seed * 0.13, ny * 0.68 + seed * 0.07, seed, 3) - 0.5;
      const broad = fbm(nx * 2.35 + seed * 0.19, ny * 0.27, seed + 3, 2) - 0.5;
      const fibers = fbm(nx * 46 + seed * 0.31, ny * 3.1, seed + 17, 2) - 0.5;
      const rings = Math.sin((nx * grain + warp * 2.45 + broad * 0.72 + seed * 0.037) * Math.PI * 2);
      // A slightly wave-shaped growth band plus very fine fibres running
      // along the board. The broad term gives each tile its own tone.
      let t = 0.5 + rings * 0.042 + broad * 0.34 + fibers * 0.16 + warp * 0.2;
      t = clamp(0.5 + (t - 0.5) * contrast, 0, 1);
      const c1 = t < 0.5 ? mixRgb(dark, base, t * 2) : mixRgb(base, light, (t - 0.5) * 2);
      const i = (py * size + px) * 4;
      mapData.data[i] = c1[0];
      mapData.data[i + 1] = c1[1];
      mapData.data[i + 2] = c1[2];
      mapData.data[i + 3] = 255;
      const b = clamp(128 + fibers * 155 + rings * 32 + broad * 55, 0, 255);
      bumpData.data[i] = b;
      bumpData.data[i + 1] = b;
      bumpData.data[i + 2] = b;
      bumpData.data[i + 3] = 255;
    }
  }
  mapCtx.putImageData(mapData, 0, 0);
  bumpCtx.putImageData(bumpData, 0, 0);

  const map = new THREE.CanvasTexture(mapCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(repeat[0], repeat[1]);
  map.anisotropy = anisotropy;
  const bump = new THREE.CanvasTexture(bumpCanvas);
  bump.wrapS = bump.wrapT = THREE.RepeatWrapping;
  bump.repeat.set(repeat[0], repeat[1]);
  bump.anisotropy = anisotropy;
  return { map, bump };
}

function roundedRectPath(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function makeMarkerTexture(kind, anisotropy = 1) {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  if (kind === 'selected') {
    ctx.fillStyle = 'rgba(47, 154, 122, 0.20)';
    roundedRectPath(ctx, 8, 8, 240, 240, 18);
    ctx.fill();
    // Crisp double border instead of a blurred drop shadow.
    ctx.strokeStyle = 'rgba(14, 48, 36, 0.55)';
    ctx.lineWidth = 16;
    roundedRectPath(ctx, 14, 14, 228, 228, 15);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(239, 247, 242, 0.98)';
    ctx.lineWidth = 8;
    roundedRectPath(ctx, 14, 14, 228, 228, 15);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(18, 74, 56, 0.5)';
    ctx.lineWidth = 2.5;
    roundedRectPath(ctx, 25, 25, 206, 206, 10);
    ctx.stroke();
  } else if (kind === 'last') {
    ctx.fillStyle = 'rgba(47, 154, 122, 0.10)';
    roundedRectPath(ctx, 10, 10, 236, 236, 16);
    ctx.fill();
    const a = 22;
    const b = 68;
    const m = 238;
    for (const pass of ['under', 'over']) {
      ctx.strokeStyle = pass === 'under' ? 'rgba(14, 48, 36, 0.42)' : 'rgba(239, 247, 242, 0.68)';
      ctx.lineWidth = pass === 'under' ? 14 : 7.5;
      for (const [sx, sy] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
        const x0 = sx > 0 ? a : m - a;
        const y0 = sy > 0 ? a : m - a;
        ctx.beginPath();
        ctx.moveTo(x0 + sx * b, y0);
        ctx.lineTo(x0, y0);
        ctx.lineTo(x0, y0 + sy * b);
        ctx.stroke();
      }
    }
  } else if (kind === 'dot') {
    ctx.fillStyle = 'rgba(16, 52, 39, 0.40)';
    ctx.beginPath();
    ctx.arc(128, 128, 40, 0, Math.PI * 2);
    ctx.fill();
    const grad = ctx.createRadialGradient(118, 114, 4, 128, 128, 31);
    grad.addColorStop(0, '#fffdf8');
    grad.addColorStop(0.55, '#d9efe5');
    grad.addColorStop(1, '#2f9274');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(128, 128, 27, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(20, 62, 47, 0.55)';
    ctx.lineWidth = 2.5;
    ctx.stroke();
  } else if (kind === 'capture') {
    ctx.strokeStyle = 'rgba(14, 48, 36, 0.46)';
    ctx.lineWidth = 28;
    ctx.beginPath();
    ctx.arc(128, 128, 82, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = '#eaf4ee';
    ctx.lineWidth = 11;
    ctx.beginPath();
    ctx.arc(128, 128, 82, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(47, 154, 122, 0.85)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(128, 128, 87, 0, Math.PI * 2);
    ctx.stroke();
  } else if (kind === 'check') {
    const grad = ctx.createRadialGradient(128, 128, 18, 128, 128, 126);
    grad.addColorStop(0, 'rgba(255, 105, 73, 0.7)');
    grad.addColorStop(0.55, 'rgba(230, 72, 55, 0.33)');
    grad.addColorStop(1, 'rgba(220, 52, 40, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = 'rgba(74, 22, 14, 0.42)';
    ctx.lineWidth = 15;
    roundedRectPath(ctx, 14, 14, 228, 228, 16);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255, 138, 104, 0.98)';
    ctx.lineWidth = 7.5;
    roundedRectPath(ctx, 14, 14, 228, 228, 16);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255, 210, 185, 0.55)';
    ctx.lineWidth = 2.5;
    roundedRectPath(ctx, 27, 27, 202, 202, 10);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = anisotropy;
  return tex;
}

function makeLabelTexture(text, anisotropy = 1) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 96;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, 96, 96);
  ctx.font = '600 56px Georgia, "Times New Roman", serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(244, 236, 222, 0.88)';
  ctx.fillText(text, 48, 52);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = anisotropy;
  return tex;
}

// ---------------------------------------------------------------------------

export class BoardView {
  constructor(canvas) {
    this.canvas = canvas;
    this.handlers = {};
    this.pieces = new Map();
    this._tweens = [];
    this._snapPromises = new Map();
    this._session = null;
    this._dragging = false;
    this._cameraTweenActive = false;
    this._cameraTweenPromise = null;
    this._needsRender = true;
    this._reportedSide = null;
    this._hoverPoint = null;
    this._hoverRaf = 0;
    this._raycaster = new THREE.Raycaster();
    this._ndc = new THREE.Vector2();
    this._boardPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -BOARD_Y);
    this._markerMaterials = [];

    this._initRenderer();
    this._initScene();
    this._initTextures();
    this._initBoard();
    this._initPieces();
    this._initControls();
    this._initEvents();

    this.setViewImmediate('w');
    this.resize();
    this._lastFrameTime = performance.now();
    this._frame = this._frame.bind(this);
    this._raf = requestAnimationFrame(this._frame);
  }

  setHandlers(handlers) {
    this.handlers = { ...this.handlers, ...handlers };
  }

  // -------------------------------------------------------------------------
  // Scene setup
  // -------------------------------------------------------------------------

  _initRenderer() {
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      alpha: false,
      stencil: false,
      powerPreference: 'high-performance',
    });
    this.gl = this.renderer.getContext();
    this.isWebGL2 = Boolean(this.gl && typeof WebGL2RenderingContext !== 'undefined' && this.gl instanceof WebGL2RenderingContext);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.04;
    // The matte look requested for this build has no cast shadows, no
    // specular highlights and no environment reflections.
    this.renderer.shadowMap.enabled = false;
    this.maxAnisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
  }

  _initScene() {
    this.scene = new THREE.Scene();
    // Bright porcelain studio: the board and pieces stay warm, while the
    // surrounding stage reads clean and contemporary.
    this.scene.background = new THREE.Color(0xe9e5dd);

    this.camera = new THREE.PerspectiveCamera(34, 1, 0.1, 80);

    // Pure diffuse lighting only: no environment map, no specular lobes and
    // no shadow maps. Soft neutral daylight from above, a cool fill and a
    // gentle back light keep the matte forms readable from both sides.
    const hemi = new THREE.HemisphereLight(0xfffdf9, 0xb6b0a4, 1.05);
    this.scene.add(hemi);

    const key = new THREE.DirectionalLight(0xfff7ec, 2.0);
    key.position.set(-5.8, 10.5, 7.0);
    this.scene.add(key);

    const fill = new THREE.DirectionalLight(0xdde8fa, 0.58);
    fill.position.set(6.5, 7.0, 4.5);
    this.scene.add(fill);

    const back = new THREE.DirectionalLight(0xfff8ee, 0.82);
    back.position.set(-4.6, 7.6, -8.4);
    this.scene.add(back);

    const front = new THREE.DirectionalLight(0xfff4e6, 0.34);
    front.position.set(2.0, 5.0, 10.0);
    this.scene.add(front);
  }

  _initTextures() {
    const aniso = this.maxAnisotropy;
    const lightPalette = { base: [199, 161, 117], light: [220, 186, 146], dark: [172, 134, 94] };
    const darkPalette = { base: [94, 68, 48], light: [115, 85, 61], dark: [74, 52, 36] };
    const framePalette = { base: [55, 34, 22], light: [84, 52, 32], dark: [37, 22, 14] };
    const deskPalette = { base: [228, 224, 215], light: [238, 235, 228], dark: [214, 210, 200] };

    this.textures = {
      tilesLight: [0, 1, 2].map((i) => makeWoodTexture({
        palette: lightPalette, seed: 101 + i * 17, grain: 5.2, contrast: 0.9, repeat: [1.05, 1.05], anisotropy: aniso,
      })),
      tilesDark: [0, 1, 2].map((i) => makeWoodTexture({
        palette: darkPalette, seed: 307 + i * 13, grain: 5.6, contrast: 0.9, repeat: [1.05, 1.05], anisotropy: aniso,
      })),
      frame: makeWoodTexture({
        palette: framePalette, seed: 53, grain: 6.6, contrast: 0.9, repeat: [1.9, 1.9], anisotropy: aniso,
      }),
      desk: makeWoodTexture({
        palette: deskPalette, seed: 907, grain: 7.2, contrast: 0.95, repeat: [5.2, 3.8], anisotropy: aniso,
      }),
    };

    const markerKinds = ['selected', 'last', 'dot', 'capture', 'check'];
    this.markerTextures = {};
    for (const kind of markerKinds) this.markerTextures[kind] = makeMarkerTexture(kind, aniso);
  }

  _tileMaterial(tex) {
    return new THREE.MeshLambertMaterial({
      map: tex.map,
      bumpMap: tex.bump,
      bumpScale: 0.012,
    });
  }

  _initBoard() {
    const { frame, desk } = this.textures;

    // A quiet matte porcelain surface instead of the old dark table. The
    // texture is kept in the asset set for optional use, but the stage reads
    // cleaner with a flat warm stone tone.
    const deskMat = new THREE.MeshLambertMaterial({ color: 0xe4dfd6 });
    const deskMesh = new THREE.Mesh(new RoundedBoxGeometry(44, 0.5, 32, 5, 0.12), deskMat);
    deskMesh.position.set(0, -0.71, 0.5);
    this.scene.add(deskMesh);

    // Walnut board frame with a wider stepped foot underneath. The top of
    // the upper frame is at y=0.02, just under the tiles.
    const frameMat = new THREE.MeshLambertMaterial({
      map: frame.map,
      bumpMap: frame.bump,
      bumpScale: 0.02,
    });
    const frameMesh = new THREE.Mesh(new RoundedBoxGeometry(9.36, 0.38, 9.36, 6, 0.13), frameMat);
    frameMesh.position.set(0, -0.17, 0);
    this.scene.add(frameMesh);
    const footMesh = new THREE.Mesh(new RoundedBoxGeometry(9.64, 0.12, 9.64, 6, 0.045), frameMat);
    footMesh.position.set(0, -0.4, 0);
    this.scene.add(footMesh);

    // Two matte brass pinstripes: one around the playing field and a finer
    // one near the outer edge of the frame.
    const brass = new THREE.MeshLambertMaterial({ color: 0xb49a6f });
    const addInlayRing = (outerHalf, innerHalf, depth) => {
      const outer = new THREE.Shape();
      outer.moveTo(-outerHalf, -outerHalf);
      outer.lineTo(outerHalf, -outerHalf);
      outer.lineTo(outerHalf, outerHalf);
      outer.lineTo(-outerHalf, outerHalf);
      outer.closePath();
      const hole = new THREE.Path();
      hole.moveTo(-innerHalf, -innerHalf);
      hole.lineTo(-innerHalf, innerHalf);
      hole.lineTo(innerHalf, innerHalf);
      hole.lineTo(innerHalf, -innerHalf);
      hole.closePath();
      outer.holes.push(hole);
      const ringGeo = new THREE.ExtrudeGeometry(outer, { depth, bevelEnabled: false, curveSegments: 1 });
      ringGeo.rotateX(-Math.PI / 2);
      ringGeo.translate(0, 0.022, 0);
      this.scene.add(new THREE.Mesh(ringGeo, brass));
    };
    addInlayRing(4.145, 4.078, 0.014);
    addInlayRing(4.512, 4.48, 0.01);

    // 64 bevelled wooden tiles.
    this.boardGroup = new THREE.Group();
    this.scene.add(this.boardGroup);
    this.squareMeshes = [];
    this._lightTileMats = this.textures.tilesLight.map((t) => this._tileMaterial(t));
    this._darkTileMats = this.textures.tilesDark.map((t) => this._tileMaterial(t));
    const tileGeo = new RoundedBoxGeometry(TILE_SIZE, 0.1, TILE_SIZE, 3, 0.017);
    for (let rankIndex = 0; rankIndex < 8; rankIndex++) {
      for (let file = 0; file < 8; file++) {
        const square = FILES[file] + (rankIndex + 1);
        const isLight = (file + rankIndex) % 2 === 1;
        const variant = (file * 5 + rankIndex * 7 + ((file * rankIndex) % 3)) % 3;
        const mesh = new THREE.Mesh(tileGeo, isLight ? this._lightTileMats[variant] : this._darkTileMats[variant]);
        mesh.position.set(file - 3.5, BOARD_Y - 0.05, 3.5 - rankIndex);
        mesh.userData.square = square;
        this.boardGroup.add(mesh);
        this.squareMeshes.push(mesh);
      }
    }

    // Coordinate labels on both near edges, so they stay readable after a flip.
    const labelGeo = new THREE.PlaneGeometry(0.24, 0.24);
    labelGeo.rotateX(-Math.PI / 2);
    const addLabel = (text, x, z, flipped) => {
      const mat = new THREE.MeshBasicMaterial({
        map: makeLabelTexture(text, this.maxAnisotropy),
        transparent: true,
        opacity: 0.82,
        depthWrite: false,
        toneMapped: false,
      });
      const mesh = new THREE.Mesh(labelGeo, mat);
      mesh.position.set(x, 0.0215, z);
      if (flipped) mesh.rotation.y = Math.PI;
      mesh.renderOrder = 3;
      this.scene.add(mesh);
    };
    for (let file = 0; file < 8; file++) {
      addLabel(FILES[file], file - 3.5, 4.37, false);
      addLabel(FILES[file], file - 3.5, -4.37, true);
    }
    for (let rank = 1; rank <= 8; rank++) {
      addLabel(String(rank), -4.37, 3.5 - (rank - 1), false);
      addLabel(String(rank), 4.37, 3.5 - (rank - 1), true);
    }

    this.markersGroup = new THREE.Group();
    this.scene.add(this.markersGroup);
    this.hintGroup = new THREE.Group();
    this.scene.add(this.hintGroup);
    this._markerGeo = new THREE.PlaneGeometry(0.98, 0.98);
    this._markerGeo.rotateX(-Math.PI / 2);
  }

  _initPieces() {
    this.pieceMaterials = {
      light: new THREE.MeshLambertMaterial({
        color: 0xf1ebdd,
        side: THREE.DoubleSide,
      }),
      dark: new THREE.MeshLambertMaterial({
        color: 0x2c3a33,
        side: THREE.DoubleSide,
      }),
      lightDetail: new THREE.MeshLambertMaterial({
        color: 0x5f4d3c,
        side: THREE.DoubleSide,
      }),
      darkDetail: new THREE.MeshLambertMaterial({
        color: 0x789083,
        side: THREE.DoubleSide,
      }),
    };
    this.pieceFactory = createPieceFactory(this.pieceMaterials);
    this.piecesGroup = new THREE.Group();
    this.scene.add(this.piecesGroup);
  }

  _initControls() {
    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.085;
    this.controls.enablePan = false;
    this.controls.rotateSpeed = 0.55;
    this.controls.zoomSpeed = 0.72;
    this.controls.minDistance = 9.2;
    this.controls.maxDistance = 24;
    this.controls.minPolarAngle = 0.28;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.075;
    this.controls.mouseButtons = {
      LEFT: THREE.MOUSE.ROTATE,
      MIDDLE: THREE.MOUSE.DOLLY,
      RIGHT: THREE.MOUSE.ROTATE,
    };
    this.controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_ROTATE };
    this.controls.addEventListener('change', () => {
      this.invalidate();
      this._emitCameraSide();
    });
    this.controls.addEventListener('start', () => {
      if (!this._session) this.canvas.style.cursor = 'grabbing';
    });
    this.controls.addEventListener('end', () => {
      if (!this._session) this.canvas.style.cursor = 'default';
    });
  }

  _initEvents() {
    this._onPointerDown = this._onPointerDown.bind(this);
    this._onPointerMove = this._onPointerMove.bind(this);
    this._onPointerUp = this._onPointerUp.bind(this);
    this._onPointerCancel = this._onPointerCancel.bind(this);
    this._onPointerLeave = this._onPointerLeave.bind(this);
    this._onBlur = this._onBlur.bind(this);

    // Capture phase: take ownership before OrbitControls sees a press on a
    // movable human piece; otherwise OrbitControls handles left/right orbit.
    this.canvas.addEventListener('pointerdown', this._onPointerDown, { capture: true });
    window.addEventListener('pointermove', this._onPointerMove, { capture: true, passive: true });
    window.addEventListener('pointerup', this._onPointerUp, { capture: true });
    window.addEventListener('pointercancel', this._onPointerCancel, { capture: true });
    this.canvas.addEventListener('pointerleave', this._onPointerLeave);
    window.addEventListener('blur', this._onBlur);

    this._resizeObserver = new ResizeObserver(() => this.resize());
    this._resizeObserver.observe(this.canvas.parentElement);
  }

  // -------------------------------------------------------------------------
  // Rendering and camera
  // -------------------------------------------------------------------------

  invalidate() {
    this._needsRender = true;
  }

  _frame() {
    this._raf = requestAnimationFrame(this._frame);
    const now = performance.now();
    const dt = Math.min((now - this._lastFrameTime) / 1000, 0.05);
    this._lastFrameTime = now;
    if (!this._cameraTweenActive && this.controls.enabled) this.controls.update();

    if (this._tweens.length) {
      for (let i = this._tweens.length - 1; i >= 0; i--) {
        const tw = this._tweens[i];
        tw.elapsed += dt * 1000;
        const t = clamp(tw.elapsed / tw.duration, 0, 1);
        try {
          tw.onUpdate(t);
        } catch (err) {
          console.error('[qinglan-3d] animation failed', err);
        }
        this._needsRender = true;
        if (t >= 1) {
          this._tweens.splice(i, 1);
          tw.resolve();
        }
      }
    }

    if (this._needsRender) {
      this.renderer.render(this.scene, this.camera);
      this._needsRender = false;
    }
  }

  tween(duration, onUpdate) {
    return new Promise((resolve) => {
      this._tweens.push({ duration: Math.max(1, duration), elapsed: 0, onUpdate, resolve });
      this._needsRender = true;
    });
  }

  resize() {
    const parent = this.canvas.parentElement;
    const width = parent ? parent.clientWidth : window.innerWidth;
    const height = parent ? parent.clientHeight : window.innerHeight;
    if (!width || !height) return;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / Math.max(1, height);
    // Fit the full board on somewhat narrower desktop windows too.
    this.camera.fov = this.camera.aspect < 1.32
      ? Math.min(44, 34 * (1.32 / this.camera.aspect))
      : 34;
    this.camera.updateProjectionMatrix();
    this.invalidate();
  }

  setViewImmediate(side) {
    const preset = CAMERA_PRESETS[side] || CAMERA_PRESETS.w;
    this.camera.position.copy(preset.position);
    this.controls.target.copy(preset.target);
    this.camera.lookAt(this.controls.target);
    this.controls.update();
    this._emitCameraSide(true);
    this.invalidate();
  }

  getCameraSide() {
    return this.camera.position.z >= this.controls.target.z ? 'w' : 'b';
  }

  _emitCameraSide(force = false) {
    const side = this.getCameraSide();
    if (force || side !== this._reportedSide) {
      this._reportedSide = side;
      this.handlers.onCameraSideChange?.(side);
    }
  }

  flipTo(side, duration = 900) {
    if (this._cameraTweenActive) return this._cameraTweenPromise;
    const preset = CAMERA_PRESETS[side] || CAMERA_PRESETS.w;
    const startTarget = this.controls.target.clone();
    const startOffset = this.camera.position.clone().sub(startTarget);
    const endOffset = preset.position.clone().sub(preset.target);
    const startSph = new THREE.Spherical().setFromVector3(startOffset);
    const endSph = new THREE.Spherical().setFromVector3(endOffset);
    let dTheta = endSph.theta - startSph.theta;
    while (dTheta > Math.PI) dTheta -= Math.PI * 2;
    while (dTheta < -Math.PI) dTheta += Math.PI * 2;
    if (Math.abs(Math.abs(dTheta) - Math.PI) < 0.001) dTheta = Math.PI;

    this._cameraTweenActive = true;
    this.controls.enabled = false;
    this.canvas.style.cursor = 'grabbing';
    const sph = new THREE.Spherical();
    this._cameraTweenPromise = this.tween(duration, (t) => {
      const e = easeInOutCubic(t);
      sph.radius = lerp(startSph.radius, endSph.radius, e);
      sph.phi = lerp(startSph.phi, endSph.phi, e);
      sph.theta = startSph.theta + dTheta * e;
      this.camera.position.setFromSpherical(sph).add(startTarget.clone().lerp(preset.target, e));
      this.controls.target.copy(startTarget).lerp(preset.target, e);
      this.camera.lookAt(this.controls.target);
    }).then(() => {
      this.camera.position.copy(preset.position);
      this.controls.target.copy(preset.target);
      this.camera.lookAt(this.controls.target);
      this._cameraTweenActive = false;
      this.controls.enabled = true;
      this.canvas.style.cursor = 'default';
      this.controls.update();
      this._emitCameraSide(true);
      this._cameraTweenPromise = null;
      this.invalidate();
    });
    return this._cameraTweenPromise;
  }

  // -------------------------------------------------------------------------
  // Pieces and markers
  // -------------------------------------------------------------------------

  setPosition(matrix) {
    while (this.piecesGroup.children.length) this.piecesGroup.remove(this.piecesGroup.children[0]);
    this.pieces.clear();
    this._snapPromises.clear();
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        const p = matrix[row]?.[col];
        if (!p) continue;
        const square = FILES[col] + (8 - row);
        const group = this.pieceFactory.build(p.color, p.type);
        const { x, z } = squareToWorld(square);
        group.position.set(x, BOARD_Y, z);
        group.userData.square = square;
        this.piecesGroup.add(group);
        this.pieces.set(square, { group, color: p.color, type: p.type, square });
      }
    }
    this.clearHint();
    this.clearMarkers();
    this.invalidate({ shadows: true });
  }

  _addMarker(kind, square, y, opacity = 1) {
    const { x, z } = squareToWorld(square);
    const mat = new THREE.MeshBasicMaterial({
      map: this.markerTextures[kind],
      transparent: true,
      opacity,
      depthWrite: false,
      toneMapped: false,
    });
    const mesh = new THREE.Mesh(this._markerGeo, mat);
    mesh.position.set(x, y, z);
    mesh.renderOrder = 4;
    this.markersGroup.add(mesh);
    this._markerMaterials.push(mat);
  }

  clearMarkers() {
    while (this.markersGroup.children.length) this.markersGroup.remove(this.markersGroup.children[0]);
    for (const mat of this._markerMaterials) mat.dispose();
    this._markerMaterials = [];
    this.invalidate();
  }

  setMarkers({ selected = null, lastMove = null, legal = [], check = null } = {}) {
    this.clearMarkers();
    if (lastMove?.from) this._addMarker('last', lastMove.from, BOARD_Y + 0.0022, 0.92);
    if (lastMove?.to) this._addMarker('last', lastMove.to, BOARD_Y + 0.0022, 0.92);
    if (selected) this._addMarker('selected', selected, BOARD_Y + 0.0044, 1);
    const seen = new Set();
    for (const target of legal || []) {
      const sq = typeof target === 'string' ? target : target.to;
      if (!sq || seen.has(sq)) continue;
      seen.add(sq);
      const isCapture = typeof target === 'object' && Boolean(target.capture);
      this._addMarker(isCapture ? 'capture' : 'dot', sq, BOARD_Y + 0.0066, 1);
    }
    if (check) this._addMarker('check', check, BOARD_Y + 0.0088, 1);
    this.invalidate();
  }

  clearHint() {
    if (!this.hintGroup) return;
    while (this.hintGroup.children.length) {
      const child = this.hintGroup.children[0];
      this.hintGroup.remove(child);
      if (child.isMesh) {
        child.geometry?.dispose();
        if (Array.isArray(child.material)) child.material.forEach((m) => m.dispose());
        else child.material?.dispose();
      }
    }
    this.invalidate();
  }

  showHint(from, to) {
    this.clearHint();
    const a = squareToWorld(from);
    const b = squareToWorld(to);
    const startRec = this.pieces.get(from);
    const endRec = this.pieces.get(to);
    const startH = startRec ? PIECE_HEIGHTS[startRec.type] || 1 : 1;
    const endH = endRec ? PIECE_HEIGHTS[endRec.type] || 1 : 1;
    const start = new THREE.Vector3(a.x, BOARD_Y + Math.min(1.05, Math.max(0.7, startH * 0.72)), a.z);
    const end = new THREE.Vector3(b.x, BOARD_Y + Math.min(1.0, Math.max(0.78, endH * 0.72)) + 0.12, b.z);
    const mid = start.clone().lerp(end, 0.5);
    mid.y = Math.max(start.y, end.y) + 0.58;
    const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
    const mat = new THREE.MeshBasicMaterial({
      color: 0x2f9a7a,
      transparent: true,
      opacity: 0.9,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 40, 0.052, 8, false), mat);
    tube.renderOrder = 30;
    this.hintGroup.add(tube);

    const headGeo = new THREE.ConeGeometry(0.17, 0.38, 18);
    headGeo.rotateX(Math.PI / 2); // cone tip points along +Z, then align to tangent
    // Point the head along the board rather than straight down toward the
    // target, otherwise the steep fall makes the cone look like a round dot
    // from the elevated camera.
    const tangent = new THREE.Vector3(end.x - mid.x, 0, end.z - mid.z);
    if (tangent.lengthSq() < 1e-5) tangent.set(0, 0, -1);
    tangent.normalize();
    const head = new THREE.Mesh(headGeo, mat);
    head.position.copy(end).addScaledVector(tangent, 0.04);
    head.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), tangent);
    head.renderOrder = 31;
    this.hintGroup.add(head);

    const startDot = new THREE.Mesh(new THREE.SphereGeometry(0.095, 16, 10), mat);
    startDot.position.copy(start);
    startDot.renderOrder = 31;
    this.hintGroup.add(startDot);
    this.invalidate();
  }

  // -------------------------------------------------------------------------
  // Move animation
  // -------------------------------------------------------------------------

  _squareVec(square, y = BOARD_Y) {
    const { x, z } = squareToWorld(square);
    return new THREE.Vector3(x, y, z);
  }

  async _animateCaptured(rec, delay = 110) {
    if (!rec) return;
    const group = rec.group;
    const start = group.position.clone();
    const startScale = group.scale.x;
    await this.tween(430, (t) => {
      const e = clamp((t * 430 - delay) / 320, 0, 1);
      const ee = easeOutCubic(e);
      group.position.set(
        start.x + Math.sin(ee * Math.PI) * 0.08,
        start.y + Math.sin(ee * Math.PI * 0.5) * 0.16,
        start.z + 0.12 * ee,
      );
      group.scale.setScalar(lerp(startScale, 0.03, ee));
      group.rotation.z = -0.48 * ee;
    }, { shadows: true });
    this.piecesGroup.remove(group);
  }

  async _animateRook(rookRec, from, to, duration = 450) {
    const group = rookRec.group;
    const start = group.position.clone();
    const target = this._squareVec(to);
    const arc = 0.3;
    await this.tween(duration, (t) => {
      const e = easeInOutCubic(clamp((t - 0.04) / 0.96, 0, 1));
      group.position.set(
        lerp(start.x, target.x, e),
        lerp(start.y, target.y, e) + Math.sin(Math.PI * e) * arc,
        lerp(start.z, target.z, e),
      );
    }, { shadows: true });
    group.position.copy(target);
    group.scale.setScalar(1);
    group.userData.square = to;
    this.pieces.set(to, { group, color: rookRec.color, type: rookRec.type, square: to });
  }

  async animateMove(move, _opts = {}) {
    const pendingSnap = this._snapPromises.get(move.from);
    if (pendingSnap) await pendingSnap;

    const rec = this.pieces.get(move.from);
    if (!rec) throw new Error(`no piece on ${move.from}`);
    const group = rec.group;
    const from = move.from;
    const to = move.to;
    const color = move.color;
    const flags = move.flags || '';
    const target = this._squareVec(to);
    const start = group.position.clone();
    const startScale = group.scale.x;
    const distance = Math.hypot(target.x - start.x, target.z - start.z);
    const duration = Math.round(clamp(430 + distance * 26, 450, 610));
    const arc = distance < 0.15 ? 0.3 : 0.42;

    this.pieces.delete(from);
    const jobs = [];

    if (move.captured) {
      let capSq = to;
      if (flags.includes('e')) capSq = to[0] + from[1];
      const capRec = this.pieces.get(capSq);
      if (capRec) {
        this.pieces.delete(capSq);
        jobs.push(this._animateCaptured(capRec));
      }
    }

    if (flags.includes('k') || flags.includes('q')) {
      const rank = from[1];
      const kingSide = flags.includes('k');
      const rookFrom = (kingSide ? 'h' : 'a') + rank;
      const rookTo = (kingSide ? 'f' : 'd') + rank;
      const rookRec = this.pieces.get(rookFrom);
      if (rookRec) {
        this.pieces.delete(rookFrom);
        jobs.push(this._animateRook(rookRec, rookFrom, rookTo, duration));
      }
    }

    jobs.push(this.tween(duration, (t) => {
      const e = easeInOutCubic(t);
      group.position.set(
        lerp(start.x, target.x, e),
        lerp(start.y, target.y, e) + Math.sin(Math.PI * e) * arc,
        lerp(start.z, target.z, e),
      );
      group.scale.setScalar(lerp(startScale, 1, e));
    }, { shadows: true }).then(() => {
      group.position.copy(target);
      group.scale.setScalar(1);
      group.rotation.z = 0;
      group.userData.square = to;
      this.pieces.set(to, { group, color, type: move.piece, square: to });
    }));

    await Promise.all(jobs);

    // Promotion: once the pawn has landed, swap it for the chosen piece with
    // a small settled "pop".
    if (move.promotion) {
      const pawnRec = this.pieces.get(to);
      if (pawnRec) this.pieces.delete(to);
      if (pawnRec) this.piecesGroup.remove(pawnRec.group);
      const promoted = this.pieceFactory.build(color, move.promotion);
      promoted.position.copy(target);
      promoted.userData.square = to;
      promoted.scale.setScalar(0.3);
      this.piecesGroup.add(promoted);
      this.pieces.set(to, { group: promoted, color, type: move.promotion, square: to });
      await this.tween(330, (t) => {
        const e = clamp(t, 0, 1);
        const s = 0.3 + (easeOutBack(e) - 0) * 0.7;
        promoted.scale.setScalar(clamp(s, 0.3, 1.16));
      }, { shadows: true });
      promoted.scale.setScalar(1);
    }
    this.invalidate({ shadows: true });
  }

  _snapBack(fromSq) {
    const rec = this.pieces.get(fromSq);
    if (!rec) return;
    const group = rec.group;
    const start = group.position.clone();
    const target = this._squareVec(fromSq);
    const startScale = group.scale.x;
    const promise = this.tween(300, (t) => {
      const e = easeOutCubic(t);
      group.position.lerpVectors(start, target, e);
      group.position.y += Math.sin(Math.PI * e) * 0.16;
      group.scale.setScalar(lerp(startScale, 1, e));
    }, { shadows: true }).then(() => {
      group.position.copy(target);
      group.scale.setScalar(1);
      this.invalidate({ shadows: true });
    });
    this._snapPromises.set(fromSq, promise);
    promise.finally(() => {
      if (this._snapPromises.get(fromSq) === promise) this._snapPromises.delete(fromSq);
    });
  }

  // -------------------------------------------------------------------------
  // Pointer interaction: click-to-move, drag-to-move and orbit
  // -------------------------------------------------------------------------

  _setRay(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    this._ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this._ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this._raycaster.setFromCamera(this._ndc, this.camera);
  }

  _boardPoint(clientX, clientY) {
    this._setRay(clientX, clientY);
    const p = new THREE.Vector3();
    if (!this._raycaster.ray.intersectPlane(this._boardPlane, p)) return null;
    return p;
  }

  _pickPieceRecord(clientX, clientY) {
    this._setRay(clientX, clientY);
    const hits = this._raycaster.intersectObjects(this.piecesGroup.children, true);
    for (const hit of hits) {
      let obj = hit.object;
      while (obj && !obj.userData.isPiece) obj = obj.parent;
      if (!obj) continue;
      const rec = this.pieces.get(obj.userData.square);
      if (rec && rec.group === obj) return rec;
    }
    return null;
  }

  _squareFromPlane(clientX, clientY) {
    const p = this._boardPoint(clientX, clientY);
    if (!p) return null;
    return worldToSquare(p.x, p.z);
  }

  _squareAtPointer(clientX, clientY) {
    const rec = this._pickPieceRecord(clientX, clientY);
    if (rec) return rec.square;
    return this._squareFromPlane(clientX, clientY);
  }

  _onPointerDown(e) {
    if (e.button !== 0 || this._session) return;
    const piece = this._pickPieceRecord(e.clientX, e.clientY);
    if (piece && this.handlers.canDragFrom?.(piece.square)) {
      // This press belongs to the piece, not to the orbit camera.
      this.controls.enabled = false;
      this._session = {
        pointerId: e.pointerId,
        mode: 'piece',
        fromSq: piece.square,
        startX: e.clientX,
        startY: e.clientY,
        dragging: false,
      };
      try { this.canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      return;
    }
    const sq = piece ? piece.square : this._squareFromPlane(e.clientX, e.clientY);
    this._session = {
      pointerId: e.pointerId,
      mode: 'click',
      startSquare: sq,
      startX: e.clientX,
      startY: e.clientY,
      dragging: false,
      moved: false,
    };
  }

  _onPointerMove(e) {
    const s = this._session;
    if (!s) {
      if (e.pointerType === 'mouse' && e.buttons === 0) {
        this._hoverPoint = { x: e.clientX, y: e.clientY };
        if (!this._hoverRaf) {
          this._hoverRaf = requestAnimationFrame(() => {
            this._hoverRaf = 0;
            this._applyHover();
          });
        }
      }
      return;
    }
    if (e.pointerId !== s.pointerId) return;
    if (!s.moved && Math.hypot(e.clientX - s.startX, e.clientY - s.startY) > 5) s.moved = true;

    if (s.mode !== 'piece') return;
    if (!s.moved) return;

    if (!s.dragging) {
      const rec = this.pieces.get(s.fromSq);
      if (!rec) { this._endSession(); return; }
      s.dragging = true;
      this._dragging = true;
      this.canvas.style.cursor = 'grabbing';
      this.handlers.onDragStart?.(s.fromSq);
    }
    const rec = this.pieces.get(s.fromSq);
    const p = this._boardPoint(e.clientX, e.clientY);
    if (rec && p) {
      rec.group.position.set(clamp(p.x, -3.95, 3.95), BOARD_Y + DRAG_LIFT, clamp(p.z, -3.95, 3.95));
      rec.group.scale.setScalar(1.06);
      this.invalidate({ shadows: true });
    }
  }

  _applyHover() {
    if (!this._hoverPoint) return;
    const { x, y } = this._hoverPoint;
    const rec = this._pickPieceRecord(x, y);
    const sq = rec ? rec.square : this._squareFromPlane(x, y);
    const cursor = this.handlers.getCursor?.(sq, rec ? { color: rec.color, type: rec.type, square: sq } : null) || 'default';
    if (!this._session) this.canvas.style.cursor = cursor;
  }

  _onPointerUp(e) {
    const s = this._session;
    if (!s || e.pointerId !== s.pointerId) return;
    this._session = null;
    try { this.canvas.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }

    if (s.mode === 'click') {
      if (!s.moved && s.startSquare && this.handlers.onSquareClick) {
        this.handlers.onSquareClick(s.startSquare);
      }
      if (this._hoverPoint) this._applyHover();
      return;
    }

    this.controls.enabled = true;
    this.canvas.style.cursor = 'default';
    if (s.dragging) {
      this._dragging = false;
      const toSq = this._squareFromPlane(e.clientX, e.clientY);
      let accepted = false;
      if (toSq && toSq !== s.fromSq) {
        accepted = Boolean(this.handlers.onDrop?.(s.fromSq, toSq));
      }
      if (!accepted) this._snapBack(s.fromSq);
    } else {
      this.handlers.onSquareClick?.(s.fromSq);
    }
  }

  _onPointerCancel(e) {
    const s = this._session;
    if (!s || (e.pointerId !== undefined && e.pointerId !== s.pointerId)) return;
    this._cancelSession();
  }

  _onBlur() {
    if (this._session) this._cancelSession();
  }

  _cancelSession() {
    const s = this._session;
    if (!s) return;
    this._session = null;
    try { this.canvas.releasePointerCapture(s.pointerId); } catch (err) { /* ignore */ }
    if (s.mode === 'piece') {
      this.controls.enabled = true;
      this.canvas.style.cursor = 'default';
      if (s.dragging) {
        this._dragging = false;
        this._snapBack(s.fromSq);
      }
    }
  }

  _endSession() {
    this._session = null;
    this.controls.enabled = true;
    this.canvas.style.cursor = 'default';
    this._dragging = false;
  }

  _onPointerLeave() {
    this._hoverPoint = null;
    if (!this._session) this.canvas.style.cursor = 'default';
  }

  // -------------------------------------------------------------------------
  // Small utilities for the app and automated checks
  // -------------------------------------------------------------------------

  projectSquare(square, y = BOARD_Y + 0.02) {
    const { x, z } = squareToWorld(square);
    const rect = this.canvas.getBoundingClientRect();
    const v = new THREE.Vector3(x, y, z).project(this.camera);
    return {
      x: rect.left + (v.x * 0.5 + 0.5) * rect.width,
      y: rect.top + (-v.y * 0.5 + 0.5) * rect.height,
      visible: v.z > -1 && v.z < 1,
    };
  }

  // Find a screen point inside a square that is not covered by a piece on
  // another square. Useful for accessibility tooling and automated UI checks;
  // it only projects/raycasts and never changes game state.
  findSquareClickPoint(square) {
    const { x, z } = squareToWorld(square);
    const rect = this.canvas.getBoundingClientRect();
    const sampleY = BOARD_Y + 0.018;
    const offsets = [
      [0, 0],
      [0.3, 0.3], [-0.3, 0.3], [0.3, -0.3], [-0.3, -0.3],
      [0.37, 0], [-0.37, 0], [0, 0.37], [0, -0.37],
      [0.2, 0.36], [-0.2, 0.36], [0.2, -0.36], [-0.2, -0.36],
      [0.36, 0.2], [-0.36, 0.2], [0.36, -0.2], [-0.36, -0.2],
    ];
    const v = new THREE.Vector3();
    for (const [dx, dz] of offsets) {
      v.set(x + dx, sampleY, z + dz).project(this.camera);
      const clientX = rect.left + (v.x * 0.5 + 0.5) * rect.width;
      const clientY = rect.top + (-v.y * 0.5 + 0.5) * rect.height;
      if (clientX < rect.left + 2 || clientX > rect.right - 2 || clientY < rect.top + 2 || clientY > rect.bottom - 2) continue;
      const rec = this._pickPieceRecord(clientX, clientY);
      const planeSquare = this._squareFromPlane(clientX, clientY);
      if (planeSquare === square && (!rec || rec.square === square)) {
        return { x: clientX, y: clientY, dx, dz, clear: true, visible: true };
      }
    }
    return { ...this.projectSquare(square), dx: 0, dz: 0, clear: false };
  }

  getRenderInfo() {
    return {
      webgl2: this.isWebGL2,
      drawCalls: this.renderer.info.render.calls,
      triangles: this.renderer.info.render.triangles,
      pieceCount: this.pieces.size,
      cameraSide: this.getCameraSide(),
      cameraPosition: {
        x: Number(this.camera.position.x.toFixed(4)),
        y: Number(this.camera.position.y.toFixed(4)),
        z: Number(this.camera.position.z.toFixed(4)),
      },
      cameraTarget: {
        x: Number(this.controls.target.x.toFixed(4)),
        y: Number(this.controls.target.y.toFixed(4)),
        z: Number(this.controls.target.z.toFixed(4)),
      },
      cameraDistance: Number(this.camera.position.distanceTo(this.controls.target).toFixed(4)),
      aspect: this.camera.aspect,
      pixelRatio: this.renderer.getPixelRatio(),
      shadows: this.renderer.shadowMap.enabled,
      reflections: this.scene.environment !== null,
      materialModel: 'matte-lambert',
    };
  }
}
