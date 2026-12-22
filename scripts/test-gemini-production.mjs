import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateGeminiVoiceover } from '../studio/voice.mjs';
import { PublicError } from '../studio/public-error.mjs';
import { probeGemini } from '../deployment/phase3-gemini/gemini-probe.mjs';

test('Gemini uses the configured free-tier speech model and sends the key only in a header',async t=>{
  const key='fixture-credential';
  const mock=t.mock.method(globalThis,'fetch',async (url,options)=>{
    assert.equal(url,'https://generativelanguage.googleapis.com/v1beta/interactions');
    assert.equal(options.headers['x-goog-api-key'],key);
    assert.equal(options.redirect,'error');
    assert.equal(options.body.includes(key),false);
    const body=JSON.parse(options.body);
    assert.equal(body.model,'gemini-3.8-flash-tts');
    assert.equal(body.response_format.type,'audio');
    assert.equal(body.generation_config.speech_config[0].voice,'Kore');
    assert.equal(body.input[0].content[0].text,'Synthetic narration');
    return Response.json({error:{message:key,details:[{reason:'API_KEY_INVALID'}]}},{status:403});
  });
  await assert.rejects(generateGeminiVoiceover(null,'test','Synthetic narration',key,'Kore','en-US'),error=>
    error instanceof PublicError && error.message.includes('HTTP 403') && !error.message.includes(key));
  assert.equal(mock.mock.callCount(),1);
});

test('Gemini quota errors and malformed responses are handled without fallback or credential disclosure',async t=>{
  const key='fixture-secret';
  const mock=t.mock.method(globalThis,'fetch',async()=>new Response(JSON.stringify({error:{message:key}}),{status:429}));
  await assert.rejects(generateGeminiVoiceover(null,'test','fixture',key),error=>
    error instanceof PublicError && /quota/.test(error.message) && !error.message.includes(key));
  assert.equal(mock.mock.callCount(),1);
  mock.mock.restore();
  t.mock.method(globalThis,'fetch',async()=>Response.json({steps:[{type:'model_output',content:[]}]}));
  await assert.rejects(generateGeminiVoiceover(null,'test','fixture',key),/returned no audio/);
});

test('cloud Gemini probe only runs when explicitly enabled',async()=>{
  assert.deepEqual(await probeGemini('unused',{GEMINI_API_KEY:'fixture'}),{status:'pending',model:'gemini-3.8-flash-tts'});
});
