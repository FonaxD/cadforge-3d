const WORKER_URL = '/api/generate';

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { $, scene, exportSTL, startForgeEffect, updateForgeProgress, stopForgeEffect } from './core.js';

let currentUser = JSON.parse(localStorage.getItem('cadforge_user') || 'null');
let crystalCount = parseInt(localStorage.getItem('cadforge_crystals') || '0', 10);
let importedModel = null;
let referenceImage = null;
let isForging = false;
let forgePhase = 0;

function updateCrystals(delta = 0) {
  crystalCount += delta;
  localStorage.setItem('cadforge_crystals', String(crystalCount));
  const el = $('crystalCount');
  if (el) el.textContent = String(crystalCount);
  if ($('profileCrystalCount')) $('profileCrystalCount').textContent = String(crystalCount);
}

function updateProfile() {
  const name = $('userName');
  const avatar = $('userAvatar');
  if (currentUser) {
    if (name) name.textContent = currentUser.name;
    if (avatar) avatar.textContent = currentUser.name.charAt(0).toUpperCase();
  } else {
    if (name) name.textContent = 'Гость кузницы';
    if (avatar) avatar.textContent = 'К';
  }
  if ($('profileCrystalCount')) $('profileCrystalCount').textContent = String(crystalCount);
  if ($('profileStatus')) $('profileStatus').textContent = currentUser ? 'Кузнец' : 'Гость';
}

updateCrystals(0);
updateProfile();

const welcomeScreen = $('welcomeScreen');
if (!currentUser && welcomeScreen) welcomeScreen.classList.remove('hidden');
else if (currentUser && welcomeScreen) welcomeScreen.classList.add('hidden');
const googleLoginBtn = $('googleLoginBtn');
if (googleLoginBtn) {
  googleLoginBtn.onclick = () => {
    currentUser = { name: 'Кузнец Google', email: 'smith@gmail.com' };
    localStorage.setItem('cadforge_user', JSON.stringify(currentUser));
    updateCrystals(15);
    updateProfile();
    welcomeScreen?.classList.add('hidden');
    showToast('Профиль Google сохранён. Начислено 15 кристаллов.');
    $('profileModal')?.classList.add('hidden');
  };
}

let toastTimer = null;
function showToast(message) {
  const toast = $('toast');
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add('visible');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove('visible'), 3200);
}

function openCrystalShop() {
  updateProfile();
  $('crystalShopModal')?.classList.remove('hidden');
}

$('crystalPill')?.addEventListener('click', openCrystalShop);
$('crystalCount')?.closest('.crystal-pill')?.addEventListener('click', openCrystalShop);
$('closeCrystalShopModal')?.addEventListener('click', () => $('crystalShopModal')?.classList.add('hidden'));
$('navProBtn')?.addEventListener('click', openCrystalShop);
$('openProBtn')?.addEventListener('click', openCrystalShop);

document.querySelectorAll('.crystal-package').forEach(button => {
  button.addEventListener('click', () => {
    const amount = Number.parseInt(button.dataset.crystals || '0', 10);
    if (!amount) return;
    updateCrystals(amount);
    updateProfile();
    $('crystalShopModal')?.classList.add('hidden');
    showToast(`Пополнение выполнено: +${amount} кристаллов.`);
  });
});

$('userBadge')?.addEventListener('click', () => {
  updateProfile();
  $('profileModal')?.classList.remove('hidden');
});
$('closeProfileModal')?.addEventListener('click', () => $('profileModal')?.classList.add('hidden'));
$('profileLoginBtn')?.addEventListener('click', () => {
  $('profileModal')?.classList.add('hidden');
  if (!currentUser) welcomeScreen?.classList.remove('hidden');
  else {
    localStorage.removeItem('cadforge_user');
    currentUser = { name: 'Кузнец Google', email: 'smith@gmail.com' };
    localStorage.setItem('cadforge_user', JSON.stringify(currentUser));
    updateProfile();
    showToast('Профиль успешно переключён.');
  }
});
$('profileLogoutBtn')?.addEventListener('click', () => {
  localStorage.removeItem('cadforge_user');
  currentUser = null;
  updateProfile();
  $('profileModal')?.classList.add('hidden');
  welcomeScreen?.classList.remove('hidden');
  showToast('Вы вышли из профиля кузницы.');
});

function initLogoCanvas() {
  const canvas = $('logoCanvas');
  if (!canvas) return;
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
  renderer.setSize(canvas.width, canvas.height, false);
  const logoScene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, canvas.width / canvas.height, 0.1, 100);
  camera.position.set(0, 1.8, 6.5);
  logoScene.add(new THREE.AmbientLight(0xffffff, 1.15));
  const light = new THREE.DirectionalLight(0x67d8ff, 2.4);
  light.position.set(4, 5, 4);
  logoScene.add(light);

  const group = new THREE.Group();
  const anvil = new THREE.Mesh(
    new THREE.BoxGeometry(2.2, 0.42, 1.15),
    new THREE.MeshStandardMaterial({ color: 0x26344a, roughness: 0.28, metalness: 0.82 })
  );
  anvil.position.y = -0.55;
  group.add(anvil);

  const crystal = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.62, 0),
    new THREE.MeshStandardMaterial({
      color: 0xffca72,
      roughness: 0.12,
      metalness: 0.8,
      emissive: 0xd97706,
      emissiveIntensity: 0.35
    })
  );
  crystal.position.y = 0.48;
  group.add(crystal);
  logoScene.add(group);

  function animate() {
    requestAnimationFrame(animate);
    group.rotation.y += 0.009;
    if (isForging) {
      forgePhase += 0.19;
      crystal.position.y = 0.48 - Math.abs(Math.sin(forgePhase * 0.72)) * 0.42;
      if (forgePhase > 1.5 && forgePhase < 2.1) {
        light.intensity = 6;
        crystal.scale.setScalar(1.22);
      } else {
        light.intensity = 2.4;
        crystal.scale.setScalar(1);
      }
    } else {
      crystal.position.y = 0.48 + Math.sin(Date.now() * 0.003) * 0.1;
      crystal.scale.setScalar(1);
    }
    renderer.render(logoScene, camera);
  }
  animate();
}

function initWelcomeCanvas() {
  const canvas = $('welcomeCanvas');
  if (!canvas) return;
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
  renderer.setSize(canvas.width, canvas.height, false);
  const welcomeScene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, canvas.width / canvas.height, 0.1, 100);
  camera.position.set(0, 1.7, 6);
  welcomeScene.add(new THREE.AmbientLight(0xffffff, 1.35));
  const light = new THREE.DirectionalLight(0x67d8ff, 2.2);
  light.position.set(4, 5, 4);
  welcomeScene.add(light);
  const group = new THREE.Group();
  const crystal = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.9, 0),
    new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.18, emissive: 0x0284c7, emissiveIntensity: 0.55 })
  );
  crystal.position.y = 0.45;
  group.add(crystal);
  welcomeScene.add(group);
  function animate() {
    requestAnimationFrame(animate);
    group.rotation.y += 0.012;
    crystal.position.y = 0.45 + Math.sin(Date.now() * 0.004) * 0.16;
    renderer.render(welcomeScene, camera);
  }
  animate();
}

initLogoCanvas();
initWelcomeCanvas();
if ($('aiStatus')) $('aiStatus').textContent = 'Готов к работе в облаке';

export function triggerForgeAnimation() {
  isForging = true;
  forgePhase = 0;
  window.setTimeout(() => { isForging = false; }, 3800);
}

function switchAppView(viewName) {
  ['homeView', 'studioView', 'galleryView', 'marketView'].forEach(id => $(id)?.classList.add('hidden'));
  ['navHome', 'navStudio', 'navGallery', 'navMarket'].forEach(id => $(id)?.classList.remove('active'));
  if (viewName === 'home') {
    $('homeView')?.classList.remove('hidden');
    $('navHome')?.classList.add('active');
  } else if (viewName === 'studio') {
    $('studioView')?.classList.remove('hidden');
    $('navStudio')?.classList.add('active');
    window.dispatchEvent(new Event('resize'));
  } else if (viewName === 'gallery') {
    $('galleryView')?.classList.remove('hidden');
    $('navGallery')?.classList.add('active');
    loadSketchfabModels('all');
  } else if (viewName === 'market') {
    $('marketView')?.classList.remove('hidden');
    $('navMarket')?.classList.add('active');
    loadMarketItems();
  }
}

['navHome', 'navStudio', 'navGallery', 'navMarket'].forEach(id => {
  const button = $(id);
  if (!button) return;
  button.onclick = () => switchAppView(id.replace('nav', '').toLowerCase());
});

const proModal = $('proModal');
if ($('navProBtn') && proModal) $('navProBtn').onclick = openCrystalShop;
if ($('openProBtn') && proModal) $('openProBtn').onclick = openCrystalShop;
$('closeProBtn')?.addEventListener('click', () => proModal?.classList.add('hidden'));

const homePrompt = $('homePrompt');
$('homeGenBtn')?.addEventListener('click', () => {
  const text = homePrompt?.value.trim();
  if (!text) return;
  switchAppView('studio');
  if ($('aiPrompt')) $('aiPrompt').value = text;
  switchStudioTool('ai');
});

function switchStudioTool(tool) {
  const aiButton = $('toolAiBtn');
  const importButton = $('toolImportBtn');
  const aiPanel = $('aiForgePanel');
  const importPanel = $('importPanel');
  aiButton?.classList.toggle('active', tool === 'ai');
  importButton?.classList.toggle('active', tool === 'import');
  aiButton?.setAttribute('aria-selected', String(tool === 'ai'));
  importButton?.setAttribute('aria-selected', String(tool === 'import'));
  aiPanel?.classList.toggle('hidden', tool !== 'ai');
  importPanel?.classList.toggle('hidden', tool !== 'import');
  window.dispatchEvent(new Event('resize'));
}

$('toolAiBtn')?.addEventListener('click', () => switchStudioTool('ai'));
$('toolImportBtn')?.addEventListener('click', () => switchStudioTool('import'));

$('aiImageInput')?.addEventListener('change', event => {
  const file = event.target.files?.[0];
  if (!file) return;
  referenceImage = file;
  if ($('aiImageName')) $('aiImageName').textContent = file.name;
});

async function fileToDataUrl(file) {
  const image = typeof file === 'string' ? await createImageBitmap(await (await fetch(file)).blob()) : await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Не удалось подготовить canvas для сжатия референса.');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    const scale = Math.min(canvas.width / image.width, canvas.height / image.height);
    const width = image.width * scale;
    const height = image.height * scale;
    context.drawImage(image, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
    return canvas.toDataURL('image/jpeg', 0.82);
  } finally {
    image.close();
  }
}

async function loadGeneratedObject(response) {
  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/json') || contentType.includes('text/json')) {
    const data = await response.json();
    const modelUrl = data.modelUrl || data.url || data.glbUrl;
    if (!modelUrl) throw new Error(data.error || 'Бэкенд не вернул адрес 3D-модели.');
    const modelResponse = await fetch(modelUrl);
    if (!modelResponse.ok) throw new Error(`Не удалось загрузить модель: ${modelResponse.status}`);
    const buffer = await modelResponse.arrayBuffer();
    await loadGlbBuffer(buffer);
    return;
  }
  await loadGlbBuffer(await response.arrayBuffer());
}

async function loadGlbBuffer(buffer) {
  const loader = new GLTFLoader();
  const result = await loader.parseAsync(buffer, '');
  replaceSceneModel(result.scene);
  applyModelScale(result.scene);
}

function replaceSceneModel(model) {
  if (importedModel) {
    scene.remove(importedModel);
    importedModel.traverse(object => object.geometry?.dispose());
  }
  importedModel = model;
  scene.add(model);
}

function applyModelScale(model) {
  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model);
  if (box.isEmpty()) return;
  const size = box.getSize(new THREE.Vector3());
  const targetHeight = Number($('scaleH')?.value || 60);
  const scale = targetHeight / Math.max(size.y, 0.001);
  model.scale.multiplyScalar(scale);
  model.updateMatrixWorld(true);
  const scaledBox = new THREE.Box3().setFromObject(model);
  const center = scaledBox.getCenter(new THREE.Vector3());
  model.position.x -= center.x;
  model.position.z -= center.z;
  model.position.y -= scaledBox.min.y;
  model.updateMatrixWorld(true);
  if ($('addBasePlate')?.checked) addBasePlate(model);
}

function addBasePlate(model) {
  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  const plate = new THREE.Mesh(
    new THREE.BoxGeometry(Math.max(size.x, 10), 2, Math.max(size.z, 10)),
    new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.42, metalness: 0.18 })
  );
  plate.position.set(0, -1, 0);
  const prepared = new THREE.Group();
  prepared.add(model, plate);
  scene.remove(model);
  scene.add(prepared);
  importedModel = prepared;
}

function createDemoModel(prompt) {
  const text = prompt.toLowerCase();
  const group = new THREE.Group();
  const blue = new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.28, metalness: 0.18 });
  const gold = new THREE.MeshStandardMaterial({ color: 0xffca72, roughness: 0.22, metalness: 0.7 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.34, metalness: 0.45 });
  const includes = (...words) => words.some(word => text.includes(word));

  if (includes('шлем', 'каска', 'helmet')) {
    const shell = new THREE.Mesh(
      new THREE.SphereGeometry(22, 32, 20, 0, Math.PI * 2, 0, Math.PI * 0.62),
      dark
    );
    shell.position.y = 17;
    group.add(shell);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(21, 2, 8, 32), gold);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 13;
    group.add(rim);
    const noseGuard = new THREE.Mesh(new THREE.BoxGeometry(5, 23, 5), gold);
    noseGuard.position.set(0, 3, 19);
    group.add(noseGuard);
  } else if (includes('меч', 'клинок', 'sword', 'blade')) {
    const bladeShape = new THREE.Shape();
    bladeShape.moveTo(-5, 2);
    bladeShape.lineTo(-4, 55);
    bladeShape.lineTo(0, 68);
    bladeShape.lineTo(4, 55);
    bladeShape.lineTo(5, 2);
    bladeShape.closePath();
    const blade = new THREE.Mesh(
      new THREE.ExtrudeGeometry(bladeShape, { depth: 3, bevelEnabled: true, bevelSize: 1, bevelThickness: 1, bevelSegments: 2 }),
      blue
    );
    blade.position.z = -1.5;
    group.add(blade);
    const guard = new THREE.Mesh(new THREE.BoxGeometry(29, 5, 7), gold);
    guard.position.y = 1;
    group.add(guard);
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(3, 3, 18, 12), dark);
    grip.position.y = -10;
    group.add(grip);
    const pommel = new THREE.Mesh(new THREE.SphereGeometry(5, 12, 8), gold);
    pommel.position.y = -21;
    group.add(pommel);
  } else if (includes('кристалл', 'артефакт', 'crystal', 'gem')) {
    const points = [
      [0, 0, 0, 11, blue],
      [-13, 4, 3, 8, gold],
      [12, 5, -2, 9, blue],
      [2, 16, 1, 7, dark]
    ];
    points.forEach(([x, y, z, radius, material]) => {
      const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(radius, 0), material);
      crystal.position.set(x, y, z);
      crystal.rotation.set(0.25, x * 0.02, z * 0.03);
      group.add(crystal);
    });
  } else if (includes('шестер', 'механизм', 'gear')) {
    const gear = new THREE.Mesh(new THREE.CylinderGeometry(24, 24, 12, 32), dark);
    gear.rotation.x = Math.PI / 2;
    group.add(gear);
    for (let i = 0; i < 12; i++) {
      const angle = i * Math.PI * 2 / 12;
      const tooth = new THREE.Mesh(new THREE.BoxGeometry(8, 12, 6), gold);
      tooth.position.set(Math.cos(angle) * 27, Math.sin(angle) * 27, 0);
      tooth.rotation.z = angle;
      group.add(tooth);
    }
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(7, 7, 16, 24), gold);
    hub.rotation.x = Math.PI / 2;
    group.add(hub);
  } else if (includes('ваза', 'кубок', 'vase')) {
    const points = [
      new THREE.Vector2(6, 0),
      new THREE.Vector2(16, 10),
      new THREE.Vector2(20, 28),
      new THREE.Vector2(14, 48),
      new THREE.Vector2(22, 54),
      new THREE.Vector2(18, 58)
    ];
    const vase = new THREE.Mesh(new THREE.LatheGeometry(points, 48), blue);
    group.add(vase);
  } else if (includes('щит', 'броня', 'shield')) {
    const shape = new THREE.Shape();
    shape.moveTo(-25, -28);
    shape.quadraticCurveTo(-30, 18, 0, 32);
    shape.quadraticCurveTo(30, 18, 25, -28);
    shape.quadraticCurveTo(0, -40, -25, -28);
    const shield = new THREE.Mesh(
      new THREE.ExtrudeGeometry(shape, { depth: 6, bevelEnabled: true, bevelSize: 2, bevelThickness: 2, bevelSegments: 3 }),
      gold
    );
    shield.position.y = 30;
    group.add(shield);
  } else if (includes('башня', 'tower')) {
    const base = new THREE.Mesh(new THREE.CylinderGeometry(18, 22, 48, 12), dark);
    base.position.y = 24;
    group.add(base);
    const upper = new THREE.Mesh(new THREE.CylinderGeometry(14, 18, 30, 12), blue);
    upper.position.y = 63;
    group.add(upper);
    const roof = new THREE.Mesh(new THREE.ConeGeometry(19, 25, 12), gold);
    roof.position.y = 90;
    group.add(roof);
    for (let i = 0; i < 4; i++) {
      const windowMesh = new THREE.Mesh(new THREE.BoxGeometry(5, 13, 3), gold);
      const angle = i * Math.PI / 2;
      windowMesh.position.set(Math.cos(angle) * 18, 30, Math.sin(angle) * 18);
      windowMesh.rotation.y = -angle;
      group.add(windowMesh);
    }
  } else if (includes('пирамида', 'pyramid')) {
    const pyramid = new THREE.Mesh(new THREE.ConeGeometry(34, 58, 4), gold);
    pyramid.position.y = 29;
    pyramid.rotation.y = Math.PI / 4;
    group.add(pyramid);
  } else {
    const sculpture = new THREE.Mesh(new THREE.TorusKnotGeometry(18, 6, 180, 20), blue);
    sculpture.position.y = 28;
    sculpture.rotation.x = 0.3;
    group.add(sculpture);
  }

  scene.remove(importedModel);
  scene.add(group);
  importedModel = group;
  lastImportedObject = group.clone(true);
  applyModelScale(group);
  return importedModel;
}

$('forgeBtn')?.addEventListener('click', async () => {
  const prompt = $('aiPrompt')?.value.trim();
  const status = $('aiStatus');
  if (!prompt) {
    if (status) status.textContent = 'Опишите модель или загрузите референс-картинку.';
    return;
  }
  if (crystalCount < 5) {
    openCrystalShop();
    showToast('Недостаточно кристаллов: нужна генерация за 5 кристаллов.');
    if (status) status.textContent = 'Недостаточно кристаллов. Пополните баланс.';
    return;
  }
  updateCrystals(-5);

  const statuses = [
    'Разогреваем горн...',
    'Формируем полигоны...',
    'Закаляем модель под 3D-печать...'
  ];
  let statusIndex = 0;
  if (status) status.textContent = statuses[statusIndex];
  startForgeEffect(statuses[statusIndex]);
  triggerForgeAnimation();
  const statusTimer = window.setInterval(() => {
    statusIndex = (statusIndex + 1) % statuses.length;
    if (status) status.textContent = statuses[statusIndex];
    updateForgeProgress(statuses[statusIndex]);
  }, 1800);

  try {
    const image = referenceImage ? await fileToDataUrl(referenceImage) : null;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 160000);
    const responsePromise = fetch(WORKER_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt,
        image,
        provider: $('aiProviderSelect')?.value || 'auto'
      }),
      signal: controller.signal
    });

    await new Promise(resolve => window.setTimeout(resolve, 3600));
    let response;
    try {
      response = await responsePromise;
    } catch (error) {
      if (error.name === 'AbortError') throw new Error('Облачная генерация превысила лимит ожидания.');
      throw new Error(`Не удалось связаться с облачной функцией генерации: ${error.message}`);
    } finally {
      window.clearTimeout(timeout);
    }

    const payload = await response.json().catch(() => null);
    if (payload?.fallback) {
      if (payload.details?.length) console.warn('[AI generation] Hugging Face Space errors:', payload.details);
      createDemoModel(prompt);
      stopForgeEffect();
      if (status) {
        status.textContent = 'Не удалось получить облачную модель. На сцене создана демонстрационная модель по вашему описанию.';
      }
      showToast('Создана демонстрационная модель по вашему описанию.');
      return;
    }
    if (!response.ok) {
      if (payload?.details?.length) console.warn('[AI generation] Hugging Face Space errors:', payload.details);
      throw new Error(payload?.error || 'Не удалось выполнить облачную генерацию.');
    }
    if (!payload.ok || !payload.glbUrl) throw new Error(payload.error || 'Сервис не вернул GLB-модель.');

    const modelResponse = await fetch(payload.glbUrl);
    if (!modelResponse.ok) throw new Error('Не удалось загрузить .glb модель.');
    const buffer = await modelResponse.arrayBuffer();
    await loadGlbBuffer(buffer);
    stopForgeEffect();
    if (status) status.textContent = `Модель готова (${payload.provider || 'Hugging Face'})`;
    showToast('3D-модель загружена на сцену и готова к STL.');
  } catch (error) {
    updateCrystals(5);
    stopForgeEffect();
    console.warn('[AI generation] Request failed:', error);
    const message = error.name === 'AbortError'
      ? 'Генерация заняла слишком много времени. Попробуйте позже.'
      : 'Не удалось выполнить генерацию. Попробуйте позже.';
    if (status) status.textContent = message;
    showToast(message);
  } finally {
    window.clearInterval(statusTimer);
  }
});

$('scaleH')?.addEventListener('input', event => {
  if ($('valScaleH')) $('valScaleH').textContent = `${event.target.value} мм`;
  if (importedModel) reapplyImportedScale();
});
$('addBasePlate')?.addEventListener('change', reapplyImportedScale);

let lastImportedObject = null;
async function reapplyImportedScale() {
  if (!lastImportedObject) return;
  scene.remove(importedModel);
  const clone = lastImportedObject.clone(true);
  importedModel = clone;
  scene.add(clone);
  applyModelScale(clone);
}

$('localModelInput')?.addEventListener('change', async event => {
  const file = event.target.files?.[0];
  if (!file) return;
  const status = $('importStatus') || $('aiStatus');
  if (status) status.textContent = 'Импортируем ' + file.name + '...';
  try {
    const extension = file.name.split('.').pop()?.toLowerCase();
    let model;
    if (extension === 'stl') {
      const buffer = await file.arrayBuffer();
      const geometry = new STLLoader().parse(buffer);
      geometry.computeVertexNormals();
      model = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.38, metalness: 0.08 }));
    } else {
      const buffer = await file.arrayBuffer();
      const result = await new GLTFLoader().parseAsync(buffer, '');
      model = result.scene;
    }
    if (importedModel) {
      scene.remove(importedModel);
      importedModel.traverse(object => object.geometry?.dispose());
    }
    importedModel = model;
    lastImportedObject = model.clone(true);
    scene.add(model);
    applyModelScale(model);
    if (status) status.textContent = 'Модель загружена и масштабирована.';
  } catch (error) {
    if (status) status.textContent = 'Ошибка импорта: ' + error.message;
  }
});

$('dl5')?.addEventListener('click', () => {
  if (!importedModel) {
    const status = $('importStatus') || $('aiStatus');
    if (status) status.textContent = 'Сначала загрузите модель.';
    return;
  }
  triggerForgeAnimation();
  exportSTL(importedModel, 'prepared_model.stl');
});

const sketchfabModal = $('sketchfabModal');
let currentGalleryModel = null;
$('closeSketchfabModal')?.addEventListener('click', () => {
  sketchfabModal?.classList.add('hidden');
  $('sketchfabPlayerContainer')?.replaceChildren();
});
function openSketchfabModal(uid, title) {
  if (!sketchfabModal) return;
  currentGalleryModel = { uid, title, img: arguments[2] || '' };
  if ($('sketchfabModalTitle')) $('sketchfabModalTitle').textContent = title;
  if ($('sketchfabPlayerContainer')) {
    const iframe = document.createElement('iframe');
    iframe.src = `https://sketchfab.com/models/${encodeURIComponent(uid)}/embed?autostart=1&ui_theme=dark`;
    iframe.title = title;
    iframe.allow = 'autoplay; fullscreen; vr';
    iframe.setAttribute('allowfullscreen', '');
    $('sketchfabPlayerContainer').replaceChildren(iframe);
  }
  sketchfabModal.classList.remove('hidden');
}

$('useAsReferenceBtn')?.addEventListener('click', () => {
  if (!currentGalleryModel) return;
  referenceImage = currentGalleryModel.img || null;
  if ($('aiImageName')) $('aiImageName').textContent = currentGalleryModel.title;
  if ($('aiPrompt')) $('aiPrompt').value = currentGalleryModel.title;
  sketchfabModal?.classList.add('hidden');
  switchAppView('studio');
  switchStudioTool('ai');
  showToast('Модель добавлена как референс в ИИ-кузницу.');
});

$('importReferenceBtn')?.addEventListener('click', () => {
  if (!currentGalleryModel) return;
  sketchfabModal?.classList.add('hidden');
  switchAppView('studio');
  switchStudioTool('import');
  createDemoModel(currentGalleryModel.title);
  if ($('importStatus')) $('importStatus').textContent = 'Демо-модель сообщества готова к масштабированию.';
  showToast('Демо-модель загружена в подготовку.');
});

const fallbackModels = [
  { uid: '7a19266738914619a84518337a544605', title: 'Механический планетарный редуктор', author: 'CADForge Lab', cat: 'mech', img: 'https://picsum.photos/seed/gear/480/320' },
  { uid: '3b09228380e24177a411f1981cb6f224', title: 'Герметичный бокс с защёлками', author: 'MakerPro', cat: 'print', img: 'https://picsum.photos/seed/box/480/320' },
  { uid: '9d023192019241092831928301928301', title: 'Кибернетический робот-паук', author: 'SciFiArt', cat: 'char', img: 'https://picsum.photos/seed/robot/480/320' },
  { uid: '4a102938401928374650192837465019', title: 'Настенный органайзер', author: 'WorkshopHero', cat: 'print', img: 'https://picsum.photos/seed/org/480/320' },
  { uid: '5b203948501928374650192837465019', title: 'Архитектурная ваза «Волна»', author: 'DecorStudio', cat: 'decor', img: 'https://picsum.photos/seed/vase/480/320' },
  { uid: '6c304958601928374650192837465019', title: 'Коническая шестерня усиленная', author: 'Mechanic3D', cat: 'mech', img: 'https://picsum.photos/seed/gear2/480/320' }
];

function renderHomeCommunity() {
  const grid = $('homeCommunityGrid');
  if (!grid) return;
  grid.replaceChildren();
  fallbackModels.slice(0, 6).forEach(model => {
    const card = document.createElement('article');
    card.className = 'home-model-card';
    card.innerHTML = `<img src="${model.img}" alt="${model.title}" loading="lazy"><span>${model.title}</span>`;
    card.onclick = () => {
      openSketchfabModal(model.uid, model.title, model.img);
    };
    grid.appendChild(card);
  });
}

$('openCommunityFromHome')?.addEventListener('click', () => switchAppView('gallery'));
renderHomeCommunity();

async function loadSketchfabModels(category = 'all') {
  const grid = $('galleryGrid');
  if (!grid) return;
  grid.textContent = 'Загрузка моделей…';
  let models = [];
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 4500);
  try {
    const response = await fetch('https://api.sketchfab.com/v3/models?q=3d+print&sort_by=-likeCount&count=12', { signal: controller.signal });
    if (!response.ok) throw new Error('Sketchfab API недоступен');
    const data = await response.json();
    if (data.results) {
      models = data.results.map(model => ({
        uid: model.uid,
        title: model.name,
        author: model.user?.displayName || 'Sketchfab',
        cat: 'print',
        img: model.thumbnails?.images?.[0]?.url || 'https://picsum.photos/seed/sketchfab/480/320'
      }));
    }
  } catch (error) {
    console.warn('Локальная галерея Sketchfab:', error);
  } finally {
    window.clearTimeout(timeout);
  }
  if (!models.length) models = fallbackModels;
  const filtered = category === 'all' ? models : models.filter(model => model.cat === category);
  grid.replaceChildren();
  filtered.forEach(model => {
    const card = document.createElement('article');
    card.className = 'gallery-card';
    card.innerHTML = `<div class="gcard-img"><img src="${model.img}" alt="${model.title}" loading="lazy"></div><div class="gcard-body"><div class="gcard-title">${model.title}</div><div class="gcard-author">Автор: ${model.author}</div></div><div class="card-actions"><button class="card-action primary reference-action" type="button">Использовать как референс в ИИ</button><button class="card-action import-action" type="button">Импортировать в подготовку (.GLB / .STL)</button></div>`;
    card.onclick = () => openSketchfabModal(model.uid, model.title, model.img);
    card.querySelector('.reference-action').onclick = event => {
      event.stopPropagation();
      openSketchfabModal(model.uid, model.title, model.img);
      $('useAsReferenceBtn')?.click();
    };
    card.querySelector('.import-action').onclick = event => {
      event.stopPropagation();
      openSketchfabModal(model.uid, model.title, model.img);
      $('importReferenceBtn')?.click();
    };
    grid.appendChild(card);
  });
}

document.querySelectorAll('.filter-btn').forEach(button => {
  button.onclick = () => {
    document.querySelectorAll('.filter-btn').forEach(item => item.classList.remove('active'));
    button.classList.add('active');
    loadSketchfabModels(button.getAttribute('data-cat') || 'all');
  };
});

let marketItems = JSON.parse(localStorage.getItem('cadforge_market') || JSON.stringify([
  { id: 1, title: 'Корпус для Arduino Mega с крышкой', author: 'ElectronicsLab', price: 10, img: '📦' },
  { id: 2, title: 'Адаптер вытяжки 100 на 125 мм', author: 'VentMaster', price: 15, img: '🚰' },
  { id: 3, title: 'Набор винтовых зажимов', author: 'MechanicPro', price: 8, img: '🔩' },
  { id: 4, title: 'Держатель наушников под стол', author: 'DeskSetup', price: 12, img: '🎧' }
]));

function loadMarketItems() {
  const grid = $('marketGrid');
  if (!grid) return;
  grid.replaceChildren();
  marketItems.forEach(item => {
    const card = document.createElement('article');
    card.className = 'market-card';
    card.innerHTML = `<div class="mcard-img">${item.img || '✧'}</div><div class="mcard-info"><div class="mcard-title">${item.title}</div><div class="mcard-author">Автор: ${item.author}</div></div><div class="mcard-footer"><div class="mcard-price">✧ ${item.price} кристаллов</div><button class="buy-btn" type="button">Купить STL</button></div>`;
    card.querySelector('.buy-btn').onclick = () => {
      if (crystalCount < item.price) {
        alert('Недостаточно кристаллов на балансе.');
      } else {
        updateCrystals(-item.price);
        triggerForgeAnimation();
        alert(`Покупка успешна: ${item.title}`);
      }
    };
    grid.appendChild(card);
  });
}

const publishModal = $('publishModal');
$('openPublishModalBtn')?.addEventListener('click', () => publishModal?.classList.remove('hidden'));
$('closePublishModal')?.addEventListener('click', () => publishModal?.classList.add('hidden'));
$('confirmPublishBtn')?.addEventListener('click', () => {
  const title = $('pubTitle')?.value.trim() || 'Моя 3D модель';
  const author = $('pubAuthor')?.value.trim() || currentUser?.name || 'Кузнец';
  const price = parseInt($('pubPrice')?.value || '10', 10) || 10;
  marketItems.unshift({ id: Date.now(), title, author, price, img: '✧' });
  localStorage.setItem('cadforge_market', JSON.stringify(marketItems));
  publishModal?.classList.add('hidden');
  loadMarketItems();
  updateCrystals(10);
  alert('Модель опубликована! Начислено 10 кристаллов.');
});

$('openOrderBtn')?.addEventListener('click', () => $('orderModal')?.classList.remove('hidden'));
$('closeOrderBtn')?.addEventListener('click', () => $('orderModal')?.classList.add('hidden'));
document.querySelectorAll('.modal-bg').forEach(modal => {
  modal.addEventListener('click', event => {
    if (event.target === modal) modal.classList.add('hidden');
  });
});
