import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createGoogleAuthTest, openGoogleAuthTest } from '../deployment/phase4-google/auth-test.mjs';

const origin='https://creator-studio-cloud-test.onrender.com';
const credentials={clientId:'fixture.apps.googleusercontent.com',clientSecret:'fixture-private-secret',testEmail:'test@example.invalid'};

function response() {
  return { status:0,headers:{},body:'',setHeader(name,value){this.headers[name]=value;},writeHead(status,headers={}){this.status=status;Object.assign(this.headers,headers);},end(body=''){this.body=body;} };
}

test('production Google OAuth routes restrict origins and issue HTTPS PKCE transaction cookies',async()=>{
  const accounts={session:async()=>null,sessionBinding:()=>null,loginWithGoogle:()=>{throw Error('Unexpected login');},logout:async()=>{}};
  const probe=createGoogleAuthTest({accounts,origin,...credentials});
  const request=async(url,method='GET',headers={})=>{
    const result=response();
    await probe.handle({url,method,headers:{host:new URL(origin).host,...headers}},result);
    return result;
  };
  const anonymous=await request('/projects');
  assert.equal(anonymous.status,303);
  assert.equal(anonymous.headers.Location,'/login');
  assert.equal((await request('/auth/google','POST',{origin:'https://other.example'})).status,403);
  assert.equal((await request('/auth/google','GET')).status,405);
  assert.equal((await request('/auth/google/callback?state=fake&code=fake')).status,400);
  const start=await request('/auth/google','POST',{origin});
  assert.equal(start.status,303);
  const authorization=new URL(start.headers.Location);
  assert.equal(authorization.origin,'https://accounts.google.com');
  assert.equal(authorization.searchParams.get('redirect_uri'),origin+'/auth/google/callback');
  assert.equal(authorization.searchParams.get('scope'),'openid email');
  assert.equal(authorization.searchParams.get('code_challenge_method'),'S256');
  for(const flag of ['Secure','HttpOnly','SameSite=Lax']) assert.ok(start.headers['Set-Cookie'].includes(flag));
  assert.equal(start.headers['Cache-Control'],'no-store');
  assert.ok(!JSON.stringify(start.headers).includes(credentials.clientSecret));
  assert.equal((await request('/auth/google/callback?state='+authorization.searchParams.get('state')+'&code=fake')).status,400);
});

test('Google OAuth test is disabled until explicitly configured',async()=>{
  assert.equal(await openGoogleAuthTest({}),null);
  assert.equal(await openGoogleAuthTest({STUDIO_OAUTH_TEST_ON:'1'}),null);
});
