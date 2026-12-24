// Panel view publishes the design; screen view (?view=screen&out=stream|screen) only draws it.
(() => {
  const q = new URLSearchParams(location.search);
  const isScreen = q.get('view') === 'screen';
  const post = (body) => fetch('/state', { method: 'POST', body: JSON.stringify(body) }).catch(() => showToast('Cannot reach the app.'));

  // The control side looks like the main screen (same values as styles.css). Nothing here reaches the graphics or the screen view.
  const look = `
  body{background:#1c1d1f!important;color:#dedfe3;font:12px/1.35 "Segoe UI Variable Text","Segoe UI",system-ui,sans-serif;height:100vh;overflow:hidden}
  body::before,body::after{display:none!important}
  .app-shell{height:calc(100vh - 112px);max-width:none;padding:6px;gap:6px;min-height:0}
  .main-grid{flex:1;min-height:0;grid-template-columns:minmax(0,1fr) 420px;grid-template-rows:minmax(0,1fr);align-items:stretch;gap:6px}
  .stage-col{min-height:0;overflow:auto}
  .sidebar{min-height:0}
  .tab-body{flex:1;min-height:0;max-height:none!important;overflow:auto}
  .app-header,.sidebar,.trigger-bar{background:#27282b!important;border:1px solid #131416!important;border-radius:2px!important;box-shadow:none!important;--bg-input:#1f2023;--border:#3f4148;--text-muted:#9a9ca4}
  .app-header{padding:6px 10px}
  .preview-stage.stage-dark{background:#131416!important;border-color:#3f4148;border-radius:2px}
  .brand-badge{color:#fff!important;border:0}
  .brand-badge,.pulse-dot-mini{background:#2d6fc7!important;box-shadow:none!important;animation:none!important}
  .tab-bar{background:#303135!important}
  .tab-btn{font:inherit;text-transform:none;letter-spacing:0;color:#dedfe3;background:none;min-height:32px}
  .tab-btn.active{background:#2d6fc7!important;color:#fff!important;border-color:#2d6fc7!important}
  .section-title,.field label{color:#9a9ca4!important}
  .app-shell .btn,#tvBar button,#tvBar select{font:600 12px "Segoe UI",system-ui,sans-serif;background:#3b3c41!important;border:1px solid #3f4148!important;color:#dedfe3!important;border-radius:2px!important;box-shadow:none!important;min-height:30px}
  .app-shell .btn:hover,#tvBar button:hover{background:#46474d!important}
  .app-shell .btn.active{background:#2d6fc7!important;color:#fff!important}
  .input,.select,.textarea{background:#1f2023!important;border:1px solid #3f4148!important;border-radius:2px!important;color:#dedfe3!important}
  .input:focus,.select:focus,.textarea:focus{border-color:#2d6fc7!important}
  .toggle-row input,input[type=range],input[type=checkbox]{accent-color:#2d6fc7}
  #tvBar{left:0;right:0;bottom:0;height:112px;box-sizing:border-box;flex-wrap:wrap;align-content:flex-start;align-items:center;overflow:auto;border:0;border-top:1px solid #131416;border-radius:0;background:#27282b}
  #previewStage .lt-root:not(.show){transform:translateX(0) scale(var(--lt-scale))!important;opacity:.6!important}
  @media (max-width:900px){body{overflow:auto}.app-shell{height:auto;padding-bottom:120px}.main-grid{grid-template-columns:1fr;grid-template-rows:none}}`;
  // Keep the whole preview in view, on any screen size: shrink it to the space that is left.
  if (new URLSearchParams(location.search).get('view') !== 'screen') {
    const fit = () => {
      const shell = document.querySelector('.app-shell'), stage = document.getElementById('previewStage'), bar = document.getElementById('tvBar');
      if (!shell || !stage || window.innerWidth <= 900) return;
      shell.style.height = `${window.innerHeight - (bar ? bar.offsetHeight : 52)}px`;
      if (bar) bar.style.height = 'auto';
      const col = stage.parentElement;
      const others = [...col.children].filter((x) => x !== stage).reduce((n, x) => n + x.offsetHeight + 8, 0);
      const width = Math.floor(Math.max(320, Math.min(col.clientWidth, (col.clientHeight - others - 4) * 16 / 9)));
      if (Math.abs(stage.offsetWidth - width) < 2) return;
      stage.style.width = `${width}px`;
      stage.style.alignSelf = 'center';
      window.dispatchEvent(new Event('resize'));
    };
    setInterval(fit, 500);
  }
  const style = document.createElement('style');
  style.textContent = isScreen
    ? 'html,body{background:transparent!important;overflow:hidden}body,body::before,body::after{visibility:hidden}#obsScaler{visibility:hidden;position:fixed!important;left:0;top:0;transform-origin:0 0}html.on #obsScaler{visibility:visible}'
    : '#tvBar{position:fixed;right:12px;bottom:12px;z-index:9999;display:flex;gap:6px;padding:8px;background:#111;border:1px solid #555;border-radius:8px}#tvBar *{padding:6px 10px}' + look + '#tvBar input{width:170px!important;flex:none}#tvSaved{flex-basis:100%;display:flex;flex-wrap:wrap;gap:4px;align-items:center;padding:0!important}#tvNote{color:#4fbf7d}.toast,#toast{bottom:124px!important}';
  document.head.append(style);

  let ready = false, applying = false, target = 'both', loaded = 0;
  // The designer's "Save Preset" list is copied to the main screen: saves, copies, imports and deletes.
  const snapshot = () => new Map(presets.map((p) => [String(p.name).trim().slice(0, 40), JSON.stringify(p.data)]));
  const sendPreset = (name, data) => post({ savePreset: { name, design: JSON.parse(data) } });
  const linkPresets = async (onMain) => {
    let known = snapshot();
    // Once only: bring over presets saved before this fix (not the untouched samples).
    if (!localStorage.getItem('tv_presets_linked')) {
      const samples = new Set(SEED_PRESETS.map((p) => JSON.stringify(p.data)));
      for (const [name, data] of known) if (!samples.has(data) && !onMain.has(name)) await sendPreset(name, data);
      localStorage.setItem('tv_presets_linked', '1');
    }
    const keep = savePresets;
    let queue = Promise.resolve();
    savePresets = () => {
      keep();
      const now = snapshot(), before = known;
      known = now;
      for (const [name, data] of now) if (before.get(name) !== data) queue = queue.then(() => sendPreset(name, data));
      for (const name of before.keys()) if (!now.has(name)) queue = queue.then(() => post({ removePresetName: name }));
    };
  };

  const apply = (msg) => {
    target = msg.target;
    const preview = q.get('preview');
    if (isScreen && preview) {
      // Main screen preview of one preset. It never changes what is on air.
      const p = (msg.presets || []).find((x) => x.id === preview);
      if (!p) return;
      const d = p.design;
      state = { ...state, ...d, ...(!(d.showLt || d.showBug || d.showSoc || d.qrEnabled) && { showLt: true }) };
      renderStage();
      document.documentElement.classList.add('on');
    } else if (isScreen) {
      if (!msg.design) return;
      state = { ...state, ...msg.design };
      renderStage();
      document.documentElement.classList.toggle('on', target === 'both' || target === q.get('out'));
    } else {
      const sel = document.getElementById('tvTarget');
      if (sel) sel.value = target;
      const d = msg.design;
      // A saved design was picked on the main screen: load all of it into the designer.
      if (ready && d && msg.load && msg.load !== loaded) {
        loaded = msg.load;
        applying = true;
        state = { ...state, ...d };
        syncInputsFromState();
        renderPickers();
        renderStage();
        setTimeout(() => { applying = false; });
        return;
      }
      loaded = msg.load || 0;
      const keys = ['showLt', 'showBug', 'showSoc', 'qrEnabled', 'qrData', 'ltId', 'ltCat', 'ltTitle', 'ltSub'];
      if (d && keys.some((k) => d[k] !== undefined && d[k] !== state[k])) {
        applying = true;
        keys.forEach((k) => { if (d[k] !== undefined) state[k] = d[k]; });
        for (const id of ['qrData', 'ltCat', 'ltTitle', 'ltSub']) if (document.getElementById(id)) document.getElementById(id).value = state[id];
        renderPickers();
        renderStage();
        setTimeout(() => { applying = false; });
      }
    }
  };

  window.addEventListener('load', () => {
    const fit = () => { if (isScreen) document.getElementById('obsScaler').style.transform = `scale(${innerWidth / 1920})`; };
    window.addEventListener('resize', fit); fit();
    if (!isScreen) {
      const bar = document.createElement('div');
      bar.id = 'tvBar';
      for (const [label, key, on] of [['Show lower third', 'showLt', true], ['Hide lower third', 'showLt', false], ['Show LIVE', 'showBug', true], ['Hide LIVE', 'showBug', false]]) {
        const b = document.createElement('button');
        b.textContent = label;
        b.onclick = () => { state[key] = on; renderStage(); };
        bar.append(b);
      }
      const sel = document.createElement('select');
      sel.id = 'tvTarget';
      for (const [v, t] of [['screen', 'Projector'], ['stream', 'Stream'], ['both', 'Both']]) sel.add(new Option(t, v));
      sel.value = 'both';
      sel.onchange = () => { target = sel.value; post({ target }); };
      bar.append(sel);
      const saved = document.createElement('div');
      saved.id = 'tvSaved';
      const note = document.createElement('b');
      note.id = 'tvNote';
      note.setAttribute('role', 'status');
      const name = document.createElement('input');
      name.placeholder = 'Design name';
      name.maxLength = 40;
      name.className = 'input';
      name.style.width = '150px';
      const save = document.createElement('button');
      save.textContent = 'Save to main screen';
      save.onclick = async () => {
        const title = name.value.trim() || `Design ${saved.querySelectorAll('.chip').length + 1}`;
        try {
          // Large pictures (a phone photo as the logo) are made smaller so the design can be saved.
          for (const key of Object.keys(state)) {
            const v = state[key];
            if (typeof v !== 'string' || !v.startsWith('data:image') || v.length < 500000) continue;
            const img = new Image();
            img.src = v;
            await img.decode();
            const k = Math.min(1, 600 / Math.max(img.width || 600, img.height || 600));
            const c = document.createElement('canvas');
            c.width = Math.round((img.width || 600) * k);
            c.height = Math.round((img.height || 600) * k);
            c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
            state[key] = c.toDataURL('image/png');
          }
          renderStage();
          const r = await fetch('/state', { method: 'POST', body: JSON.stringify({ savePreset: { name: title, design: state } }) });
          if (!r.ok) throw new Error();
          note.textContent = `✓ Saved successfully: ${title}`;
          name.value = '';
        } catch { note.textContent = 'Not saved. Check the studio is still open, then try again.'; }
      };
      bar.append(name, save, note, saved);
      document.body.append(bar);
      // Nothing is on air until a Show button is pressed.
      state.showLt = false; state.showBug = false; state.showSoc = false; state.qrEnabled = false;
      window.tvPublish = () => { if (ready && !applying) { saveState(); post({ design: state }); } };
      renderStage();
    }
    new EventSource('/events').onmessage = (e) => {
      const msg = JSON.parse(e.data);
      const box = document.getElementById('tvSaved');
      if (box) {
        box.replaceChildren('My saved designs: ', ...(msg.presets || []).flatMap((p) => {
          const use = document.createElement('button');
          use.className = 'chip';
          use.textContent = p.name;
          use.onclick = () => post({ applyPreset: p.id });
          const del = document.createElement('button');
          del.textContent = '×';
          del.title = `Delete ${p.name}`;
          del.onclick = () => post({ deletePreset: p.id });
          return [use, del];
        }));
      }
      apply(msg);
      if (!isScreen && !ready) { ready = true; window.tvPublish(); void linkPresets(new Set((msg.presets || []).map((p) => p.name))); }
    };
  });
})();
