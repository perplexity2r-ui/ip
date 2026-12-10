# Little weather / Water studies

Three independent real-time browser scenes:

- `rain.html` + `rain.js` + `rain.css`: an anime-inspired rainy evening street,
  with a warm corner shop, cool vending light, cel shading and high-contrast urban rain.
- `index.html` + `water.glsl`: the original procedural ocean (WebGL 1).
- `smoke.html` + `smoke.glsl`: a standalone volumetric smoke & clouds shader (WebGL 1).
- `rain.glsl`: the original standalone 2D fragment shader, kept for reuse.
  This file is not used by the current 3D street scene.

## Run

```sh
python3 serve.py --port 8001
```

Open `http://localhost:8001/` for the rainy street, `/index.html` for water,
or `/smoke.html` for smoke & clouds.
Use HTTP instead of `file://`: the street scene uses JavaScript modules,
and `smoke.html` fetches `smoke.glsl`.
The server binds to `0.0.0.0` for live previews. No build, CDN or external
image/font assets are needed. Three.js 0.160.1 and OrbitControls are vendored
in `vendor/`, with the accompanying MIT license.

## Rain study

The street is made from local procedural geometry and canvas lettering, with
stepped toon lighting, ink edges, blue shadows and soft warm light halos.
The rain is deliberately illustrated, not glass-bead photorealism:

- Camera-facing instanced ribbon quads replace one-pixel WebGL lines.
  Shader-tapered tails, bright tips and stable CSS-pixel widths give the rain a
  sharper game-like silhouette. Fine and bold strokes vary in length, speed and
  opacity, with distance fade and warm local-light pickup.
- A drop raycasts its entire straight trajectory against actual scene triangles
  at spawn. It stops at the first surface: roofs, the awning, furniture, pavement
  or the road. Changing wind recasts the remaining trajectories.
- Impact rings expand along the hit surface normal; short ballistic splash arcs
  sweep against actual scene geometry and leave smaller water beads on landing.
- Intermittent drips fall from the awning edge onto the pavement/steps below.
- The wet street shader draws irregular puddles and moving, broken warm light
  amber and cyan reflections. Streaks near the shop and lamp pick up a warm tint.
- Controls: intensity (including zero), wind, pause, camera orbit/zoom, reset
  view and fullscreen. Pausing freezes the rain, runoff and water shimmer while
  the camera remains usable. The old laboratory UI has been replaced.

The latest visual direction uses Zenless Zone Zero as a user-provided style
reference for graphic urban rain; this is an original approximation, not a
recreation of its proprietary shaders or assets.

## Small surface droplets

`surface-water.js` adds an independent contact simulation to the stylized rain:

- Rain impacts can deposit water on every collider, including the road and
  puddles, while the fixed pool has a free slot. There is no material-based
  absorption exception. At the 150-droplet limit, new deposits are skipped until
  evaporation or coalescence frees a slot; active beads are never overwritten.
  Each falling particle carries its own 3.369140625–7.861328125 mm radius (successive 25%, 25%, 15% and 25% increases; 124.609375% larger than the initial size) into the deposited bead.
  The final rain stroke is rendered at its actual contact before respawning on
  the next simulation frame, so the transition does not disappear in midair.
  Secondary splash particles also sweep against geometry and deposit smaller
  beads when they land. Ground beads are flatter than beads on raised objects.
- Instanced physical water caps have IOR 1.333, transmission, thickness, smooth
  Fresnel highlights and a local procedural reflection environment. Their scale
  does not increase when the camera is far away: subpixel beads are culled only
  from rendering, not from the simulation.
- Contact pinning depends on size, contact age and a surface adhesion parameter.
  Gravity projected into the tangent drives runoff; each moved bead reprojects
  onto actual scene triangles, including neighboring meshes at seams.
- Normals change along curved surfaces. At sharp edges or missing support the
  bead detaches, falls under gravity and raycasts its swept path to the next
  surface. Nearby beads on the same mesh coalesce while preserving r³ volume.
- A metal rain rail on the awning demonstrates curved contacts and detachment.
  Click **«Капли вблизи»** for a macro view and **«← Вся улица»** to return.
- Some first-hit contacts are pre-rolled for immediate visibility. A maximum
  of **150 droplets total** are active, including attached and detached beads.
  Falling rain streaks and short splash VFX use independent rendering pools.
- Droplets retain their initial radius for about 4.5–7.5 seconds, then shrink
  smoothly to zero over 3–5 seconds. Lifetimes are staggered; the radius and r³
  volume decrease together, and expired slots can be reused by fresh impacts.
  Landing on another surface does not restart the evaporation timer.
- Turning off rain lets remaining droplets evaporate; pause freezes evaporation
  as well as movement. The macro counter shows the active count out of 150.
  The most recently selected droplet size and geometry response are unchanged.

This is an approximate real-time contact model, not a full fluid solver or
ray-traced renderer. Puddle reflections remain procedural; continuous films,
material absorption and exact surface-tension/CFD equations are not simulated.
Water refraction is screen-space transmission, with a procedural environment
for reflections. Colliders are static; moving geometry would require refreshing
bounds and retracing active drops.

## Smoke & clouds study

`smoke.glsl` is a standalone volumetric fragment shader (GLSL ES 1.00 /
WebGL 1, no textures), written independently of the other scenes: its own
3D value noise, its own raymarched lighting and its own filmic tonemap.
`smoke.html` is its demo page: it fetches `smoke.glsl`, compiles it with raw
WebGL and drives the uniforms below. The shader itself stays reusable alone.

- The view ray is marched through a volume slab; density at each sample
  comes from 4-octave 3D value-noise FBM with one level of domain warp
  (two cheap FBM channels bend the coordinates), so the billows churn
  instead of sliding as rigid blobs. A coverage threshold driven by
  `density` turns the same field into broken clouds, overcast or fog, and
  the slab edges fade out softly.
- Lighting is a real short light march toward `sunPos`: density is
  integrated along the sun direction and Beer-Lambert attenuates the
  scattering, giving self-shadowed interiors, lit sun-facing edges and a
  Henyey-Greenstein forward-scattering peak — the silver lining and the
  glow seen through thin smoke come out of the physics, not from painted
  gradients. Ambient light is tinted by the sky colours. `flash` boosts the
  sun term and washes the sky (which then transmits through the smoke).
- The smoke drifts with `wind`, rises slowly, and `turbulence` scales the
  warp; `speed` scales time (0 freezes the scene) and the cursor (`mouse`)
  pushes the smoke aside.
- Presets in the demo (Дым / Облака / Туман / Гроза) only change uniforms —
  sky and smoke colours, sun position, density, wind, turbulence, speed and
  whether lightning flashes are scheduled. Sliders override density, wind,
  turbulence, speed and light (a multiplier on the sun and scattered
  colours). The sun follows the cursor while it moves and eases back to the
  preset default when idle. Pause freezes simulation time (including
  flashes); fullscreen works as on the water page.

Uniforms: `res`, `time`, `mouse`, `sunPos`, `density`, `wind`, `turbulence`,
`speed`, `flash`, `smokeDark`, `smokeLight`, `bgTop`, `bgBottom`, `sunColor`.
Colours are HDR-friendly; the shader finishes with its own ACES filmic
tonemap and a gentle vignette.

## Asset revisions and verification

After editing `rain.js`, `rain.css` or `surface-water.js`, run
`python3 scripts/version_assets.py` (the leaf module is versioned before the entry point).
This writes content-hash query versions into `rain.html`, so static hosting
cannot reuse the old laboratory script with the new street UI. The preview
server also sends `Cache-Control: no-store` and disables conditional 304 replies.
Control bindings tolerate absent optional UI elements without aborting rendering.

Run cache/header/revision regression tests:

```sh
python3 -m unittest discover -s tests -v
node --test tests/surface-water.test.mjs
```

The contact tests cover flat pinning, downhill runoff, changing curved normals,
edge detachment/floor reattachment, volume-conserving coalescence, pause,
deposition on ground when space is available, radius preservation before drying,
smooth evaporation and slot reuse, pause during drying, a strict 150-droplet
budget without active-slot replacement, and a continuous evaporation clock
across reattachment. Instance-buffer helpers are also tested for correct resource
ownership. The macro view was rendered and exercised in Chromium.

JavaScript syntax: `node --input-type=module --check < rain.js`.
The scene was also rendered in headless Chromium with software WebGL, without
page or shader errors. Pause and zero-intensity controls were exercised;
the 390px mobile layout was checked for horizontal overflow. All local
HTML/CSS/module routes return HTTP 200 with appropriate MIME types.
