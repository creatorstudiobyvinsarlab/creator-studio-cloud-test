import { action, contactSection, faviconLinks, footer, header } from './public-view.mjs';

const clips = [['market', 'Night market'], ['griddle', 'On the griddle'], ['tacos', 'The final plate']];
const chapters = [
  ['Import', 'Everything starts with your media.', 'Bring your videos, images, and audio into one organized project workspace.'],
  ['Arrange', 'Your clips. Your sequence. Your story.', 'Arrange your footage and audio into a sequence that brings your ideas to life.'],
  ['Edit', 'Simple editing. Creative freedom.', 'Trim your footage, arrange clips, and refine your video with an intuitive editing workflow.'],
  ['Preview', 'See your video before it goes live.', 'Preview your sequence and make the final adjustments before exporting.'],
  ['Export', 'From footage to ready-to-share video.', 'Export your finished creation and get it ready for your audience.']
];
const photo = (id, alt = '') => `<img src="/welcome-media/${id}.webp" alt="${alt}" width="512" height="1024">`;
const clipStrip = () => clips.map(([id, label]) => `<span>${photo(id)}<small>${label}</small></span>`).join('');
const wave = '<div class="waveform" aria-hidden="true"></div>';

function player() {
  return `<div class="sample-player"><video controls playsinline preload="none" poster="/welcome-media/tacos.webp" src="/welcome-media/vertical.mp4" aria-label="Street Food Reel sample"></video>
    <div class="player-foot"><span>Street Food Reel</span><select aria-label="Sample video format"><option value="vertical">9:16 · Vertical</option><option value="landscape">16:9 · Landscape</option></select></div>
    <small role="status" hidden>Sample unavailable. Try the other format.</small></div>`;
}

function heroFilm() {
  return `<figure class="hero-film"><figcaption><span>Project walkthrough</span><span>Street Food Reel</span></figcaption>
    <div class="film-cover">${photo('market','Night market footage from the Street Food Reel')}<div class="film-title">Street<br><em>Food Reel</em></div>
    <div class="floating-shot">${photo('griddle')}<span>Griddle · Clip 02</span></div></div>
    <div class="hero-sequence"><div class="sequence-head"><b>Project / Videos</b><span>00:00 — 00:09</span></div><div class="strip">${clips.map(([id,label],i)=>`<a href="#step-4" data-seek="${i*3}" aria-label="Preview ${label}">${photo(id)}<small>${label}</small></a>`).join('')}</div>${wave}</div>
    <a class="watch" data-seek="0" href="#step-4"><span aria-hidden="true">▶</span> Play sample</a></figure>`;
}

function exportSettings() {
  return '<div class="settings"><b>Street Food Reel.mp4</b><span>MP4　·　1080p　·　9:16</span><div class="meter"><i></i></div><strong class="export-status">Your video is ready.</strong></div>';
}

function workspace() {
  return `<div class="machine"><div class="machine-top"><b>Street Food Reel</b><span>Sample project</span></div>
    <div class="canvas"><div class="folder-rail"><strong>Project media</strong><span>Videos</span><span>Images</span><span>Audio</span><small>↑ Upload</small></div>
    <div class="bin-extras">${photo('griddle')}<span>Griddle still.webp</span><b>♫　Gentle Motion.mp3</b></div>
    <div class="cut-monitor">${clips.map(([id])=>photo(id)).join('')}</div>
    <div class="cut-bed"><span>Sequence 01</span><b class="duration">00:09</b></div>
    ${clips.map(([id,name])=>`<div class="moving-shot">${photo(id)}<span>${name}</span></div>`).join('')}
    <div class="cut-wave">${wave}</div><div class="needle"></div>
    <div class="screen-slot"></div><div class="export-layer">${photo('tacos')}${exportSettings()}</div></div></div>`;
}

function still(index) {
  if (index === 3) return `<div class="player-home">${player()}</div>`;
  if (index === 4) return `<div class="still-export">${photo('tacos')}${exportSettings()}</div>`;
  if (index === 0) return `<div class="still-bin"><b>Street Food Reel</b><div>Videos　/　Images　/　Audio</div><div class="strip">${clipStrip()}</div><small>Griddle still.webp　·　Gentle Motion.mp3</small></div>`;
  return `<div class="still-cut">${photo(index === 1 ? 'market':'griddle')}<div class="sequence-head"><b>${index === 1 ? 'Sequence 01' : 'Trimmed sequence'}</b><span>${index === 1 ? '00:11' : '00:09'}</span></div><div class="strip">${clipStrip()}</div>${wave}</div>`;
}

export function welcomeView(signedIn, toggle) {
  const url = signedIn ? '/projects' : '/login';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="description" content="Follow a street food reel from raw media to a finished MP4 in Creator Studio."><title>Creator Studio · From footage to final cut</title>
  ${faviconLinks}
  <script src="/theme.js"></script><link rel="stylesheet" href="/welcome.css"><script defer src="/welcome-client.js"></script></head>
  <body>${header(toggle,signedIn)}<main id="main">
  <section class="hero shell"><div><p class="label"><i></i> Browser video editor</p><h1>Turn your clips into a <em>finished video.</em></h1><p class="intro">Add footage, images, and audio. Generate AI voiceovers, trim and arrange clips, and export Shorts, Reels, or landscape videos.</p><div class="actions">${action(url)}<a class="button secondary" href="#demo">See How It Works ↓</a></div></div>${heroFilm()}</section>
  <section class="story" id="demo" aria-label="How it works"><div class="story-grid shell"><div class="sticky-workspace"><div class="stage-heading"><span>Editing walkthrough</span><strong>Import</strong></div>${workspace()}<nav class="chapter-nav" aria-label="Walkthrough chapters">${chapters.map(([name],i)=>`<a href="#step-${i+1}">${name}</a>`).join('')}</nav></div>
  <div class="chapters">${chapters.map(([name,title,copy],i)=>`<section id="step-${i+1}" class="chapter"><div class="chapter-inner"><p class="label"><span>0${i+1} / 05</span> ${name}</p><h2>${title}</h2><p>${copy}</p><div class="static-shot">${still(i)}</div>${i===4?action(url,'Start Creating'):''}</div></section>`).join('')}</div></div></section>
  <section class="voice-feature shell" id="ai-voice"><div><p class="label"><i></i> AI voice generation</p><h2>Give your story a voice.</h2><p>Write your narration, choose a voice and language, and generate audio with Google Gemini. Add it to your timeline without recording a word.</p>${action(url,'Try AI Voiceover')}</div>
    <div class="voice-demo" aria-label="Example of an AI narration workflow"><div class="sequence-head"><b>Narration script</b><span>AI Voiceover</span></div><p>“From a lively night market to the first delicious bite, every great story starts somewhere.”</p><div class="voice-demo-output"><span aria-hidden="true">♫</span><div><b>Generated narration</b>${wave}</div></div></div></section>
  <section id="why" class="benefits shell"><div><p class="label">Why Creator Studio</p><h2>Everything you need. Nothing you don't.</h2><p class="benefit-lead">Your project. Your files. All in one place.</p></div>
  <dl id="features"><dt>Project folders</dt><dd>Keep each project's videos, images, and audio together.</dd><dt>AI voice generation</dt><dd>Turn your narration script into a voiceover with your choice of voice and language.</dd><dt>One workflow</dt><dd>Move from organizing footage to trimming, previewing, and exporting in the same project.</dd><dt>Room for both formats</dt><dd>Frame vertical Shorts and Reels or cut a landscape video.</dd></dl></section>
  <section class="shell price" id="pricing"><p class="label">Pricing</p><h2>Pricing Coming Soon.</h2></section>
  <section class="closing"><div class="shell"><div class="ending-strip" aria-hidden="true">${clipStrip()}</div><h2>Your next video starts here.</h2><p>Bring your footage, organize your clips, and turn your ideas into finished videos.</p>${action(url)}</div></section>${contactSection()}</main>${footer(signedIn)}</body></html>`;
}
