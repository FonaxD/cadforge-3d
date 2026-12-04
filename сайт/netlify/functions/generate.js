export const config = {
  path: '/api/generate'
};

const PROVIDERS = {
  sf3d: 'https://stabilityai-stable-fast-3d.hf.space',
  trellis2: 'https://prithivmlmods-trellis-2-text-to-3d.hf.space',
  sketch2trellis: 'https://linoyts-sketch-to-3d.hf.space'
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

async function getApiInfo(baseUrl, headers) {
  let lastError = 'схема API недоступна';
  for (const path of ['/gradio_api/info', '/info']) {
    let response;
    try {
      response = await fetch(`${baseUrl}${path}`, { headers });
    } catch (error) {
      lastError = `${path}: ${error instanceof Error ? error.message : String(error)}`;
      continue;
    }
    const text = await response.text();
    if (!response.ok) {
      lastError = `${path}: HTTP ${response.status} ${response.statusText}: ${responseBodySummary(text)}`;
      continue;
    }

    let info;
    try {
      info = JSON.parse(text);
    } catch {
      lastError = `${path}: некорректный JSON: ${responseBodySummary(text)}`;
      continue;
    }
    if (info?.named_endpoints && Object.keys(info.named_endpoints).length) return info;
    lastError = `${path}: в схеме нет named_endpoints`;
  }
  throw new Error(`Не удалось прочитать схему Gradio: ${lastError}`);
}

function endpointParameters(endpoint) {
  return Array.isArray(endpoint?.parameters) ? endpoint.parameters : [];
}

function parameterName(parameter) {
  return `${parameter?.parameter_name || ''} ${parameter?.label || ''}`.toLowerCase();
}

function isImageParameter(parameter) {
  const component = String(parameter?.component || '').toLowerCase();
  const name = parameterName(parameter);
  if (/^(textbox|text|markdown)$/.test(component)) return false;
  if (/^(image|imageeditor|imageslider|gallery)$/.test(component)) return true;
  return /image|photo|picture|sketch|multiimages/.test(name);
}

function isPromptParameter(parameter) {
  const name = parameterName(parameter);
  if (/negative/.test(name)) return false;
  return /prompt|description|(^|\s)text(\s|$)/.test(name) ||
    (String(parameter?.component || '').toLowerCase() === 'textbox' && /input|idea|query/.test(name));
}

function endpointReturnsModel(endpoint) {
  return (endpoint?.returns || []).some(output => {
    const component = String(output?.component || '').toLowerCase();
    const shape = JSON.stringify(output?.type || {}).toLowerCase();
    return /model3d|downloadbutton|mesh/.test(component) || /\.glb|glb/.test(shape);
  });
}

function endpointReturnsImage(endpoint) {
  return (endpoint?.returns || []).some(output =>
    /^(image|gallery|imageslider)$/.test(String(output?.component || '').toLowerCase())
  );
}

function endpointNameScore(name) {
  const normalized = name.toLowerCase();
  if (/preprocess|reset|start_session|extract_gaussian/.test(normalized)) return -100;
  if (/image_to_3d|text_to_3d|generate|run_button|predict|infer|process/.test(normalized)) return 35;
  return 0;
}

function findModelEndpoint(info, imageAvailable) {
  return Object.entries(info.named_endpoints || {})
    .map(([name, endpoint]) => {
      if (/^\/?(update_|lambda(?:_|$)|start_session|preprocess|reset)/i.test(name)) return null;
      const parameters = endpointParameters(endpoint);
      const hasImage = parameters.some(isImageParameter);
      const hasPrompt = parameters.some(isPromptParameter);
      const isNamed3dMethod = /image_to_3d|text_to_3d/i.test(name);
      const needsImage = parameters.some(parameter =>
        isImageParameter(parameter) && parameter.parameter_has_default === false
      );
      if ((!hasImage && !hasPrompt) || (needsImage && !imageAvailable)) return null;
      if (!endpointReturnsModel(endpoint) &&
          endpointReturnsImage(endpoint) &&
          !isNamed3dMethod) return null;
      const score = (endpointReturnsModel(endpoint) ? 100 : 0) +
        (hasImage ? 40 : 0) + (hasPrompt ? 25 : 0) + endpointNameScore(name);
      return { name, endpoint, score };
    })
    .filter(Boolean)
    .sort((a, b) => b.score - a.score)[0] || null;
}

function findModelPostprocessEndpoint(info) {
  return Object.entries(info.named_endpoints || {})
    .map(([name, endpoint]) => {
      const parameters = endpointParameters(endpoint);
      if (!endpointReturnsModel(endpoint) ||
          parameters.some(parameter => isImageParameter(parameter) || isPromptParameter(parameter)) ||
          parameters.some(parameter => parameter.parameter_has_default === false)) return null;
      const score = (/extract_glb/i.test(name) ? 100 : 0) + endpointNameScore(name);
      return { name, endpoint, score };
    })
    .filter(Boolean)
    .sort((a, b) => b.score - a.score)[0] || null;
}

function imageValueForParameter(parameter, image) {
  if (!image) return parameter?.parameter_has_default ? parameter.parameter_default : null;
  const component = String(parameter?.component || '').toLowerCase();
  if (component === 'gallery' || /multiimages/.test(parameterName(parameter))) {
    return [{ image }];
  }
  if (component === 'imageslider') return [image, null];
  return image;
}

function buildRequestData(endpoint, prompt, image, provider) {
  return endpointParameters(endpoint).map(parameter => {
    if (isImageParameter(parameter)) return imageValueForParameter(parameter, image);
    if (isPromptParameter(parameter)) return prompt;
    if (provider === 'sf3d') {
      const name = String(parameter.parameter_name || '').toLowerCase();
      if (name === 'fr' || name === 'foreground_ratio') return 0.85;
      if (name === 'remesh_option') return 'None';
      if (name === 'vertex_count') return -1;
      if (name === 'texture_size') return 512;
    }
    if (parameter.parameter_has_default) return parameter.parameter_default;
    const component = String(parameter.component || '').toLowerCase();
    const type = String(parameter.type?.type || '').toLowerCase();
    if (component === 'checkbox' || type === 'boolean') return false;
    if (component === 'slider' || type === 'number') return 0;
    const choices = parameter.type?.enum || parameter.type?.choices;
    if (Array.isArray(choices) && choices.length) return choices[0];
    return null;
  });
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
  const { bytes, mimeType, filename } = image;
  const extension = mimeType.split('/')[1]?.replace(/[^a-z0-9]/gi, '') || 'jpg';
  const form = new FormData();
  form.append('files', new Blob([bytes], { type: mimeType }), filename || `reference.${extension}`);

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
  const uploadedFile = Array.isArray(uploaded)
    ? uploaded[0]
    : uploaded?.path || uploaded?.files?.[0];
  const path = typeof uploadedFile === 'string' ? uploadedFile : uploadedFile?.path;
  if (typeof path !== 'string' || !path) {
    throw new Error(`В ответе загрузки нет пути файла Gradio: ${responseBodySummary(responseText)}`);
  }
  return { path };
}

async function createReferenceImage(prompt, dataUrl) {
  if (dataUrl) {
    const match = dataUrl.match(/^data:(image\/[^;,]+);base64,([\s\S]+)$/i);
    if (!match) throw new Error('Референс должен быть изображением в формате DataURL');
    return {
      bytes: Uint8Array.from(atob(match[2]), character => character.charCodeAt(0)),
      mimeType: match[1],
      filename: `reference.${match[1].split('/')[1].replace(/[^a-z0-9]/gi, '') || 'jpg'}`
    };
  }

  const referencePrompt = `${prompt}, single 3d object isolated on pure white background, studio render`;
  const encodedPrompt = encodeURIComponent(referencePrompt);
  const pollinationsKey = process.env.POLLINATIONS_API_KEY;
  const url = pollinationsKey
    ? `https://gen.pollinations.ai/image/${encodedPrompt}?width=512&height=512&nologo=true`
    : `https://image.pollinations.ai/prompt/${encodedPrompt}?width=512&height=512&nologo=true`;
  const pollinationsHeaders = pollinationsKey
    ? { authorization: `Bearer ${pollinationsKey}` }
    : {};
  const response = await fetch(url, {
    headers: pollinationsHeaders,
    signal: AbortSignal.timeout(30000)
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Pollinations: HTTP ${response.status} ${response.statusText}: ${responseBodySummary(text)}`);
  }
  const mimeType = response.headers.get('content-type')?.split(';')[0] || '';
  if (!mimeType.startsWith('image/')) {
    throw new Error(`Pollinations вернул неожиданный тип данных: ${mimeType || 'неизвестно'}`);
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!bytes.length) throw new Error('Pollinations вернул пустое изображение');
  return { bytes, mimeType, filename: `reference.${mimeType.split('/')[1] || 'jpg'}` };
}

async function readEventStream(response) {
  const text = await response.text();
  let result = null;
  let complete = false;
  let hasEvent = false;
  let eventType = '';

  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('event:')) {
      eventType = trimmed.slice(6).trim().toLowerCase();
      hasEvent = true;
      continue;
    }
    const payload = trimmed.startsWith('data:') ? trimmed.slice(5).trim() : trimmed;
    try {
      const parsed = JSON.parse(payload);
      const failure = getResponseFailure(parsed);
      if (failure) throw new Error(failure);
      if (eventType === 'error') throw new Error(payload);
      result = parsed;
      if (eventType === 'complete') {
        complete = true;
        break;
      }
    } catch (error) {
      if (error instanceof Error && (getResponseFailure(parseJson(payload)) || eventType === 'error')) {
        throw new Error(`Gradio event ${eventType || 'error'}: ${error.message}`);
      }
    }
    eventType = '';
  }
  return { result, complete, hasEvent };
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
      if (value.startsWith('/gradio_api/file=')) return new URL(value, baseUrl).toString();
      if (/^\/?tmp\//.test(value)) return new URL(`/gradio_api/file=${value.startsWith('/') ? value : `/${value}`}`, baseUrl).toString();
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
    const url = typeof value.url === 'string' ? findGlbUrl(value.url, baseUrl) : null;
    if (url) return url;
    const path = typeof value.path === 'string' ? findGlbUrl(value.path, baseUrl) : null;
    if (path) return path;
    for (const item of Object.values(value)) {
      const url = findGlbUrl(item, baseUrl);
      if (url) return url;
    }
  }
  return null;
}

async function callEndpoint(baseUrl, headers, sessionHash, endpoint, prompt, image, provider, deadline) {
  const apiName = endpoint.name.replace(/^\/+/, '');
  const signal = AbortSignal.timeout(Math.max(1, deadline - Date.now()));
  const callResponse = await fetch(`${baseUrl}/gradio_api/call/${encodeURIComponent(apiName)}`, {
    method: 'POST',
    headers,
    signal,
    body: JSON.stringify({
      data: buildRequestData(endpoint.endpoint, prompt, image, provider),
      session_hash: sessionHash
    })
  });
  const callText = await callResponse.text();
  if (!callResponse.ok) {
    throw new Error(`POST /gradio_api/call/${apiName}: HTTP ${callResponse.status} ${callResponse.statusText}: ${responseBodySummary(callText)}`);
  }

  let payload;
  try {
    payload = JSON.parse(callText);
  } catch {
    throw new Error(`Вызов ${endpoint.name} вернул некорректный JSON: ${responseBodySummary(callText)}`);
  }
  const callFailure = getResponseFailure(payload);
  if (callFailure) throw new Error(`Вызов ${endpoint.name} завершился ошибкой: ${callFailure}`);
  if (!payload?.event_id) return payload;

  while (Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 1500));
    const eventResponse = await fetch(
      `${baseUrl}/gradio_api/call/${encodeURIComponent(apiName)}/${encodeURIComponent(payload.event_id)}`,
      { headers, signal }
    );
    if (!eventResponse.ok) {
      const text = await eventResponse.text();
      throw new Error(`GET Gradio event ${endpoint.name}: HTTP ${eventResponse.status} ${eventResponse.statusText}: ${responseBodySummary(text)}`);
    }
    const event = await readEventStream(eventResponse);
    if (event.complete || (!event.hasEvent && event.result !== null)) return event.result;
  }
  throw new Error(`Превышено время ожидания ответа от ${endpoint.name}`);
}

async function generateWithProvider(provider, prompt, image) {
  const baseUrl = PROVIDERS[provider];
  if (!baseUrl) throw new Error('Неизвестный провайдер');

  const headers = { 'content-type': 'application/json' };
  if (process.env.HF_TOKEN) headers.authorization = `Bearer ${process.env.HF_TOKEN}`;

  const imageFile = await uploadImage(baseUrl, image, headers);
  const info = await getApiInfo(baseUrl, headers);
  const sessionHash = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const deadline = Date.now() + 50000;
  const endpoint = findModelEndpoint(info, true);
  if (!endpoint) throw new Error('В Space не найден главный эндпоинт 3D-генерации');

  let result = await callEndpoint(baseUrl, headers, sessionHash, endpoint, prompt, imageFile, provider, deadline);
  let glbUrl = findGlbUrl(result, baseUrl);
  if (!glbUrl) {
    const postprocess = findModelPostprocessEndpoint(info);
    if (postprocess) {
      result = await callEndpoint(baseUrl, headers, sessionHash, postprocess, prompt, imageFile, provider, deadline);
      glbUrl = findGlbUrl(result, baseUrl);
    }
  }
  if (!glbUrl) throw new Error(`Метод ${endpoint.name} не вернул GLB-модель`);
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
  const image = typeof body.image === 'string' && body.image ? body.image : null;
  const provider = Object.hasOwn(PROVIDERS, body.provider) ? body.provider : 'auto';
  if (!prompt) return json(400, { ok: false, error: 'Добавьте описание модели' });

  let referenceImage;
  try {
    referenceImage = await createReferenceImage(prompt, image);
  } catch (error) {
    const detail = `Референс: ${error instanceof Error ? error.message : String(error)}`;
    console.error('[generate] Не удалось подготовить референс:', error);
    return json(502, { ok: false, fallback: true, error: detail, details: [detail] });
  }

  const providers = provider === 'auto' ? ['sf3d', 'trellis2', 'sketch2trellis'] : [provider];
  const errors = [];
  let lastError = 'Не удалось получить ответ от Hugging Face';
  for (const selectedProvider of providers) {
    try {
      const glbUrl = await generateWithProvider(selectedProvider, prompt, referenceImage);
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
