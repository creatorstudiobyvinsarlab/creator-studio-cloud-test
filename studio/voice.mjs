import { PublicError } from './public-error.mjs';
import { Readable } from 'node:stream';
import { importMedia } from './media.mjs';

export const narrationLanguages = new Map([
  ['auto', 'Detect from script'], ['en-US', 'American English'], ['en-GB', 'British English'],
  ['en-IN', 'Indian English'], ['en-AU', 'Australian English'], ['ta-IN', 'Tamil'],
  ['te-IN', 'Telugu'], ['hi-IN', 'Hindi'], ['ml-IN', 'Malayalam'], ['kn-IN', 'Kannada'],
]);
export const narrationVoices = new Map([
  ['Kore', 'Kore (female, firm)'], ['Sulafat', 'Anya (female, warm)'],
  ['Charon', 'Charon (male, informative)'], ['Puck', 'Puck (male, upbeat)'],
]);

export async function generateGeminiVoiceover(projects, projectId, script, apiKey, voice = 'Kore', language = 'auto') {
  if (!narrationVoices.has(voice) || !narrationLanguages.has(language)) throw new PublicError('Choose a listed voice and language.');
  const content = { type: 'text', text: script };
  if (language !== 'auto') {
    const locale = narrationLanguages.get(language);
    content.annotations = [{ type: 'speech_metadata', style: `Read the script verbatim with natural ${locale} pronunciation and accent.` }];
  }
  const request = () => fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
    method: 'POST',
    redirect: 'error',
    headers: { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'gemini-3.8-flash-tts',
      input: [{ type: 'user_input', content: [content] }],
      response_format: { type: 'audio' },
      generation_config: { speech_config: [{ voice }] },
    }),
    signal: AbortSignal.timeout(90000),
  });
  let response;
  try {
    response = await request();
    if (response.status === 503) {
      await response.body?.cancel();
      await new Promise(resolve => setTimeout(resolve, 1000));
      response = await request();
    }
  } catch {
    throw new PublicError('Gemini is taking longer than expected or could not connect. Your script was saved. Try again.');
  }
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    const reasons = new Set(['API_KEY_INVALID', 'API_KEY_EXPIRED', 'API_KEY_SERVICE_BLOCKED',
      'API_KEY_IP_ADDRESS_BLOCKED', 'API_KEY_HTTP_REFERRER_BLOCKED', 'SERVICE_DISABLED',
      'BILLING_DISABLED', 'ACCESS_TOKEN_SCOPE_INSUFFICIENT']);
    const reason = Array.isArray(payload?.error?.details)
      ? payload.error.details.find(detail => reasons.has(detail?.reason))?.reason : null;
    const messages = {
      400: 'Gemini rejected the request. Check that your Gemini API key is valid and try a shorter script.',
      401: 'Google did not accept the credentials for this voice request.',
      403: 'Gemini denied access. Check the key and project permissions in Google AI Studio.',
      404: 'Google could not find the requested model or endpoint for this project.',
      429: 'Gemini reached a quota or rate limit. Check your Google AI Studio project limits.',
    };
    const message = messages[response.status] ?? 'Gemini could not generate the voiceover.';
    throw new PublicError(`Gemini TTS HTTP ${response.status}${reason ? ' (' + reason + ')' : ''}. ${message}`);
  }
  const result = await response.json();
  const audio = result.steps?.filter((step) => step.type === 'model_output')
    .flatMap((step) => step.content ?? []).findLast((part) => part.type === 'audio');
  if (typeof audio?.data !== 'string' || !audio.data) {
    throw new PublicError('Gemini returned no audio. Try a shorter narration script.');
  }
  return await importMedia(
    Readable.from([Buffer.from(audio.data, 'base64')]), projects, projectId,
    `AI voiceover (Gemini) ${voiceTimestamp()}.wav`,
  );
}

function voiceTimestamp() {
  return new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-');
}

const quotaErrors = {
  credit_balance_exhausted: 'The API account for this key has no credits remaining. Check OpenAI API Billing.',
  organization_spend_limit_exceeded: 'The OpenAI API organization reached its spend limit. Check organization limits.',
  project_spend_limit_exceeded: 'The OpenAI API project reached its spend limit. Check project limits.',
  organization_usage_limit_exceeded: 'The OpenAI API organization reached its approved usage limit. Check organization limits.',
  insufficient_quota: 'The API account for this key has insufficient quota. Check OpenAI API Billing and usage limits.',
};

async function rateLimitMessage(response) {
  const payload = await response.json().catch(() => null);
  const { code, type } = payload?.error ?? {};
  if (Object.hasOwn(quotaErrors, code)) return quotaErrors[code];
  if (type === 'insufficient_quota') return quotaErrors.insufficient_quota;
  if (type === 'rate_limit_error' || code === 'rate_limit_exceeded' || code === 'slow_down' || response.headers.has('retry-after')) {
    const retryAfter = response.headers.get('retry-after');
    if (/^\d+$/.test(retryAfter ?? '')) return `OpenAI temporarily rate-limited this request. Try again in ${retryAfter} seconds.`;
    return 'OpenAI temporarily rate-limited this request. Wait briefly before retrying.';
  }
  return 'OpenAI rejected the request with HTTP 429 without a specific reason. Check API Billing and limits before retrying.';
}

export async function generateVoiceover(projects, projectId, script, apiKey) {
  const response = await fetch('https://api.openai.com/v1/audio/speech', {
    method: 'POST',
    redirect: 'error',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'gpt-4o-mini-tts',
      voice: 'coral',
      input: script,
      response_format: 'mp3',
    }),
    signal: AbortSignal.timeout(90000),
  });
  if (response.status === 429) throw new PublicError(await rateLimitMessage(response));
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    const messages = {
      401: 'OpenAI rejected the API key. Check it and restart Creator Studio.',
      403: 'The OpenAI project does not have access to voice generation.',
    };
    throw new PublicError(messages[response.status] ?? 'OpenAI could not generate the voiceover. Try again.');
  }
  const audio = Readable.fromWeb(response.body);
  try {
    return await importMedia(audio, projects, projectId, `AI voiceover ${voiceTimestamp()}.mp3`);
  } finally {
    audio.destroy();
  }
}
