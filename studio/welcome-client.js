(() => {
  const story = document.querySelector('.story');
  const contact = document.querySelector('.contact-section');
  if (contact && 'IntersectionObserver' in window && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    contact.classList.add('is-pending');
    const contactObserver = new IntersectionObserver(entries => {
      if (!entries[0].isIntersecting) return;
      contact.classList.remove('is-pending');
      contact.classList.add('is-visible');
      contactObserver.disconnect();
    }, { threshold: .12 });
    contactObserver.observe(contact);
  }
  const panel = story.querySelector('.sticky-workspace');
  const floatingShot = document.querySelector('.floating-shot');
  const chapters = [...story.querySelectorAll('.chapter')];
  const links = [...panel.querySelectorAll('.chapter-nav a')];
  const shots = [...panel.querySelectorAll('.moving-shot')];
  const folders = [...panel.querySelectorAll('.folder-rail span')];
  const parts = Object.fromEntries(['folder-rail', 'bin-extras', 'cut-monitor', 'cut-bed', 'cut-wave', 'needle', 'screen-slot', 'export-layer']
    .map(name => [name, panel.querySelector('.' + name)]));
  const frames = [...parts['cut-monitor'].querySelectorAll('img')];
  const stageName = panel.querySelector('.stage-heading strong');
  const duration = panel.querySelector('.duration');
  const progressBar = panel.querySelector('.meter i');
  const exportStatus = panel.querySelector('.export-status');
  const home = story.querySelector('.player-home');
  const player = home.querySelector('.sample-player');
  const video = player.querySelector('video');
  const format = player.querySelector('select');
  const error = player.querySelector('[role=status]');
  const desktop = matchMedia('(min-width:900px) and (min-height:640px) and (prefers-reduced-motion:no-preference)');
  const sections = ['demo','why','features','pricing'].map(id => document.getElementById(id));
  const navLinks = document.querySelectorAll('header nav a[href^="/#"]');
  const limits = value => Math.max(0, Math.min(1, value));
  const mix = (a, b, t) => a + (b - a) * t;
  function ramp(value, start, end) {
    const t = limits((value - start) / (end - start));
    return t * t * (3 - 2 * t);
  }

  let animation = 0;
  let lastProgress = -1;
  let lastHeroProgress;
  let lastSection;
  let lastStage = -1;
  let previousFormat;
  let manualFormat = false;
  let metrics;
  let listeners;

  function setFormat(value) {
    if (value === previousFormat) return;
    previousFormat = value;
    format.value = value;
    const src = '/welcome-media/' + value + '.mp4';
    if (video.getAttribute('src') === src) return;
    error.hidden = true;
    video.src = src;
    video.load();
  }
  function box(element, x, y, width, height) {
    Object.assign(element.style, {left:x+'%', top:y+'%', width:width+'%', height:height+'%'});
  }
  function updateStage(stage) {
    if (stage === lastStage) return;
    if (lastStage === 3 && stage !== 3) {
      if (player.contains(document.activeElement)) links[stage].focus({preventScroll:true});
      video.pause();
    }
    lastStage = stage;
    stageName.textContent = links[stage].textContent;
    links.forEach((link, i) => {
      if (i === stage) link.setAttribute('aria-current','step');
      else link.removeAttribute('aria-current');
    });
    player.inert = stage !== 3;
  }
  function draw(p) {
    if (p === lastProgress) return;
    lastProgress = p;
    const stage = Math.min(4, Math.floor(p));
    updateStage(stage);
    const arrange = ramp(p, 1, 1.8);
    const trim = ramp(p, 2.1, 2.8);
    const expand = ramp(p, 2.85, 3.25);
    const exportIn = ramp(p, 3.92, 4.22);
    const rendered = ramp(p, 4.18, 4.73);
    const scrub = ramp(p, 2, 2.94);
    parts['folder-rail'].style.opacity = 1-expand;
    parts['bin-extras'].style.opacity = ramp(p, .28, .73)*(1-arrange);
    folders.forEach((folder,i) => folder.classList.toggle('active', stage===0 && p >= i*.2));
    parts['cut-bed'].style.opacity = arrange*(1-expand);
    parts['cut-wave'].style.opacity = 1-expand;
    parts['cut-wave'].style.transform = 'scaleX('+ramp(p,1.49,1.94)+')';
    duration.textContent = '00:' + String(Math.round(11-2*trim)).padStart(2,'0');

    shots.forEach((shot,i) => {
      const arrive = ramp(p, i*.12, i*.12+.35);
      const drop = ramp(p, 1+i*.16, 1.42+i*.16);
      const startX = 28+i*23;
      const endX = [5, 35, 68-5*trim][i];
      const endWidth = [30, 33-5*trim, 27][i];
      box(shot, mix(startX+4*(1-arrive),endX,drop), mix(16+9*(1-arrive),73,drop)-7*Math.sin(Math.PI*drop),
        mix(21,endWidth,drop), mix(42,11,drop));
      shot.style.opacity = (.15+.85*arrive)*(1-expand);
      shot.classList.toggle('selected', i===0 && p>.65 && p<1.45 || i===1 && stage===2);
    });
    box(parts['cut-monitor'],mix(34,4,expand),mix(4,4,expand),mix(61,92,expand),mix(54,88,expand));
    parts['cut-monitor'].style.opacity = arrange;
    frames.forEach((frame,i) => { frame.style.opacity = i===0 ? 1 : ramp(scrub, i/3-.05, i/3+.05); });
    parts.needle.style.left = (5+85*scrub)+'%';
    parts.needle.style.opacity = ramp(p,1.8,2)*(1-expand);
    parts['screen-slot'].style.opacity = expand*(1-exportIn);
    parts['screen-slot'].style.visibility = expand && exportIn<1 ? 'visible' : 'hidden';
    if (!manualFormat && video.paused) setFormat(p>=3.58 && p<4 ? 'landscape':'vertical');
    parts['export-layer'].style.opacity = exportIn;
    parts['export-layer'].style.transform = 'translateY('+((1-exportIn)*8)+'%)';
    progressBar.style.transform = 'scaleX('+rendered+')';
    exportStatus.textContent = rendered===1 ? 'Your video is ready.' : 'Exporting '+Math.round(rendered*100)+'%';
  }
  function measure() {
    const at = node => node.getBoundingClientRect().top + scrollY;
    metrics = { chapters: chapters.map(at), end: at(story)+story.offsetHeight,
      sections: sections.map(node=>({id:node.id,top:at(node)})).sort((a,b)=>a.top-b.top) };
    schedule();
  }
  function update() {
    animation = 0;
    const point = scrollY + innerHeight*.54;
    if (desktop.matches) {
      const heroProgress = limits(scrollY / Math.max(1, metrics.sections[0].top));
      if (heroProgress !== lastHeroProgress) {
        floatingShot.style.translate = '0 ' + (-18 * heroProgress) + 'px';
        lastHeroProgress = heroProgress;
      }
      const starts = metrics.chapters;
      const stage = Math.max(0, starts.findLastIndex(top=>top<=point));
      const end = starts[stage+1] ?? metrics.end;
      draw(stage+limits((point-starts[stage])/Math.max(1,end-starts[stage])));
    }
    const section = metrics.sections.findLast(item=>item.top<=scrollY+115)?.id;
    if (section !== lastSection) {
      lastSection = section;
      navLinks.forEach(link=>{
        if (link.hash==='#'+section) link.setAttribute('aria-current','location');
        else link.removeAttribute('aria-current');
      });
    }
  }
  function schedule() { if (!animation) animation=requestAnimationFrame(update); }
  function layout() {
    document.documentElement.classList.toggle('enhanced',desktop.matches);
    video.pause();
    const host = desktop.matches ? parts['screen-slot'] : home;
    if (player.parentElement !== host) host.append(player);
    if (!desktop.matches) {
      floatingShot.style.translate = '';
      lastHeroProgress = undefined;
    }
    player.inert = false;
    lastStage = lastProgress = -1;
    measure();
    cancelAnimationFrame(animation);
    update();
  }
  function start() {
    listeners = new AbortController();
    const opts = {signal:listeners.signal};
    addEventListener('scroll',schedule,{...opts,passive:true});
    addEventListener('resize',measure,opts);
    desktop.addEventListener('change',layout,opts);
    video.addEventListener('error',()=>{error.hidden=false;},opts);
    video.addEventListener('playing',()=>{error.hidden=true;},opts);
    format.addEventListener('change',()=>{manualFormat=true;setFormat(format.value);},opts);
    for (const link of document.querySelectorAll('[data-seek]')) {
      link.addEventListener('click', event => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        video.currentTime = Number(link.dataset.seek);
        video.play().catch(reason => { if (reason.name !== 'AbortError') error.hidden = false; });
      }, opts);
    }
    observer.observe(document.body);
    layout();
  }
  const observer = new ResizeObserver(measure);
  addEventListener('pagehide',()=>{
    listeners.abort();
    observer.disconnect();
    cancelAnimationFrame(animation);
    animation=0;
    video.pause();
  });
  addEventListener('pageshow',event=>{if(event.persisted) start();});
  start();
})();
