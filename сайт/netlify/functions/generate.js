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

function getResponseFailure(payload) {
  if (!payload || typeof payload !== 'object') return null;
  if (payload.error) {
    return typeof payload.error === 'string' ? payload.error : JSON.stringify(payload.error);
  }
  if (['error', 'failed'].includes(String(payload.status || '').toLowerCase())) {
    const detail = payload.message || payload.msg || payload;
    return typeof detail === 'string' ? detail : JSON.stringify(detail);
  }
  return null;
}

function responseBodySummary(text) {
  return text.trim().slice(0, 1500) || '(пустой ответ)';
}

async function uploadImage(baseUrl, image, headers) {
  const match = image.match(/^data:([^;,]+);base64,([\s\S]+)$/);
  if (!match) throw new Error('Референс должен быть изображением в формате data URL base64');

  const mimeType = match[1];
  const bytes = Uint8Array.from(atob(match[2]), character => character.charCodeAt(0));
  const extension = mimeType.split('/')[1]?.replace(/[^a-z0-9]/gi, '') || 'jpg';
  const form = new FormData();
  form.append('files', new Blob([bytes], { type: mimeType }), `reference.${extension}`);

  const uploadHeaders = {};
  if (headers.authorization) uploadHeaders.authorization = headers.authorization;
  const response = await fetch(`${baseUrl}/gradio_api/upload`, {
    method: 'POST',
    headers: uploadHeaders,
    body: form
  });
  const responseText = await response.text();
  if (!response.ok) {
    throw new Error(`Загрузка изображения: HTTP ${response.status} ${response.statusText}: ${responseBodySummary(responseText)}`);
  }

  let uploaded;
  try {
    uploaded = JSON.parse(responseText);
  } catch {
    throw new Error(`Загрузка изображения вернула некорректный JSON: ${responseBodySummary(responseText)}`);
  }
  const path = Array.isArray(uploaded)
    ? uploaded[0]
    : uploaded?.path || uploaded?.files?.[0];
  if (typeof path !== 'string' || !path) {
    throw new Error(`В ответе загрузки нет пути файла Gradio: ${responseBodySummary(responseText)}`);
  }
  return { path };
}

async function readEventStream(response, baseUrl) {
  const text = await response.text();
  let glbUrl = null;
  let eventType = '';

  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('event:')) {
      eventType = trimmed.slice(6).trim().toLowerCase();
      continue;
    }
    const payload = trimmed.startsWith('data:') ? trimmed.slice(5).trim() : trimmed;
    try {
      const parsed = JSON.parse(payload);
      const failure = getResponseFailure(parsed);
      if (failure) throw new Error(failure);
      if (eventType === 'error') throw new Error(payload);
      glbUrl = findGlbUrl(parsed, baseUrl);
      if (glbUrl) return glbUrl;
    } catch (error) {
      if (error instanceof Error && (getResponseFailure(parseJson(payload)) || eventType === 'error')) {
        throw new Error(`Gradio event ${eventType || 'error'}: ${error.message}`);
      }
      const match = payload.match(/https?:\/\/[^"' <>\s]+\.glb(?:\?[^"' <>\s]*)?/i);
      if (match) glbUrl = match[0];
      if (!glbUrl) {
        const fileMatch = payload.match(/\/file=[^"' <>\s]+\.glb(?:\?[^"' <>\s]*)?/i);
        if (fileMatch) glbUrl = new URL(fileMatch[0], baseUrl).toString();
      }
      if (glbUrl) return glbUrl;
    }
    eventType = '';
  }
  return glbUrl;
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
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
  if (!configResponse.ok) {
    const text = await configResponse.text();
    throw new Error(`GET /config: HTTP ${configResponse.status} ${configResponse.statusText}: ${responseBodySummary(text)}`);
  }
  const config = await configResponse.json();
  const apiName = findApiName(config);
  if (!apiName) throw new Error(`В пространстве ${provider} не найдено доступное API`);

  const imageFile = image ? await uploadImage(baseUrl, image, headers) : null;
  const data = buildRequestData(config, apiName, prompt, imageFile);
  const callResponse = await fetch(`${baseUrl}/gradio_api/call/${encodeURIComponent(apiName)}`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ data })
  });

  const callText = await callResponse.text();
  if (!callResponse.ok) {
    throw new Error(`POST /gradio_api/call/${apiName}: HTTP ${callResponse.status} ${callResponse.statusText}: ${responseBodySummary(callText)}`);
  }
  let payload;
  try {
    payload = JSON.parse(callText);
  } catch {
    throw new Error(`Вызов Gradio вернул некорректный JSON: ${responseBodySummary(callText)}`);
  }

  const callFailure = getResponseFailure(payload);
  if (callFailure) throw new Error(`Вызов Gradio завершился ошибкой: ${callFailure}`);
  let glbUrl = payload ? findGlbUrl(payload, baseUrl) : null;
  const eventId = payload?.event_id;
  if (!glbUrl && eventId) {
    const deadline = Date.now() + 120000;
    while (Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 1500));
      const eventResponse = await fetch(`${baseUrl}/gradio_api/call/${encodeURIComponent(apiName)}/${encodeURIComponent(eventId)}`, { headers });
      if (!eventResponse.ok) {
        const text = await eventResponse.text();
        throw new Error(`GET Gradio event: HTTP ${eventResponse.status} ${eventResponse.statusText}: ${responseBodySummary(text)}`);
      }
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
  let lastError = 'Не удалось получить ответ от Hugging Face';
  for (const selectedProvider of providers) {
    try {
      const glbUrl = await generateWithProvider(selectedProvider, prompt, image);
      return json(200, { ok: true, provider: selectedProvider, glbUrl });
    } catch (error) {
      lastError = `${selectedProvider}: ${error instanceof Error ? error.message : String(error)}`;
      console.error(`[generate] Hugging Face Space "${selectedProvider}" failed:`, error);
      errors.push(lastError);
    }
  }

  return json(502, {
    ok: false,
    fallback: true,
    error: lastError,
    details: errors
  });
}
