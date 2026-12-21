(() => {
  if (!('showPopover' in HTMLElement.prototype)) return;
  const refresh = new Map();
  let active;

  let disclosure;
  function positionPanel({ trigger, panel }) {
    const box = trigger.getBoundingClientRect();
    if (!box.width || !box.height) return;
    const viewport = window.visualViewport;
    const x = viewport?.offsetLeft || 0;
    const y = viewport?.offsetTop || 0;
    const width = viewport?.width || document.documentElement.clientWidth;
    const height = viewport?.height || document.documentElement.clientHeight;
    const above = box.top - y - 12;
    const below = y + height - box.bottom - 12;
    const roomBelow = below >= Math.min(panel.scrollHeight + 2, 320) || below >= above;
    panel.style.minWidth = Math.min(Math.max(180, box.width), width - 16) + 'px';
    panel.style.maxWidth = width - 16 + 'px';
    panel.style.maxHeight = Math.max(40, roomBelow ? below : above) + 'px';
    panel.style.left = Math.max(x + 8, Math.min(box.left, x + width - panel.offsetWidth - 8)) + 'px';
    panel.style.top = (roomBelow ? box.bottom + 5 : box.top - panel.offsetHeight - 5) + 'px';
  }

  function position() {
    if (disclosure) positionPanel(disclosure);
    if (active) positionPanel(active);
  }

  for (const details of document.querySelectorAll('.workspace-settings,.soundtrack-panel')) {
    const trigger = details.querySelector('summary');
    const panel = trigger.nextElementSibling;
    panel.popover = 'manual';
    panel.classList.add('editor-disclosure');
    details.addEventListener('toggle', () => {
      if (!details.open) {
        if (active && panel.contains(active.trigger)) close();
        panel.hidePopover();
        if (disclosure?.details === details) disclosure = null;
        return;
      }
      if (disclosure && disclosure.details !== details) disclosure.details.open = false;
      disclosure = { details, trigger, panel };
      panel.showPopover();
      position();
    });
  }

  function close(returnFocus = false) {
    if (!active) return;
    const { panel, trigger } = active;
    active = null;
    panel.hidePopover();
    trigger.setAttribute('aria-expanded', 'false');
    if (returnFocus) trigger.focus({ preventScroll: true });
  }

  function enhance(select, index) {
    const label = select.getAttribute('aria-label') || select.labels?.[0]?.firstChild?.textContent.trim() || select.name;
    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'choice-trigger';
    const panel = document.createElement('div');
    panel.className = 'filter-options editor-options';
    panel.id = 'editor-options-' + index;
    panel.popover = 'manual';
    panel.setAttribute('role', 'group');
    panel.setAttribute('aria-label', label);
    trigger.setAttribute('aria-controls', panel.id);
    trigger.setAttribute('aria-expanded', 'false');
    // Keep the native control in its original form for validation, submission and editor events.
    select.hidden = true;
    select.after(trigger);
    // Use the trigger's own tree so the menu remains interactive inside a modal dialog.
    trigger.after(panel);
    const choices = Array.from(select.options, (option, i) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = option.label;
      button.addEventListener('click', event => {
        event.preventDefault();
        if (select.selectedIndex !== i) {
          select.selectedIndex = i;
          select.dispatchEvent(new Event('input', { bubbles: true }));
          select.dispatchEvent(new Event('change', { bubbles: true }));
        }
        sync();
        close(true);
      });
      panel.append(button);
      return button;
    });
    function sync() {
      const value = select.selectedOptions[0]?.label || '';
      trigger.textContent = value;
      trigger.disabled = select.disabled;
      trigger.setAttribute('aria-label', label + ', ' + value);
      choices.forEach((choice, i) => {
        choice.disabled = select.options[i].disabled;
        choice.setAttribute('aria-pressed', String(i === select.selectedIndex));
      });
    }
    function open() {
      close();
      sync();
      active = { panel, trigger };
      panel.showPopover();
      trigger.setAttribute('aria-expanded', 'true');
      position();
      choices[select.selectedIndex]?.focus({ preventScroll: true });
      choices[select.selectedIndex]?.scrollIntoView({ block: 'nearest' });
    }
    trigger.onclick = event => {
      event.preventDefault();
      if (active?.trigger === trigger) close(true);
      else open();
    };
    function navigate(event) {
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const wasOpen = active?.trigger === trigger;
      if (!wasOpen) open();
      const enabled = choices.filter(choice => !choice.disabled);
      let i = enabled.indexOf(document.activeElement);
      if (event.key === 'Home') i = 0;
      else if (event.key === 'End') i = enabled.length - 1;
      else if (wasOpen) i = (i + (event.key === 'ArrowDown' ? 1 : -1) + enabled.length) % enabled.length;
      enabled[i]?.focus();
    }
    trigger.onkeydown = panel.onkeydown = navigate;
    refresh.set(select, sync);
    select.addEventListener('change', sync);
    select.form?.addEventListener('reset', () => queueMicrotask(sync));
    sync();
  }
  document.querySelectorAll('.project-workspace select').forEach(enhance);
  document.addEventListener('studio-choices-restored', event => {
    for (const select of event.target.querySelectorAll('select')) refresh.get(select)?.();
  });
  document.addEventListener('pointerdown', event => {
    if (active && !active.panel.contains(event.target) && !active.trigger.contains(event.target)) close();
    if (disclosure && !disclosure.details.contains(event.target)) disclosure.details.open = false;
  }, true);
  document.addEventListener('focusin', event => {
    if (active && !active.panel.contains(event.target) && event.target !== active.trigger) close();
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && active) {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    } else if (event.key === 'Escape' && disclosure) {
      event.preventDefault();
      disclosure.details.open = false;
      disclosure.trigger.focus();
    }
  }, true);
  document.addEventListener('scroll', event => {
    if ((active || disclosure) && !active?.panel.contains(event.target)) position();
  }, true);
  window.addEventListener('resize', position);
  window.visualViewport?.addEventListener('resize', position);
  window.addEventListener('hashchange', () => {
    close();
    if (disclosure) disclosure.details.open = false;
  });
  document.addEventListener('close', () => close(), true);
})();
