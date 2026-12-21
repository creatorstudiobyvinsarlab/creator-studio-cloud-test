export function assemblyView(path, project, sources, audio, cuts, assembly, escapeHtml, musicTracks, music) {
  const sourceById = new Map(sources.map(source => [source.id, source]));
  const library = (assets, track, segment) => assets.map((asset) => {
    const url = `${path}/${segment}/${asset.id}`;
    return `<button type="button" class="library-clip" draggable="true" data-track="${track}" data-search-item
      data-kind="${track === 'audio' ? 'audio' : sourceById.get(asset.source_id)?.is_image ? 'image' : 'video'}" data-name="${escapeHtml(asset.title)}" title="Add ${escapeHtml(asset.title)}"
      data-id="${asset.id}" data-src="${url}" data-duration="${asset.duration_ms}" data-keep-sound="${Boolean(asset.keep_sound)}">
      ${track === 'cut' ? `<video muted preload="none" aria-hidden="true" data-preview="${url}#t=0.1"></video>` : ''}
      <span>${escapeHtml(asset.title)}</span><small>${(asset.duration_ms / 1000).toFixed(1)} s</small><i aria-hidden="true">+</i>
    </button>`;
  }).join('');
  const track = (name, title, placements) => `<section class="assembly-track">
    <div class="track-heading"><h3>${title}</h3><div class="track-navigation">
      <button type="button" data-track-page="-1" aria-label="Show previous ${title.toLowerCase()} clips" disabled>‹</button>
      <button type="button" data-track-page="1" aria-label="Show next ${title.toLowerCase()} clips" disabled>›</button>
      <button type="button" class="expand-library" data-expand-track aria-haspopup="dialog" aria-label="Expand ${title.toLowerCase()}">Expand</button>
    </div></div><ol data-track="${name}" aria-label="${title}">${placements.map(({ id, startMs, endMs }) =>
      `<li data-initial="${id}" data-start="${startMs}" data-end="${endMs}"></li>`).join('')}</ol>
  </section>`;
  return `<section id="assembly" hidden>
    <div class="screen-heading"><h2>Editing workspace</h2><span id="assembly-save-state" class="status-chip ready" role="status">Saved</span></div>
    <form class="assembly" method="post" action="${path}/assembly">
      <div class="assembly-layout">
        <aside class="assembly-library">
          <section class="assembly-library-panel">
            <h3>Project media <button type="button" class="expand-library" data-expand-library>Expand</button></h3>
            <div class="clip-library-scroll">
              <div id="project-media" data-library-content data-library-title="Project media" data-filter-panel>
                <div class="media-tools"><input type="search" data-filter-query aria-label="Search project media" placeholder="Search project media">
                  <select data-filter-kind aria-label="Media category"><option value="">All media</option><option value="video">Videos</option><option value="image">Images</option><option value="audio">Audio</option></select></div>
                <div class="import-actions"><button type="button" data-open-import>Import visuals</button><a href="#voice" data-import-audio>Import audio</a></div>
                <h4>Timeline clips</h4><div class="clip-library">${library(cuts, 'cut', 'slices')}${library(audio, 'audio', 'media')}</div>
                ${!cuts.length && !audio.length ? '<p>Import audio or save a visual cut to start your timeline.</p>' : ''}
                ${sources.length ? '<h4>Source files</h4>' : ''}
                <div class="source-list">${sources.map(asset => `<button type="button" data-source-id="${asset.id}" data-search-item data-name="${escapeHtml(asset.title)}" data-kind="${asset.is_image ? 'image' : 'video'}"><span>${escapeHtml(asset.title)}</span><small>Open in Video</small></button>`).join('')}</div>
                <p class="filter-empty" hidden>No project files match this filter.</p>
              </div>
            </div>
          </section>
        </aside>
        <div class="assembly-editor">
          <div class="master-preview">
            <div class="preview-heading"><h3>Preview</h3><button type="button" data-fullscreen hidden>Full screen</button><small>${project.aspect_ratio} &middot; ${project.aspect_ratio === "9:16" ? "Short / Reel" : "Long video"}</small></div>
            <div class="preview-empty empty-state" id="assembly-preview-empty"><span class="empty-icon" aria-hidden="true">▷</span>
              <h4>Add a visual clip to preview</h4><a href="#video-workspace">Import or trim a visual</a></div>
            <video muted playsinline preload="auto" aria-label="Preview preview" style="aspect-ratio:${project.aspect_ratio.replace(':', '/')}"></video>
            <audio preload="auto"></audio>
            <div class="preview-controls">
              <button type="button" id="assembly-play" aria-keyshortcuts="Space" title="Play or pause (Space)">Play</button>
              <input id="assembly-seek" type="range" min="0" max="0" value="0" step="0.01" aria-label="Preview position">
              <output id="assembly-time"></output>
            </div>
          </div>
          ${track('cut', 'Visual track', assembly.cuts)}
          ${track('audio', 'Audio track', assembly.audio)}
          <div class="assembly-footer">
            <div class="mobile-actions">
              <button type="button" data-expand-library data-library-target="project-media">Project media</button>
              
            </div>
            <details class="soundtrack-panel"><summary>Soundtrack</summary><div class="music-tools">
              <label>Background music<select name="music">
                <option value="">None</option>
                ${musicTracks.map(({ id, title }) => `<option value="${id}" data-src="/music/${id}" ${music.track === id ? 'selected' : ''}>${title}</option>`).join('')}
              </select></label>
              <label>Music volume <output id="music-volume-label">${music.volume}%</output>
                <input name="musicVolume" type="range" min="0" max="100" value="${music.volume}"></label>
              <button id="audition-music" type="button" disabled>Preview music</button>
            </div></details>
            <p id="assembly-pacing" role="status"></p>
            <button type="submit">Save &amp; open export</button>
          </div>
        </div>
      </div>
      <dialog id="clip-properties" aria-labelledby="properties-heading"><div class="library-dialog-header"><h2 id="properties-heading">Clip properties</h2><button type="button" data-close-properties>Close</button></div>
        <p data-clip-name></p><div class="placement-trim" aria-label="Clip trim">
          <input type="range" data-trim-in aria-label="Drag clip start" step="0.001" min="0">
          <input type="range" data-trim-out aria-label="Drag clip end" step="0.001" min="0">
        </div><div class="property-fields"><label>In point (s)<input type="number" data-in min="0" step="0.001"></label>
        <label>Out point (s)<input type="number" data-out min="0" step="0.001"></label></div>
        <p role="status"></p><button type="button" data-apply>Apply trim</button></dialog>
      <dialog id="expanded-track" aria-labelledby="expanded-track-title">
        <div class="library-dialog-header"><h2 id="expanded-track-title"></h2>
          <button type="button" id="close-expanded-track">Close</button></div>
        <div class="expanded-track-body"></div>
      </dialog>
    </form>
    <script src="/assembly-client.js" defer></script>
  </section>`;
}
