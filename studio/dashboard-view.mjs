import { brand, faviconLinks } from './public-view.mjs';

const categories = new Map([['9:16', 'Shorts &amp; Reels'], ['16:9', 'Long Videos']]);

function filterMenu(id, label, options) {
  return `<details class="filter-menu" name="project-filter-menus">
    <summary>${label}</summary>
    <div class="filter-options" role="group" aria-label="${label}">
      ${options.map(([value, text], index) =>
        `<button type="button" data-choice="${value}" aria-pressed="${index === 0}">${text}</button>`).join('')}
    </div>
    <input type="hidden" id="${id}" value="${options[0][0]}">
  </details>`;
}

function recordedDate(value) {
  if (!value) return '';
  const timestamp = Date.parse(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)
    ? value.replace(' ', 'T') + 'Z' : value);
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : '';
}

export function dashboardView(projects, escapeHtml, themePicker, email) {
  const items = projects.map(project => {
    const modified = recordedDate(project.updated_at);
    return { ...project, modified, lastRecorded: modified || recordedDate(project.created_at) };
  });
  const card = (project) => {
    const title = escapeHtml(project.title);
    const path = `/projects/${project.id}`;
    const date = project.lastRecorded;
    const dateLabel = project.modified ? 'Edited' : 'Created';
    const category = categories.get(project.aspect_ratio);
    const preview = project.previewUrl
      ? `<video muted playsinline preload="none" data-preview="${project.previewUrl}#t=0.1" aria-hidden="true"></video>`
      : '';
    return `<article class="project project-tile" data-name="${title}" data-category="${category ? project.aspect_ratio : ''}" data-date="${date}" data-created="${recordedDate(project.created_at)}">
      <a href="${path}" class="project-link">
        <div class="project-preview"><div class="cover-art" aria-hidden="true"><i></i><i></i><i></i></div>${preview}
          <span class="open-overlay" aria-hidden="true">Open project ↗</span></div>
        <div class="project-tile-meta">
          <h3>${title}</h3>
          <div class="project-facts">${category ? `<span class="project-type">${category}</span>
            <small class="project-format">${project.aspect_ratio}</small>` : ''}</div>
          <small class="project-edited">${date ? `<time datetime="${date}" data-label="${dateLabel}">${dateLabel} ${date.slice(0, 10)}</time>` : 'Date unavailable'}</small>
        </div>
      </a>
      <details class="project-menu">
        <summary aria-label="Actions for ${title}" title="Project actions"><span class="project-menu-dots" aria-hidden="true"></span></summary>
        <div class="project-menu-items">
          <a href="${path}">Open project</a>
          <button type="button" data-project-action="rename">Rename</button>
          <button type="button" data-project-action="duplicate">Duplicate</button>
          <button type="button" data-project-action="delete">Delete</button>
        </div>
      </details>
    </article>`;
  };

  const edited = items.filter(project => project.modified).sort((a, b) => b.modified.localeCompare(a.modified));
  const recentItems = edited.length ? edited : items.filter(project => project.lastRecorded);
  const recent = recentItems.length ? `<section class="dashboard-recent" aria-labelledby="recent-heading">
    <div class="project-section-heading"><h2 id="recent-heading">${edited.length ? 'Recently edited' : 'Recent projects'}</h2><a href="#project-library">View all projects</a></div>
    <div class="dashboard-projects recent-projects">${recentItems.slice(0, 3).map(project => card(project)).join('')}</div>
  </section>` : '';

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>Projects · Creator Studio</title>${faviconLinks}<script src="/theme.js"></script><link rel="stylesheet" href="/welcome.css"><link rel="stylesheet" href="/dashboard.css">
    <script src="/design-client.js" defer></script></head><body class="projects-page">
    <a class="skip skip-link" href="#main-content">Skip to projects</a>
    <header><div class="shell top">${brand()}<div class="tools">${themePicker}
      <details class="profile-menu menu"><summary aria-label="Account menu">${escapeHtml(email.slice(0,1).toUpperCase())}</summary>
      <nav aria-label="Account"><strong>${escapeHtml(email)}</strong><form method="post" action="/logout"><button>Log out</button></form></nav></details>
    </div></div></header><main class="shell dashboard-content" id="main-content" tabindex="-1">
    <section class="dashboard-intro" aria-labelledby="projects-heading">
      <div class="intro-copy"><p class="label">Creative workspace</p><h1 id="projects-heading">Your projects.</h1>
      <p>Pick up your last edit or start a new video.</p></div><div class="format-art" aria-hidden="true"><i>16:9</i><i>9:16</i></div>
      <div class="intro-controls">
      <div class="dashboard-search">
        <div class="dashboard-search-field">
          <span class="dashboard-search-icon" aria-hidden="true"></span>
          <input id="project-search" type="search" aria-label="Search projects by name" placeholder="Search projects by name">
        </div>
        <button type="button" id="clear-search" class="button-secondary" hidden>Clear search</button>
      </div>
      <div class="dashboard-intro-actions">
        <button class="button primary" type="button" id="new-project" aria-haspopup="dialog">＋ New project</button>
        
      </div>
      </div></section>
    ${recent}
    <section id="project-library" aria-labelledby="project-list-heading">
      <div class="project-section-heading"><h2 id="project-list-heading">All Projects</h2>
        <span class="filter-announcement" id="project-count" role="status">${projects.length} project${projects.length === 1 ? '' : 's'}</span></div>
      <div class="dashboard-filters">
        <div class="category-tabs" role="group" aria-label="Project category">${[['','All Projects'],...categories].map(([ratio,label])=>
          `<button type="button" data-category-filter="${ratio}" aria-pressed="${!ratio}">${label} <small>${ratio ? items.filter(item=>item.aspect_ratio===ratio).length : items.length}</small></button>`).join('')}</div>
        ${filterMenu('project-date', 'Date modified', [
          ['', 'Anytime'], ['today', 'Today'], ['yesterday', 'Yesterday'],
          ['30', 'Last 30 days'], ['90', 'Last 90 days'], ['year', 'Last year']
        ])}
        ${filterMenu('project-sort', 'Sort by', [
          ['recent', 'Recently edited'], ['created', 'Newest created'], ['oldest', 'Oldest edited'],
          ['az', 'Name (A–Z)'], ['za', 'Name (Z–A)']
        ])}
        <button type="button" data-reset-projects class="button-secondary">Clear filters</button>
        <div class="project-views" role="group" aria-label="Project view">
          <button type="button" data-project-view="grid" aria-label="Grid view" title="Grid view" aria-pressed="true">▦</button>
          <button type="button" data-project-view="list" aria-label="List view" title="List view" aria-pressed="false">☰</button>
        </div>
      </div>
      <div class="dashboard-projects" id="all-projects">${items.map(project => card(project)).join('')}</div>
      ${projects.length ? '' : `<section class="empty-state dashboard-empty">
        <div class="empty-film" aria-hidden="true"><i></i><i></i><i></i></div><h3>Your creative workspace is waiting.</h3>
        <p>Create a project to bring your footage, audio, and edits together.</p>
        <button type="button" data-open-new-project>Create your first project</button>
      </section>`}
      <div id="project-no-results" class="empty-state dashboard-empty" hidden>
        <h3>No matching projects</h3><p>Try a different name or clear your filters.</p>
        <button type="button" data-reset-projects>Clear filters</button>
      </div>
    </section>
    <dialog id="create-project-dialog" class="studio-dialog" aria-labelledby="create-project-title">
      <div class="library-dialog-header"><h2 id="create-project-title">New project</h2>
        <button type="button" data-close-dialog aria-label="Close new project">Close</button></div>
      <form class="create-project-form" method="post" action="/projects">
        <input type="hidden" name="source" value="dashboard">
        <label>Project title<input name="title" required maxlength="120" placeholder="Name your project" autofocus></label>
        <fieldset class="ratio-picker"><legend>Aspect ratio</legend>
          <label><input name="aspectRatio" type="radio" value="9:16" checked>
            <span class="ratio-icon portrait" aria-hidden="true"></span><strong>${categories.get('9:16')}</strong><small>9:16</small></label>
          <label><input name="aspectRatio" type="radio" value="16:9">
            <span class="ratio-icon landscape" aria-hidden="true"></span><strong>${categories.get('16:9')}</strong><small>16:9</small></label>
        </fieldset>
        <p role="status" class="form-message"></p>
        <button>Create project</button>
      </form>
    </dialog>
    <dialog id="project-action-dialog" class="studio-dialog" aria-labelledby="project-action-title">
      <div class="library-dialog-header"><h2 id="project-action-title"></h2><button type="button" data-close-dialog>Cancel</button></div>
      <form class="create-project-form" method="post">
        <input type="hidden" name="return" value="dashboard">
        <p class="project-action-description" hidden></p>
        <div class="project-edit-fields">
          <label>Project title<input name="title" required maxlength="120"></label>
        </div>
        <p role="status" class="form-message"></p>
        <button type="submit"></button>
      </form>
    </dialog>
  </main></body></html>`;
}

