import * as THREE from './vendor/three.module.js';

const UP = new THREE.Vector3(0, 1, 0);
const GRAVITY = new THREE.Vector3(0, -9.81, 0);

export const DROPLET_SIZE_MULTIPLIER = 2.24609375;
export const sampleDropletRadius = (random = Math.random) =>
  (0.0015 + random() * 0.002) * DROPLET_SIZE_MULTIPLIER;

/** Small water beads: millimetre-scale radii, contact pinning, normal-guided
 * runoff, coalescence and detached ballistic drops. Static triangle colliders.
 * This contact model is deliberately separate from the stylized falling rain. */
export class SurfaceDroplets {
  constructor(colliders, { capacity = 150, random = Math.random, evaporationDelay = 6, evaporationDuration = 4 } = {}) {
    this.random = random;
    this.evaporationDelay = Math.max(0, evaporationDelay);
    this.evaporationDuration = Math.max(0.01, evaporationDuration);
    this.colliders = colliders;
    this.bounds = new Map();
    for (const mesh of colliders) {
      mesh.updateWorldMatrix(true, false);
      this.bounds.set(mesh, new THREE.Box3().setFromObject(mesh).expandByScalar(0.002));
    }
    this.makeDrop = () => ({
      active: false, attached: true, object: null, point: new THREE.Vector3(),
      normal: new THREE.Vector3(), velocity: new THREE.Vector3(), radius: 0,
      volume: 0, age: 0, pinTime: 0, evaporationAge: 0, dryAfter: 0, dryingDuration: 1,
    });
    this.drops = Array.from({ length: Math.max(1, Math.floor(capacity)) }, this.makeDrop);
    this.stats = { deposited: 0, merged: 0, detached: 0, landed: 0, evaporated: 0, skipped: 0 };
    this.cursor = 0;
    this.mergeClock = 0;
    this.ray = new THREE.Raycaster();
    this.nm = new THREE.Matrix3();
    this.a = new THREE.Vector3(); this.b = new THREE.Vector3();
    this.dir = new THREE.Vector3(); this.tangent = new THREE.Vector3();
    this.contactNormal = new THREE.Vector3();
  }

  normalAt(hit, target) {
    this.nm.getNormalMatrix(hit.object.matrixWorld);
    return target.copy(hit.normal || hit.face.normal).applyMatrix3(this.nm).normalize();
  }

  cast(from, to) {
    this.dir.subVectors(to, from);
    const length = this.dir.length();
    if (length < 1e-9) return null;
    this.ray.set(from, this.dir.multiplyScalar(1 / length));
    this.ray.near = 0; this.ray.far = length;
    let closest = null;
    for (const mesh of this.colliders) {
      if (!this.ray.ray.intersectsBox(this.bounds.get(mesh))) continue;
      const hit = this.ray.intersectObject(mesh, false)[0];
      if (hit && (!closest || hit.distance < closest.distance)) closest = hit;
    }
    return closest;
  }

  allocate() {
    // Strict pool budget: never grow or abruptly overwrite a visible bead.
    // Slots become available through evaporation or physical coalescence.
    for (let i = 0; i < this.drops.length; i++) {
      const drop = this.drops[this.cursor++ % this.drops.length];
      if (!drop.active) return drop;
    }
    return null;
  }

  attach(drop, hit, radius) {
    drop.active = drop.attached = true;
    drop.object = hit.object;
    drop.point.copy(hit.point);
    this.normalAt(hit, drop.normal);
    drop.velocity.set(0, 0, 0);
    drop.radius = radius;
    drop.volume = radius ** 3;
    drop.age = 0;
    drop.pinTime = 0.3 + this.random() * 1.3;
    return drop;
  }

  deposit(hit, radius = sampleDropletRadius(this.random)) {
    const slot = this.allocate();
    if (!slot) { this.stats.skipped++; return null; }
    const drop = this.attach(slot, hit, radius);
    drop.evaporationAge = 0;
    // Slightly stagger evaporation so a group never vanishes all at once.
    drop.dryAfter = this.evaporationDelay * (.75 + this.random() * .5);
    drop.dryingDuration = this.evaporationDuration * (.75 + this.random() * .5);
    this.stats.deposited++;
    return drop;
  }

  detach(drop) {
    drop.attached = false;
    // Move the free drop's centre outside the surface before applying gravity.
    drop.point.addScaledVector(drop.normal, drop.radius + 0.0005);
    drop.velocity.addScaledVector(drop.normal, 0.006);
    this.stats.detached++;
  }

  step(dt) {
    if (dt <= 0) return;
    const steps = Math.max(1, Math.ceil(Math.min(dt, 0.06) / (1 / 90)));
    const h = Math.min(dt, 0.06) / steps;
    for (let step = 0; step < steps; step++) this.integrate(h);
    this.mergeClock += dt;
    if (this.mergeClock >= 0.16) { this.merge(); this.mergeClock = 0; }
  }

  integrate(dt) {
    for (const drop of this.drops) {
      if (!drop.active) continue;
      drop.age += dt;
      // Shrink continuously rather than deleting at the lifetime boundary.
      // The independent clock is not reset when a detached drop lands again.
      const before = 1 - THREE.MathUtils.clamp((drop.evaporationAge - drop.dryAfter) / drop.dryingDuration, 0, 1);
      drop.evaporationAge += dt;
      const after = 1 - THREE.MathUtils.clamp((drop.evaporationAge - drop.dryAfter) / drop.dryingDuration, 0, 1);
      if (after <= 0) {
        drop.radius = drop.volume = 0; drop.active = false;
        this.stats.evaporated++; continue;
      }
      if (after < before) {
        drop.radius *= after / before;
        drop.volume = drop.radius ** 3;
      }
      if (!drop.attached) {
        drop.velocity.addScaledVector(GRAVITY, dt);
        this.b.copy(drop.point).addScaledVector(drop.velocity, dt);
        const hit = this.cast(drop.point, this.b);
        if (hit) {
          this.attach(drop, hit, drop.radius); this.stats.landed++;
        } else {
          drop.point.copy(this.b);
        }
        continue;
      }
      if (drop.age < drop.pinTime) continue;
      // Tangential gravity, never vertical displacement through the object.
      this.tangent.copy(GRAVITY).addScaledVector(drop.normal, -GRAVITY.dot(drop.normal));
      const slope = this.tangent.length();
      const adhesion = drop.object.userData.waterAdhesion ?? 1;
      const pinning = 0.007 / drop.radius * adhesion * (drop.age > 12 ? 0.55 : 1);
      if (slope <= pinning && drop.velocity.lengthSq() < 1e-7) continue;
      if (slope > 1e-6) this.tangent.multiplyScalar(Math.max(0, 1 - pinning / slope));
      drop.velocity.addScaledVector(this.tangent, dt * 0.28);
      drop.velocity.addScaledVector(drop.normal, -drop.velocity.dot(drop.normal));
      drop.velocity.multiplyScalar(Math.exp(-8 * dt));
      if (drop.velocity.lengthSq() < 1e-10) continue;
      // Reproject onto the *actual* closest triangle, including a neighboring
      // mesh at seams. Smooth normals follow curves; sharp edges cause runoff.
      const probe = 0.008;
      this.a.copy(drop.point).addScaledVector(drop.velocity, dt).addScaledVector(drop.normal, probe);
      this.b.copy(this.a).addScaledVector(drop.normal, -probe * 2);
      const hit = this.cast(this.a, this.b);
      if (!hit) { this.detach(drop); continue; }
      this.normalAt(hit, this.contactNormal);
      if (this.contactNormal.dot(drop.normal) < 0.35 || this.contactNormal.y < -0.05) { this.detach(drop); continue; }
      drop.point.copy(hit.point);
      drop.normal.copy(this.contactNormal);
      drop.object = hit.object;
    }
  }

  merge() {
    const size = 0.018, cells = new Map();
    for (const drop of this.drops) {
      if (!drop.active || !drop.attached) continue;
      const p = drop.point;
      const x = Math.floor(p.x / size), y = Math.floor(p.y / size), z = Math.floor(p.z / size);
      let merged = false;
      for (let dx = -1; dx <= 1 && !merged; dx++) for (let dy = -1; dy <= 1 && !merged; dy++) for (let dz = -1; dz <= 1 && !merged; dz++) {
        const neighbors = cells.get(`${x + dx},${y + dy},${z + dz}`);
        if (!neighbors) continue;
        for (const other of neighbors) {
          if (!other.active || other.object !== drop.object || other.normal.dot(drop.normal) < 0.94) continue;
          const radius = Math.cbrt(other.volume + drop.volume);
          if (radius > 0.0085 * DROPLET_SIZE_MULTIPLIER || p.distanceToSquared(other.point) > ((other.radius + drop.radius) * 0.9) ** 2) continue;
          // Retain a valid contact anchor rather than averaging into curved mesh.
          other.velocity.multiplyScalar(other.volume).addScaledVector(drop.velocity, drop.volume).divideScalar(other.volume + drop.volume);
          other.volume += drop.volume; other.radius = radius;
          other.pinTime = Math.min(other.pinTime, other.age + 0.05);
          drop.active = false; this.stats.merged++; merged = true; break;
        }
      }
      if (!merged) {
        const key = `${x},${y},${z}`;
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push(drop);
      }
    }
  }
}

/** Grow instance buffers without dropping existing instances or leaking old GPU
 * buffers. Geometry and material are shared and remain owned by the caller. */
export function createGrowingDropletMesh(scene, geometry, material, capacity) {
  function make(count) {
    const result = new THREE.InstancedMesh(geometry, material, count);
    result.name = 'Small surface water droplets';
    result.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    result.frustumCulled = false; result.count = 0;
    return result;
  }
  let mesh = make(Math.max(1, capacity));
  scene.add(mesh);
  return {
    get mesh() { return mesh; },
    ensureCapacity(required) {
      if (required <= mesh.instanceMatrix.count) return mesh;
      const previous = mesh;
      mesh = make(Math.max(required, previous.instanceMatrix.count * 2));
      mesh.instanceMatrix.array.set(previous.instanceMatrix.array);
      mesh.instanceMatrix.needsUpdate = true;
      mesh.count = previous.count;
      scene.add(mesh); scene.remove(previous); previous.dispose();
      return mesh;
    },
    dispose() { scene.remove(mesh); mesh.dispose(); },
  };
}

/** Physical water shading stays separate from the scene's cel-shaded objects. */
export function createDropletRenderer(scene, renderer, simulation) {
  // Local reflection panorama: cool sky, a narrow white strip and warm/cyan
  // shop lights. Used only by water, not as a studio background for the scene.
  const canvas = document.createElement('canvas'); canvas.width = 512; canvas.height = 256;
  const ctx = canvas.getContext('2d');
  const sky = ctx.createLinearGradient(0, 0, 0, 256);
  sky.addColorStop(0, '#879fb5'); sky.addColorStop(0.5, '#293d50'); sky.addColorStop(1, '#0c1721');
  ctx.fillStyle = sky; ctx.fillRect(0, 0, 512, 256);
  ctx.fillStyle = '#f4fbff'; ctx.fillRect(100, 20, 9, 85);
  ctx.fillStyle = '#ffd29b'; ctx.fillRect(245, 91, 110, 23);
  ctx.fillStyle = '#70e5ed'; ctx.fillRect(410, 75, 17, 62);
  const panorama = new THREE.CanvasTexture(canvas);
  panorama.colorSpace = THREE.SRGBColorSpace;
  panorama.mapping = THREE.EquirectangularReflectionMapping;
  const pmrem = new THREE.PMREMGenerator(renderer);
  const environment = pmrem.fromEquirectangular(panorama);
  panorama.dispose(); pmrem.dispose();
  const material = new THREE.MeshPhysicalMaterial({
    color: '#f4fbff', roughness: 0.055, metalness: 0,
    transmission: 0.96, thickness: 0.006 * DROPLET_SIZE_MULTIPLIER, ior: 1.333,
    envMap: environment.texture, envMapIntensity: 1.35,
    clearcoat: 1, clearcoatRoughness: 0.045,
  });
  const geometry = new THREE.SphereGeometry(1, 16, 10);
  const instances = createGrowingDropletMesh(scene, geometry, material, simulation.drops.length);
  const dummy = new THREE.Object3D(), viewPoint = new THREE.Vector3(), ndc = new THREE.Vector3();
  return {
    get mesh() { return instances.mesh; },
    environment: environment.texture,
    update(camera) {
      const mesh = instances.ensureCapacity(simulation.drops.length);
      if (camera) camera.updateMatrixWorld();
      let count = 0;
      const focalPixels = camera ? renderer.domElement.clientHeight / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)) : 0;
      for (const drop of simulation.drops) {
        if (!drop.active) continue;
        // Do not enlarge millimetre beads into visible marbles at street scale.
        // Cull subpixel/offscreen instances; the contact simulation stays alive.
        if (camera) {
          viewPoint.copy(drop.point).applyMatrix4(camera.matrixWorldInverse);
          const depth = -viewPoint.z;
          if (depth < camera.near || drop.radius * focalPixels / depth < 0.3) continue;
          ndc.copy(viewPoint).applyMatrix4(camera.projectionMatrix);
          if (Math.abs(ndc.x) > 1.05 || Math.abs(ndc.y) > 1.05) continue;
        }
        dummy.position.copy(drop.point);
        dummy.quaternion.setFromUnitVectors(UP, drop.attached ? drop.normal : UP);
        const height = drop.attached ? (drop.object.userData.waterFlattening ?? 0.62) : 1;
        if (drop.attached) dummy.position.addScaledVector(drop.normal, drop.radius * 0.2);
        dummy.scale.set(drop.radius, drop.radius * height, drop.radius);
        dummy.updateMatrix(); mesh.setMatrixAt(count++, dummy.matrix);
      }
      mesh.count = count; mesh.instanceMatrix.needsUpdate = true;
    },
    dispose() { instances.dispose(); geometry.dispose(); material.dispose(); environment.dispose(); },
  };
}
