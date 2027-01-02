// Panel view publishes the design; screen view (?view=screen&out=stream|screen) only draws it.
(() => {
  const q = new URLSearchParams(location.search);
  const isScreen = q.get('view') === 'screen';
  const post = (body) => fetch('/state', { method: 'POST', body: JSON.stringify(body) }).catch(() => showToast('Cannot reach the app.'));

  // The control side looks like the main screen (same values as styles.css). Nothing here reaches the graphics or the screen view.
  const look = `
  body{background:#0d1022!important;color:#f4f5fb;font:12px/1.35 "Segoe UI Variable Text","Segoe UI",system-ui,sans-serif;height:100vh;overflow:hidden}
  body::before,body::after{display:none!important}
  .app-shell{height:calc(100vh - 112px);max-width:none;padding:6px;gap:6px;min-height:0}
  .main-grid{flex:1;min-height:0;grid-template-columns:minmax(0,1fr) 420px;grid-template-rows:minmax(0,1fr);align-items:stretch;gap:6px}
  .stage-col{min-height:0;overflow:auto}
  .sidebar{min-height:0}
  .tab-body{flex:1;min-height:0;max-height:none!important;overflow:auto}
  .app-header,.sidebar,.trigger-bar{background:#171b32!important;border:1px solid #07091a!important;border-radius:2px!important;box-shadow:none!important;--bg-input:#181a20;--border:#343a63;--text-muted:#b4b9d6}
  .app-header{padding:6px 10px}
  .preview-stage.stage-dark{background:#07091a!important;border-color:#343a63;border-radius:2px}
  .brand-badge{color:#fff!important;border:0}
  .brand-badge,.pulse-dot-mini{background:#4b55c4!important;box-shadow:none!important;animation:none!important}
  .tab-bar{background:#20254a!important}
  .tab-btn{font:inherit;text-transform:none;letter-spacing:0;color:#f4f5fb;background:none;min-height:32px}
  .tab-btn.active{background:#4b55c4!important;color:#fff!important;border-color:#4b55c4!important}
  .section-title,.field label{color:#b4b9d6!important}
  .app-shell .btn,#tvBar button,#tvBar select{font:600 12px "Segoe UI",system-ui,sans-serif;background:#2a2f52!important;border:1px solid #343a63!important;color:#f4f5fb!important;border-radius:2px!important;box-shadow:none!important;min-height:30px}
  .app-shell .btn:hover,#tvBar button:hover{background:#373d68!important}
  .app-shell .btn.active{background:#4b55c4!important;color:#fff!important}
  .input,.select,.textarea{background:#181a20!important;border:1px solid #343a63!important;border-radius:2px!important;color:#f4f5fb!important}
  .input:focus,.select:focus,.textarea:focus{border-color:#4b55c4!important}
  .toggle-row input,input[type=range],input[type=checkbox]{accent-color:#4b55c4}
  #tvBar{left:0;right:0;bottom:0;height:112px;box-sizing:border-box;flex-wrap:wrap;align-content:flex-start;align-items:center;overflow:auto;border:0;border-top:1px solid #07091a;border-radius:0;background:#171b32}
  #previewStage .lt-root:not(.show){transform:translateX(0) scale(var(--lt-scale))!important;opacity:.6!important}
  @media (max-width:900px){body{overflow:auto}.app-shell{height:auto;padding-bottom:120px}.main-grid{grid-template-columns:1fr;grid-template-rows:none}}
  .app-header{justify-content:flex-end}
  .app-shell .btn,#tvBar button,#tvBar select,.tab-btn{border-radius:4px!important}
  .section-title{color:#f5b83d!important}
  .tab-btn.active{box-shadow:inset 0 -2px 0 #f5b83d!important}
  .trigger-bar .btn::before,.tab-btn::before{content:'';display:inline-block;width:14px;height:14px;margin-right:6px;vertical-align:-2px;background:currentColor;-webkit-mask:var(--i) center/contain no-repeat;mask:var(--i) center/contain no-repeat}
  .tab-btn::before{display:block;margin:0 auto 2px}
  .app-shell .trigger-bar .btn[aria-pressed="true"]{background:#2d3478!important;border-color:#f5b83d!important}
  .app-shell .trigger-bar .btn[aria-pressed="false"]{color:#b4b9d6!important}
  .app-shell .trigger-bar .btn[aria-pressed="true"]{--i:url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A//www.w3.org/2000/svg%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22black%22%20stroke-width%3D%222%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%3E%3Cpath%20d%3D%22M2.062%2012.348a1%201%200%200%201%200-.696%2010.75%2010.75%200%200%201%2019.876%200%201%201%200%200%201%200%20.696%2010.75%2010.75%200%200%201-19.876%200%22%20/%3E%3Ccircle%20cx%3D%2212%22%20cy%3D%2212%22%20r%3D%223%22%20/%3E%3C/svg%3E")}
  .trigger-bar .btn[aria-pressed="false"]{--i:url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A//www.w3.org/2000/svg%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22black%22%20stroke-width%3D%222%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%3E%3Cpath%20d%3D%22M10.733%205.076a10.744%2010.744%200%200%201%2011.205%206.575%201%201%200%200%201%200%20.696%2010.747%2010.747%200%200%201-1.444%202.49%22%20/%3E%3Cpath%20d%3D%22M14.084%2014.158a3%203%200%200%201-4.242-4.242%22%20/%3E%3Cpath%20d%3D%22M17.479%2017.499a10.75%2010.75%200%200%201-15.417-5.151%201%201%200%200%201%200-.696%2010.75%2010.75%200%200%201%204.446-5.143%22%20/%3E%3Cpath%20d%3D%22m2%202%2020%2020%22%20/%3E%3C/svg%3E")}
  #btnReplay{--i:url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A//www.w3.org/2000/svg%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22black%22%20stroke-width%3D%222%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%3E%3Cpolygon%20points%3D%226%203%2020%2012%206%2021%206%203%22%20/%3E%3C/svg%3E")}
  .tab-btn[data-tab="tab-lt"]{--i:url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A//www.w3.org/2000/svg%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22black%22%20stroke-width%3D%222%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%3E%3Cpath%20d%3D%22M3.85%208.62a4%204%200%200%201%204.78-4.77%204%204%200%200%201%206.74%200%204%204%200%200%201%204.78%204.78%204%204%200%200%201%200%206.74%204%204%200%200%201-4.77%204.78%204%204%200%200%201-6.75%200%204%204%200%200%201-4.78-4.77%204%204%200%200%201%200-6.76Z%22%20/%3E%3C/svg%3E")}
  .tab-btn[data-tab="tab-bug"]{--i:url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A//www.w3.org/2000/svg%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22black%22%20stroke-width%3D%222%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%3E%3Cpath%20d%3D%22M2%208V6a2%202%200%200%201%202-2h16a2%202%200%200%201%202%202v12a2%202%200%200%201-2%202h-6%22%20/%3E%3Cpath%20d%3D%22M2%2012a9%209%200%200%201%208%208%22%20/%3E%3Cpath%20d%3D%22M2%2016a5%205%200%200%201%204%204%22%20/%3E%3Cline%20x1%3D%222%22%20x2%3D%222.01%22%20y1%3D%2220%22%20y2%3D%2220%22%20/%3E%3C/svg%3E")}
  .tab-btn[data-tab="tab-soc"]{--i:url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A//www.w3.org/2000/svg%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22black%22%20stroke-width%3D%222%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%3E%3Cpath%20d%3D%22M14.536%2021.686a.5.5%200%200%200%20.937-.024l6.5-19a.496.496%200%200%200-.635-.635l-19%206.5a.5.5%200%200%200-.024.937l7.93%203.18a2%202%200%200%201%201.112%201.11z%22%20/%3E%3Cpath%20d%3D%22m21.854%202.147-10.94%2010.939%22%20/%3E%3C/svg%3E")}
  .tab-btn[data-tab="tab-qr"]{--i:url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A//www.w3.org/2000/svg%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22black%22%20stroke-width%3D%222%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%3E%3Crect%20width%3D%227%22%20height%3D%227%22%20x%3D%223%22%20y%3D%223%22%20rx%3D%221%22%20/%3E%3Crect%20width%3D%227%22%20height%3D%227%22%20x%3D%2214%22%20y%3D%223%22%20rx%3D%221%22%20/%3E%3Crect%20width%3D%227%22%20height%3D%227%22%20x%3D%2214%22%20y%3D%2214%22%20rx%3D%221%22%20/%3E%3Crect%20width%3D%227%22%20height%3D%227%22%20x%3D%223%22%20y%3D%2214%22%20rx%3D%221%22%20/%3E%3C/svg%3E")}
  .tab-btn[data-tab="tab-lyrics"]{--i:url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A//www.w3.org/2000/svg%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22black%22%20stroke-width%3D%222%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%3E%3Cpath%20d%3D%22M15%202H6a2%202%200%200%200-2%202v16a2%202%200%200%200%202%202h12a2%202%200%200%200%202-2V7Z%22%20/%3E%3Cpath%20d%3D%22M14%202v4a2%202%200%200%200%202%202h4%22%20/%3E%3Cpath%20d%3D%22M10%209H8%22%20/%3E%3Cpath%20d%3D%22M16%2013H8%22%20/%3E%3Cpath%20d%3D%22M16%2017H8%22%20/%3E%3C/svg%3E")}
  .tab-btn[data-tab="tab-hotkeys"]{--i:url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A//www.w3.org/2000/svg%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22black%22%20stroke-width%3D%222%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%3E%3Cline%20x1%3D%2221%22%20x2%3D%2214%22%20y1%3D%224%22%20y2%3D%224%22%20/%3E%3Cline%20x1%3D%2210%22%20x2%3D%223%22%20y1%3D%224%22%20y2%3D%224%22%20/%3E%3Cline%20x1%3D%2221%22%20x2%3D%2212%22%20y1%3D%2212%22%20y2%3D%2212%22%20/%3E%3Cline%20x1%3D%228%22%20x2%3D%223%22%20y1%3D%2212%22%20y2%3D%2212%22%20/%3E%3Cline%20x1%3D%2221%22%20x2%3D%2216%22%20y1%3D%2220%22%20y2%3D%2220%22%20/%3E%3Cline%20x1%3D%2212%22%20x2%3D%223%22%20y1%3D%2220%22%20y2%3D%2220%22%20/%3E%3Cline%20x1%3D%2214%22%20x2%3D%2214%22%20y1%3D%222%22%20y2%3D%226%22%20/%3E%3Cline%20x1%3D%228%22%20x2%3D%228%22%20y1%3D%2210%22%20y2%3D%2214%22%20/%3E%3Cline%20x1%3D%2216%22%20x2%3D%2216%22%20y1%3D%2218%22%20y2%3D%2222%22%20/%3E%3C/svg%3E")}
  .tab-btn[data-tab="tab-presets"]{--i:url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A//www.w3.org/2000/svg%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22black%22%20stroke-width%3D%222%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%3E%3Cpath%20d%3D%22M12.586%202.586A2%202%200%200%200%2011.172%202H4a2%202%200%200%200-2%202v7.172a2%202%200%200%200%20.586%201.414l8.704%208.704a2.426%202.426%200%200%200%203.42%200l6.58-6.58a2.426%202.426%200%200%200%200-3.42z%22%20/%3E%3Ccircle%20cx%3D%227.5%22%20cy%3D%227.5%22%20r%3D%22.5%22%20fill%3D%22currentColor%22%20/%3E%3C/svg%3E")}
  .tab-btn[data-tab="tab-export"]{--i:url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A//www.w3.org/2000/svg%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22black%22%20stroke-width%3D%222%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%3E%3Cpath%20d%3D%22M20%2020a2%202%200%200%200%202-2V8a2%202%200%200%200-2-2h-7.9a2%202%200%200%201-1.69-.9L9.6%203.9A2%202%200%200%200%207.93%203H4a2%202%200%200%200-2%202v13a2%202%200%200%200%202%202Z%22%20/%3E%3C/svg%3E")}
`;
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
    : '#tvBar{position:fixed;right:12px;bottom:12px;z-index:9999;display:flex;gap:6px;padding:8px;background:#111;border:1px solid #555;border-radius:8px}#tvBar *{padding:6px 10px}' + look + '#tvBar input{width:170px!important;flex:none}#tvSaved{flex-basis:100%;display:flex;flex-wrap:wrap;gap:4px;align-items:center;padding:0!important}#tvNote{color:#3ccf7a}.toast,#toast{bottom:124px!important}';
  document.head.append(style);

  let ready = false, applying = false, target = 'both', loaded = 0, latestMain = [];
  // The designer's "Save Preset" list is copied to the main screen: saves, copies, imports and deletes.
  const snapshot = () => new Map(presets.map((p) => [String(p.name).trim().slice(0, 40), JSON.stringify(p.data)]));
  const sendPreset = (name, data) => post({ savePreset: { name, design: JSON.parse(data) } });
  // The other direction: designs saved or deleted on the main screen also change the designer's list.
  let mainSeen = new Map(), fromMain = null;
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
    fromMain = (list) => {
      const now = new Map(list.map((p) => [p.name, JSON.stringify(p.design)]));
      let changed = false;
      for (const [name, json] of now) {
        const at = presets.findIndex((p) => String(p.name).trim().slice(0, 40) === name);
        if (at < 0) presets.push({ name, data: JSON.parse(json) });
        else if (mainSeen.has(name) && mainSeen.get(name) !== json) presets[at] = { name: presets[at].name, data: JSON.parse(json) };
        else continue;
        changed = true;
      }
      // At 40 the app drops the oldest by itself, so nothing is removed here then.
      if (list.length < 40) for (const name of mainSeen.keys()) {
        const at = presets.findIndex((p) => String(p.name).trim().slice(0, 40) === name);
        if (!now.has(name) && at >= 0) { presets.splice(at, 1); changed = true; }
      }
      mainSeen = now;
      if (changed) { keep(); known = snapshot(); renderPresets(); }
    };
    fromMain(latestMain);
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
    if (isScreen) {
      // Tell the page around this one where the lower third starts (0-1 of the height), so words are not covered.
      let last = null, sent = null;
      setInterval(() => {
        const root = document.getElementById('ltRoot');
        let top = innerHeight;
        if (root && root.classList.contains('show')) {
          for (const el of root.querySelectorAll('*')) {
            const r = el.getBoundingClientRect(), css = getComputedStyle(el);
            if (r.height > 4 && r.width > 4 && r.height < innerHeight * 0.6 && r.top > innerHeight * 0.3 && r.top < top && css.visibility !== 'hidden' && css.opacity !== '0') top = r.top;
          }
        }
        const now = top < innerHeight ? Math.round((top / innerHeight) * 100) / 100 : null;
        if (now === last && now !== sent) { sent = now; parent.postMessage({ tvCover: now }, '*'); } // only once it has stopped moving
        last = now;
      }, 200);
    }
    if (!isScreen) {
      const bar = document.createElement('div');
      bar.id = 'tvBar';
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
      latestMain = msg.presets || [];
      if (!isScreen) fromMain?.(latestMain);
      if (!isScreen && !ready) { ready = true; window.tvPublish(); void linkPresets(new Set((msg.presets || []).map((p) => p.name))); }
    };
  });
})();
