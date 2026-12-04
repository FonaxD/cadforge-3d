import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';

export const $ = (id) => document.getElementById(id);
export const scene = new THREE.Scene();
const container = $('viewport');

const camera = new THREE.PerspectiveCamera(45, (container.clientWidth || 800) / (container.clientHeight || 600), 1, 2000);
camera.position.set(105, 90, 125);

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setSize(container.clientWidth || 800, container.clientHeight || 600);
container.appendChild(renderer.domElement);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;

scene.add(new THREE.GridHelper(260, 26, 0x1E3A8A, 0x1E293B));
scene.add(new THREE.AmbientLight(0xffffff, 0.85));
const l1 = new THREE.DirectionalLight(0xffffff, 1.2);
l1.position.set(120, 180, 120);
scene.add(l1);

window.addEventListener('resize', () => {
  if (!container) return;
  camera.aspect = container.clientWidth / container.clientHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(container.clientWidth, container.clientHeight);
});

export const matBlue = new THREE.MeshStandardMaterial({ color: 0x38BDF8, roughness: 0.35, side: THREE.DoubleSide });
export const matTeal = new THREE.MeshStandardMaterial({ color: 0x2DD4BF, roughness: 0.35, side: THREE.DoubleSide });

let forgeEffect = null;
let forgeStartedAt = 0;

export function startForgeEffect(statusText = 'Разогреваем горн...') {
  if (forgeEffect) scene.remove(forgeEffect.group);

  const group = new THREE.Group();
  const anvilMat = new THREE.MeshStandardMaterial({
    color: 0x26354d,
    metalness: 0.82,
    roughness: 0.22,
    transparent: true,
    opacity: 0.92
  });
  const anvil = new THREE.Mesh(new THREE.BoxGeometry(62, 12, 34), anvilMat);
  anvil.position.y = 6;
  group.add(anvil);

  const top = new THREE.Mesh(new THREE.BoxGeometry(74, 4, 38), anvilMat);
  top.position.y = 13;
  group.add(top);

  const crystalMat = new THREE.MeshStandardMaterial({
    color: 0xffc75f,
    emissive: 0xff8a26,
    emissiveIntensity: 1.8,
    metalness: 0.72,
    roughness: 0.12,
    transparent: true,
    opacity: 0.96
  });
  const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(11, 0), crystalMat);
  crystal.position.y = 58;
  crystal.name = 'forgeCrystal';
  group.add(crystal);

  const ringMat = new THREE.MeshBasicMaterial({
    color: 0x67d8ff,
    transparent: true,
    opacity: 0.48,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  const rings = [];
  for (let i = 0; i < 3; i++) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(20 + i * 10, 0.65, 8, 48), ringMat.clone());
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 15;
    ring.visible = false;
    ring.name = 'shockRing';
    group.add(ring);
    rings.push(ring);
  }

  const sparkPositions = [];
  const sparkColors = [];
  for (let i = 0; i < 90; i++) {
    sparkPositions.push(0, 15, 0);
    sparkColors.push(1, i % 2 ? 0.55 : 0.25, i % 3 ? 0.12 : 0.35);
  }
  const sparkGeometry = new THREE.BufferGeometry();
  sparkGeometry.setAttribute('position', new THREE.Float32BufferAttribute(sparkPositions, 3));
  sparkGeometry.setAttribute('color', new THREE.Float32BufferAttribute(sparkColors, 3));
  const sparks = new THREE.Points(
    sparkGeometry,
    new THREE.PointsMaterial({
      size: 1.8,
      vertexColors: true,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    })
  );
  sparks.name = 'forgeSparks';
  group.add(sparks);

  const flash = new THREE.PointLight(0xffb15f, 0, 180);
  flash.position.y = 18;
  flash.name = 'forgeFlash';
  group.add(flash);

  scene.add(group);
  forgeEffect = { group, crystal, rings, sparks, flash };
  forgeStartedAt = performance.now();

  const progress = document.getElementById('forgeProgress');
  if (progress) {
    progress.textContent = statusText;
    progress.classList.remove('hidden');
  }
}

export function updateForgeProgress(statusText) {
  const progress = document.getElementById('forgeProgress');
  if (progress) progress.textContent = statusText;
}

export function stopForgeEffect() {
  if (forgeEffect) {
    scene.remove(forgeEffect.group);
    forgeEffect.group.traverse(object => {
      if (object.geometry) object.geometry.dispose();
      if (object.material && !Array.isArray(object.material)) object.material.dispose();
    });
  }
  forgeEffect = null;
  document.getElementById('forgeProgress')?.classList.add('hidden');
}

export function exportSTL(obj, name) {
  if (!obj) return;
  const res = new STLExporter().parse(obj, { binary: true });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([res], { type: 'application/octet-stream' }));
  a.download = name;
  a.click();
}

function animate() {
  requestAnimationFrame(animate);
  if (forgeEffect) {
    const elapsed = (performance.now() - forgeStartedAt) / 1000;
    const cycle = elapsed % 1.15;
    const impact = cycle > 0.86;
    forgeEffect.crystal.position.y = impact ? 22 + (0.86 - cycle) * 32 : 58 - Math.max(0, cycle - 0.15) * 31;
    forgeEffect.crystal.rotation.x += 0.035;
    forgeEffect.crystal.rotation.y += 0.055;

    if (impact) {
      forgeEffect.flash.intensity = 12;
      forgeEffect.rings.forEach((ring, index) => {
        ring.visible = true;
        ring.scale.setScalar(0.65 + (cycle - 0.86) * 6 + index * 0.12);
        ring.material.opacity = Math.max(0, 0.5 - (cycle - 0.86) * 2.5);
      });
      const positions = forgeEffect.sparks.geometry.attributes.position;
      for (let i = 0; i < positions.count; i++) {
        const angle = i * 2.399;
        const spread = 8 + ((cycle - 0.86) / 0.29) * (18 + (i % 7) * 2);
        positions.setXYZ(i, Math.cos(angle) * spread, 17 + (i % 11) * (cycle - 0.86) * 24, Math.sin(angle) * spread);
      }
      positions.needsUpdate = true;
      forgeEffect.sparks.material.opacity = 1;
    } else {
      forgeEffect.flash.intensity = 0;
      forgeEffect.rings.forEach(ring => { ring.visible = false; });
      forgeEffect.sparks.material.opacity *= 0.84;
    }
  }
  controls.update();
  renderer.render(scene, camera);
}
animate();

