(() => {
  document.querySelector('.skip-link').addEventListener('click', (event) => {
    event.preventDefault();
    document.querySelector('#main-content').focus();
  });
  const startProject = document.querySelector('#create-project-dialog');
  if (startProject) {
    const actionDialog = document.querySelector('#project-action-dialog');
    for (const dialog of [startProject, actionDialog]) {
      dialog.querySelector('[data-close-dialog]').addEventListener('click', () => dialog.close());
      dialog.querySelector('form').addEventListener('submit', (event) => {
        const title = event.currentTarget.elements.title;
        if (!title.disabled && !title.value.trim()) {
          event.preventDefault();
          event.currentTarget.querySelector('.form-message').textContent = 'Enter a name for your project.';
          title.focus();
          return;
        }
        if (event.currentTarget.getAttribute('aria-busy') === 'true') {
          event.preventDefault();
          return;
        }
        event.currentTarget.setAttribute('aria-busy', 'true');
        event.currentTarget.querySelector('.form-message').textContent = 'Saving…';
      });
    }
    addEventListener('pageshow', () => {
      for (const dialog of [startProject, actionDialog]) {
        dialog.querySelector('form').removeAttribute('aria-busy');
        dialog.querySelector('.form-message').textContent = '';
      }
    });
    for (const button of document.querySelectorAll('#new-project, [data-open-new-project]')) {
      button.addEventListener('click', () => {
        startProject.querySelector('.form-message').textContent = '';
        startProject.showModal();
      });
    }

    const gallery = document.querySelector('#all-projects');
    const cards = [...gallery.children];
    const search = document.querySelector('#project-search');
    const clearSearch = document.querySelector('#clear-search');
    const tabs = [...document.querySelectorAll('[data-category-filter]')];
    let category = '';
    const date = document.querySelector('#project-date');
    const sort = document.querySelector('#project-sort');
    const recent = document.querySelector('.dashboard-recent');
    const viewButtons = document.querySelectorAll('[data-project-view]');
    const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
    const storageKey = 'studio-project-library';
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(storageKey)) ?? {}; } catch {}
    const filterMenus = Object.entries({ date, sort }).map(([key, input]) => {
      const menu = input.closest('details');
      const trigger = menu.querySelector('summary');
      const choices = [...menu.querySelectorAll('[data-choice]')];
      if (choices.some(choice => choice.dataset.choice === saved[key])) input.value = saved[key];
      for (const choice of choices) {
        choice.addEventListener('click', () => {
          input.value = choice.dataset.choice;
          menu.open = false;
          trigger.focus({ preventScroll: true });
          updateProjects();
        });
      }
      menu.addEventListener('keydown', event => {
        if (event.key === 'Escape' && menu.open) {
          event.preventDefault();
          menu.open = false;
          trigger.focus();
          return;
        }
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        menu.open = true;
        const index = choices.indexOf(document.activeElement);
        let next = index < 0 ? choices.findIndex(choice => choice.dataset.choice === input.value)
          : (index + (event.key === 'ArrowUp' ? -1 : 1) + choices.length) % choices.length;
        if (event.key === 'Home') next = 0;
        if (event.key === 'End') next = choices.length - 1;
        choices[next].focus();
      });
      menu.addEventListener('focusout', event => {
        if (event.relatedTarget && event.relatedTarget !== document.body && !menu.contains(event.relatedTarget)) menu.open = false;
      });
      return { menu, choices, input, trigger };
    });
    document.addEventListener('click', event => {
      for (const {menu} of filterMenus) if (menu.open && !menu.contains(event.target)) menu.open = false;
    });
    if (tabs.some(tab => tab.dataset.categoryFilter === saved.category)) category = saved.category;
    search.value = typeof saved.search === 'string' ? saved.search : '';
    let view = saved.view === 'list' ? 'list' : 'grid';

    function selectedDateRange(value) {
      if (!value) return null;
      const now = new Date();
      const day = offset => new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset).getTime();
      if (value === 'yesterday') return [day(-1), day(0)];
      if (value === 'year') {
        return [new Date(now.getFullYear() - 1, now.getMonth(), now.getDate()).getTime(), day(1)];
      }
      const days = { today: 1, '30': 30, '90': 90 }[value];
      return days ? [day(1 - days), day(1)] : null;
    }
    function updateProjects() {
      const phrase = search.value.trim().toLocaleLowerCase();
      const range = selectedDateRange(date.value);
      const filtered = Boolean(phrase || category || range);
      clearSearch.hidden = !search.value;
      if (recent) recent.hidden = filtered;
      const sorted = [...cards].sort((a, b) => {
        if (sort.value === 'az') return collator.compare(a.dataset.name, b.dataset.name);
        if (sort.value === 'za') return collator.compare(b.dataset.name, a.dataset.name);
        if (sort.value === 'created') return b.dataset.created.localeCompare(a.dataset.created);
        if (!a.dataset.date || !b.dataset.date) return Number(Boolean(b.dataset.date)) - Number(Boolean(a.dataset.date));
        const difference = Date.parse(b.dataset.date) - Date.parse(a.dataset.date);
        return sort.value === 'oldest' ? -difference : difference;
      });
      let count = 0;
      for (const [index, card] of sorted.entries()) {
        const timestamp = Date.parse(card.dataset.date);
        card.hidden = !card.dataset.name.toLocaleLowerCase().includes(phrase) ||
          (Boolean(category) && card.dataset.category !== category) ||
          (Boolean(range) && !(timestamp >= range[0] && timestamp < range[1]));
        if (!card.hidden) count++;
        if (gallery.children[index] !== card) gallery.insertBefore(card, gallery.children[index]);
      }
      document.querySelector('#project-count').textContent = count + (count === 1 ? ' project' : ' projects');
      document.querySelector('#project-no-results').hidden = !cards.length || count !== 0;
      document.querySelector('#project-no-results h3').textContent = phrase ? 'No projects match your search' : 'No projects match these filters';
      for (const tab of tabs) tab.setAttribute('aria-pressed', String(tab.dataset.categoryFilter === category));
      for (const {choices, input, trigger} of filterMenus) {
        trigger.classList.toggle('filter-applied', input.value !== choices[0].dataset.choice);
        for (const choice of choices) {
          const selected = choice.dataset.choice === input.value;
          choice.setAttribute('aria-pressed', String(selected));
          if (selected) trigger.setAttribute('aria-label', trigger.textContent + ', ' + choice.textContent);
        }
      }
      gallery.dataset.view = view;
      for (const button of viewButtons) button.setAttribute('aria-pressed', String(button.dataset.projectView === view));
      try {
        localStorage.setItem(storageKey, JSON.stringify({ search: search.value, category: category,
          date: date.value, sort: sort.value, view }));
      } catch {}
    }
    addEventListener('pageshow', updateProjects);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && date.value) updateProjects();
    });
    search.addEventListener('input', updateProjects);
    for (const tab of tabs) tab.addEventListener('click', () => {
      category = tab.dataset.categoryFilter;
      updateProjects();
    });
    clearSearch.addEventListener('click', () => {
      search.value = '';
      updateProjects();
      search.focus();
    });
    for (const button of document.querySelectorAll('[data-reset-projects]')) {
      button.addEventListener('click', () => {
        search.value = category = date.value = '';
        sort.value = 'recent';
        updateProjects();
        tabs[0].focus();
      });
    }
    for (const button of viewButtons) button.addEventListener('click', () => {
      view = button.dataset.projectView;
      updateProjects();
    });

    const absolute = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
    const calendarDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
    for (const time of document.querySelectorAll('.project-tile time')) {
      const value = new Date(time.dateTime);
      if (!Number.isFinite(value.valueOf())) continue;
      time.textContent = time.dataset.label + ' ' + calendarDate.format(value);
      time.title = absolute.format(value);
    }

    const actionForm = actionDialog.querySelector('form');
    const description = actionDialog.querySelector('.project-action-description');
    const submit = actionForm.querySelector('button[type="submit"]');
    const fields = actionDialog.querySelector('.project-edit-fields');
    const dashboard = document.querySelector('.dashboard-content');
    const menus = [...dashboard.querySelectorAll('.project-menu')];
    for (const menu of menus) menu.querySelector('summary').addEventListener('click', () => {
      for (const other of menus) if (other !== menu) other.open = false;
    });
    document.addEventListener('click', event => {
      for (const menu of menus) if (menu.open && !menu.contains(event.target)) menu.open = false;
    });
    dashboard.addEventListener('keydown', event => {
      const menu = event.target.closest('.project-menu[open]');
      if (event.key !== 'Escape' || !menu) return;
      menu.open = false;
      menu.querySelector('summary').focus();
    });
    let actionTrigger;
    actionDialog.addEventListener('close', () => actionTrigger?.focus());
    dashboard.addEventListener('click', event => {
      const button = event.target.closest('[data-project-action]');
      if (!button) return;
      const card = button.closest('.project-tile');
      const action = button.dataset.projectAction;
      const editing = action === 'rename';
      const deleting = action === 'delete';
      actionForm.action = card.querySelector('.project-link').href + '/' + action;
      actionDialog.querySelector('h2').textContent = editing ? 'Rename project' : deleting ? 'Delete project?' : 'Duplicate project?';
      fields.hidden = !editing;
      actionForm.elements.title.disabled = !editing;
      actionForm.elements.title.value = card.dataset.name;
      actionForm.querySelector('.form-message').textContent = '';
      description.hidden = editing;
      description.textContent = deleting
        ? '“' + card.dataset.name + '” and its local media will be permanently deleted.'
        : 'Copy “' + card.dataset.name + '” with its media and saved edits.';
      submit.textContent = editing ? 'Save changes' : deleting ? 'Delete project' : 'Duplicate';
      submit.classList.toggle('button-danger', deleting);
      const menu = button.closest('details');
      actionTrigger = menu.querySelector('summary');
      menu.open = false;
      actionDialog.showModal();
      if (editing) actionForm.elements.title.focus();
    });
    updateProjects();
  }

  const noticeUrl = new URL(location.href);
  const notice = noticeUrl.searchParams.get('notice');
  const notices = {
    created: 'Project created.',
    updated: 'Project renamed.',
    duplicated: 'Project duplicated.',
    deleted: 'Project deleted.',
    busy: 'A media operation is in progress. Try again when it finishes.',
    'duplicate-failed': 'The project could not be duplicated.',
  };
  if (Object.hasOwn(notices, notice)) {
    const toast = document.createElement('div');
    toast.className = 'workspace-toast';
    toast.setAttribute('role', ['busy', 'duplicate-failed'].includes(notice) ? 'alert' : 'status');
    document.body.append(toast);
    requestAnimationFrame(() => {
      toast.append(notices[notice]);
      if (notice === 'deleted') {
        toast.classList.add('delete-toast');
        setTimeout(() => toast.remove(), 3000);
      } else {
        const dismiss = document.createElement('button');
        dismiss.type = 'button';
        dismiss.className = 'button-secondary';
        dismiss.textContent = 'Dismiss';
        dismiss.addEventListener('click', () => toast.remove());
        toast.append(dismiss);
      }
    });
    noticeUrl.searchParams.delete('notice');
    history.replaceState(history.state, '', noticeUrl);
  }
  const thumbnails = new IntersectionObserver((entries, observer) => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting) continue;
      if (target.parentElement.classList.contains('project-preview')) {
        target.parentElement.classList.add('preview-loading');
        const finish = (event) => {
          target.parentElement.classList.remove('preview-loading');
          target.classList.toggle('preview-ready', event.type === 'loadeddata');
        };
        target.addEventListener('loadeddata', finish, { once: true });
        target.addEventListener('error', finish, { once: true });
        target.preload = 'auto';
      } else {
        target.preload = 'metadata';
      }
      target.src = target.dataset.preview;
      observer.unobserve(target);
    }
  }, { rootMargin: '80px' });
  for (const video of document.querySelectorAll('video[data-preview]')) thumbnails.observe(video);

  for (const panel of document.querySelectorAll('[data-filter-panel]')) {
    const query = panel.querySelector('[data-filter-query]');
    const kind = panel.querySelector('[data-filter-kind]');
    const items = [...panel.querySelectorAll('[data-search-item]')];
    const filter = () => {
      const phrase = query.value.trim().toLocaleLowerCase();
      for (const item of items) {
        item.hidden = !item.dataset.name.toLocaleLowerCase().includes(phrase) ||
          Boolean(kind?.value && item.dataset.kind !== kind.value);
      }
      panel.querySelector('.filter-empty').hidden = !(phrase || kind?.value) || items.some((item) => !item.hidden);
    };
    query.addEventListener('input', filter);
    kind?.addEventListener('change', filter);
  }

  const audioWorkspace = document.querySelector('.audio-workspace');
  function showAudioView(view) {
    if (!audioWorkspace) return;
    audioWorkspace.dataset.mobileView = view;
    for (const button of document.querySelectorAll('[data-audio-view]')) {
      button.setAttribute('aria-pressed', String(button.dataset.audioView === view));
    }
  }
  for (const button of document.querySelectorAll('[data-audio-view]')) {
    button.addEventListener('click', () => showAudioView(button.dataset.audioView));
  }
  document.addEventListener('studio-audio-view', (event) => showAudioView(event.detail));
  if (audioWorkspace) showAudioView(audioWorkspace.dataset.mobileView);
  if (new URLSearchParams(location.search).get('voice') === 'generated') showAudioView('clips');

  const audioPlayers = [...document.querySelectorAll('.audio-row audio')];
  for (const player of audioPlayers) {
    const card = player.closest('.audio-row');
    const button = card.querySelector('[data-audio-play]');
    const label = card.dataset.name;
    const update = () => {
      button.textContent = player.paused ? '▶' : '❚❚';
      button.setAttribute('aria-pressed', String(!player.paused));
      button.setAttribute('aria-label', (player.paused ? 'Play ' : 'Pause ') + label);
    };
    button.addEventListener('click', () => {
      if (!player.paused) player.pause();
      else player.play().catch(() => { button.setAttribute('title', 'Audio could not be played'); });
    });
    player.addEventListener('play', () => {
      for (const other of audioPlayers) if (other !== player) other.pause();
      update();
    });
    for (const event of ['pause', 'ended']) player.addEventListener(event, update);
  }
  addEventListener('hashchange', () => {
    if (location.hash !== '#voice') for (const player of audioPlayers) player.pause();
  });

  let allowNavigation = false;
  document.addEventListener('studio-allow-navigation', () => { allowNavigation = true; });
  addEventListener('beforeunload', (event) => {
    if (!allowNavigation && document.querySelector('[data-unsaved="true"]')) {
      event.preventDefault();
      event.returnValue = true;
    }
  });
})();

