import * as THREE from './vendor/three.module.js';
import { OrbitControls } from './vendor/OrbitControls.js';
import { SurfaceDroplets, createDropletRenderer, sampleDropletRadius, DROPLET_SIZE_MULTIPLIER } from './surface-water.js?v=7d08cdc9a01e';

// An illustrated rain study: world-space streaks, mesh-accurate first impacts,
// roof runoff, short splash arcs and puddle rings. No image assets or CDN.
const $ = s => document.querySelector(s);
// Presentation controls are optional: a missing UI element must not stop rain.
const on = (selector, event, handler) => $(selector)?.addEventListener(event, handler);
const text = (selector, value) => { const node = $(selector); if (node) node.textContent = value; };
try { await init(); }
catch (e) {
  console.error(e);
  if ($('#status')) $('#status').hidden = true;
  if ($('#error')) {
    $('#error').hidden = false;
    $('#error').textContent = 'Не удалось открыть сцену. Обновите страницу. Подробности: ' + e.message;
  }
}

async function init() {
  const renderer = new THREE.WebGLRenderer({ canvas: $('#rain'), antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.7));
  renderer.setSize(innerWidth, innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.18;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#1c293b');
  scene.fog = new THREE.FogExp2('#1c293b', 0.032);
  const camera = new THREE.PerspectiveCamera(innerWidth < 600 ? 49 : 39, innerWidth / innerHeight, 0.1, 130);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true; controls.enablePan = false;
  controls.minDistance = 0.24; controls.maxDistance = 28;
  controls.minPolarAngle = 0.7; controls.maxPolarAngle = 1.43;
  controls.minAzimuthAngle = -0.5; controls.maxAzimuthAngle = 0.85;
  let closeup = false;
  function home() {
    closeup = false; document.body.classList.remove('detail-view');
    text('#detail', 'Капли вблизи ↗');
    const mobile = innerWidth < 600;
    controls.target.set(mobile ? 0.8 : -0.8, mobile ? 1.9 : 1.5, 0);
    camera.position.set(mobile ? 10 : 10.4, mobile ? 8.3 : 7.0, mobile ? 20.5 : 16.5);
    controls.update();
  }
  home();
  // Discrete light bands give painted cel shadows instead of glossy PBR.
  const gradient = new THREE.DataTexture(new Uint8Array([48, 125, 210, 255]), 4, 1, THREE.RedFormat);
  gradient.minFilter = gradient.magFilter = THREE.NearestFilter; gradient.needsUpdate = true;
  const palette = { wall: '#4b5b60', trim: '#172d3a', roof: '#344b59', wood: '#6d6863', ink: '#101b26' };
  const colliders = [];
  const basic = (color, opacity = 1) => new THREE.MeshBasicMaterial({ color, transparent: opacity < 1, opacity, depthWrite: opacity === 1 });
  const toon = color => new THREE.MeshToonMaterial({ color, gradientMap: gradient });
  function mesh(geo, mat, x, y, z, collide = false, outline = false) {
    const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z);
    m.castShadow = m.receiveShadow = true; scene.add(m);
    if (collide) colliders.push(m);
    if (outline) {
      const lines = new THREE.LineSegments(new THREE.EdgesGeometry(geo, 27), new THREE.LineBasicMaterial({ color: palette.ink, transparent: true, opacity: 0.55 }));
      m.add(lines);
    }
    return m;
  }
  function box(x, y, z, w, h, d, color, collide = false, outline = false) {
    return mesh(new THREE.BoxGeometry(w, h, d), toon(color), x, y, z, collide, outline);
  }
  function line(points, color = '#293a50', opacity = 1) {
    const g = new THREE.BufferGeometry().setFromPoints(points.map(p => new THREE.Vector3(...p)));
    const l = new THREE.Line(g, new THREE.LineBasicMaterial({ color, transparent: opacity < 1, opacity })); scene.add(l); return l;
  }
  scene.add(new THREE.HemisphereLight('#b7cce6', '#26394a', .9));
  const moon = new THREE.DirectionalLight('#b6d2f3', 1.65); moon.position.set(-5, 10, 5);
  moon.castShadow = true; moon.shadow.mapSize.set(1024, 1024);
  Object.assign(moon.shadow.camera, { left: -12, right: 12, top: 12, bottom: -12, near: 0.5, far: 35 });
  moon.shadow.normalBias = 0.04; scene.add(moon);

  // Wet street: painted puddle shapes, animated broken reflections. Kept in
  // world coordinates so rings and light shimmer stay anchored to the ground.
  const groundMat = new THREE.ShaderMaterial({
    uniforms: { clock: { value: 0 } },
    vertexShader: `varying vec3 w; void main(){w=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(w,1.);}`,
    fragmentShader: `precision highp float; uniform float clock; varying vec3 w;
      float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
      float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);}
      void main(){vec2 p=w.xz;float n=noise(p*1.1)+.3*noise(p*4.);float wet=smoothstep(.38,.8,n);
      vec3 c=mix(vec3(.009,.017,.024),vec3(.032,.065,.09),wet);
      float shimmer=mix(.65,1.,smoothstep(.3,.75,noise(vec2(p.x*12.,p.y*42.+sin(clock*1.7+p.y)*.4))));
      float gold=exp(-pow((p.x-1.7+sin(p.y*2.)*.16)/1.7,2.))*smoothstep(.9,1.7,p.y)*(1.-smoothstep(2.,9.,p.y));
      c+=vec3(1.,.30,.035)*gold*(.08+.62*wet)*shimmer;
      float cyan=exp(-pow((p.x-5.1+sin(p.y*3.)*.1)/.65,2.))*smoothstep(1.6,2.3,p.y)*(1.-smoothstep(2.5,8.,p.y));
      c+=vec3(.025,.5,.64)*cyan*wet*shimmer*.7;
      float lamp=exp(-pow((p.x+3.3)/.6,2.))*smoothstep(2.,3.,p.y)*(1.-smoothstep(3.,10.,p.y));
      c+=vec3(.5,.35,.19)*lamp*(.12+.22*shimmer)*wet;
      float lines=1.-smoothstep(.0,.028,abs(fract(p.x*.25+.5)-.5));
      c*=1.-lines*.15;float fog=1.-exp(-length(p)*.026);c=mix(c,vec3(.012,.023,.045),fog);
      gl_FragColor=vec4(c,1.); #include <tonemapping_fragment> #include <colorspace_fragment> }`.replace(' #include <tonemapping_fragment> #include <colorspace_fragment> }', '\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}')
  });
  const ground = mesh(new THREE.PlaneGeometry(160, 160), groundMat, 0, -0.015, 0, true); ground.rotation.x = -Math.PI / 2;
  ground.userData.waterFlattening = 0.35;
  const shadow = mesh(new THREE.PlaneGeometry(40, 40), new THREE.ShadowMaterial({ opacity: 0.16 }), 0, 0, 0); shadow.rotation.x = -Math.PI / 2; shadow.castShadow = false;
  // Pavement and its hand-drawn seams.
  box(1, 0.09, -0.5, 11, 0.18, 5.4, '#637689', true);
  box(1, 0.17, 2.16, 11, 0.17, 0.2, '#80939f', true);
  for (let x = -4.5; x < 6.6; x += 0.72) line([[x, 0.185, 1.05], [x, 0.185, 2.07]], '#425d73', 0.55);

  // The corner shop: quiet shapes, cel shading and ink edges rather than PBR.
  box(1.35, 1.93, -1.0, 5.3, 3.5, 3.3, palette.wall, true, true);
  box(1.35, 0.43, 0.68, 5.4, 0.48, 0.14, '#344d64', true);
  box(1.35, 3.48, 0.72, 5.45, 0.24, 0.18, palette.trim, true, true);
  // Side wall siding and a small cool window.
  for (let y = 0.8; y < 3.6; y += 0.37) box(4.012, y, -1.0, 0.018, 0.022, 3.2, '#455f76');
  box(4.025, 2.15, -1.15, 0.06, 1.2, 1.45, '#263c51', false, true);
  mesh(new THREE.BoxGeometry(0.067, 0.96, 1.16), basic('#799baf'), 4.04, 2.15, -1.15);
  box(4.09, 2.15, -1.15, 0.07, 1.1, 0.055, '#334d62');
  // Glowing front glazing. Objects behind glass are painted as simple layers.
  box(0.55, 1.85, 0.72, 2.95, 2.28, 0.12, '#283b4d', false, true);
  mesh(new THREE.PlaneGeometry(2.76, 2.08), basic('#ffb35d'), 0.55, 1.85, 0.8);
  mesh(new THREE.PlaneGeometry(2.7, 0.7), basic('#ffdba0', 0.46), 0.55, 2.4, 0.811);
  for (const y of [1.1, 1.75]) {
    box(0.54, y, 0.845, 2.7, 0.075, 0.14, '#715447');
    for (let i = 0; i < 7; i++) {
      const colors = ['#a07555', '#c58655', '#dcc38a', '#7c8f70'];
      box(-0.58 + i * 0.36, y + 0.2, 0.84, 0.16 + Math.random() * 0.08, 0.29, 0.1, colors[i % 4]);
    }
  }
  for (const x of [-0.91, 0.45, 2.02]) box(x, 1.85, 0.89, 0.07, 2.25, 0.13, '#394950');
  // Slender window reflections painted diagonally across the glass.
  for (const x of [-0.5, 1.4]) {
    const shine = mesh(new THREE.PlaneGeometry(0.1, 1.7), basic('#fff3c8', 0.12), x, 1.95, 0.97); shine.rotation.z = -0.25;
  }
  box(2.88, 1.53, 0.79, 1.18, 2.65, 0.19, '#344c59', true, true);
  mesh(new THREE.PlaneGeometry(0.94, 1.86), basic('#ecab62'), 2.88, 1.7, 0.9);
  box(2.88, 1.03, 0.95, 1.05, 0.08, 0.07, '#4a5356');
  box(2.88, 2.57, 0.95, 1.05, 0.07, 0.07, '#4a5356');
  box(3.19, 1.52, 1.01, 0.045, 0.28, 0.05, '#e3c28a');
  box(2.88, 0.22, 1.12, 1.4, 0.16, 0.6, '#8a9394', true, true);

  // Pitched roof, with real sloping collision meshes and visible tile lines.
  for (const side of [-1, 1]) {
    const r = box(1.35 + side * 1.48, 4.06, -1, 3.12, 0.16, 3.9, palette.roof, true, true);
    r.rotation.z = -side * 0.24;
    for (let z = -2.8; z < 0.95; z += 0.29) {
      const tile = box(1.35 + side * 1.48, 4.15, z, 3.1, 0.023, 0.024, '#668296', true); tile.rotation.z = -side * 0.24;
    }
    for (let j = 0; j < 5; j++) {
      const x = 1.35 + side * (0.25 + j * 0.62), y = 4.52 - (0.25 + j * 0.62) * 0.245;
      line([[x, y, -2.85], [x, y, 0.9]], '#2c435c', 0.5);
    }
  }
  box(1.35, 4.5, -1, 0.2, 0.17, 4.03, '#718494', true, true);
  // Canvas awning. Thin stripes follow the slope, not screen coordinates.
  const awning = box(1.35, 3.0, 1.27, 5.55, 0.1, 1.29, '#638e8d', true, true); awning.rotation.x = 0.15;
  for (let x = -1.3; x < 4.1; x += 0.68) {
    const stripe = box(x, 3.055, 1.27, 0.34, 0.012, 1.28, '#8ba5a0', true); stripe.rotation.x = 0.15;
  }
  box(1.35, 2.85, 1.9, 5.57, 0.21, 0.08, '#51787b', true, true);
  for (let x = -1.3; x < 4.1; x += 0.68) box(x, 2.85, 1.949, 0.34, 0.21, 0.012, '#94aaa2');
  for (const x of [-1.35, 4.05]) box(x, 1.53, 1.73, 0.07, 2.65, 0.07, '#314d60', true);
  // A narrow convex metal rain rail makes curvature and edge runoff observable
  // at a realistic millimetre scale; it is also an actual triangle collider.
  const railMaterial = new THREE.MeshStandardMaterial({ color: '#718d99', metalness: .7, roughness: .25 });
  const rainRail = mesh(new THREE.CylinderGeometry(.04, .04, 5.55, 32), railMaterial, 1.35, 2.945, 1.95, true);
  rainRail.rotation.z = Math.PI / 2;
  rainRail.userData.waterAdhesion = .4;
  awning.userData.waterAdhesion = 1.35;
  // Signboard with local canvas lettering, no font/image downloads.
  function sign(text, subtext, x, y, z, width, height) {
    const c = document.createElement('canvas'); c.width = 768; c.height = 256;
    const ctx = c.getContext('2d'); ctx.fillStyle = '#e9d7b4'; ctx.fillRect(0, 0, 768, 256);
    ctx.strokeStyle = '#607b7c'; ctx.lineWidth = 9; ctx.strokeRect(16, 16, 736, 224);
    ctx.textAlign = 'center'; ctx.fillStyle = '#38565c'; ctx.font = '54px Georgia, serif'; ctx.fillText(text, 384, 128);
    ctx.fillStyle = '#7c8273'; ctx.font = '20px system-ui'; ctx.fillText(subtext, 384, 192);
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
    return mesh(new THREE.PlaneGeometry(width, height), new THREE.MeshBasicMaterial({ map: tex }), x, y, z);
  }
  box(1.35, 3.53, 0.9, 2.7, 0.71, 0.16, '#304751', true, true);
  sign('A M E', 'TEA  /  FLOWERS  /  LITTLE THINGS', 1.35, 3.53, 0.992, 2.56, 0.65);
  const shopLight = new THREE.PointLight('#ffbd70', 18, 7, 2); shopLight.position.set(1.2, 2.3, 1.5); scene.add(shopLight);

  // Glow sprites are painted halos, not lens flares or photorealistic bloom.
  const glowCanvas = document.createElement('canvas'); glowCanvas.width = glowCanvas.height = 128;
  const gc = glowCanvas.getContext('2d'), grad = gc.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,214,153,.6)'); grad.addColorStop(0.2, 'rgba(255,192,125,.18)'); grad.addColorStop(1, 'rgba(255,180,105,0)');
  gc.fillStyle = grad; gc.fillRect(0, 0, 128, 128);
  const glowTex = new THREE.CanvasTexture(glowCanvas); glowTex.colorSpace = THREE.SRGBColorSpace;
  function glow(x, y, z, size, opacity = 0.7) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, transparent: true, depthWrite: false, opacity }));
    s.position.set(x, y, z); s.scale.set(size, size, 1); scene.add(s); return s;
  }
  glow(0.6, 2.0, 1, 4, 0.22);
  // A little paper lantern by the entrance.
  mesh(new THREE.CylinderGeometry(0.21, 0.19, 0.62, 12), basic('#f5bd83'), 3.78, 2.53, 1.43, true);
  for (let y = 2.27; y < 2.82; y += 0.09) mesh(new THREE.TorusGeometry(0.205, 0.008, 3, 16), basic('#b98062'), 3.78, y, 1.43).rotation.x = Math.PI / 2;
  glow(3.78, 2.53, 1.43, 1.6, 0.6);

  // Street lamp and small waiting bench.
  mesh(new THREE.CylinderGeometry(0.052, 0.075, 4.8, 8), toon('#304659'), -3.35, 2.5, 2.55, true);
  box(-3.05, 4.82, 2.55, 0.65, 0.055, 0.055, '#3a4b5b');
  box(-2.78, 4.65, 2.55, 0.42, 0.4, 0.38, '#304558', true, true);
  mesh(new THREE.BoxGeometry(0.29, 0.28, 0.27), basic('#f9d5a1'), -2.78, 4.64, 2.55);
  box(-2.78, 4.9, 2.55, 0.55, 0.08, 0.48, '#3c5263', true);
  glow(-2.78, 4.65, 2.55, 2.6, 0.8);
  const lamp = new THREE.PointLight('#ffd9a2', 12, 7, 2); lamp.position.set(-2.78, 4.4, 2.55); scene.add(lamp);
  for (const x of [-2.8, -1.65]) {
    box(x, 0.45, 0.9, 0.12, 0.53, 0.65, '#33475a', true);
    box(x, 0.84, 0.62, 0.075, 1.15, 0.08, '#33475a', true);
  }
  for (let j = 0; j < 3; j++) box(-2.25, 0.7, 0.64 + j * 0.18, 1.8, 0.08, 0.14, '#8b8d83', true, true);
  for (const y of [1.0, 1.25]) box(-2.25, y, 0.64, 1.8, 0.17, 0.06, '#86908b', true, true);

  // Potted greens, crates and a pavement sign lend a hand-built anime still feel.
  function plant(x, z, scale = 1) {
    mesh(new THREE.CylinderGeometry(0.24 * scale, 0.17 * scale, 0.42 * scale, 8), toon('#8b776d'), x, 0.2 + 0.21 * scale, z, true);
    for (let i = 0; i < 8; i++) {
      const a = i * 2.4, h = (0.22 + Math.random() * 0.18) * scale;
      const leaf = mesh(new THREE.SphereGeometry(1, 6, 4), toon(i % 2 ? '#648d83' : '#3e706d'), x + Math.sin(a) * 0.2 * scale, 0.55 * scale + 0.2 + h * 0.3, z + Math.cos(a) * 0.2 * scale);
      leaf.scale.set(0.12 * scale, h, 0.1 * scale); leaf.rotation.z = Math.sin(a) * 0.65;
    }
  }
  plant(-1.01, 1.32, 0.85); plant(4.6, 0.9, 1.15); plant(4.85, -0.1, 0.75);
  const board = box(3.9, 0.65, 2.05, 0.66, 0.9, 0.08, '#b1aa91', true, true); board.rotation.x = -0.14;
  mesh(new THREE.PlaneGeometry(0.52, 0.67), basic('#324e59'), 3.9, 0.67, 2.15).rotation.x = -0.14;
  for (let i = 0; i < 4; i++) box(3.9, 0.82 - i * 0.11, 2.18 + i * 0.014, 0.27 - i * 0.025, 0.016, 0.015, '#d3c9ab');
  // A closed umbrella leaning near the door.
  mesh(new THREE.ConeGeometry(0.14, 0.95, 8), toon('#a67978'), 2.2, 0.8, 1.18, true).rotation.z = -0.2;
  line([[2.1, 0.5, 1.18], [2.33, 1.43, 1.18], [2.39, 1.49, 1.18], [2.46, 1.45, 1.18]], '#d3c5b1');

  // A cool vending-machine light gives the wet road a second, contrasting
  // reflection source. Built locally; this is an original scene, not game art.
  box(5.05, 1.2, 0.98, 0.85, 2.02, 0.7, '#162c3a', true, true);
  const cyanGlass = basic('#73e4ea'); cyanGlass.toneMapped = false;
  mesh(new THREE.PlaneGeometry(.62, 1.12), cyanGlass, 5.05, 1.48, 1.34);
  for (let row = 0; row < 3; row++) {
    box(5.05, 1.11 + row * .32, 1.37, .63, .035, .04, '#295968');
    for (let j = 0; j < 3; j++) box(4.85 + j * .2, 1.24 + row * .32, 1.39, .075, .2, .04, j % 2 ? '#c5a869' : '#5d8892');
  }
  box(5.05, .49, 1.35, .48, .17, .035, '#0e1c28');
  const stripMat = basic('#b9ff5b'); stripMat.toneMapped = false;
  mesh(new THREE.BoxGeometry(.73, .055, .03), stripMat, 5.05, 2.14, 1.36);
  const cyanLight = new THREE.PointLight('#54e5ed', 13, 4.8, 2);
  cyanLight.position.set(5.05, 1.8, 1.7); scene.add(cyanLight);
  const halo = glow(5.05, 1.5, 1.4, 2.4, .16); halo.material.color.set('#59f6fa');

  // Distant houses dissolve into the blue atmosphere.
  for (let i = 0; i < 12; i++) {
    const x = -19 + i * 3.5, h = 3 + Math.random() * 3;
    box(x, h / 2, -10 - (i % 3), 3.2, h, 3, i % 2 ? '#405671' : '#465d77');
    for (let j = 0; j < 4; j++) {
      if (Math.random() > 0.53) continue;
      mesh(new THREE.PlaneGeometry(0.38, 0.6), basic(j % 2 ? '#a39c8f' : '#758eaa'), x - 0.9 + (j % 2) * 1.7, 1.3 + Math.floor(j / 2) * 1.8, -8.45 - (i % 3));
    }
  }
  // Utility wires arc with gravity, deliberately slightly asymmetric.
  for (const x of [-6.6, 7.5]) {
    mesh(new THREE.CylinderGeometry(0.085, 0.12, 7.5, 7), toon('#344961'), x, 3.75, -3.5);
    box(x, 6.55, -3.5, 1.4, 0.07, 0.09, '#33475e');
  }
  for (const z of [-3.5, -3.9, -4.3]) {
    const points = [];
    for (let i = 0; i <= 30; i++) { const t = i / 30; points.push([-6.6 + t * 14.1, 6.7 - Math.sin(t * Math.PI) * 0.85, z]); }
    line(points, '#293e59', 0.8);
  }
  // Soft clusters of foliage framing the lane.
  for (let i = 0; i < 26; i++) {
    const x = -8.5 + Math.sin(i * 2.4) * 2.1, z = -1 + Math.cos(i * 1.8) * 3;
    const leaf = mesh(new THREE.IcosahedronGeometry(.8 + Math.random() * 0.6, 2), toon(i % 2 ? '#3e676a' : '#325463'), x, 2.4 + (i % 4) * 0.7, z);
    leaf.scale.y = 0.8;
  }

  scene.updateMatrixWorld(true);
  const surfaceWater = new SurfaceDroplets(colliders, { capacity: 150 });
  const waterView = createDropletRenderer(scene, renderer, surfaceWater);
  railMaterial.envMap = waterView.environment;
  const seedRay = new THREE.Raycaster();
  // Actual first-hit pre-roll, never placing beads through a shelter. The rail
  // is deliberately populated so the macro view is informative from frame one.
  for (let i = 0; i < 120; i++) {
    const rail = i < 80;
    const x = rail ? .65 + Math.random() * 1.5 : -1.3 + Math.random() * 5.4;
    const z = rail ? 1.947 + Math.random() * .035 : -.6 + Math.random() * 2.5;
    seedRay.set(new THREE.Vector3(x, 8, z), new THREE.Vector3(0, -1, 0));
    const hit = seedRay.intersectObjects(colliders, false)[0];
    if (hit) surfaceWater.deposit(hit);
  }
  const bounds = colliders.map(m => new THREE.Box3().setFromObject(m));
  const ray = new THREE.Raycaster(), temp = new THREE.Vector3(), normal = new THREE.Vector3(), nm = new THREE.Matrix3();
  let rain = 0.7, wind = 0.28, paused = false, time = 0;
  const up = new THREE.Vector3(0, 1, 0), down = new THREE.Vector3(0, -1, 0);
  // A constant-velocity trajectory is raycast once at spawn. The first actual
  // triangle hit terminates the drop, leaving interiors/under-awning areas dry.
  const maxDrops = 2400;
  const particles = Array.from({ length: maxDrops }, () => ({ p: new THREE.Vector3(), dir: new THREE.Vector3(), hit: null, distance: 0, travelled: 0, velocity: 0, len: 0, opacity: 0, width: 0, radius: 0, pendingRespawn: false }));
  function trace(p) {
    ray.set(p.p, p.dir); ray.near = 0; ray.far = 50;
    let best = null;
    for (let i = 0; i < colliders.length; i++) {
      if (!ray.ray.intersectsBox(bounds[i])) continue;
      const h = ray.intersectObject(colliders[i], false)[0];
      if (h && (!best || h.distance < best.distance)) best = h;
    }
    p.hit = best; p.distance = best ? best.distance : 28; p.travelled = 0;
  }
  function spawn(p, initial = false) {
    p.p.set((Math.random() - 0.5) * 26, 10 + Math.random() * 3, (Math.random() - 0.5) * 22 + 2);
    p.dir.set(wind * 0.55, -1, 0.035).normalize();
    p.pendingRespawn = false;
    p.radius = sampleDropletRadius();
    const bold = Math.random() < 0.18;
    p.velocity = 11 + Math.random() * 5;
    p.len = bold ? 0.55 + Math.random() * 0.6 : 0.18 + Math.random() * 0.38;
    p.opacity = bold ? 0.38 + Math.random() * 0.2 : 0.14 + Math.random() * 0.23;
    p.width = bold ? 0.9 : 0.55;
    trace(p);
    if (initial) { const t = Math.random() * p.distance; p.p.addScaledVector(p.dir, t); p.travelled = t; }
  }
  particles.forEach(p => spawn(p, true));
  // Camera-facing ribbon quads instead of WebGL's fixed one-pixel lines.
  // Pixel-space width stays stable at any DPR; the tip is crisp, the tail fades.
  const heads = new Float32Array(maxDrops * 3), tails = new Float32Array(maxDrops * 3);
  const styles = new Float32Array(maxDrops * 2);
  const rainGeo = new THREE.InstancedBufferGeometry();
  rainGeo.setIndex([0, 1, 2, 2, 1, 3]);
  rainGeo.setAttribute('position', new THREE.Float32BufferAttribute([-1,0,0, 1,0,0, -1,1,0, 1,1,0], 3));
  rainGeo.setAttribute('head', new THREE.InstancedBufferAttribute(heads, 3).setUsage(THREE.DynamicDrawUsage));
  rainGeo.setAttribute('tail', new THREE.InstancedBufferAttribute(tails, 3).setUsage(THREE.DynamicDrawUsage));
  rainGeo.setAttribute('style', new THREE.InstancedBufferAttribute(styles, 2).setUsage(THREE.DynamicDrawUsage));
  const rainMaterial = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    uniforms: { viewport: { value: new THREE.Vector2(innerWidth, innerHeight) } },
    vertexShader: `attribute vec3 head; attribute vec3 tail; attribute vec2 style;
      uniform vec2 viewport; varying vec2 stroke; varying float a; varying float depth; varying float warm;
      void main(){
        vec4 hv=viewMatrix*vec4(head,1.);vec4 tv=viewMatrix*vec4(tail,1.);
        vec4 hc=projectionMatrix*hv;vec4 tc=projectionMatrix*tv;
        vec2 dir=(hc.xy/hc.w-tc.xy/tc.w)*viewport;
        dir=length(dir)>.001?normalize(dir):vec2(0.,-1.);
        vec2 side=vec2(-dir.y,dir.x);float along=position.y;
        vec4 clip=mix(tc,hc,along);
        float taper=mix(.24,1.,smoothstep(0.,.8,along));
        clip.xy+=side*position.x*style.y*taper*2./viewport*clip.w;
        gl_Position=clip;stroke=vec2(position.x,along);a=style.x;
        depth=-mix(tv.z,hv.z,along);
        vec3 wp=mix(tail,head,along);
        vec3 shop=(wp-vec3(1.3,2.,2.))*vec3(.5,.65,.6);
        vec3 lamp=(wp-vec3(-2.78,4.65,2.55))*.85;
        warm=max(exp(-dot(shop,shop)),exp(-dot(lamp,lamp)))*.8;
      }`,
    fragmentShader: `precision highp float; varying vec2 stroke; varying float a; varying float depth; varying float warm;
      void main(){
        float edge=1.-smoothstep(.25,1.,abs(stroke.x));
        float trail=smoothstep(0.,.32,stroke.y)*(1.-smoothstep(.94,1.,stroke.y));
        float fade=smoothstep(.5,2.,depth)*(1.-smoothstep(24.,44.,depth));
        vec3 c=mix(vec3(.72,.88,1.),vec3(1.,.85,.57),warm);
        gl_FragColor=vec4(c,a*edge*trail*fade*(1.+warm*.6));
      }`
  });
  const streaks = new THREE.Mesh(rainGeo, rainMaterial);
  streaks.frustumCulled = false; scene.add(streaks);

  const maxRings = 300, maxSplashes = 420;
  const rings = Array.from({ length: maxRings }, () => ({ life: 0, duration: 0, p: new THREE.Vector3(), n: new THREE.Vector3(), size: 0 }));
  const splashes = Array.from({ length: maxSplashes }, () => ({ life: 0, p: new THREE.Vector3(), velocity: new THREE.Vector3(), radius: 0 }));
  let ringCursor = 0, splashCursor = 0;
  const ringGeo = new THREE.RingGeometry(0.9, 1, 32); ringGeo.rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({ color: '#d7f3ff', transparent: true, opacity: 0.7, side: THREE.DoubleSide, depthWrite: false });
  const ringMesh = new THREE.InstancedMesh(ringGeo, ringMat, maxRings);
  ringMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); ringMesh.frustumCulled = false; scene.add(ringMesh);
  const splashGeo = new THREE.BufferGeometry();
  const splashPositions = new Float32Array(maxSplashes * 6);
  splashGeo.setAttribute('position', new THREE.BufferAttribute(splashPositions, 3).setUsage(THREE.DynamicDrawUsage));
  const splashMesh = new THREE.LineSegments(splashGeo, new THREE.LineBasicMaterial({ color: '#d8f1ff', transparent: true, opacity: 0.75, depthWrite: false }));
  splashMesh.frustumCulled = false; scene.add(splashMesh);
  const dummy = new THREE.Object3D(), splashStart = new THREE.Vector3();
  function impact(point, n, small = false, radius = .002 * DROPLET_SIZE_MULTIPLIER) {
    // Ground and upward-facing surfaces receive rings; sloping roofs shed water.
    const r = rings[ringCursor++ % maxRings];
    r.p.copy(point).addScaledVector(n, 0.012); r.n.copy(n);
    r.life = r.duration = small ? 0.2 : 0.32 + Math.random() * 0.23;
    r.size = small ? 0.08 : 0.14 + Math.random() * 0.18;
    if (Math.random() > 0.52) return;
    for (let i = 0; i < 3; i++) {
      const s = splashes[splashCursor++ % maxSplashes];
      s.p.copy(point).addScaledVector(n, 0.02); s.life = 1.5; s.radius = radius * .4;
      s.velocity.set((Math.random() - 0.5) * 0.9, 0.65 + Math.random() * 0.6, (Math.random() - 0.5) * 0.9);
    }
  }
  function hitNormal(hit) { nm.getNormalMatrix(hit.object.matrixWorld); return normal.copy(hit.normal || hit.face.normal).applyMatrix3(nm).normalize(); }
  // Thin intermittent runoff under the front edge of the awning. Falling
  // droplets have their own geometry hits, so they stop at the step/pavement.
  const drips = Array.from({ length: 24 }, () => ({ p: new THREE.Vector3(), y: 0, floor: 0.2, hit: null, velocity: 0, wait: Math.random() * 1.7 }));
  const dripGeo = new THREE.BufferGeometry(), dripPositions = new Float32Array(drips.length * 6);
  dripGeo.setAttribute('position', new THREE.BufferAttribute(dripPositions, 3).setUsage(THREE.DynamicDrawUsage));
  const dripMesh = new THREE.LineSegments(dripGeo, new THREE.LineBasicMaterial({ color: '#bcd3dc', transparent: true, opacity: 0.45 })); dripMesh.frustumCulled = false; scene.add(dripMesh);
  drips.forEach((d, i) => {
    d.p.set(-1.35 + (i / (drips.length - 1)) * 5.4, 2.78, 1.99);
    ray.set(d.p, down); ray.far = 4;
    const hit = ray.intersectObjects(colliders, false)[0]; d.floor = hit ? hit.point.y : 0; d.hit = hit || null;
  });
  // A few initial circles make the still frame read as rain immediately.
  for (let i = 0; i < 65; i++) {
    temp.set((Math.random() - 0.5) * 16, 0.005, 3 + Math.random() * 8);
    impact(temp, up);
    rings[(ringCursor - 1) % maxRings].life *= Math.random();
  }

  function update(dt) {
    time += dt; groundMat.uniforms.clock.value = time;
    const count = rain === 0 ? 0 : Math.floor(220 + rain * (maxDrops - 220));
    for (let i = 0; i < count; i++) {
      const p = particles[i];
      if (p.pendingRespawn && dt > 0) spawn(p);
      const distance = p.velocity * dt;
      p.p.addScaledVector(p.dir, distance); p.travelled += distance;
      if (!p.pendingRespawn && p.travelled >= p.distance) {
        if (p.hit && dt > 0) {
          impact(p.hit.point, hitNormal(p.hit), p.hit.point.y > 2.7, p.radius);
          surfaceWater.deposit(p.hit, p.radius);
          p.p.copy(p.hit.point); p.travelled = p.distance;
        }
        // Keep the final stroke at the contact for one rendered frame.
        // Respawning immediately made a drop look as if it vanished in midair.
        p.pendingRespawn = true;
      }
      const o = i * 3;
      // The entire ribbon ends at the first collision, never beyond a roof.
      temp.copy(p.p).addScaledVector(p.dir, -Math.min(p.len, p.travelled));
      tails[o] = temp.x; tails[o + 1] = temp.y; tails[o + 2] = temp.z;
      heads[o] = p.p.x; heads[o + 1] = p.p.y; heads[o + 2] = p.p.z;
      styles[i * 2] = p.opacity; styles[i * 2 + 1] = p.width;
    }
    rainGeo.instanceCount = count;
    rainGeo.attributes.head.needsUpdate = rainGeo.attributes.tail.needsUpdate = rainGeo.attributes.style.needsUpdate = true;
    let ri = 0;
    for (const r of rings) {
      if (r.life <= 0) continue; r.life -= dt;
      const progress = THREE.MathUtils.clamp(1 - r.life / r.duration, 0, 1);
      dummy.position.copy(r.p); dummy.quaternion.setFromUnitVectors(up, r.n);
      const radius = 0.012 + progress * r.size;
      dummy.scale.setScalar(radius);
      // Per-instance colour fades instead of popping off at the end.
      dummy.updateMatrix(); ringMesh.setMatrixAt(ri, dummy.matrix);
      ringMesh.setColorAt(ri++, new THREE.Color().setScalar((1 - progress) * 0.8));
    }
    ringMesh.count = ri; ringMesh.instanceMatrix.needsUpdate = true;
    if (ringMesh.instanceColor) ringMesh.instanceColor.needsUpdate = true;
    let si = 0;
    for (const s of splashes) {
      if (s.life <= 0) continue;
      splashStart.copy(s.p);
      s.life -= dt; s.velocity.y -= 9.8 * dt; s.p.addScaledVector(s.velocity, dt);
      const splashHit = dt > 0 ? surfaceWater.cast(splashStart, s.p) : null;
      if (splashHit) {
        surfaceWater.deposit(splashHit, s.radius); s.life = 0; continue;
      }
      const o = si++ * 6;
      temp.copy(s.p).addScaledVector(s.velocity, -0.048);
      splashPositions[o] = temp.x; splashPositions[o + 1] = temp.y; splashPositions[o + 2] = temp.z;
      splashPositions[o + 3] = s.p.x; splashPositions[o + 4] = s.p.y; splashPositions[o + 5] = s.p.z;
    }
    splashGeo.setDrawRange(0, si * 2); splashGeo.attributes.position.needsUpdate = true;
    let di = 0;
    for (const d of drips) {
      if (rain === 0) { d.wait = 0.1; continue; }
      d.wait -= dt;
      if (d.wait > 0) continue;
      if (d.y <= d.floor) {
        if (d.velocity > 0 && dt > 0) {
          temp.set(d.p.x, d.floor + 0.01, d.p.z); impact(temp, up, true);
          if (d.hit) surfaceWater.deposit(d.hit, .002 * DROPLET_SIZE_MULTIPLIER);
        }
        d.y = 2.78; d.velocity = 0.4; d.wait = Math.random() * (1.9 - rain); continue;
      }
      d.velocity += dt * 9.8; d.y -= d.velocity * dt;
      const o = di++ * 6;
      dripPositions[o] = d.p.x; dripPositions[o + 1] = Math.max(d.floor, d.y); dripPositions[o + 2] = d.p.z;
      dripPositions[o + 3] = d.p.x; dripPositions[o + 4] = Math.min(2.78, d.y + 0.075); dripPositions[o + 5] = d.p.z;
    }
    dripGeo.setDrawRange(0, di * 2); dripGeo.attributes.position.needsUpdate = true;
    surfaceWater.step(dt); waterView.update(camera);
    if (closeup) {
      const active = surfaceWater.drops.filter(d => d.active).length;
      text('#waterCount', active + ' / 150 капель · плавное испарение');
    }
  }
  on('#rainAmt', 'input', e => {
    rain = +e.currentTarget.value; text('#rainValue', Math.round(rain * 100) + '%');
    text('#weatherLabel', rain === 0 ? 'Дождь закончился' : rain > 0.75 ? 'Ливень за окном' : rain < 0.3 ? 'Едва слышная морось' : 'Тихо, без спешки');
  });
  on('#windAmt', 'input', e => {
    wind = +e.currentTarget.value;
    // Recast remaining paths from the current positions when the wind changes.
    for (const p of particles) { p.dir.set(wind * 0.55, -1, 0.035).normalize(); trace(p); }
  });
  on('#pause', 'click', e => {
    paused = !paused; const button = e.currentTarget;
    button.textContent = paused ? '▶' : 'Ⅱ';
    button.setAttribute('aria-pressed', String(paused)); button.setAttribute('aria-label', paused ? 'Продолжить дождь' : 'Приостановить дождь');
  });
  on('#reset', 'click', home);
  on('#detail', 'click', () => {
    if (closeup) { home(); return; }
    closeup = true; document.body.classList.add('detail-view');
    controls.target.set(1.35, 2.975, 1.952);
    camera.position.set(1.51, 3.13, 2.43);
    controls.update();
    text('#detail', '← Вся улица');
  });
  on('#full', 'click', async e => {
    const button = e.currentTarget;
    try { if (document.fullscreenElement) await document.exitFullscreen(); else await document.documentElement.requestFullscreen(); }
    catch { button.title = 'Браузер не разрешил полный экран'; }
  });
  addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.fov = innerWidth < 600 ? 49 : 39; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); rainMaterial.uniforms.viewport.value.set(innerWidth, innerHeight); });
  renderer.domElement.addEventListener('webglcontextlost', e => { e.preventDefault(); $('#error').hidden = false; $('#error').textContent = 'Графический контекст потерян. Обновите страницу для восстановления.'; });
  update(0); renderer.render(scene, camera); $('#status').hidden = true;
  let previous = performance.now();
  function frame(now) {
    const dt = Math.min((now - previous) / 1000, 0.045); previous = now;
    controls.update(); update(paused ? 0 : dt); renderer.render(scene, camera); requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}
