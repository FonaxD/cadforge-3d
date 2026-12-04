export const config = {
  path: '/api/generate'
};

const PROVIDERS = {
  hunyuan: 'https://tencent-hunyuan3d-2.hf.space',
  trellis: 'https://microsoft-trellis.hf.space',
  triposr: 'https://stabilityai-triposr.hf.space'
};

const json = (statusCode, body) => new Response(JSON.stringify(body), {
  status: statusCode,
  headers: {
    'content-type': 'application/json; charset=utf-8',
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'POST, OPTIONS',
    'access-control-allow-headers': 'content-type, authorization'
  }
});

function findApiName(config) {
  const names = [];
  const dependencies = config?.dependencies || [];
  dependencies.forEach((dependency, index) => {
    if (dependency.api_name) names.push({ name: dependency.api_name, index });
  });
  Object.entries(config?.named_endpoints || {}).forEach(([name]) => names.push({ name, index: -1 }));

  const preferred = ['generate', 'submit', 'run', 'infer', 'predict', 'process', 'image'];
  names.sort((a, b) => {
    const rank = name => preferred.findIndex(part => name.toLowerCase().includes(part));
    const ar = rank(a.name);
    const br = rank(b.name);
    return (ar === -1 ? 99 : ar) - (br === -1 ? 99 : br);
  });
  return names.find(item => item.name)?.name || null;
}

function buildRequestData(config, apiName, prompt, image) {
  const dependencies = config?.dependencies || [];
  const dependency = dependencies.find(item => item.api_name === apiName);
  const inputIds = dependency?.inputs || [];
  const components = config?.components || [];
  const data = [];

  inputIds.forEach(inputId => {
    const component = components.find(item => item.id === inputId);
    const prop = component?.props || {};
    const type = component?.type || prop?.type || '';
    if (/textbox|text/i.test(type)) data.push(prompt);
    else if (/image|upload/i.test(type)) data.push(image || null);
    else if (/checkbox/i.test(type)) data.push(false);
    else if (/slider|number/i.test(type)) data.push(prop?.value ?? 0);
    else if (/dropdown|radio/i.test(type)) data.push(prop?.value ?? prop?.choices?.[0] ?? null);
    else data.push(prompt);
  });

  if (!data.length) data.push(prompt);
  return data;
}

async function readEventStream(response, baseUrl) {
  const text = await response.text();
  let glbUrl = null;

  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const payload = trimmed.startsWith('data:') ? trimmed.slice(5).trim() : trimmed;
    try {
      const parsed = JSON.parse(payload);
      glbUrl = findGlbUrl(parsed, baseUrl);
      if (glbUrl) return glbUrl;
    } catch {
      const match = payload.match(/https?:\/\/[^"' <>\s]+\.glb(?:\?[^"' <>\s]*)?/i);
      if (match) glbUrl = match[0];
      if (!glbUrl) {
        const fileMatch = payload.match(/\/file=[^"' <>\s]+\.glb(?:\?[^"' <>\s]*)?/i);
        if (fileMatch) glbUrl = new URL(fileMatch[0], baseUrl).toString();
      }
      if (glbUrl) return glbUrl;
    }
  }
  return glbUrl;
}

function findGlbUrl(value, baseUrl) {
  if (!value) return null;
  if (typeof value === 'string') {
    const match = value.match(/https?:\/\/[^"' <>\s]+\.glb(?:\?[^"' <>\s]*)?/i);
    if (match) return match[0];
    if (/\.glb(?:\?|$)/i.test(value)) {
      if (value.startsWith('/')) return new URL(value, baseUrl).toString();
      return value;
    }
    return null;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const url = findGlbUrl(item, baseUrl);
      if (url) return url;
    }
  } else if (typeof value === 'object') {
    for (const item of Object.values(value)) {
      const url = findGlbUrl(item, baseUrl);
      if (url) return url;
    }
  }
  return null;
}

async function generateWithProvider(provider, prompt, image) {
  const baseUrl = PROVIDERS[provider];
  if (!baseUrl) throw new Error('Неизвестный провайдер');

  const headers = { 'content-type': 'application/json' };
  if (process.env.HF_TOKEN) headers.authorization = `Bearer ${process.env.HF_TOKEN}`;

  const configResponse = await fetch(`${baseUrl}/config`, { headers });
  if (!configResponse.ok) throw new Error(`Нет доступа к пространству ${provider}`);
  const config = await configResponse.json();
  const apiName = findApiName(config);
  if (!apiName) throw new Error(`В пространстве ${provider} не найдено доступное API`);

  const data = buildRequestData(config, apiName, prompt, image);
  const callResponse = await fetch(`${baseUrl}/gradio_api/call/${encodeURIComponent(apiName)}`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ data })
  });

  let payload = await callResponse.json().catch(() => null);
  if (!callResponse.ok) throw new Error(`Пространство ${provider} отклонило запрос`);

  let glbUrl = payload ? findGlbUrl(payload, baseUrl) : null;
  const eventId = payload?.event_id;
  if (!glbUrl && eventId) {
    const deadline = Date.now() + 120000;
    while (Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 1500));
      const eventResponse = await fetch(`${baseUrl}/gradio_api/call/${encodeURIComponent(apiName)}/${encodeURIComponent(eventId)}`, { headers });
      if (!eventResponse.ok) continue;
      glbUrl = await readEventStream(eventResponse, baseUrl);
      if (glbUrl) break;
    }
  }

  if (!glbUrl) throw new Error(`Пространство ${provider} не вернуло GLB`);
  return glbUrl;
}

export default async function handler(request) {
  if (request.method === 'OPTIONS') return json(204, {});
  if (request.method !== 'POST') return json(405, { ok: false, error: 'Используйте POST-запрос' });

  let body;
  try {
    body = typeof request.json === 'function'
      ? await request.json()
      : JSON.parse(request.body || '{}');
  } catch {
    return json(400, { ok: false, error: 'Некорректный JSON' });
  }

  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
  const image = typeof body.image === 'string' ? body.image : null;
  const provider = Object.hasOwn(PROVIDERS, body.provider) ? body.provider : 'auto';
  if (!prompt) return json(400, { ok: false, error: 'Добавьте описание модели' });

  const providers = provider === 'auto' ? ['hunyuan', 'trellis', 'triposr'] : [provider];
  const errors = [];
  for (const selectedProvider of providers) {
    try {
      const glbUrl = await generateWithProvider(selectedProvider, prompt, image);
      return json(200, { ok: true, provider: selectedProvider, glbUrl });
    } catch (error) {
      errors.push(`${selectedProvider}: ${error.message}`);
    }
  }

  return json(502, { ok: false, error: 'Все нейросети Hugging Face недоступны', details: errors });
}
