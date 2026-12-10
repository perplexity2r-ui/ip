import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../vendor/three.module.js';
import { SurfaceDroplets, createGrowingDropletMesh, sampleDropletRadius } from '../surface-water.js';

function object(geometry, y = 0) {
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial());
  mesh.position.y = y; mesh.updateMatrixWorld(true);
  return mesh;
}
function setup(colliders) { return new SurfaceDroplets(colliders, { capacity: 24, random: () => 0.5 }); }
function topHit(sim, x = 0, z = 0) {
  const hit = sim.cast(new THREE.Vector3(x, 3, z), new THREE.Vector3(x, -1, z));
  assert.ok(hit, 'test ray must hit the actual geometry'); return hit;
}
function advance(sim, seconds) { for (let i = 0; i < seconds * 60; i++) sim.step(1 / 60); }

test('millimetre-scale bead stays pinned to a horizontal surface', () => {
  const plane = object(new THREE.BoxGeometry(2, .1, 2));
  const sim = setup([plane]);
  const bead = sim.deposit(topHit(sim), .0025), start = bead.point.clone();
  advance(sim, 4);
  assert.ok(bead.active && bead.attached);
  assert.ok(bead.point.distanceTo(start) < 1e-8);
  assert.equal(bead.radius, .0025);
});

test('bead follows a tilted contact plane instead of falling through it', () => {
  const slope = object(new THREE.BoxGeometry(2, .04, 2), .8);
  slope.rotation.z = .45; slope.userData.waterAdhesion = .3; slope.updateMatrixWorld(true);
  const sim = setup([slope]);
  const bead = sim.deposit(topHit(sim), .003), start = bead.point.clone();
  advance(sim, 3);
  assert.ok(bead.attached);
  assert.ok(bead.point.x < start.x - .015, 'must run downhill');
  const local = slope.worldToLocal(bead.point.clone());
  assert.ok(Math.abs(local.y - .02) < 1e-5, 'contact must remain on the mesh');
});

test('curved geometry changes normals while the bead moves', () => {
  const sphere = object(new THREE.SphereGeometry(1, 48, 32), 1.1);
  sphere.userData.waterAdhesion = .05;
  const sim = setup([sphere]);
  const bead = sim.deposit(topHit(sim, .55), .003);
  const startNormal = bead.normal.clone();
  advance(sim, 3);
  assert.ok(bead.attached);
  assert.ok(bead.normal.distanceTo(startNormal) > .02);
  const radial = bead.point.clone().sub(sphere.position).length();
  assert.ok(Math.abs(radial - 1) < .006, 'contact should follow the triangulated sphere');
});

test('sharp edge releases a bead and the falling bead hits the floor', () => {
  const slope = object(new THREE.BoxGeometry(.3, .02, .3), .7);
  slope.rotation.z = .5; slope.userData.waterAdhesion = .05; slope.updateMatrixWorld(true);
  const floor = object(new THREE.BoxGeometry(5, .1, 5), -.06);
  const sim = setup([slope, floor]);
  const bead = sim.deposit(topHit(sim, -.1), .003);
  advance(sim, 7);
  assert.ok(sim.stats.detached > 0);
  assert.ok(bead.active && bead.attached, 'the next impact must leave a bead too');
  assert.equal(bead.object, floor);
  assert.ok(sim.stats.landed > 0);
});

test('coalescence preserves volume and never merges different meshes', () => {
  const a = object(new THREE.BoxGeometry(2, .1, 2));
  const b = object(new THREE.BoxGeometry(2, .1, 2));
  const sim = setup([a, b]);
  const hit = topHit(sim);
  const first = sim.deposit(hit, .002), second = sim.deposit(hit, .003);
  const other = sim.deposit({ ...hit, object: b }, .002);
  const volume = first.volume + second.volume;
  sim.merge();
  assert.equal(sim.stats.merged, 1);
  assert.ok(Math.abs(first.volume - volume) < 1e-15);
  assert.ok(Math.abs(first.radius ** 3 - volume) < 1e-15);
  assert.equal(second.active, false);
  assert.equal(other.active, true);
});

test('pause freezes bead positions, age and merging', () => {
  const sim = setup([object(new THREE.BoxGeometry(2, .1, 2))]);
  const bead = sim.deposit(topHit(sim)); const point = bead.point.clone();
  sim.step(0);
  assert.equal(bead.age, 0);
  assert.equal(sim.stats.merged, 0);
  assert.deepEqual(bead.point, point);
});

test('free slots accept impacts on every material, including the ground', () => {
  const ground = object(new THREE.BoxGeometry(20, .1, 20));
  ground.userData.keepDroplets = false; // old scene configuration must not discard impacts
  const sim = new SurfaceDroplets([ground], { capacity: 100, random: () => .5 });
  const radii = [];
  for (let i = 0; i < 80; i++) {
    const hit = topHit(sim, -4 + i * .1);
    const radius = .0015 + i * .00001;
    const bead = sim.deposit(hit, radius);
    assert.ok(bead.active && bead.attached);
    assert.equal(bead.object, ground);
    assert.equal(bead.radius, radius, 'retain the impacting particle radius');
    radii.push(radius);
  }
  assert.equal(sim.stats.deposited, 80);
  assert.equal(sim.drops.filter(d => d.active).length, 80, 'growth must not overwrite the first impacts');
  assert.ok(Math.abs(sim.drops.reduce((sum, d) => sum + (d.active ? d.volume : 0), 0) - radii.reduce((sum, r) => sum + r ** 3, 0)) < 1e-15);
});

test('strict default limit counts attached and detached droplets without overwriting', () => {
  const plane = object(new THREE.BoxGeometry(2, .1, 2));
  const sim = new SurfaceDroplets([plane], { random: () => .5 });
  const hit = topHit(sim);
  const first = sim.deposit(hit, .002);
  const point = first.point.clone();
  for (let i = 1; i < 1000; i++) sim.deposit(hit, .003);
  assert.equal(sim.drops.length, 150);
  assert.equal(sim.drops.filter(d => d.active).length, 150);
  assert.equal(sim.stats.deposited, 150);
  assert.equal(sim.stats.skipped, 850);
  assert.equal(first.radius, .002);
  assert.deepEqual(first.point, point);
  sim.detach(first);
  assert.equal(sim.deposit(hit), null, 'falling droplets still occupy a slot');
  assert.equal(sim.drops.filter(d => d.active).length, 150);
});

test('bead smoothly evaporates, then its slot becomes reusable', () => {
  const plane = object(new THREE.BoxGeometry(2, .1, 2));
  const sim = new SurfaceDroplets([plane], { capacity: 1, random: () => .5 });
  const hit = topHit(sim), bead = sim.deposit(hit, .004);
  advance(sim, 5);
  assert.equal(bead.radius, .004, 'initial retention interval');
  assert.equal(sim.deposit(hit), null);
  advance(sim, 3);
  assert.ok(bead.active);
  assert.ok(Math.abs(bead.radius - .002) < 1e-9, 'half radius halfway through drying');
  assert.ok(Math.abs(bead.volume - bead.radius ** 3) < 1e-15);
  advance(sim, 3);
  assert.equal(bead.active, false);
  assert.equal(bead.radius, 0);
  assert.equal(sim.stats.evaporated, 1);
  assert.equal(sim.deposit(hit, .003), bead, 'only expired slots are reused');
  assert.equal(bead.radius, .003);
  assert.equal(bead.evaporationAge, 0);
});

test('pause freezes evaporation as well as movement', () => {
  const sim = setup([object(new THREE.BoxGeometry(2, .1, 2))]);
  const bead = sim.deposit(topHit(sim), .004);
  advance(sim, 7);
  const radius = bead.radius, volume = bead.volume, clock = bead.evaporationAge;
  for (let i = 0; i < 100; i++) sim.step(0);
  assert.equal(bead.radius, radius);
  assert.equal(bead.volume, volume);
  assert.equal(bead.evaporationAge, clock);
});

test('landing on another surface does not reset the evaporation clock', () => {
  const sim = setup([object(new THREE.BoxGeometry(2, .1, 2))]);
  const hit = topHit(sim), bead = sim.deposit(hit, .004);
  advance(sim, 7);
  const clock = bead.evaporationAge, radius = bead.radius;
  sim.attach(bead, hit, radius);
  assert.equal(bead.evaporationAge, clock);
  advance(sim, 4);
  assert.equal(bead.active, false);
});

test('contact age does not replace the independent evaporation clock', () => {
  const plane = object(new THREE.BoxGeometry(2, .1, 2));
  const sim = setup([plane]); const bead = sim.deposit(topHit(sim), .0025);
  sim.detach(bead); bead.point.set(4, -1, 0); bead.age = 200;
  sim.step(1 / 60);
  assert.ok(bead.active && !bead.attached);
  assert.ok(bead.point.y < -1);
  assert.equal(bead.radius, .0025);
});

test('GPU buffer growth retains matrices and releases only the old instance buffer', () => {
  const scene = new THREE.Scene();
  const geometry = new THREE.SphereGeometry(1, 8, 6);
  const material = new THREE.MeshBasicMaterial();
  const instances = createGrowingDropletMesh(scene, geometry, material, 2);
  const original = instances.mesh;
  const transform = new THREE.Matrix4().makeTranslation(1, 2, 3);
  original.setMatrixAt(0, transform); original.count = 1;
  let released = 0, assetsReleased = 0;
  original.addEventListener('dispose', () => released++);
  geometry.addEventListener('dispose', () => assetsReleased++);
  material.addEventListener('dispose', () => assetsReleased++);
  const grown = instances.ensureCapacity(150);
  assert.notEqual(grown, original);
  assert.ok(grown.instanceMatrix.count >= 150);
  assert.equal(grown.count, 1);
  const retained = new THREE.Matrix4(); grown.getMatrixAt(0, retained);
  assert.deepEqual(retained, transform);
  assert.deepEqual(scene.children, [grown]);
  assert.equal(released, 1);
  assert.equal(assetsReleased, 0);
  assert.equal(instances.ensureCapacity(5), grown);
  instances.dispose(); geometry.dispose(); material.dispose();
  assert.equal(scene.children.length, 0);
});


test('droplet radii include successive 25, 25, 15 and 25 percent size increases', () => {
  for (const random of [0, .25, .5, .75, 1]) {
    assert.ok(Math.abs(sampleDropletRadius(() => random) - (.0015 + random * .002) * 1.25 * 1.25 * 1.15 * 1.25) < 1e-15);
  }
  const sim = new SurfaceDroplets([object(new THREE.BoxGeometry(2, .1, 2))], { random: () => .5 });
  assert.ok(Math.abs(sim.deposit(topHit(sim)).radius - .0025 * 1.25 * 1.25 * 1.15 * 1.25) < 1e-15);
});
