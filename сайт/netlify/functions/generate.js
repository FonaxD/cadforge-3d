export const config = {
  path: '/api/generate'
};

const PROVIDERS = {
  trellis2: 'https://prithivmlmods-trellis-2-text-to-3d.hf.space',
  sf3d: 'https://stabilityai-stable-fast-3d.hf.space',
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

function findPromptImageEndpoint(info) {
  return Object.entries(info.named_endpoints || {})
    .map(([name, endpoint]) => {
      const parameters = endpointParameters(endpoint);
      if (!parameters.some(isPromptParameter) ||
          parameters.some(isImageParameter) ||
          !endpointReturnsImage(endpoint)) return null;
      return { name, endpoint, score: endpointNameScore(name) };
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

function buildRequestData(endpoint, prompt, image) {
  return endpointParameters(endpoint).map(parameter => {
    if (isImageParameter(parameter)) return imageValueForParameter(parameter, image);
    if (isPromptParameter(parameter)) return prompt;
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

async function readEventStream(response) {
  const text = await response.text();
  let result = null;
  let complete = false;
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
  return { result, complete };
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

function findImageFile(value) {
  if (!value) return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const file = findImageFile(item);
      if (file) return file;
    }
    return null;
  }
  if (typeof value !== 'object') return null;
  if (typeof value.path === 'string' &&
      /\.(png|jpe?g|webp|bmp)(?:\?|$)/i.test(value.path)) {
    return { path: value.path };
  }
  if (typeof value.url === 'string' &&
      /\.(png|jpe?g|webp|bmp)(?:\?|$)/i.test(value.url)) {
    return { path: value.url };
  }
  for (const item of Object.values(value)) {
    const file = findImageFile(item);
    if (file) return file;
  }
  return null;
}

async function callEndpoint(baseUrl, headers, sessionHash, endpoint, prompt, image) {
  const apiName = endpoint.name.replace(/^\/+/, '');
  const callResponse = await fetch(`${baseUrl}/gradio_api/call/${encodeURIComponent(apiName)}`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      data: buildRequestData(endpoint.endpoint, prompt, image),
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

  const deadline = Date.now() + 120000;
  while (Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 1500));
    const eventResponse = await fetch(
      `${baseUrl}/gradio_api/call/${encodeURIComponent(apiName)}/${encodeURIComponent(payload.event_id)}`,
      { headers }
    );
    if (!eventResponse.ok) {
      const text = await eventResponse.text();
      throw new Error(`GET Gradio event ${endpoint.name}: HTTP ${eventResponse.status} ${eventResponse.statusText}: ${responseBodySummary(text)}`);
    }
    const event = await readEventStream(eventResponse);
    if (event.complete || event.result !== null) return event.result;
  }
  throw new Error(`Превышено время ожидания ответа от ${endpoint.name}`);
}

async function generateWithProvider(provider, prompt, image) {
  const baseUrl = PROVIDERS[provider];
  if (!baseUrl) throw new Error('Неизвестный провайдер');

  const headers = { 'content-type': 'application/json' };
  if (process.env.HF_TOKEN) headers.authorization = `Bearer ${process.env.HF_TOKEN}`;

  const info = await getApiInfo(baseUrl, headers);
  const sessionHash = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  let imageFile = image ? await uploadImage(baseUrl, image, headers) : null;
  let endpoint = findModelEndpoint(info, Boolean(imageFile));

  if (!imageFile) {
    const imageTarget = findModelEndpoint(info, true);
    const targetNeedsImage = imageTarget && endpointParameters(imageTarget.endpoint).some(parameter =>
      isImageParameter(parameter) && parameter.parameter_has_default === false
    );
    const imageGenerator = findPromptImageEndpoint(info);
    if (targetNeedsImage && imageGenerator) {
      const generatedImage = await callEndpoint(baseUrl, headers, sessionHash, imageGenerator, prompt, null);
      imageFile = findImageFile(generatedImage);
      if (!imageFile) throw new Error(`${imageGenerator.name} не вернул файл изображения`);
      endpoint = imageTarget;
    }
  }

  if (!endpoint) throw new Error('В Space не найден метод 3D-генерации с подходящими входными параметрами');
  if (endpointParameters(endpoint.endpoint).some(parameter =>
    isImageParameter(parameter) && parameter.parameter_has_default === false) && !imageFile) {
    throw new Error(`Методу ${endpoint.name} требуется изображение`);
  }

  let result = await callEndpoint(baseUrl, headers, sessionHash, endpoint, prompt, imageFile);
  let glbUrl = findGlbUrl(result, baseUrl);
  if (!glbUrl) {
    const postprocess = findModelPostprocessEndpoint(info);
    if (postprocess) {
      result = await callEndpoint(baseUrl, headers, sessionHash, postprocess, prompt, imageFile);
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
  const image = typeof body.image === 'string' ? body.image : null;
  const provider = Object.hasOwn(PROVIDERS, body.provider) ? body.provider : 'auto';
  if (!prompt) return json(400, { ok: false, error: 'Добавьте описание модели' });

  const providers = provider === 'auto' ? ['trellis2', 'sf3d', 'sketch2trellis'] : [provider];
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
