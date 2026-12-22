(() => {
  const libraryDialog = document.querySelector('#library-dialog');
  const dialogBody = libraryDialog.querySelector('.library-dialog-body');
  const dialogHelp = libraryDialog.querySelector('#library-dialog-help');
  const dialogStatus = libraryDialog.querySelector('#library-dialog-status');
  let expandedLibrary;
  const uploadNoticeKey = 'studio-upload:' + location.pathname;
  async function waitForMediaJob(statusUrl, feedback, description) {
    const started = Date.now();
    let networkFailures = 0;
    for (;;) {
      await new Promise(resolve => setTimeout(resolve, 1500));
      const seconds = Math.floor((Date.now() - started) / 1000);
      feedback.textContent = description + ' · ' + seconds + 's elapsed';
      let result;
      try {
        result = await fetch(statusUrl, { cache: 'no-store' });
      } catch {
        if (++networkFailures < 5) continue;
        throw new Error('Connection interrupted. Reload the project and check the result before trying again.');
      }
      if (result.status === 404 || result.status === 401 || result.redirected) {
        throw new Error('Processing status is unavailable. Reload the project and check your clips before trying again.');
      }
      if (!result.ok) {
        if (++networkFailures < 5) continue;
        throw new Error('Could not check processing status. Reload the project before trying again.');
      }
      networkFailures = 0;
      const job = await result.json();
      if (job.status === 'ready') return job;
      if (job.status === 'failed') throw new Error(job.message || 'Media processing failed. Try again.');
    }
  }
  function restoreLibrary() {
    if (!expandedLibrary) return;
    const { grid, parent, next, scrollTop, trigger } = expandedLibrary;
    parent.insertBefore(grid, next?.parentElement === parent ? next : null);
    parent.scrollTop = scrollTop;
    expandedLibrary = null;
    if (trigger?.isConnected) trigger.focus();
  }
  function openLibrary(grid, title, trigger) {
    if (!grid || libraryDialog.open) return;
    const parent = grid.parentElement;
    expandedLibrary = { grid, parent, next: grid.nextElementSibling, scrollTop: parent.scrollTop, trigger };
    libraryDialog.querySelector('#library-dialog-title').textContent = title;
    dialogHelp.hidden = !grid.hasAttribute('data-assembly-library');
    dialogStatus.textContent = '';
    dialogBody.append(grid);
    dialogBody.scrollTop = 0;
    libraryDialog.showModal();
  }
  for (const expand of document.querySelectorAll('[data-expand-library]')) {
    expand.addEventListener('click', () => {
      const panel = expand.closest('section');
      const grid = expand.dataset.libraryTarget ? document.getElementById(expand.dataset.libraryTarget)
        : panel?.querySelector('[data-library-content]');
      openLibrary(grid, grid?.dataset.libraryTitle ?? 'Media library', expand);
    });
  }
  document.querySelector('#close-library').addEventListener('click', () => libraryDialog.close());
  libraryDialog.addEventListener('close', () => { if (!libraryDialog.open) restoreLibrary(); });
  document.addEventListener('assembly-clip-added', (event) => {
    if (libraryDialog.open) dialogStatus.textContent = event.detail + ' added to Assembly.';
  });
  function showStep() {
    document.querySelector('.workspace-settings').open = false;
    const tabs = [...document.querySelectorAll('.steps a')].map(link => link.hash.slice(1));
    const selected = location.hash.slice(1);
    const step = tabs.includes(selected) ? selected : tabs[0];
    for (const id of tabs) {
      document.getElementById(id).hidden = id !== step;
      const link = document.querySelector('.steps a[href="#' + id + '"]');
      if (id === step) link.setAttribute('aria-current', 'step');
      else link.removeAttribute('aria-current');
    }
  }
  addEventListener('hashchange', showStep);
  showStep();
  function leaveLibrary() {
    if (libraryDialog.open) { libraryDialog.close(); restoreLibrary(); }
  }
  document.querySelector('[data-open-import]').onclick = event => {
    leaveLibrary();
    const grid = document.querySelector('#video-upload-content');
    openLibrary(grid, grid.dataset.libraryTitle, event.currentTarget);
  };
  document.querySelector('[data-import-audio]').onclick = () => {
    leaveLibrary();
    document.dispatchEvent(new CustomEvent('studio-audio-view', { detail: 'clips' }));
  };
  for (const source of document.querySelectorAll('[data-source-id]')) {
    source.onclick = () => {
      leaveLibrary();
      location.hash = 'video-workspace';
      showStep();
      document.querySelector('[data-edit-video][data-replace=""][data-source$="/' + source.dataset.sourceId + '"]').click();
    };
  }
  document.querySelector('.steps a[href="#exports"]').addEventListener('click', event => {
    const assembly = document.querySelector('form.assembly');
    if (assembly.dataset.unsaved === 'true') {
      event.preventDefault();
      assembly.requestSubmit();
    }
  });
  const toast = document.querySelector('#workspace-toast');
  const retryUpload = toast.querySelector('[data-retry-upload]');
  let uploadNotice;
  try {
    uploadNotice = JSON.parse(sessionStorage.getItem(uploadNoticeKey));
    sessionStorage.removeItem(uploadNoticeKey);
  } catch {}
  if (uploadNotice?.section === 'voice') document.querySelector('.audio-workspace').dataset.mobileView = 'clips';
  if (uploadNotice?.message) {
    toast.hidden = false;
    toast.querySelector('p').textContent = uploadNotice.message;
    retryUpload.hidden = !uploadNotice.retry;
    retryUpload.addEventListener('click', () => {
      location.hash = uploadNotice.section;
      showStep();
      if (uploadNotice.section === 'video-workspace' && matchMedia('(max-width: 700px)').matches) {
        document.querySelector('[data-library-target="video-upload-content"]').click();
      }
      const upload = document.querySelector('#' + uploadNotice.section + ' .import-media') ??
        libraryDialog.querySelector('.import-media');
      if (uploadNotice.mode && upload.elements.mediaType) {
        upload.elements.mediaType.value = uploadNotice.mode;
        upload.elements.mediaType.dispatchEvent(new Event('change'));
        if (uploadNotice.sound) upload.elements.sound.value = uploadNotice.sound;
        if (uploadNotice.seconds) upload.elements.seconds.value = uploadNotice.seconds;
        upload.dispatchEvent(new Event('studio-choices-restored', { bubbles: true }));
      }
      upload?.elements.media.click();
    });
  }
  toast.querySelector('[data-close-toast]').addEventListener('click', () => { toast.hidden = true; });

  for (const button of document.querySelectorAll('[data-delete]')) {
    button.addEventListener('click', (event) => {
      if (!confirm(button.dataset.delete)) event.preventDefault();
    });
  }

  const voiceForm = document.querySelector('#voice-form');
  const notes = document.querySelector('#voice-notes');
  const voiceStatus = document.querySelector('#voice-status');
  const noteTemplate = notes.firstElementChild.cloneNode(true);
  const generateVoice = document.querySelector('#generate-voice');
  const resetVoice = document.querySelector('#reset-voice');
  const editingLabel = document.querySelector('#voice-editing');
  let editingClip = '';
  let voiceBusy = false;
  const voiceDraftKey = 'studio-voice-draft:' + location.pathname;
  function saveVoiceDraft() {
    voiceForm.dataset.unsaved = 'true';
    const fields = new FormData(voiceForm);
    try { sessionStorage.setItem(voiceDraftKey, JSON.stringify({
      script: fields.get('script'), title: fields.get('title'), editAudio: editingClip,
      voice: fields.get('voice'), language: fields.get('language'),
    })); } catch {}
  }
  voiceForm.addEventListener('input', saveVoiceDraft);
  function setVoiceEditor(clip) {
    const note = noteTemplate.cloneNode(true);
    note.querySelector('textarea').value = clip?.script ?? '';
    note.querySelector('input').value = clip?.title ?? '';
    notes.replaceChildren(note);
    if (voiceForm.elements.voice) {
      voiceForm.elements.voice.value = clip?.voice || 'Kore';
      voiceForm.elements.language.value = clip?.language || 'auto';
      voiceForm.dispatchEvent(new Event('studio-choices-restored', { bubbles: true }));
    }
    editingClip = clip?.editAudio ?? '';
    editingLabel.hidden = !editingClip;
    editingLabel.textContent = editingClip ? 'Editing ' + clip.title : '';
    generateVoice.textContent = editingClip ? 'Regenerate audio clip' : 'Generate voiceover';
    voiceStatus.textContent = '';
    note.querySelector('textarea').focus();
  }
  try {
    const draft = JSON.parse(sessionStorage.getItem(voiceDraftKey));
    if (draft && (!draft.editAudio || [...document.querySelectorAll('[data-edit-audio]')].some((button) => button.dataset.editAudio === draft.editAudio))) {
      setVoiceEditor(draft);
      voiceForm.dataset.unsaved = 'true';
      voiceStatus.textContent = 'Draft restored.';
    }
  } catch {}
  resetVoice.addEventListener('click', () => {
    setVoiceEditor();
    voiceForm.dataset.unsaved = 'false';
    try { sessionStorage.removeItem(voiceDraftKey); } catch {}
  });
  for (const button of document.querySelectorAll('[data-edit-audio]')) {
    button.addEventListener('click', () => {
      if (!voiceBusy) {
        if (voiceForm.dataset.unsaved === 'true' && !confirm('Replace the current script draft?')) return;
        document.dispatchEvent(new CustomEvent('studio-audio-view', { detail: 'script' }));
        setVoiceEditor(button.dataset);
        voiceForm.dataset.unsaved = 'false';
        try { sessionStorage.removeItem(voiceDraftKey); } catch {}
      }
    });
  }
  for (const button of document.querySelectorAll('[data-rename-audio]')) {
    const rename = button.closest('.audio-card').querySelector('.rename-audio');
    button.addEventListener('click', () => {
      const panel = rename.parentElement;
      panel.hidden = !panel.hidden;
      button.setAttribute('aria-expanded', String(!panel.hidden));
      if (!panel.hidden) rename.elements.title.select();
    });
  }
  voiceForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const fields = new URLSearchParams(new FormData(voiceForm));
    if (!fields.get('script').trim()) { voiceStatus.textContent = 'Enter a narration script.'; return; }
    fields.set('intent', 'generate');
    if (editingClip) fields.set('replace', editingClip);
    voiceBusy = true;
    generateVoice.disabled = true;
    resetVoice.disabled = true;
    voiceStatus.textContent = 'Generating audio clip…';
    try {
      const result = await fetch(voiceForm.getAttribute('action'), { method: 'POST', body: fields });
      if (!result.ok) {
        const plain = result.headers.get('content-type')?.startsWith('text/plain');
        throw new Error(plain ? await result.text() : 'Could not generate this voiceover.');
      }
      const job = result.status === 202
        ? await waitForMediaJob((await result.json()).statusUrl, voiceStatus, 'Generating narration')
        : null;
      const next = new URL(job?.next || result.url, location.origin);
      voiceForm.dataset.unsaved = 'false';
      try { sessionStorage.removeItem(voiceDraftKey); } catch {}
      document.dispatchEvent(new Event('studio-allow-navigation'));
      next.hash = 'voice';
      if (next.href === location.href) location.reload();
      else location.href = next.href;
    } catch (error) {
      voiceStatus.textContent = error.message;
      generateVoice.disabled = false;
      resetVoice.disabled = false;
      voiceBusy = false;
    }
  });
  for (const button of document.querySelectorAll('[data-trim-audio]')) {
    const card = button.closest('.audio-card');
    const trim = card.querySelector('.audio-trim');
    const player = card.querySelector('audio');
    bindTrimRail(trim, player)();
    const feedback = trim.querySelector('[role="status"]');
    button.addEventListener('click', () => {
      const panel = trim.parentElement;
      panel.hidden = !panel.hidden;
      player.hidden = panel.hidden;
      button.setAttribute('aria-expanded', String(!panel.hidden));
      if (!panel.hidden) {
        if (matchMedia('(max-width: 700px)').matches) openLibrary(card, 'Trim audio', button);
        trim.elements.start.focus();
      }
    });
    trim.addEventListener('submit', async (event) => {
      event.preventDefault();
      const save = event.submitter;
      save.disabled = true;
      player.pause();
      feedback.textContent = 'Saving trim…';
      try {
        const result = await fetch(trim.action, { method: 'POST', body: new URLSearchParams(new FormData(trim)) });
        if (!result.ok) {
          const plain = result.headers.get('content-type')?.startsWith('text/plain');
          throw new Error(plain ? await result.text() : 'Could not trim this clip.');
        }
        if (result.status === 202) await waitForMediaJob((await result.json()).statusUrl, feedback, 'Saving audio trim');
        document.dispatchEvent(new Event('studio-allow-navigation'));
        location.reload();
      } catch (error) {
        feedback.textContent = error.message;
        save.disabled = false;
      }
    });
  }
  for (const form of document.querySelectorAll('.import-media')) {
    const mediaType = form.elements.mediaType;
    const uploadSection = form.closest('.workspace-stage > section').id;
    if (mediaType) {
      const updateMode = () => {
        const image = mediaType.value === 'image';
        form.querySelector('[data-video-sound]').hidden = image;
        form.querySelector('[data-image-duration]').hidden = !image;
        form.elements.seconds.disabled = !image;
        form.elements.media.accept = image ? '.jpg,.jpeg,.png' : '.mp4';
      };
      mediaType.addEventListener('change', () => { form.elements.media.value = ''; updateMode(); });
      form.addEventListener('reset', () => queueMicrotask(updateMode));
      updateMode();
    }
    form.addEventListener('dragover', event => {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      form.classList.add('drop-active');
    });
    form.addEventListener('dragleave', event => {
      if (!form.contains(event.relatedTarget)) form.classList.remove('drop-active');
    });
    form.addEventListener('drop', event => {
      event.preventDefault();
      form.classList.remove('drop-active');
      if (!form.dataset.uploading && event.dataTransfer.files.length) form.elements.media.files = event.dataTransfer.files;
    });
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (form.dataset.uploading) return;
      form.dataset.uploading = "true";
      const files = [...form.elements.media.files];
      const button = form.querySelector('button[type="submit"]');
      const status = form.querySelector('[role="status"]');
      button.disabled = true;
      const errors = [];
      for (const file of files) {
        status.textContent = 'Importing ' + file.name + '…';
        try {
          const url = new URL(form.getAttribute('action'), location.href);
          url.searchParams.set('filename', file.name);
          if (mediaType?.value === 'image') url.searchParams.set('seconds', form.elements.seconds.value);
          if (mediaType?.value === 'video') url.searchParams.set('sound', form.elements.sound.value);
          const job = await new Promise((resolve, reject) => {
            const upload = new XMLHttpRequest();
            upload.open('POST', url);
            upload.upload.onprogress = ({lengthComputable, loaded, total}) => {
              if (lengthComputable) status.textContent = file.name + ' · ' +
                (loaded === total ? 'Processing' : Math.round(100 * loaded / total) + '% uploaded');
            };
            upload.onload = () => {
              if (upload.status === 202) {
                try { resolve(JSON.parse(upload.responseText)); }
                catch { reject(new Error('Could not read the upload status.')); }
              } else if (upload.status >= 200 && upload.status < 300) resolve(null);
              else reject(new Error(upload.status < 500 ? upload.responseText : 'Import failed. Try again.'));
            };
            upload.onerror = () => reject(new Error('Connection lost. Try again.'));
            upload.send(file);
          });
          if (job) await waitForMediaJob(job.statusUrl, status, file.name + ' · Finalizing import');
        } catch (error) { errors.push(file.name + ' — ' + error.message); }
      }
      if (files.length > errors.length) {
        try {
          sessionStorage.setItem(uploadNoticeKey, JSON.stringify({
            section: uploadSection, retry: Boolean(errors.length), mode: mediaType?.value,
            seconds: form.elements.seconds?.value, sound: form.elements.sound?.value,
            message: errors.length ? errors.join(' ') : 'Imported ' + files.length + (files.length === 1 ? ' file.' : ' files.'),
          }));
        } catch {}
        document.dispatchEvent(new Event('studio-allow-navigation'));
        location.reload();
      } else {
        delete form.dataset.uploading;
        status.textContent = errors.join(' ');
        form.reset();
        button.disabled = false;
      }
    });
  }

  function bindTrimRail(trimForm, player) {
    const rail = trimForm.querySelector('.trim-rail');
    const selection = rail.querySelector('.trim-selection');
    const handles = [...rail.querySelectorAll('.trim-handle')];
    const length = trimForm.querySelector('.trim-length');
    const { start, end } = trimForm.elements;
    const minLength = 0.1;
    const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
    function updateTrim() {
      const duration = Number(end.max);
      if (!duration) return;
      const left = clamp(Number(start.value) || 0, 0, duration);
      const right = clamp(Number(end.value) || 0, 0, duration);
      const positions = [left, right];
      selection.style.left = 100 * left / duration + '%';
      selection.style.width = 100 * Math.max(0, right - left) / duration + '%';
      length.textContent = Math.max(0, right - left).toFixed(2) + ' s selected';
      for (const [index, handle] of handles.entries()) {
        handle.style.left = 100 * positions[index] / duration + '%';
        handle.setAttribute('aria-valuemin', '0');
        handle.setAttribute('aria-valuemax', String(duration));
        handle.setAttribute('aria-valuenow', String(positions[index]));
        handle.setAttribute('aria-valuetext', positions[index].toFixed(2) + ' seconds');
      }
    }
    function setTrimEdge(edge, value) {
      const duration = Number(end.max);
      const maxStart = clamp(Number(end.value) - minLength, 0, duration);
      const minEnd = clamp(Number(start.value) + minLength, 0, duration);
      const time = edge === 'start' ? clamp(value, 0, maxStart) : clamp(value, minEnd, duration);
      trimForm.elements[edge].value = time.toFixed(3);
      trimForm.elements[edge].dispatchEvent(new Event('input', { bubbles: true }));
      if (player.readyState >= 1) player.currentTime = time;
      updateTrim();
    }
    for (const handle of handles) {
      const edge = handle.dataset.edge;
      let grabOffset = 0;
      handle.addEventListener('pointerdown', (event) => {
        if (event.button !== 0 || !event.isPrimary) return;
        const center = handle.getBoundingClientRect();
        grabOffset = event.clientX - center.left - center.width / 2;
        player.pause();
        handle.setPointerCapture(event.pointerId);
      });
      handle.addEventListener('pointermove', (event) => {
        if (!handle.hasPointerCapture(event.pointerId)) return;
        const bounds = rail.getBoundingClientRect();
        setTrimEdge(edge, (event.clientX - grabOffset - bounds.left) / bounds.width * Number(end.max));
      });
      handle.addEventListener('keydown', (event) => {
        const current = Number(trimForm.elements[edge].value);
        const step = event.shiftKey ? 1 : minLength;
        const keys = { ArrowLeft: current - step, ArrowDown: current - step,
          ArrowRight: current + step, ArrowUp: current + step, Home: 0, End: Number(end.max) };
        if (!Object.hasOwn(keys, event.key)) return;
        event.preventDefault();
        player.pause();
        setTrimEdge(edge, keys[event.key]);
      });
    }
    start.addEventListener('input', updateTrim);
    end.addEventListener('input', updateTrim);
    for (const marker of trimForm.querySelectorAll('[data-mark]')) {
      marker.addEventListener('click', () => {
        player.pause();
        setTrimEdge(marker.dataset.mark, player.currentTime);
      });
    }
    return updateTrim;
  }

  {
    const editor = document.querySelector('.video-preview');
    const empty = document.querySelector('#video-editor-empty');
    const cutForm = editor.querySelector('.cut-form');
    const video = editor.querySelector('video');
    const feedback = cutForm.querySelector('[role="status"]');
    const { start, end } = cutForm.elements;
    let duration = 0;
    let saving = false;
    const updateTrim = bindTrimRail(cutForm, video);
    cutForm.addEventListener('input', () => { cutForm.dataset.unsaved = 'true'; });
    const editorTitle = document.querySelector('#video-editor-title');
    for (const edit of document.querySelectorAll('[data-edit-video]')) {
      edit.addEventListener('click', () => {
        if (saving) return;
        if (cutForm.dataset.unsaved === 'true' && !confirm('Discard changes to this cut?')) return;
        if (libraryDialog.open) {
          libraryDialog.close();
          restoreLibrary();
        }
        const { title, source, cutUrl, replace, start: inPoint, end: outPoint } = edit.dataset;
        video.pause();
        duration = Number(edit.dataset.duration);
        editorTitle.textContent = title;
        cutForm.action = cutUrl;
        cutForm.elements.replace.value = replace;
        cutForm.elements.title.value = title.slice(0, 120);
        start.value = inPoint;
        end.max = String(duration);
        end.value = outPoint;
        cutForm.querySelector('[data-save-cut]').textContent = replace ? 'Update cut' : 'Save cut';
        cutForm.querySelector('[data-full-cut]').hidden = Boolean(replace);
        cutForm.dataset.unsaved = 'false';
        feedback.textContent = '';
        empty.hidden = true;
        editor.hidden = false;
        video.src = source;
        updateTrim();
        editor.parentElement.scrollTop = 0;
        document.querySelector('#video-editor').scrollIntoView({ block: 'nearest' });
      });
    }
    video.addEventListener('loadedmetadata', () => { video.currentTime = Number(start.value); });
    document.querySelector('#close-video-editor').addEventListener('click', () => {
      if (saving) return;
      if (cutForm.dataset.unsaved === 'true' && !confirm('Discard changes to this cut?')) return;
      cutForm.dataset.unsaved = 'false';
      video.pause();
      video.removeAttribute('src');
      video.load();
      editor.hidden = true;
      empty.hidden = false;
    });
    cutForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const buttons = [...cutForm.querySelectorAll('[type="submit"]')];
      const fields = new URLSearchParams(new FormData(cutForm));
      if (event.submitter?.value === 'full') {
        fields.set('start', '0');
        fields.set('end', String(duration));
      }
      buttons.forEach((button) => { button.disabled = true; });
      video.pause();
      saving = true;
      feedback.textContent = 'Saving cut…';
      try {
        const result = await fetch(cutForm.action, {
          method: 'POST', body: fields,
        });
        if (!result.ok) {
          const plain = result.headers.get('content-type')?.startsWith('text/plain');
          throw new Error(plain ? await result.text() : 'Could not save this cut. Try again.');
        }
        if (result.status === 202) await waitForMediaJob((await result.json()).statusUrl, feedback, 'Saving cut');
        const next = new URL(location.href);
        next.search = '?video=saved';
        next.hash = 'video-workspace';
        cutForm.dataset.unsaved = 'false';
        document.dispatchEvent(new Event('studio-allow-navigation'));
        if (next.href === location.href) location.reload();
        else location.href = next.href;
      } catch (error) {
        feedback.textContent = error.message;
        buttons.forEach((button) => { button.disabled = false; });
        saving = false;
      }
    });
  }

  async function checkExport() {
    try {
      const status = await fetch(location.pathname + '/exports', { cache: 'no-store' });
      if (status.ok && ['queued', 'rendering'].includes((await status.json()).status)) {
        setTimeout(checkExport, 4000);
        return;
      }
      const result = await fetch(location.pathname, { cache: 'no-store' });
      if (result.ok) {
        const page = new DOMParser().parseFromString(await result.text(), 'text/html');
        const updated = page.querySelector('#exports');
        if (updated) {
          const current = document.querySelector('#exports');
          updated.hidden = current.hidden;
          current.replaceWith(updated);
          if (updated.dataset.rendering === 'false') return;
        }
      }
    } catch {}
    setTimeout(checkExport, 4000);
  }
  if (document.querySelector('#exports').dataset.rendering === 'true') setTimeout(checkExport, 4000);
})();
