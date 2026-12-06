// Jam — band practice charts. Plain HTML/JS, no build step.
// Routing via URL hash:
//   #              -> picker
//   #<slug>        -> chart view
//   #<slug>/lyrics -> lyrics view

const state = {
  index: null,        // { songs: [{slug,title,artist}, ...] }
  song: null,         // current song data
  slug: null,
  view: 'chart',      // 'chart' | 'lyrics'
  wakeLock: null,
};

const root = () => document.getElementById('root');

// ---------------- Boot ----------------
window.addEventListener('DOMContentLoaded', init);
window.addEventListener('hashchange', route);
window.addEventListener('keydown', onKey);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && state.slug) requestWakeLock();
});

async function init() {
  applySavedTheme();
  try {
    state.index = await fetchJSON('songs/index.json');
  } catch (err) {
    showFatal(`Couldn't load songs/index.json — ${err.message}.\nMake sure you're serving via http (e.g. \`python3 -m http.server\` from the jam folder), not opening the file directly.`);
    return;
  }
  applyNavOrder(state.index);
  await route();
}

// Named setlists, with compatibility for the original show: N data.
function memberships(song, index = state.index) {
  const lists = [...(song.setlists || [])];
  if (song.show) lists.push({ name: index.setlist || 'Show', position: song.show });
  return lists;
}

function setlistGroups(index) {
  const names = [...(index.setlists || [])];
  for (const song of index.songs) {
    for (const list of memberships(song, index)) {
      if (!names.includes(list.name)) names.push(list.name);
    }
  }
  return names.map(name => ({ name, songs: index.songs
    .filter(song => memberships(song, index).some(list => list.name === name))
    .sort((a, b) => memberships(a, index).find(l => l.name === name).position
      - memberships(b, index).find(l => l.name === name).position) }));
}

function applyNavOrder(index) {
  const bySlug = new Map(index.songs.map(s => [s.slug, s]));
  const slugs = Array.isArray(index.navOrder) && index.navOrder.length ? index.navOrder
    : setlistGroups(index).flatMap(group => group.songs.map(s => s.slug));
  index.songs = [...new Set([...slugs, ...bySlug.keys()])]
    .map(slug => bySlug.get(slug)).filter(Boolean);
}

// ---------------- Routing ----------------
async function route() {
  const hash = location.hash.replace(/^#/, '');
  if (!hash) {
    state.song = null; state.slug = null;
    releaseWakeLock();
    document.body.classList.remove('in-song');
    document.body.classList.remove('slide-chart');
    document.body.classList.remove('has-amp-preset');
    renderPicker();
    return;
  }
  const [slug, view] = hash.split('/');
  state.view = view === 'lyrics' ? 'lyrics' : 'chart';
  if (state.slug !== slug) {
    try {
      state.song = await fetchJSON(`songs/${slug}.json`);
      // Try to merge a local-only lyrics overlay (gitignored: songs-local/).
      // Public site has no overlay → fetch fails silently; chart-only rendered.
      try {
        const overlay = await fetchJSON(`songs-local/${slug}.json`);
        if (overlay && overlay.lyrics) state.song.lyrics = overlay.lyrics;
        if (overlay && overlay.slideImages) state.song.slideImages = overlay.slideImages;
        if (overlay && overlay.lyricsImages) state.song.lyricsImages = overlay.lyricsImages;
      } catch (_) { /* no overlay — that's fine */ }
      state.slug = slug;
    } catch (err) {
      showFatal(`Couldn't load song "${slug}" — ${err.message}`);
      return;
    }
  }
  document.body.classList.add('in-song');
  requestWakeLock();
  renderSong();
}

// ---------------- Picker ----------------
function renderPicker() {
  const songs = state.index.songs;
  const groups = setlistGroups(state.index);
  const otherSongs = songs.filter(s => !memberships(s).length);

  const cardHTML = (s, badge) => `
    <button class="song-card${badge ? ' show-song' : ''}" data-slug="${attr(s.slug)}">
      ${badge ? `<div class="show-badge">${badge}</div>` : ''}
      <div class="title">${esc(s.title)}</div>
      <div class="artist">${esc(s.artist || '')}</div>
      <div class="meta">${songMetaLine(s)}</div>
    </button>
  `;

  const showSection = groups.filter(group => group.songs.length).map(group => `
    <section class="setlist-section">
      <h2 class="setlist-h">🎤 ${esc(group.name)} <span class="count">· ${group.songs.length} songs</span></h2>
      <div class="grid">
        ${group.songs.map(s => cardHTML(s, String(memberships(s).find(l => l.name === group.name).position))).join('')}
      </div>
    </section>
  `).join('');

  const otherSection = otherSongs.length ? `
    <section class="setlist-section">
      <h2 class="setlist-h other">Other songs <span class="count">· ${otherSongs.length}</span></h2>
      <div class="grid">
        ${otherSongs.map(s => cardHTML(s, '')).join('')}
      </div>
    </section>
  ` : '';

  root().innerHTML = `
    <div class="picker">
      <h1>Jam <span class="sub">band practice charts · ${songs.length} songs</span></h1>
      <div class="picker-scroll">
        ${showSection}
        ${otherSection}
      </div>
    </div>
  `;
  root().querySelectorAll('.song-card').forEach(el => {
    el.addEventListener('click', () => {
      location.hash = `#${el.dataset.slug}`;
    });
  });
}

function songMetaLine(s) {
  const parts = [];
  if (s.chartStatus) parts.push(esc(s.chartStatus));
  if (s.key) parts.push(esc(s.key));
  if (s.bpm) parts.push(`${s.bpm} bpm`);
  if (s.timeSig) parts.push(esc(s.timeSig));
  return parts.join('<span class="dot">·</span>');
}

// ---------------- Song shell ----------------
function renderSong() {
  const song = state.song;
  const slug = state.slug;
  const songsList = state.index.songs;
  const idx = songsList.findIndex(s => s.slug === slug);
  const prev = songsList[(idx - 1 + songsList.length) % songsList.length];
  const next = songsList[(idx + 1) % songsList.length];
  const position = idx >= 0 ? `${idx + 1} / ${songsList.length}` : '';

  document.body.classList.toggle('has-amp-preset', Boolean(song.ampPresetImage));

  root().innerHTML = `
    <div class="song" dir="${song.dir === 'rtl' ? 'rtl' : 'ltr'}">
      <div class="song-head">
        <div class="title-block">
          ${memberships(song).map(l => `<span class="show-pill">${esc(l.name)} #${l.position}</span>`).join('')}
          <span class="title">${esc(song.title)}</span>
          <span class="artist">— ${esc(song.artist || '')}</span>
        </div>
        <div class="meta">
          ${song.key    ? `<span>Key <b>${esc(song.key)}</b></span><span class="dot">·</span>` : ''}
          ${song.bpm    ? `<span><b>${song.bpm}</b> bpm</span><span class="dot">·</span>` : ''}
          ${song.timeSig? `<span>${esc(song.timeSig)}</span><span class="dot">·</span>` : ''}
          ${song.opening? `<span class="cue">▶ ${esc(song.opening)}</span>` : ''}
          ${song.opening && song.ending ? '<span class="dot">·</span>' : ''}
          ${song.ending ? `<span class="cue">■ ${esc(song.ending)}</span>` : ''}
        </div>
        ${song.chartNote ? `<div class="chart-note" dir="auto">${esc(song.chartNote)} ${(song.sources || []).filter(source => /^https?:\/\//.test(source.url)).map(source => `<a href="${attr(source.url)}" target="_blank" rel="noopener noreferrer">${esc(source.label)}</a>`).join(' · ')}</div>` : ''}
        <div class="song-tools">
          <div class="view-toggle" aria-label="View">
            <button type="button" data-view="chart"  class="${state.view==='chart' ?'active':''}" aria-pressed="${state.view==='chart'}">Chart</button>
            <button type="button" data-view="lyrics" class="${state.view==='lyrics'?'active':''}" aria-pressed="${state.view==='lyrics'}">Lyrics</button>
          </div>
          <div class="song-actions" aria-label="Touch controls">
            <button type="button" class="song-action icon" data-action="prev" aria-label="Previous song" title="${attr(prev.title || 'Previous song')}">‹</button>
            <button type="button" class="song-action" data-action="setlist">Setlist</button>
            ${position ? `<span class="song-position" aria-label="Song ${idx + 1} of ${songsList.length}">${position}</span>` : ''}
            <button type="button" class="song-action icon" data-action="fullscreen" aria-label="Toggle fullscreen" title="Toggle fullscreen">⛶</button>
            <button type="button" class="song-action icon" data-action="reload" aria-label="Reload song" title="Reload song">↻</button>
            <button type="button" class="song-action icon" data-action="next" aria-label="Next song" title="${attr(next.title || 'Next song')}">›</button>
          </div>
        </div>
      </div>
      <div class="song-body">
        <aside class="form-side">${renderFormSide(song)}</aside>
        <main class="song-main" dir="${song.dir === 'rtl' ? 'rtl' : 'ltr'}"><div id="view-area"></div></main>
      </div>
    </div>
  `;

  root().querySelectorAll('.view-toggle button').forEach(b => {
    b.addEventListener('click', () => setView(b.dataset.view));
  });
  root().querySelectorAll('.song-action').forEach(b => {
    b.addEventListener('click', () => onSongAction(b.dataset.action));
  });
  attachSongGestures();

  if (state.view === 'lyrics') renderLyricsView(); else renderChartView();
}

function onSongAction(action) {
  switch (action) {
    case 'prev':
      gotoSong(-1);
      break;
    case 'next':
      gotoSong(+1);
      break;
    case 'setlist':
      location.hash = '';
      break;
    case 'fullscreen':
      toggleFullscreen();
      break;
    case 'reload':
      reloadSong();
      break;
  }
}

function attachSongGestures() {
  const target = root().querySelector('.song-main');
  if (!target) return;
  let start = null;

  target.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse' || e.isPrimary === false) return;
    start = { x: e.clientX, y: e.clientY, t: Date.now() };
  }, { passive: true });

  target.addEventListener('pointerup', e => {
    if (!start || e.pointerType === 'mouse' || e.isPrimary === false) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    const elapsed = Date.now() - start.t;
    start = null;

    if (elapsed > 900) return;
    if (Math.abs(dx) < 70 || Math.abs(dx) < Math.abs(dy) * 1.4) return;
    e.preventDefault();
    gotoSong(dx < 0 ? +1 : -1);
  });

  target.addEventListener('pointercancel', () => { start = null; }, { passive: true });
}

function chordNamesFor(song) {
  if (!song.chords) return [];
  if (Array.isArray(song.chords)) return song.chords.filter(Boolean);
  return Object.keys(song.chords);
}

// ---------------- Form sidebar ----------------
function parseForm(song) {
  // Returns array of { text, note? } items.
  // Source of truth: song.form (string with " → " separator) or song.formSteps (array).
  if (Array.isArray(song.formSteps) && song.formSteps.length) {
    return song.formSteps.map(s => typeof s === 'string' ? { text: s } : s);
  }
  if (typeof song.form === 'string' && song.form.trim()) {
    return song.form.split(/\s*(?:→|->|>>|»)\s*/).map(s => ({ text: s.trim() })).filter(x => x.text);
  }
  return [];
}

function renderFormSide(song) {
  const items = parseForm(song);
  const form = items.length ? `
    <div class="form-list">
      <div class="lbl">Form</div>
      <ol>
        ${items.map(it => `<li class="${it.note ? 'note' : ''}">${esc(it.text)}</li>`).join('')}
      </ol>
    </div>
  ` : '';
  return `
    ${form}
    ${renderAmpPresetImage(song)}
  `;
}

function renderAmpPresetImage(song) {
  if (!song.ampPresetImage) return '';
  return `
    <figure class="amp-preset">
      <img src="${attr(song.ampPresetImage)}" alt="${attr(`${song.title} amp preset chain`)}">
    </figure>
  `;
}

// ---------------- Chart view ----------------
function renderChartView() {
  const song = state.song;
  const area = document.getElementById('view-area');
  area.className = '';

  // Slide-image chart: for songs that have a PowerPoint slide, just show
  // it as-is — the slide already contains the chord chart in the form the
  // band rehearsed with.
  if (Array.isArray(song.slideImages) && song.slideImages.length) {
    document.body.classList.add('slide-chart');
    const ts = state.slideTs || '';
    const imgs = song.slideImages.map(src =>
      `<img class="slide-img" src="${attr(src + (ts ? `?ts=${ts}` : ''))}" alt="${attr(song.title)} slide">`
    ).join('');
    area.innerHTML = `<div class="chart slide-chart-body">${imgs}</div>`;
    return;
  }
  document.body.classList.remove('slide-chart');

  // Multi-column layout: sections flow top-to-bottom in each column,
  // then to the next column. A chart can start next to the form sidebar
  // without changing the song's text direction.
  const dir = song.chartDir === 'ltr' ? 'ltr' : (song.dir === 'rtl' ? 'rtl' : 'ltr');
  area.innerHTML = `
    <div class="chart">
      <div class="sections" id="sectionsGrid" dir="${dir}"></div>
    </div>
  `;

  const sections = song.sections || [];
  const grid = document.getElementById('sectionsGrid');
  if (!sections.length) {
    grid.innerHTML = '<div class="lyrics-empty"><div class="big">Chart awaiting the selected recording.</div></div>';
    return;
  }

  // Font sizing: scale by the longest bar-line in any section.
  const maxBarsInLine = Math.max(1, ...sections.flatMap(s => (s.lines || []).map(l => l.length)));
  const barFont = `clamp(14px, ${Math.max(1.1, 2.6 - 0.18 * maxBarsInLine)}vw, 26px)`;
  grid.style.setProperty('--bar-font', barFont);

  sections.forEach(sec => {
    const block = document.createElement('div');
    block.className = 'sec' + (sec.colBreak ? ' col-break' : '');
    const lines = (sec.lines || []).map(line => `
      <div class="bars" dir="ltr" style="font-size:${barFont}">
        ${sec.unit === 'changes' ? '' : '<span class="sep">|</span>'}
        ${line.map((b, i) => `<span class="ch">${esc(b)}</span>${sec.unit === 'changes' ? (i < line.length - 1 ? '<span class="sep">→</span>' : '') : '<span class="sep">|</span>'}`).join(' ')}
      </div>
    `).join('');
    block.innerHTML = `
      <div class="tag">
        <span>${esc(sec.name)}</span>
        ${sec.reps ? `<span class="reps">${esc(sec.reps)}</span>` : ''}
      </div>
      ${lines}
    `;
    grid.appendChild(block);
  });
}

// ---------------- Lyrics view ----------------
function renderLyricsView() {
  const song = state.song;
  const area = document.getElementById('view-area');
  document.body.classList.remove('slide-chart');

  // Slide-image lyrics: when the pptx has a lyrics slide (lyrics-with-chords
  // format), show it as-is and skip the text-parsed lyrics.
  if (Array.isArray(song.lyricsImages) && song.lyricsImages.length) {
    document.body.classList.add('slide-chart');
    const ts = state.slideTs || '';
    const imgs = song.lyricsImages.map(src =>
      `<img class="slide-img" src="${attr(src + (ts ? `?ts=${ts}` : ''))}" alt="${attr(song.title)} lyrics slide">`
    ).join('');
    area.innerHTML = `<div class="chart slide-chart-body">${imgs}</div>`;
    return;
  }

  const lyrics = song.lyrics;

  if (!lyrics || !lyrics.length) {
    area.innerHTML = `
      <div class="lyrics">
        <div class="lyrics-empty">
          <div class="big">No lyrics added for this song yet.</div>
          <div>Edit <code>songs/${esc(state.slug)}.json</code> and add a <code>lyrics</code> array,<br>then press <kbd>R</kbd> to reload this song.</div>
        </div>
      </div>
    `;
    return;
  }

  // Each section gets a "weight" approximating its vertical lines (header + body lines).
  const weighted = lyrics.map(sec => ({
    sec,
    weight: 1 + (sec.lines || []).length
  }));
  const totalLines = weighted.reduce((n, w) => n + w.weight, 0);
  const colCount = totalLines > 28 ? 3 : totalLines > 14 ? 2 : 1;

  // Distribute sections into columns greedily — keep each section intact (never split).
  const cols = Array.from({ length: colCount }, () => ({ items: [], weight: 0 }));
  for (const w of weighted) {
    const target = cols.reduce((a, b) => a.weight <= b.weight ? a : b);
    target.items.push(w.sec);
    target.weight += w.weight;
  }
  const tallestCol = Math.max(...cols.map(c => c.weight));
  // Aim: tallestCol lines should fit in roughly 88vh of vertical space.
  // Each line is ~1.6× the font height (chord row + lyric row + spacing).
  const fontVh = Math.max(1.5, Math.min(2.8, 88 / (tallestCol * 2.2)));
  const fontSize = `clamp(14px, ${fontVh.toFixed(2)}vh, 32px)`;

  const colHTML = cols.map(col => {
    const inner = col.items.map(sec => {
      const dir = sec.dir || song.dir || 'ltr';
      const lines = (sec.lines || []).map(line => renderLyricLine(line, dir)).join('');
      return `
        <div class="lyric-section" dir="${dir}">
          <div class="name">${esc(sec.section || '')}</div>
          ${lines}
        </div>
      `;
    }).join('');
    return `<div class="col">${inner}</div>`;
  }).join('');

  area.innerHTML = `
    <div class="lyrics" style="font-size:${fontSize}">
      <div class="lyrics-grid">
        ${colHTML}
      </div>
    </div>
  `;
}

function renderLyricLine(line, dir) {
  // Two formats:
  //   "[F]Hate to give the [A]satisfaction"
  //   { chords: ["F","A","Bb","Bm"] }   -> chord-only line (instrumental run)
  if (typeof line === 'object' && Array.isArray(line.chords)) {
    const segs = line.chords.map(c => `<span class="seg no-text"><span class="chord">${esc(c)}</span></span>`).join('');
    return `<div class="lyric-line chord-only">${segs}</div>`;
  }
  if (line === '' || line === null) return `<div class="lyric-line">&nbsp;</div>`;
  const segments = parseLyricLine(String(line));
  if (segments.length === 0) return `<div class="lyric-line">&nbsp;</div>`;
  const html = segments.map(s => {
    const chordHtml = `<span class="chord">${esc(s.chord || ' ')}</span>`;
    const textHtml  = `<span class="text">${esc(s.text || '')}</span>`;
    const cls = ['seg'];
    if (!s.chord) cls.push('no-chord');
    if (!s.text)  cls.push('no-text');
    return `<span class="${cls.join(' ')}">${chordHtml}${textHtml}</span>`;
  }).join('');
  return `<div class="lyric-line">${html}</div>`;
}

function parseLyricLine(line) {
  // Returns [{chord, text}, ...]
  const out = [];
  const re = /\[([^\]]+)\]/g;
  let lastEnd = 0;
  let pending = null; // chord waiting for its text
  let m;
  while ((m = re.exec(line)) !== null) {
    const between = line.slice(lastEnd, m.index);
    if (pending) {
      pending.text = between;
      out.push(pending);
    } else if (between.length) {
      out.push({ chord: '', text: between });
    }
    pending = { chord: m[1], text: '' };
    lastEnd = m.index + m[0].length;
  }
  if (pending) {
    pending.text = line.slice(lastEnd);
    out.push(pending);
  } else if (lastEnd < line.length) {
    out.push({ chord: '', text: line.slice(lastEnd) });
  }
  return out;
}

// ---------------- View / song switching ----------------
function setView(v) {
  if (!state.slug) return;
  location.hash = v === 'lyrics' ? `#${state.slug}/lyrics` : `#${state.slug}`;
}

function gotoSong(delta) {
  if (!state.slug) return;
  const list = state.index.songs;
  const i = list.findIndex(s => s.slug === state.slug);
  const next = list[(i + delta + list.length) % list.length];
  location.hash = `#${next.slug}` + (state.view === 'lyrics' ? '/lyrics' : '');
}

async function reloadSong() {
  if (!state.slug) return;
  try {
    state.song = await fetchJSON(`songs/${state.slug}.json?ts=${Date.now()}`);
    try {
      const overlay = await fetchJSON(`songs-local/${state.slug}.json?ts=${Date.now()}`);
      if (overlay && overlay.lyrics) state.song.lyrics = overlay.lyrics;
      if (overlay && overlay.slideImages) state.song.slideImages = overlay.slideImages;
      if (overlay && overlay.lyricsImages) state.song.lyricsImages = overlay.lyricsImages;
    } catch (_) { /* no overlay */ }
    state.slideTs = Date.now();
    renderSong();
  } catch (err) {
    showFatal(`Reload failed: ${err.message}`);
  }
}

// ---------------- Keyboard ----------------
function onKey(e) {
  // Don't intercept when user is typing in an input
  if (e.target && /input|textarea|select/i.test(e.target.tagName)) return;

  switch (e.key) {
    case 'f': case 'F':
      toggleFullscreen(); break;
    case 'l': case 'L':
      if (state.slug) setView('lyrics'); break;
    case 'c': case 'C':
      if (state.slug) setView('chart'); break;
    case 'ArrowLeft':
      gotoSong(-1); break;
    case 'ArrowRight':
      gotoSong(+1); break;
    case 'r': case 'R':
      if (state.slug) reloadSong(); break;
    case 't': case 'T':
      cycleTheme(); break;
    case 'Escape':
      if (state.slug) location.hash = '';
      break;
    case 's': case 'S':
      location.hash = '';
      break;
  }
}

// ---------------- Fullscreen ----------------
async function toggleFullscreen() {
  if (!document.fullscreenElement) {
    try {
      await document.documentElement.requestFullscreen();
      document.body.classList.add('fullscreen');
    } catch (err) { /* ignore */ }
  } else {
    await document.exitFullscreen();
    document.body.classList.remove('fullscreen');
  }
}

document.addEventListener('fullscreenchange', () => {
  if (document.fullscreenElement) {
    document.body.classList.add('fullscreen');
    // Fullscreen transition can drop the wake lock — re-acquire and
    // re-start the silent-video keep-awake fallback.
    if (state.slug) requestWakeLock();
  } else {
    document.body.classList.remove('fullscreen');
  }
});

// Re-request wake lock whenever the user clicks/presses something — Safari
// in particular requires a gesture to start media playback.
['click', 'keydown', 'touchstart'].forEach(ev => {
  window.addEventListener(ev, () => {
    if (state.slug && !state.wakeLock) requestWakeLock();
  }, { passive: true });
});

// ---------------- Wake Lock ----------------
// Two layers of protection against the screen turning off / screensaver:
//   1. Screen Wake Lock API (Chrome/Edge/Firefox 126+ on https/localhost).
//      Auto-released by the browser when the tab is hidden — we re-acquire
//      on visibilitychange and on a periodic ping.
//   2. Silent looping <video> playback fallback. Some macOS/iOS configurations
//      ignore the Wake Lock; an actively-playing media element keeps the
//      display awake even when Wake Lock is unavailable.

let wakeLockPing = null;
let silentVideoEl = null;

async function requestWakeLock() {
  startSilentVideo();
  if (!('wakeLock' in navigator)) {
    setWakeLockStatus('fallback', 'Wake Lock API not supported — using silent-video fallback');
    return;
  }
  if (state.wakeLock) return;
  try {
    state.wakeLock = await navigator.wakeLock.request('screen');
    setWakeLockStatus('on', 'Wake lock active');
    state.wakeLock.addEventListener('release', () => {
      state.wakeLock = null;
      setWakeLockStatus('released', 'Wake lock released — will re-acquire on focus');
    });
    if (!wakeLockPing) {
      // Periodically re-acquire in case the OS-level setting drops it.
      wakeLockPing = setInterval(() => {
        if (state.slug && !state.wakeLock && document.visibilityState === 'visible') {
          requestWakeLock();
        }
      }, 30_000);
    }
  } catch (err) {
    setWakeLockStatus('error', `Wake lock failed: ${err.message}`);
  }
}

function releaseWakeLock() {
  if (state.wakeLock) {
    state.wakeLock.release().catch(() => {});
    state.wakeLock = null;
  }
  if (wakeLockPing) { clearInterval(wakeLockPing); wakeLockPing = null; }
  stopSilentVideo();
  setWakeLockStatus('off', '');
}

// ---------------- Silent video fallback ----------------
function startSilentVideo() {
  if (silentVideoEl) return;
  // A 1-pixel, silent looping video keeps macOS / iOS displays awake.
  // The data URL is a minimal mp4 (silent, ~30s loop) — this is well under 1KB.
  const v = document.createElement('video');
  v.muted = true;
  v.loop = true;
  v.playsInline = true;
  v.autoplay = true;
  v.src = 'assets/keepawake.mp4';
  v.style.cssText = 'position:fixed;top:-2px;left:-2px;width:1px;height:1px;opacity:0.01;pointer-events:none;z-index:-1';
  document.body.appendChild(v);
  silentVideoEl = v;
  v.play().catch(() => {});
}
function stopSilentVideo() {
  if (silentVideoEl) {
    silentVideoEl.pause();
    silentVideoEl.remove();
    silentVideoEl = null;
  }
}

// ---------------- Wake-lock UI badge ----------------
function setWakeLockStatus(state_, msg) {
  let el = document.getElementById('wake-status');
  if (!el) {
    el = document.createElement('div');
    el.id = 'wake-status';
    el.className = 'wake-status';
    document.body.appendChild(el);
  }
  const labels = {
    'on':       { text: '🔒 screen on',  cls: 'on' },
    'fallback': { text: '🎬 video keep-awake', cls: 'on' },
    'released': { text: '⚠ wake lock released', cls: 'warn' },
    'error':    { text: '⚠ wake lock failed', cls: 'warn' },
    'off':      { text: '', cls: 'off' },
  };
  const lab = labels[state_] || labels.off;
  el.className = `wake-status ${lab.cls}`;
  el.textContent = lab.text;
  el.title = msg || '';
  if (state_ === 'on' || state_ === 'fallback') {
    // hide after 3s
    clearTimeout(el._t);
    el._t = setTimeout(() => { el.style.opacity = '0.15'; }, 3000);
    el.style.opacity = '0.95';
  }
}

// ---------------- Theme ----------------
function applySavedTheme() {
  const t = localStorage.getItem('jam-theme');
  if (t === 'light' || t === 'dark') document.body.classList.add(`theme-${t}`);
}
function cycleTheme() {
  const cur = localStorage.getItem('jam-theme') || 'system';
  const next = cur === 'system' ? 'dark' : cur === 'dark' ? 'light' : 'system';
  document.body.classList.remove('theme-light', 'theme-dark');
  if (next === 'system') localStorage.removeItem('jam-theme');
  else { localStorage.setItem('jam-theme', next); document.body.classList.add(`theme-${next}`); }
}

// ---------------- Utils ----------------
async function fetchJSON(url) {
  const r = await fetch(url, { cache: 'no-store' });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({
    '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
  }[c]));
}
function attr(s) { return esc(s); }
function showFatal(msg) {
  root().innerHTML = `<div class="picker"><h1>Error</h1><pre style="white-space:pre-wrap;color:var(--text-2)">${esc(msg)}</pre></div>`;
}
