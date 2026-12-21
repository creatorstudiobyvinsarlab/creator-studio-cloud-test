function timeLabel(milliseconds) {
  const seconds = Math.floor(milliseconds / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export function exportsView({ path, project, assembly, exports, justSaved, musicTitle, error }) {
  const running = exports.some((item) => item.status === 'rendering' || item.status === 'queued');
  const queued = exports.some(item => item.status === 'queued');
  const latest = exports.find((item) => item.status === 'ready');
  const duration = (clips) => clips.reduce((total, clip) => total + clip.endMs - clip.startMs, 0);
  const footage = duration(assembly.cuts);
  const missing = duration(assembly.audio) - footage;
  const blocked = !footage
    ? 'Add at least one video or image clip, then save the assembly.'
    : missing > 50 ? `Add ${(missing / 1000).toFixed(2)} s of footage, then save the assembly again.` : '';
  const title = (item) => `Export ${exports.length - exports.indexOf(item)}`;
  const failureHelp = {
    storage: 'Storage limit reached. Free space or shorten the export.',
    timeout: 'Render time limit reached. Shorten the assembly and retry.',
    interrupted: 'Rendering was interrupted twice. Use Render MP4 to retry.',
  };
  return `<section id="exports" hidden data-rendering="${running}">
    <div class="screen-heading"><h2>Export video</h2></div>
    <div class="exports-panel exports-workspace">
      <section class="export-summary" aria-label="Render settings">
        <div><h3>MP4 export</h3><small>${project.aspect_ratio === "9:16" ? "1080 × 1920" : "1920 × 1080"} · 30 fps · H.264</small>
          <p>${project.aspect_ratio} <span aria-hidden="true">·</span> ${timeLabel(footage)} <span aria-hidden="true">·</span> ${assembly.cuts.length} visual clips
          ${musicTitle ? `<span aria-hidden="true">·</span> ${musicTitle}` : ''}</p>
        </div>
        <form method="post" action="${path}/exports">
          <button class="export-action" ${running || blocked ? 'disabled' : ''}>${running ? 'Rendering…' : 'Render MP4'}</button>
        </form>
        ${blocked ? `<p class="notice warning" role="status">${blocked} <a href="#assembly">Back to Assembly</a></p>` : ''}
        ${justSaved && !blocked ? '<p class="notice success" role="status">Assembly saved. Ready to render.</p>' : ''}
        ${error ? `<p class="notice danger" role="alert">${error}</p>` : ''}
      </section>
      ${running ? '<progress aria-label="Export in progress"></progress>' : ''}
      <div class="export-results">
        <section class="export-feature"><h3>Latest video</h3>
          ${latest ? `<video controls playsinline preload="metadata" src="${path}/exports/${latest.id}#t=0.001"></video>
            <a class="primary-link export-action" href="${path}/exports/${latest.id}?download">Download MP4</a>`
          : `<div class="empty-state"><span class="empty-icon" aria-hidden="true">▷</span>
            <h4>${queued ? 'Your video is queued' : running ? 'Your video is rendering' : 'Your video will appear here'}</h4></div>`}
        </section>
        <section class="export-history"><h3>Export history</h3>
          ${exports.length ? `<ol>${exports.map((item) => `<li>
            <div><strong>${title(item)}</strong>
              <span class="status-chip ${item.status}">${{ ready: 'Ready', failed: 'Failed', rendering: 'Rendering', queued: 'Queued' }[item.status]}</span></div>
            ${item.status === 'ready' ? `<a class="primary-link export-action" aria-label="Download ${title(item)}" href="${path}/exports/${item.id}?download">Download</a>`
              : item.status === 'failed' ? `<small>${failureHelp[item.failure] ?? 'Use Render MP4 to retry with the current assembly.'}</small>` : item.status === 'queued' ? '<small role="status">Waiting for the render worker.</small>' : '<small role="status">Rendering video.</small>'}
          </li>`).join('')}</ol>` : '<p>No exports yet.</p>'}
        </section>
      </div>
    </div>
  </section>`;
}
