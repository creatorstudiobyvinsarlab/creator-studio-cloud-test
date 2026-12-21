(() => {
  const form = document.querySelector('.assembly');
  if (!form) return;
  const library = new Map([...form.querySelectorAll('.library-clip')].map((card) => [card.dataset.id, card]));
  const tracks = Object.fromEntries([...form.querySelectorAll('ol[data-track]')].map((track) => [track.dataset.track, track]));
  const video = form.querySelector('.master-preview video');
  const audio = form.querySelector('.master-preview audio');
  const play = form.querySelector('#assembly-play');
  const seek = form.querySelector('#assembly-seek');
  const timeLabel = form.querySelector('#assembly-time');
  const pacing = form.querySelector('#assembly-pacing');
  const saveState = document.querySelector('#assembly-save-state');
  const emptyPreview = form.querySelector('#assembly-preview-empty');
  const trackDialog = form.querySelector('#expanded-track');
  const music = new Audio();
  const audition = new Audio();
  const musicPicker = form.elements.music;
  const musicVolume = form.elements.musicVolume;
  const musicButton = form.querySelector('#audition-music');
  music.loop = true;
  const expandedTrackBody = trackDialog.querySelector('.expanded-track-body');
  const players = { cut: video, audio };
  let dragging;
  let placementCount = 0;
  let expandedTrack;
  let position = 0;
  let playing = false;
  let previous = 0;
  let frame;
  let timeline = {};
  let savedSnapshot;
  const draftKey = 'studio-assembly-draft:' + location.pathname;
  const seconds = (value) => value.toFixed(2).replace(/0+$/, '').replace(/[.]$/, '') + ' s';
  const total = (track) => timeline[track].at(-1)?.end ?? 0;
  function updateTrackNavigation(track) {
    const previous = track.parentElement.querySelector('[data-track-page="-1"]');
    const next = track.parentElement.querySelector('[data-track-page="1"]');
    previous.hidden = next.hidden = track.scrollWidth <= track.clientWidth + 1;
    previous.disabled = track.scrollLeft <= 1;
    next.disabled = track.scrollLeft + track.clientWidth >= track.scrollWidth - 1;
  }

  function syncPlayer(player, entries) {
    const entry = entries.find((clip) => position < clip.end);
    if (player === video) {
      video.muted = !entry?.keepSound;
    }
    if (!entry) {
      player.pause();
      if (player.hasAttribute('src')) { player.removeAttribute('src'); player.load(); }
      delete player.dataset.entry;
      return;
    }
    if (player.dataset.entry !== entry.key) {
      player.dataset.entry = entry.key;
      player.dataset.seekPending = 'true';
    }
    if (player.getAttribute('src') !== entry.src) player.src = entry.src;
    if (player.readyState < 1) return;
    const offset = entry.inPoint + Math.max(0, position - entry.start);
    if (player.dataset.seekPending || Math.abs(player.currentTime - offset) > (playing ? 0.2 : 0.025)) {
      delete player.dataset.seekPending;
      player.currentTime = offset;
    }
  }

  function sync() {
    for (const [track, player] of Object.entries(players)) syncPlayer(player, timeline[track]);
    const active = Object.entries(players).filter(([track]) => position < total(track));
    if (playing && active.every(([, player]) => player.readyState >= 2 && !player.seeking)) {
      for (const [, player] of active) {
        if (player.paused) player.play().catch(() => {});
      }
    } else {
      for (const [, player] of active) player.pause();
    }
    if (music.src && music.duration > 0 && position < total('cut')) {
      const offset = position % music.duration;
      if (Math.abs(music.currentTime - offset) > (playing ? 0.2 : 0.025)) music.currentTime = offset;
      if (playing && active.every(([, player]) => player.readyState >= 2 && !player.seeking)) {
        if (music.paused) music.play().catch(() => {});
      } else music.pause();
    } else music.pause();
    seek.value = position;
    timeLabel.value = seconds(position) + ' / ' + seconds(Number(seek.max));
  }

  function pause() {
    playing = false;
    cancelAnimationFrame(frame);
    play.textContent = 'Play';
    for (const player of Object.values(players)) player.pause();
    music.pause();
  }

  function tick(now) {
    if (!playing) return;
    const stillActive = Object.entries(players).filter(([track]) => position < total(track));
    if (stillActive.every(([, player]) => (player.readyState >= 2 && !player.seeking) || player.ended)) {
      position = Math.min(Number(seek.max), position + Math.min((now - previous) / 1000, 0.1));
    }
    previous = now;
    if (position >= Number(seek.max)) pause();
    sync();
    if (playing) frame = requestAnimationFrame(tick);
  }

  function update() {
    timeline = Object.fromEntries(Object.entries(tracks).map(([type, track]) => {
      let end = 0;
      const clips = [...track.children].map((item) => {
        const start = end;
        end += placementDuration(item);
        item.querySelector('[data-move="up"]').disabled = !item.previousElementSibling;
        item.querySelector('[data-move="down"]').disabled = !item.nextElementSibling;
        return { start, end, src: item.dataset.src,
          keepSound: item.dataset.keepSound === 'true',
          inPoint: Number(item.dataset.start) / 1000, key: item.dataset.key };
      });
      updateTrackNavigation(track);
      return [type, clips];
    }));
    const footage = total('cut');
    const narration = total('audio');
    const gap = narration - footage;
    seek.max = Math.max(footage, narration);
    position = Math.min(position, Number(seek.max));
    play.disabled = !Number(seek.max);
    emptyPreview.hidden = Boolean(footage);
    video.hidden = !footage;
    seek.disabled = play.disabled;
    if (play.disabled) pause();
    pacing.textContent = 'Video ' + seconds(footage) + ' · Audio ' + seconds(narration) +
      (gap > 0.05 ? ' · Add ' + seconds(gap) + ' of footage before exporting.' : '');
    sync();
    updateDraft();
  }

  function snapshot() {
    return {
      cut: [...tracks.cut.querySelectorAll('input')].map((input) => input.value),
      audio: [...tracks.audio.querySelectorAll('input')].map((input) => input.value),
      music: musicPicker.value,
      volume: musicVolume.value,
    };
  }

  function updateDraft() {
    if (!savedSnapshot) return;
    const current = snapshot();
    const dirty = JSON.stringify(current) !== savedSnapshot;
    form.dataset.unsaved = String(dirty);
    saveState.textContent = dirty ? 'Unsaved changes' : 'Saved';
    saveState.className = 'status-chip ' + (dirty ? 'unsaved' : 'ready');
    try {
      if (dirty) sessionStorage.setItem(draftKey, JSON.stringify({ current, base: savedSnapshot }));
      else sessionStorage.removeItem(draftKey);
    } catch {}
  }

  function placementDuration(item) {
    return (Number(item.dataset.end) - Number(item.dataset.start)) / 1000;
  }

  function setRange(item, startMs, endMs) {
    const { id, duration } = item.dataset;
    item.dataset.start = String(startMs);
    item.dataset.end = String(endMs);
    const isTrimmed = startMs !== 0 || endMs !== Number(duration);
    item.querySelector('input').value = isTrimmed ? JSON.stringify({ id, startMs, endMs }) : id;
    const durationLabel = item.querySelector('small');
    durationLabel.textContent = seconds(placementDuration(item));
    durationLabel.title = isTrimmed ? 'Trimmed clip duration' : 'Clip duration';
  }

  function makeItem(card, startMs = 0, endMs = Number(card.dataset.duration)) {
    const item = document.createElement('li');
    const { track, id, src, duration, keepSound } = card.dataset;
    item.draggable = true;
    Object.assign(item.dataset, { track, id, src, duration, keepSound, key: String(++placementCount) });
    item.innerHTML = '<input type="hidden"><button type="button" data-properties title="Edit clip properties"></button><div class="track-actions"><small></small>' +
      '<button type="button" data-move="up" aria-label="Move earlier" title="Move earlier">&larr;</button>' +
      '<button type="button" data-move="down" aria-label="Move later" title="Move later">&rarr;</button>' +
      '<button type="button" data-move="remove" aria-label="Remove clip" title="Remove clip">&times;</button></div>';
    const input = item.querySelector('input');
    input.name = track;
    item.querySelector('[data-properties]').textContent = card.querySelector('span').textContent;
    setRange(item, startMs, endMs);
    return item;
  }

  const properties = form.querySelector('#clip-properties');
  const startField = properties.querySelector('[data-in]');
  const endField = properties.querySelector('[data-out]');
  const inHandle = properties.querySelector('[data-trim-in]');
  const outHandle = properties.querySelector('[data-trim-out]');
  function showRange() {
    const range = properties.querySelector('.placement-trim');
    range.style.setProperty('--start', (100 * inHandle.value / inHandle.max) + '%');
    range.style.setProperty('--end', (100 * outHandle.value / outHandle.max) + '%');
  }
  for (const [handle, field] of [[inHandle, startField], [outHandle, endField]]) {
    field.oninput = () => { handle.value = field.value; showRange(); };
    handle.oninput = () => {
      const value = Number(handle.value);
      handle.value = handle === inHandle ? Math.min(value, Number(outHandle.value) - 0.1) :
        Math.max(value, Number(inHandle.value) + 0.1);
      field.value = handle.value;
      showRange();
    };
  }
  let selectedItem;
  properties.querySelector('[data-close-properties]').onclick = () => properties.close();
  properties.querySelector('[data-apply]').onclick = () => {
    const start = Math.round(startField.valueAsNumber * 1000);
    const end = Math.round(endField.valueAsNumber * 1000);
    if (!Number.isFinite(start + end) || start < 0 || end > Number(selectedItem.dataset.duration) || end - start < 100) {
      properties.querySelector('[role=status]').textContent = 'Choose at least 0.1 seconds within the clip.';
      return;
    }
    setRange(selectedItem, start, end);
    update();
    properties.close();
  };
  const fullscreen = form.querySelector('[data-fullscreen]');
  fullscreen.hidden = !document.fullscreenEnabled;
  fullscreen.onclick = () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else fullscreen.closest('.master-preview').requestFullscreen();
  };
  document.addEventListener('fullscreenchange', () => {
    fullscreen.textContent = document.fullscreenElement ? 'Exit full screen' : 'Full screen';
  });
  for (const track of Object.values(tracks)) {
    const panel = track.parentElement;
    panel.querySelector('[data-expand-track]').addEventListener('click', () => {
      pause();
      const spacer = document.createElement('div');
      panel.replaceWith(spacer);
      expandedTrack = { panel, spacer };
      trackDialog.querySelector('#expanded-track-title').textContent = track.getAttribute('aria-label');
      expandedTrackBody.append(panel);
      trackDialog.showModal();
    });
    for (const button of track.parentElement.querySelectorAll('[data-track-page]')) {
      button.addEventListener('click', () => {
        track.scrollBy({ left: Number(button.dataset.trackPage) * track.clientWidth * 0.85 });
      });
    }
    track.addEventListener('scroll', () => updateTrackNavigation(track));
    new ResizeObserver(() => updateTrackNavigation(track)).observe(track);
    for (const placeholder of [...track.children]) {
      const card = library.get(placeholder.dataset.initial);
      if (card) placeholder.replaceWith(makeItem(card, Number(placeholder.dataset.start), Number(placeholder.dataset.end)));
      else placeholder.remove();
    }
    track.addEventListener('dragover', (event) => {
      if (dragging?.dataset.track !== track.dataset.track) return;
      event.preventDefault();
      track.classList.add('drop-target');
    });
    track.addEventListener('dragleave', (event) => {
      if (!track.contains(event.relatedTarget)) track.classList.remove('drop-target');
    });
    track.addEventListener('drop', (event) => {
      if (dragging?.dataset.track !== track.dataset.track) return;
      event.preventDefault();
      track.classList.remove('drop-target');
      const item = dragging.matches('li') ? dragging : track.children.length < 60 && makeItem(dragging);
      if (!item) return;
      const target = event.target.closest('li');
      if (target === item) return;
      const box = target?.getBoundingClientRect();
      track.insertBefore(item, box && event.clientX > box.left + box.width / 2 ? target.nextSibling : target);
      update();
    });
    track.addEventListener('click', (event) => {
      if (event.target.matches('[data-properties]')) {
        pause();
        selectedItem?.classList.remove('selected-clip');
        selectedItem = event.target.closest('li');
        selectedItem.classList.add('selected-clip');
        const data = selectedItem.dataset;
        startField.value = Number(data.start) / 1000;
        endField.value = Number(data.end) / 1000;
        startField.max = endField.max = inHandle.max = outHandle.max = Number(data.duration) / 1000;
        inHandle.value = startField.value;
        outHandle.value = endField.value;
        showRange();
        properties.querySelector('[data-clip-name]').textContent = event.target.textContent;
        properties.querySelector('[role=status]').textContent = '';
        properties.showModal();
        return;
      }
      const action = event.target.dataset.move;
      if (!action) return;
      const item = event.target.closest('li');
      if (action === 'up' && item.previousElementSibling) track.insertBefore(item, item.previousElementSibling);
      if (action === 'down' && item.nextElementSibling) track.insertBefore(item.nextElementSibling, item);
      const neighbor = item.nextElementSibling || item.previousElementSibling;
      if (action === 'remove') item.remove();
      update();
      const target = action === 'remove' ? neighbor : item;
      if (target) {
        target.querySelector('[data-properties]').focus({ preventScroll: true });
        target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      } else {
        track.parentElement.querySelector('[data-expand-track]').focus({ preventScroll: true });
      }
    });
  }
  trackDialog.querySelector('#close-expanded-track').addEventListener('click', () => trackDialog.close());
  trackDialog.addEventListener('close', () => {
    if (!expandedTrack) return;
    expandedTrack.spacer.replaceWith(expandedTrack.panel);
    expandedTrack.panel.querySelector('[data-expand-track]').focus();
    expandedTrack = null;
  });
  for (const card of library.values()) card.addEventListener('click', () => {
    const track = tracks[card.dataset.track];
    if (track.children.length >= 60) return;
    track.append(makeItem(card));
    update();
    document.dispatchEvent(new CustomEvent('assembly-clip-added', { detail: card.querySelector('span').textContent }));
  });
  form.addEventListener('dragstart', (event) => {
    dragging = event.target.closest('[draggable="true"]');
    if (!dragging) return;
    event.dataTransfer.setData('text/plain', dragging.dataset.track);
    event.dataTransfer.effectAllowed = 'copyMove';
  });
  form.addEventListener('dragend', () => {
    dragging = null;
    Object.values(tracks).forEach((track) => track.classList.remove('drop-target'));
  });
  document.addEventListener('keydown', (event) => {
    if (event.code !== 'Space' || event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
      play.disabled || form.closest('section').hidden || document.querySelector('dialog[open]') ||
      event.target.closest('input, textarea, select, button, summary, a, [contenteditable]')) return;
    event.preventDefault();
    play.click();
  });
  play.addEventListener('click', () => {
    if (playing) return pause();
    audition.pause();
    if (position >= Number(seek.max)) position = 0;
    playing = true;
    play.textContent = 'Pause';
    previous = performance.now();
    sync();
    frame = requestAnimationFrame(tick);
  });
  seek.addEventListener('input', () => { position = Number(seek.value); sync(); });
  addEventListener('hashchange', () => {
    if (location.hash !== '#assembly') { pause(); audition.pause(); }
  });
  function updateMusicSelection() {
    const source = musicPicker.selectedOptions[0]?.dataset.src;
    audition.pause();
    music.pause();
    if (source) {
      music.src = source;
      audition.src = source;
    } else {
      for (const player of [music, audition]) {
        player.removeAttribute('src');
        player.load();
      }
    }
    musicButton.disabled = !source;
    sync();
    updateDraft();
  }
  function updateMusicVolume() {
    music.volume = audition.volume = Number(musicVolume.value) / 100;
    form.querySelector('#music-volume-label').value = musicVolume.value + '%';
    updateDraft();
  }
  musicPicker.addEventListener('change', updateMusicSelection);
  musicVolume.addEventListener('input', updateMusicVolume);
  musicButton.addEventListener('click', () => {
    if (!audition.paused) return audition.pause();
    pause();
    audition.play().catch(() => {});
  });
  const auditionLabel = () => { musicButton.textContent = audition.paused ? 'Preview music' : 'Stop music preview'; };
  audition.addEventListener('play', auditionLabel);
  audition.addEventListener('pause', auditionLabel);
  audition.addEventListener('ended', auditionLabel);
  music.addEventListener('loadedmetadata', sync);
  for (const player of Object.values(players)) player.addEventListener('loadedmetadata', sync);
  savedSnapshot = JSON.stringify(snapshot());
  try {
    const draft = JSON.parse(sessionStorage.getItem(draftKey));
    if (draft?.base === savedSnapshot) {
      for (const [type, track] of Object.entries(tracks)) {
        track.replaceChildren(...draft.current[type].flatMap((value) => {
          const entry = value.startsWith('{') ? JSON.parse(value) : { id: value };
          const card = library.get(entry.id);
          if (!card || card.dataset.track !== type) return [];
          const duration = Number(card.dataset.duration);
          const valid = Number.isInteger(entry.startMs) && Number.isInteger(entry.endMs) &&
            entry.startMs >= 0 && entry.endMs <= duration && entry.endMs - entry.startMs >= 100;
          return [valid ? makeItem(card, entry.startMs, entry.endMs) : makeItem(card)];
        }));
      }
      if ([...musicPicker.options].some((option) => option.value === draft.current.music)) {
        musicPicker.value = draft.current.music;
      }
      musicVolume.value = draft.current.volume;
    } else if (draft) sessionStorage.removeItem(draftKey);
  } catch {}
  form.addEventListener('submit', () => {
    try { sessionStorage.removeItem(draftKey); } catch {}
    saveState.textContent = 'Saving…';
    form.dataset.unsaved = 'false';
    document.dispatchEvent(new Event('studio-allow-navigation'));
  });
  update();
  updateMusicSelection();
  updateMusicVolume();
})();
