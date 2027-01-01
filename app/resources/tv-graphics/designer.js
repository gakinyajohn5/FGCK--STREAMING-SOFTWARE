    /* =========================================================================
       1. PURE JAVASCRIPT OFFLINE QR CODE ENCODER (BYTE MODE, ECC-M, V1-V6)
       Zero external libraries — renders crisp vector SVG completely offline
       ========================================================================= */
    const QRGen = (() => {
      const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
      let x = 1;
      for (let i = 0; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x11d; }
      for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];

      const gfMul = (a, b) => (a === 0 || b === 0) ? 0 : EXP[LOG[a] + LOG[b]];
      const polyMul = (p, q) => {
        const r = new Uint8Array(p.length + q.length - 1);
        for (let i = 0; i < p.length; i++)
          for (let j = 0; j < q.length; j++) r[i + j] ^= gfMul(p[i], q[j]);
        return r;
      };
      const rsGen = (n) => {
        let g = new Uint8Array([1]);
        for (let i = 0; i < n; i++) g = polyMul(g, new Uint8Array([1, EXP[i]]));
        return g;
      };
      const rsRem = (data, ecLen) => {
        const gen = rsGen(ecLen);
        const buf = new Uint8Array(data.length + ecLen);
        buf.set(data);
        for (let i = 0; i < data.length; i++) {
          const c = buf[i];
          if (c !== 0) for (let j = 0; j < gen.length; j++) buf[i + j] ^= gfMul(gen[j], c);
        }
        return buf.slice(data.length);
      };

      // Version specs for ECC-M: [totalDataCodewords, ecPerBlock, blocks]
      const VERSIONS = [
        null,
        { cap: 14, dc: 16, ec: 10, blk: 1, align: [] },
        { cap: 26, dc: 28, ec: 16, blk: 1, align: [6, 18] },
        { cap: 42, dc: 44, ec: 26, blk: 1, align: [6, 22] },
        { cap: 62, dc: 64, ec: 18, blk: 2, align: [6, 26] },
        { cap: 84, dc: 86, ec: 24, blk: 2, align: [6, 30] },
        { cap: 106, dc: 108, ec: 16, blk: 4, align: [6, 34] }
      ];

      function encodeBytes(str) {
        if (window.TextEncoder) return new TextEncoder().encode(str);
        const arr = [];
        for (let i = 0; i < str.length; i++) arr.push(str.charCodeAt(i) & 0xff);
        return new Uint8Array(arr);
      }

      function buildMatrix(text) {
        const bytes = encodeBytes(text || "https://example.com");
        let v = 1;
        while (v <= 6 && bytes.length > VERSIONS[v].cap) v++;
        if (v > 6) v = 6;
        const spec = VERSIONS[v];
        const maxLen = Math.min(bytes.length, spec.cap);

        const bits = [];
        const pushBits = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1); };
        pushBits(4, 4); // Byte mode
        pushBits(maxLen, 8);
        for (let i = 0; i < maxLen; i++) pushBits(bytes[i], 8);
        pushBits(0, Math.min(4, spec.dc * 8 - bits.length));
        while (bits.length % 8 !== 0) bits.push(0);

        const dataCW = new Uint8Array(spec.dc);
        for (let i = 0; i < bits.length / 8; i++) {
          let b = 0;
          for (let j = 0; j < 8; j++) b = (b << 1) | bits[i * 8 + j];
          dataCW[i] = b;
        }
        const pads = [0xec, 0x11];
        for (let i = bits.length / 8, p = 0; i < spec.dc; i++, p++) dataCW[i] = pads[p % 2];

        const blkSize = spec.dc / spec.blk;
        const dBlocks = [], eBlocks = [];
        for (let b = 0; b < spec.blk; b++) {
          const slice = dataCW.slice(b * blkSize, (b + 1) * blkSize);
          dBlocks.push(slice);
          eBlocks.push(rsRem(slice, spec.ec));
        }
        const finalCW = [];
        for (let i = 0; i < blkSize; i++) for (let b = 0; b < spec.blk; b++) finalCW.push(dBlocks[b][i]);
        for (let i = 0; i < spec.ec; i++) for (let b = 0; b < spec.blk; b++) finalCW.push(eBlocks[b][i]);

        const size = 17 + v * 4;
        const mat = Array.from({ length: size }, () => Array(size).fill(null));
        const res = Array.from({ length: size }, () => Array(size).fill(false));

        const setMod = (r, c, val, isRes = true) => {
          if (r >= 0 && r < size && c >= 0 && c < size) { mat[r][c] = val; if (isRes) res[r][c] = true; }
        };
        const finder = (r, c) => {
          for (let dr = -1; dr <= 7; dr++)
            for (let dc = -1; dc <= 7; dc++) {
              const inB = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
              const dark = inB && (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
              setMod(r + dr, c + dc, dark ? 1 : 0, true);
            }
        };
        finder(0, 0); finder(0, size - 7); finder(size - 7, 0);

        for (let i = 8; i < size - 8; i++) {
          setMod(6, i, i % 2 === 0 ? 1 : 0, true);
          setMod(i, 6, i % 2 === 0 ? 1 : 0, true);
        }
        setMod(size - 8, 8, 1, true);

        for (const r of spec.align) {
          for (const c of spec.align) {
            if (res[r][c]) continue;
            for (let dr = -2; dr <= 2; dr++)
              for (let dc = -2; dc <= 2; dc++)
                setMod(r + dr, c + dc, (Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0)) ? 1 : 0, true);
          }
        }

        // Reserve format info
        for (let i = 0; i < 9; i++) { if (!res[8][i]) res[8][i] = true; if (!res[i][8]) res[i][8] = true; }
        for (let i = size - 8; i < size; i++) { res[8][i] = true; res[i][8] = true; }

        // Place data bits (mask 0: (r+c)%2 === 0)
        const allBits = [];
        for (const cw of finalCW) for (let i = 7; i >= 0; i--) allBits.push((cw >> i) & 1);
        let bi = 0, dir = -1;
        for (let col = size - 1; col >= 1; col -= 2) {
          if (col === 6) col--;
          for (let step = 0; step < size; step++) {
            const r = dir === -1 ? size - 1 - step : step;
            for (const c of [col, col - 1]) {
              if (!res[r][c]) {
                const raw = bi < allBits.length ? allBits[bi++] : 0;
                mat[r][c] = raw ^ ((r + c) % 2 === 0 ? 1 : 0);
              }
            }
          }
          dir *= -1;
        }

        // Format info for ECC-M (00) + mask 0 (000) => precomputed 0x5412
        const fmt = 0x5412;
        for (let i = 0; i <= 5; i++) setMod(8, i, (fmt >> (14 - i)) & 1, true);
        setMod(8, 7, (fmt >> 8) & 1, true);
        setMod(8, 8, (fmt >> 7) & 1, true);
        setMod(7, 8, (fmt >> 6) & 1, true);
        for (let i = 9; i < 15; i++) setMod(14 - i, 8, (fmt >> (14 - i)) & 1, true);
        for (let i = 0; i < 7; i++) setMod(size - 1 - i, 8, (fmt >> (14 - i)) & 1, true);
        for (let i = 7; i < 15; i++) setMod(8, size - 15 + i, (fmt >> (14 - i)) & 1, true);

        return mat;
      }

      function toSvg(text, fg = "#0f172a", bg = "#ffffff") {
        const mat = buildMatrix(text);
        const n = mat.length, quiet = 2, total = n + quiet * 2;
        let path = "";
        for (let r = 0; r < n; r++)
          for (let c = 0; c < n; c++)
            if (mat[r][c] === 1) path += `M${c + quiet},${r + quiet}h1v1h-1z`;
        return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="${bg}"/><path d="${path}" fill="${fg}"/></svg>`;
      }

      return { toSvg };
    })();

    /* =========================================================================
       2. INLINE SVG PLATFORMS, TEMPLATES & DEFAULT ASSETS
       ========================================================================= */
    const PLATFORMS = [
      { id: "youtube", name: "YouTube", c1: "#ff0000", c2: "#b91c1c", svg: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M23.5 6.2a3 3 0 0 0-2.1-2.1C19.5 3.6 12 3.6 12 3.6s-7.5 0-9.4.5A3 3 0 0 0 .5 6.2 31.3 31.3 0 0 0 0 12a31.3 31.3 0 0 0 .5 5.8 3 3 0 0 0 2.1 2.1c1.9.5 9.4.5 9.4.5s7.5 0 9.4-.5a3 3 0 0 0 2.1-2.1A31.3 31.3 0 0 0 24 12a31.3 31.3 0 0 0-.5-5.8zM9.6 15.6V8.4L15.8 12l-6.2 3.6z"/></svg>` },
      { id: "instagram", name: "Instagram", c1: "#e1306c", c2: "#833ab4", svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2.5" y="2.5" width="19" height="19" rx="5"/><circle cx="12" cy="12" r="4.2"/><circle cx="17.6" cy="6.4" r="1.2" fill="currentColor" stroke="none"/></svg>` },
      { id: "tiktok", name: "TikTok", c1: "#111827", c2: "#00f2ea", svg: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M16.5 2h-3.1v13.2a2.9 2.9 0 1 1-2.1-2.8V9.2a6 6 0 1 0 5.2 6V8.4a7.3 7.3 0 0 0 4.3 1.4V6.7A4.3 4.3 0 0 1 16.5 2z"/></svg>` },
      { id: "facebook", name: "Facebook", c1: "#1877f2", c2: "#0b53b0", svg: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M14 13.5h2.5l1-4H14v-2c0-1.03 0-2 2-2h1.5V2.14c-.326-.043-1.557-.14-2.857-.14C11.928 2 10 3.657 10 6.7v2.8H7v4h3V22h4v-8.5z"/></svg>` },
      { id: "whatsapp", name: "WhatsApp", c1: "#22c55e", c2: "#15803d", svg: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm5.2 14.1c-.2.6-1.3 1.1-1.8 1.2-.5.1-1 .1-1.7-.1a14 14 0 0 1-5.8-5.1c-.4-.6-.9-1.5-.9-2.4s.5-1.4.7-1.6c.2-.2.5-.3.7-.3h.5c.2 0 .4 0 .6.4l.7 1.7c.1.2.1.4 0 .6l-.3.5-.3.3c-.1.2-.2.3 0 .6.3.5.9 1.4 1.8 2.2.8.7 1.6 1.1 2 1.2.2.1.4.1.6-.1l.6-.8c.2-.2.4-.2.6-.1l1.7.8c.2.1.4.2.5.4 0 .2 0 .9-.2 1.3z"/></svg>` },
      { id: "x", name: "X", c1: "#0f172a", c2: "#334155", svg: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M18.2 2.2h3.5l-7.6 8.7L23 21.8h-7l-5.5-7.2-6.3 7.2H.7l8.2-9.3L.4 2.2h7.2l5 6.6 5.6-6.6zm-1.2 17.7h1.9L6.5 4.1H4.5l12.5 15.8z"/></svg>` },
      { id: "linkedin", name: "LinkedIn", c1: "#0a66c2", c2: "#004182", svg: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M4.98 3.5A2.5 2.5 0 1 1 5 8.5a2.5 2.5 0 0 1-.02-5zM3 9h4v12H3V9zm7 0h3.8v1.7h.1c.5-1 1.8-2 3.7-2 4 0 4.7 2.6 4.7 6V21h-4v-5.5c0-1.3 0-3-1.8-3s-2.1 1.4-2.1 2.9V21h-4V9z"/></svg>` },
      { id: "spotify", name: "Spotify", c1: "#1db954", c2: "#15803d", svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9.5"/><path d="M7.5 9.5c3.5-1 7-.7 9.5.8"/><path d="M8.3 12.8c2.8-.8 5.6-.5 7.7.7"/><path d="M9.1 16c2-.5 4-.3 5.7.6"/></svg>` },
      { id: "telegram", name: "Telegram", c1: "#26a5e4", c2: "#0369a1", svg: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M21.9 4.3a1 1 0 0 0-1.1-.2L2.6 11.2a1 1 0 0 0 .1 1.9l4.7 1.5 1.8 5.5a1 1 0 0 0 1.7.4l2.7-2.7 4.7 3.5a1 1 0 0 0 1.6-.6l2.6-15.4a1 1 0 0 0-.6-1zM9.7 14.6l8.1-5.1-6.5 6.4-.3 2.5-1.3-3.8z"/></svg>` },
      { id: "website", name: "Website", c1: "#0ea5e9", c2: "#1d4ed8", svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9.5"/><path d="M2.5 12h19M12 2.5a14.5 14.5 0 0 1 0 19M12 2.5a14.5 14.5 0 0 0 0 19"/></svg>` }
    ];

    const DEFAULT_LOGO = `data:image/svg+xml;utf8,` + encodeURIComponent(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">
        <circle cx="60" cy="60" r="52" fill="#0f172a" stroke="#10b981" stroke-width="7"/>
        <polygon points="48,38 82,60 48,82" fill="#10b981"/>
      </svg>
    `);

    const LT_TEMPLATES = [
      { id: 1, name: "Metallic Emerald", g: "linear-gradient(90deg,#10b981,#047857,#cbd5e1)" },
      { id: 2, name: "Royal Blue Orb", g: "linear-gradient(90deg,#4f46e5,#9333ea,#db2777)" },
      { id: 3, name: "Crimson News", g: "linear-gradient(90deg,#dc2626,#b91c1c,#18181b)" },
      { id: 4, name: "Gold Executive", g: "linear-gradient(90deg,#fbbf24,#d97706,#0f172a)" },
      { id: 5, name: "Glass Morphic", g: "linear-gradient(90deg,#0f172a,#38bdf8,#0284c7)" },
      { id: 6, name: "Minimalist Accent", g: "linear-gradient(90deg,#020617,#10b981,#020617)" },
      { id: 7, name: "Split Dual-Tone", g: "linear-gradient(90deg,#059669,#f8fafc)" },
      { id: 8, name: "Diagonal Ribbon", g: "linear-gradient(90deg,#0284c7,#0ea5e9,#0f172a)" }
    ];

    // Ready-made looks: one of the 8 shapes with its own colours.
    const LOOKS = [['Church Blue', 1, '#1d4ed8', '#0b1f4d'], ['Royal Purple', 2, '#7c3aed', '#2e1065'], ['Easter White', 7, '#ca8a04', '#422006'], ['Christmas Red', 3, '#b91c1c', '#14532d'],
      ['Harvest Gold', 4, '#d97706', '#451a03'], ['Youth Orange', 8, '#ea580c', '#1c1917'], ['Women Rose', 5, '#db2777', '#500724'], ['Men Navy', 4, '#0369a1', '#082f49'],
      ['Children Sky', 2, '#0ea5e9', '#0c4a6e'], ['Prayer Teal', 6, '#0d9488', '#042f2e'], ['Choir Violet', 8, '#9333ea', '#1e1b4b'], ['Kenya Green', 3, '#15803d', '#111111'],
      ['Simple Black', 6, '#e5e7eb', '#0a0a0a'], ['Guest Speaker', 1, '#b45309', '#1c1917'], ['Offering', 5, '#16a34a', '#052e16'], ['Announcement', 7, '#dc2626', '#1f2937']];

    const BUG_STYLES = [
      { id: 1, name: "LIVE | HD" },
      { id: 2, name: "LIVE | Clock | Temp" },
      { id: 3, name: "LIVE STREAM" },
      { id: 4, name: "Hexagon LIVE" },
      { id: 5, name: "Rotating 24/7 Orb" },
      { id: 6, name: "Smart Status Mode" }
    ];

    const SOC_STYLES = [
      { id: 1, name: "Pill Badge" },
      { id: 2, name: "Folded Ribbon" },
      { id: 3, name: "3D Slanted Tab" },
      { id: 4, name: "White Floating" },
      { id: 5, name: "Neon Line" },
      { id: 6, name: "Glass Split" }
    ];

    const DEFAULT_HOTKEYS = {
      toggleLt: "l",
      toggleBug: "b",
      toggleSoc: "s",
      toggleQr: "q",
      cycleQr: "f",
      toggleTicker: "t",
      replay: " "
    };

    const HOTKEY_LABELS = {
      toggleLt: "Toggle Lower Third",
      toggleBug: "Toggle Live Bug",
      toggleSoc: "Toggle Social Stack",
      toggleQr: "Toggle QR Code",
      cycleQr: "Cycle QR Mode",
      toggleTicker: "Toggle Ticker",
      replay: "Replay Animations"
    };

    const STORAGE_KEY = "ubsu_state_v1";
    const PRESETS_KEY = "ubsu_presets_v1";

    const DEFAULT_STATE = {
      ltId: 1, showLt: true, logoUrl: DEFAULT_LOGO,
      ltCat: "LIVE BROADCAST", ltTitle: "Studio Session Live", ltSub: "Host • Universal Broadcast Studio",
      ltTicker: "Welcome to the live broadcast! Scan the QR code to connect • Follow our channels below • New episodes weekly",
      ltShowTicker: true, ltShowClock: true, clock24h: true,
      ltPrimary: "#059669", ltSecondary: "#022c22", ltText: "#ffffff", ltScale: 1,

      bugId: 1, bugPos: "pos-tr", showBug: true, bugP: "LIVE", bugS: "HD", bugTemp: "22°C", bugBrand: "ON AIR", bugScale: 1,

      socStyleId: 1, socAnim: "anim-bounce", socAlign: "left", socIdle: true, socScale: 1, showSoc: false,
      selectedPlatform: "youtube",
      socials: [
        { id: "s1", platform: "youtube", handle: "@yourchannel", sub: "Subscribe Live", enabled: true },
        { id: "s2", platform: "instagram", handle: "@yourhandle", sub: "Follow Daily", enabled: true },
        { id: "s3", platform: "whatsapp", handle: "+254 700 000 000", sub: "Send Message", enabled: false }
      ],

      qrEnabled: false, qrMode: "inline", qrCornerPos: "pos-tr", qrData: "https://example.com",
      qrHeadline: "SCAN TO CONNECT", qrCta: "Point your phone camera at the screen", qrScale: 1,

      cueTarget: "captions",
      lyricsRaw: "Amazing grace how sweet the sound\nThat saved a wretch like me\n\nI once was lost but now am found\nWas blind but now I see\n\nFor I know the plans I have for you\nJeremiah 29:11 (NIV)",
      cues: [], cueIndex: 0, showCaption: false,

      hotkeysEnabled: true,
      hotkeys: { ...DEFAULT_HOTKEYS }
    };

    const SEED_PRESETS = [
      {
        name: "Live Podcast",
        data: { ltId: 2, ltCat: "LIVE PODCAST", ltTitle: "Tech & Creators Episode 42", ltSub: "Hosted by Alex Rivera", ltPrimary: "#4f46e5", ltSecondary: "#1e1b4b", bugId: 5, bugBrand: "PODCAST" }
      },
      {
        name: "Church / Live Event",
        data: { ltId: 1, ltCat: "SUNDAY SERVICE LIVE", ltTitle: "Main Worship Service", ltSub: "Welcome Home • Live Broadcast", ltPrimary: "#059669", ltSecondary: "#022c22", bugId: 1, bugP: "LIVE", bugS: "HD" }
      },
      {
        name: "Corporate Webinar",
        data: { ltId: 4, ltCat: "KEYNOTE WEBINAR", ltTitle: "Q4 Strategy & Growth Briefing", ltSub: "Executive Leadership Team", ltPrimary: "#d97706", ltSecondary: "#0f172a", bugId: 6, bugBrand: "WEBINAR" }
      }
    ];

    /* ================= STATE LOAD & AUTO-SAVE ================= */
    let state = loadState();
    let presets = loadPresets();
    let rebindingAction = null;
    let toastTimer = null, hkToastTimer = null;

    function loadState() {
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return structuredClone(DEFAULT_STATE);
        const parsed = JSON.parse(raw);
        return { ...structuredClone(DEFAULT_STATE), ...parsed, hotkeys: { ...DEFAULT_HOTKEYS, ...(parsed.hotkeys || {}) } };
      } catch (e) {
        return structuredClone(DEFAULT_STATE);
      }
    }
    function saveState() {
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) {}
    }
    function loadPresets() {
      try {
        const raw = localStorage.getItem(PRESETS_KEY);
        if (!raw) return structuredClone(SEED_PRESETS);
        return JSON.parse(raw);
      } catch (e) {
        return structuredClone(SEED_PRESETS);
      }
    }
    function savePresets() {
      try { localStorage.setItem(PRESETS_KEY, JSON.stringify(presets)); } catch (e) { setTimeout(() => showToast("NOT saved: storage is full. Use a smaller logo, or Save to main screen."), 100); }
    }

    const $ = (id) => document.getElementById(id);
    const esc = (s) => String(s || "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
    const getPlat = (id) => PLATFORMS.find((p) => p.id === id) || PLATFORMS[0];

    function getEatClock(withSec = true) {
      try {
        return new Date().toLocaleTimeString("en-GB", {
          timeZone: "Africa/Nairobi",
          hour12: !state.clock24h,
          hour: "2-digit",
          minute: "2-digit",
          ...(withSec ? { second: "2-digit" } : {})
        });
      } catch (e) { return new Date().toLocaleTimeString(); }
    }

    /* ================= OVERLAY MARKUP BUILDERS ================= */
    function buildLtHtml(clk) {
      const cat = esc(state.ltCat), title = esc(state.ltTitle), sub = esc(state.ltSub), ticker = esc(state.ltTicker);
      const logo = `<img src="${state.logoUrl}" class="lt-logo-img" alt="Logo" />`;
      const dot = `<span class="live-dot"></span>`;
      const clkEl = state.ltShowClock ? `<span class="js-clock">${clk}</span>` : "";
      const tickEl = state.ltShowTicker ? `<div class="ticker-bar"><div class="ticker-viewport"><div class="ticker-track">${ticker}</div></div></div>` : "";

      if (state.ltId === 1) return `<div class="lt-1"><div class="top-edge"><div class="cat-tab">${dot}<span>${cat}</span></div>${state.ltShowClock ? `<div class="clk-tab">${clkEl}</div>` : ""}</div><div class="main-row"><div class="logo-blk"><div style="width:74px;height:74px;">${logo}</div></div><div class="silver-blk"><div class="title">${title}</div><div class="sub">${sub}</div></div></div>${tickEl}</div>`;
      if (state.ltId === 2) return `<div class="lt-2"><div class="orb"><div class="orb-in">${logo}</div></div><div class="col"><div class="top"><span>${cat}</span>${clkEl}</div><div class="mid">${title}</div><div class="sub">${sub}</div>${tickEl}</div></div>`;
      if (state.ltId === 3) return `<div class="lt-3"><div class="top"><div class="cat">${dot}<span>${cat}</span></div>${state.ltShowClock ? `<div class="clk">${clkEl}</div>` : ""}</div><div class="mid"><div style="width:70px;height:70px;flex-shrink:0;">${logo}</div><div><div class="title">${title}</div><div class="sub">${sub}</div></div></div>${tickEl}</div>`;
      if (state.ltId === 4) return `<div class="lt-4"><div class="accent"></div><div class="logo-blk"><div style="width:78px;height:78px;">${logo}</div></div><div class="body"><div class="top"><span>${cat}</span>${clkEl}</div><div class="title">${title}</div><div class="sub">${sub}</div>${tickEl}</div></div>`;
      if (state.ltId === 5) return `<div class="lt-5"><div class="card"><div class="logo-blk">${logo}</div><div><div class="cat">${dot}<span>${cat}</span></div><div class="title">${title}</div><div class="sub">${sub}</div></div>${state.ltShowClock ? `<div class="clk">${clkEl}</div>` : ""}</div>${tickEl}</div>`;
      if (state.ltId === 6) return `<div class="lt-6"><div style="width:68px;height:68px;flex-shrink:0;">${logo}</div><div><div class="cat">${cat}</div><div class="title">${title}</div><div class="sub">${sub}</div></div></div>`;
      if (state.ltId === 7) return `<div class="lt-7"><div class="left"><div style="width:66px;height:66px;">${logo}</div><span style="font-size:15px;font-weight:900;letter-spacing:1.2px;">${cat}</span></div><div class="right"><div class="title">${title}</div><div class="sub">${sub}</div>${tickEl}</div></div>`;
      return `<div class="lt-8"><div class="top">${dot}<span>${cat}</span></div><div class="mid"><div style="width:68px;height:68px;flex-shrink:0;">${logo}</div><div><div class="title">${title}</div><div class="sub">${sub}</div></div></div>${tickEl}</div>`;
    }

    function buildBugHtml(shortClk) {
      const p = esc(state.bugP), s = esc(state.bugS), t = esc(state.bugTemp), b = esc(state.bugBrand);
      const dot = `<span class="live-dot"></span>`;
      if (state.bugId === 1) return `<div class="bug-1"><div class="l">${dot}<span>${p}</span></div><div class="r">${s}</div></div>`;
      if (state.bugId === 2) return `<div class="bug-2"><div class="top">${dot}<span>${p}</span></div><div class="pill"><div class="c js-clock-short">${shortClk}</div><div class="t">${t}</div></div></div>`;
      if (state.bugId === 3) return `<div class="bug-3">${dot}<span>${p} ${s === "HD" ? "STREAM" : s}</span></div>`;
      if (state.bugId === 4) return `<div class="bug-4"><div class="h">${p}</div><div class="tag">${b}</div></div>`;
      if (state.bugId === 5) return `<div class="bug-5"><div class="orb"><svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2"><circle cx="12" cy="12" r="9.5"/><path d="M2.5 12h19M12 2.5a14 14 0 0 1 0 19M12 2.5a14 14 0 0 0 0 19"/></svg></div><div><span class="t1">${p} &bull; ${s}</span><span class="t2">${b}</span></div></div>`;
      return `<div class="bug-6"><div class="l">${dot}<span>${b}</span></div><div class="r js-clock-short">${shortClk}</div></div>`;
    }

    function buildSocialHtml(item) {
      const plat = getPlat(item.platform);
      const st = `--sc1:${plat.c1};--sc2:${plat.c2};`;
      const icon = `<div class="soc-icon-wrap">${plat.svg}</div>`;
      const h = esc(item.handle), s = esc(item.sub);
      const cls = `soc-${state.socStyleId}`;
      if (state.socStyleId === 2 || state.socStyleId === 3) {
        return `<div class="soc-item ${state.socAnim} ${state.socIdle ? "idle-bounce" : ""}"><div class="${cls}" style="${st}">${icon}<div class="b"><div class="h">${h}</div><div class="s">${s}</div></div></div></div>`;
      }
      return `<div class="soc-item ${state.socAnim} ${state.socIdle ? "idle-bounce" : ""}"><div class="${cls}" style="${st}">${icon}<div><div class="h">${h}</div><div class="s">${s}</div></div></div></div>`;
    }

    /* ================= RENDER STUDIO & STAGE ================= */
    function renderStage() {
      queueMicrotask(() => window.tvPublish && window.tvPublish());
      const root = document.documentElement.style;
      root.setProperty("--lt-p", state.ltPrimary);
      root.setProperty("--lt-s", state.ltSecondary);
      root.setProperty("--lt-t", state.ltText);
      root.setProperty("--lt-scale", state.ltScale);
      root.setProperty("--bug-scale", state.bugScale);
      queueMicrotask(() => document.querySelectorAll(".lt-root").forEach((e) => { e.dataset.width = state.ltWidth || "auto"; }));
      root.setProperty("--soc-scale", state.socScale);
      root.setProperty("--qr-scale", state.qrScale);

      // SMART STACKING: shift socials UP above Lower Third when ON, drop DOWN when OFF
      const ltOffset = state.showLt ? Math.round((state.ltShowTicker ? 255 : 215) * state.ltScale + 26) : 64;
      root.setProperty("--soc-bottom-stack", `${state.socAlign === "left" ? ltOffset : 64}px`);

      const qrSvg = QRGen.toSvg(state.qrData || "https://example.com");
      $("qrMiniPreview").innerHTML = qrSvg.replace("<svg ", `<svg width="136" height="136" `);

      // Lower third + optional Inline QR
      const ltRoot = $("ltRoot");
      ltRoot.className = `lt-root ${state.showLt ? "show" : ""}`;
      const inlineQrHtml = (state.qrEnabled && state.qrMode === "inline")
        ? `<div class="lt-qr-inline">${qrSvg}<div class="qr-lbl">${esc(state.qrHeadline)}</div></div>`
        : "";
      ltRoot.innerHTML = buildLtHtml(getEatClock(true)) + inlineQrHtml;

      // Live bug
      const bugRoot = $("bugRoot");
      bugRoot.className = `bug-root ${state.bugPos} ${state.showBug ? "show" : ""}`;
      bugRoot.innerHTML = buildBugHtml(getEatClock(false));

      // Social stack
      const socStack = $("socStack");
      socStack.className = `soc-stack ${state.socAlign === "right" ? "align-right" : ""} ${state.showSoc ? "" : "hide"}`;
      socStack.innerHTML = state.socials.filter((x) => x.enabled).map(buildSocialHtml).join("");

      // Corner QR (collision-aware shift)
      const qrCorner = $("qrCorner");
      if (state.qrEnabled && state.qrMode === "corner") {
        qrCorner.className = `qr-corner ${state.qrCornerPos}`;
        qrCorner.innerHTML = `${qrSvg}<div class="qt">${esc(state.qrHeadline)}</div><div class="qs">${esc(state.qrCta)}</div>`;
      } else {
        qrCorner.className = "qr-corner hidden";
      }

      // Full-screen QR takeover
      const qrFs = $("qrFullscreen");
      if (state.qrEnabled && state.qrMode === "fullscreen") {
        qrFs.className = "qr-fullscreen";
        qrFs.innerHTML = `<h2>${esc(state.qrHeadline)}</h2><div class="qr-box">${qrSvg}</div><p>${esc(state.qrCta)}</p>`;
      } else {
        qrFs.className = "qr-fullscreen hidden";
      }

      // Dedicated Lyrics / Captions overlay strip
      const cap = $("captionsStrip");
      const curr = state.cues[state.cueIndex];
      if (state.showCaption && curr) {
        cap.className = "captions-strip show";
        cap.innerHTML = `<div class="cap-main">${esc(curr.line1)}</div>${curr.line2 ? `<div class="cap-sub">${esc(curr.line2)}</div>` : ""}`;
      } else {
        cap.className = "captions-strip";
      }

      // Sync trigger button states
      $("btnTgLt").textContent = `Lower Third (${state.hotkeys.toggleLt.toUpperCase()}): ${state.showLt ? "ON" : "OFF"}`;
      $("btnTgBug").textContent = `Live Bug (${state.hotkeys.toggleBug.toUpperCase()}): ${state.showBug ? "ON" : "OFF"}`;
      $("btnTgSoc").textContent = `Socials (${state.hotkeys.toggleSoc.toUpperCase()}): ${state.showSoc ? "ON" : "OFF"}`;
      $("btnTgQr").textContent = `QR (${state.hotkeys.toggleQr.toUpperCase()}): ${state.qrEnabled ? "ON" : "OFF"}`;
      for (const [id, on] of [["btnTgLt", state.showLt], ["btnTgBug", state.showBug], ["btnTgSoc", state.showSoc], ["btnTgQr", state.qrEnabled]]) $(id).setAttribute("aria-pressed", String(!!on));
      $("logoThumb").innerHTML = `<img src="${state.logoUrl}" alt="Logo" />`;

      saveState();
    }

    function syncInputsFromState() {
      $("ltCat").value = state.ltCat;
      $("ltTitle").value = state.ltTitle;
      $("ltSub").value = state.ltSub;
      $("ltTicker").value = state.ltTicker;
      $("ltShowTicker").checked = state.ltShowTicker;
      $("ltShowClock").checked = state.ltShowClock;
      $("btnClockFmt").textContent = state.clock24h ? "24h" : "12h";
      $("ltPrimary").value = state.ltPrimary;
      $("ltSecondary").value = state.ltSecondary;
      $("ltText").value = state.ltText;
      $("rngLtScale").value = state.ltScale;
      $("valLtScale").textContent = Math.round(state.ltScale * 100) + "%";

      $("bugP").value = state.bugP;
      $("bugS").value = state.bugS;
      $("bugTemp").value = state.bugTemp;
      $("bugBrand").value = state.bugBrand;
      $("rngBugScale").value = state.bugScale;
      $("valBugScale").textContent = Math.round(state.bugScale * 100) + "%";

      $("socAnim").value = state.socAnim;
      $("socAlign").value = state.socAlign;
      $("socIdle").checked = state.socIdle;
      $("rngSocScale").value = state.socScale;
      $("valSocScale").textContent = Math.round(state.socScale * 100) + "%";

      $("qrEnabled").checked = state.qrEnabled;
      $("qrMode").value = state.qrMode;
      $("qrCornerPos").value = state.qrCornerPos;
      $("qrData").value = state.qrData;
      $("qrHeadline").value = state.qrHeadline;
      $("qrCta").value = state.qrCta;
      $("rngQrScale").value = state.qrScale;
      $("valQrScale").textContent = Math.round(state.qrScale * 100) + "%";

      $("cueTarget").value = state.cueTarget;
      $("lyricsInput").value = state.lyricsRaw;
      $("hkEnabled").checked = state.hotkeysEnabled;

      document.querySelectorAll(".bpos-btn").forEach((b) => b.classList.toggle("active", b.dataset.bpos === state.bugPos));
    }

    function renderPickers() {
      $("ltGrid").innerHTML = LT_TEMPLATES.map((t) => `<button type="button" data-lt="${t.id}" class="pick-card ${state.ltId === t.id ? "active" : ""}"><div class="pick-strip" style="background:${t.g};"></div>${t.id}. ${t.name}</button>`).join("");
      $("ltGrid").querySelectorAll("button").forEach((b) => b.onclick = () => { state.ltId = +b.dataset.lt; renderPickers(); renderStage(); });
      LOOKS.forEach(([name, ltId, a, z]) => {
        const b = document.createElement("button");
        b.type = "button"; b.className = "pick-card";
        b.innerHTML = `<div class="pick-strip" style="background:linear-gradient(90deg,${a},${z});"></div>${name}`;
        b.onclick = () => { Object.assign(state, { ltId, ltPrimary: a, ltSecondary: z }); renderPickers(); renderStage(); };
        $("ltGrid").append(b);
      });
      ["auto", "half", "full"].forEach((w) => {
        const b = document.createElement("button");
        b.type = "button"; b.className = "pick-card" + ((state.ltWidth || "auto") === w ? " active" : "");
        b.textContent = { auto: "Normal width", half: "Half screen", full: "Full width" }[w];
        b.onclick = () => { state.ltWidth = w; renderPickers(); renderStage(); };
        $("ltGrid").prepend(b);
      });

      $("bugGrid").innerHTML = BUG_STYLES.map((x) => `<button type="button" data-bug="${x.id}" class="pick-card ${state.bugId === x.id ? "active" : ""}">${x.id}. ${x.name}</button>`).join("");
      $("bugGrid").querySelectorAll("button").forEach((b) => b.onclick = () => { state.bugId = +b.dataset.bug; renderPickers(); renderStage(); });

      $("socStyleGrid").innerHTML = SOC_STYLES.map((x) => `<button type="button" data-soc="${x.id}" class="pick-card ${state.socStyleId === x.id ? "active" : ""}">${x.id}. ${x.name}</button>`).join("");
      $("socStyleGrid").querySelectorAll("button").forEach((b) => b.onclick = () => { state.socStyleId = +b.dataset.soc; renderPickers(); renderStage(); });

      $("platGrid").innerHTML = PLATFORMS.map((p) => `<button type="button" data-plat="${p.id}" class="plat-btn ${state.selectedPlatform === p.id ? "active" : ""}" style="color:${state.selectedPlatform === p.id ? p.c1 : "#cbd5e1"}">${p.svg}<span>${p.name}</span></button>`).join("");
      $("platGrid").querySelectorAll("button").forEach((b) => b.onclick = () => { state.selectedPlatform = b.dataset.plat; renderPickers(); });

      renderSocialList();
      renderHotkeys();
      renderPresets();
    }

    function renderSocialList() {
      $("socList").innerHTML = state.socials.map((s, idx) => {
        const p = getPlat(s.platform);
        return `<div class="list-item">
          <label style="display:flex;align-items:center;gap:8px;cursor:pointer;flex:1;min-width:0;">
            <input type="checkbox" data-soc-tg="${idx}" ${s.enabled ? "checked" : ""} style="accent-color:#10b981;" />
            <span style="width:10px;height:10px;border-radius:50%;background:${p.c1};flex-shrink:0;"></span>
            <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:700;">${esc(s.handle)}</span>
          </label>
          <button type="button" data-soc-del="${idx}" class="btn btn-sm btn-rose" style="padding:2px 7px;">&times;</button>
        </div>`;
      }).join("");
      $("socList").querySelectorAll("[data-soc-tg]").forEach((cb) => cb.onchange = (e) => { state.socials[+cb.dataset.socTg].enabled = e.target.checked; renderStage(); });
      $("socList").querySelectorAll("[data-soc-del]").forEach((b) => b.onclick = () => { state.socials.splice(+b.dataset.socDel, 1); renderSocialList(); renderStage(); });
    }

    /* ================= LYRICS / CUES ENGINE ================= */
    function parseCues() {
      const raw = $("lyricsInput").value.trim();
      state.lyricsRaw = $("lyricsInput").value;
      if (!raw) { state.cues = []; state.cueIndex = 0; renderCues(); return; }
      const blocks = raw.split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean);
      state.cues = blocks.map((b) => {
        const lines = b.split("\n").map((l) => l.trim()).filter(Boolean);
        return { line1: lines[0] || "", line2: lines.slice(1).join(" • ") };
      });
      state.cueIndex = 0;
      renderCues();
      saveState();
    }

    function renderCues() {
      const n = state.cues.length;
      $("cueCounter").textContent = n ? `${state.cueIndex + 1} / ${n}` : "0 / 0";
      $("cuePrev").textContent = (n && state.cueIndex > 0) ? state.cues[state.cueIndex - 1].line1 : "—";
      $("cueCurr").textContent = n ? `${state.cues[state.cueIndex].line1}${state.cues[state.cueIndex].line2 ? " — " + state.cues[state.cueIndex].line2 : ""}` : "—";
      $("cueNext").textContent = (n && state.cueIndex < n - 1) ? state.cues[state.cueIndex + 1].line1 : "—";
    }

    function pushCueLive() {
      const curr = state.cues[state.cueIndex];
      if (!curr) return showToast("No cue selected.");
      if (state.cueTarget === "lowerthird") {
        state.ltTitle = curr.line1;
        state.ltSub = curr.line2 || state.ltSub;
        state.showLt = true;
        syncInputsFromState();
      } else {
        state.showCaption = true;
      }
      renderStage();
      showToast(`Live Cue ${state.cueIndex + 1}/${state.cues.length}`);
    }

    function stepCue(delta) {
      if (!state.cues.length) return;
      state.cueIndex = Math.max(0, Math.min(state.cues.length - 1, state.cueIndex + delta));
      renderCues();
      if (state.showCaption || state.cueTarget === "lowerthird") pushCueLive();
    }

    /* ================= HOTKEYS ================= */
    function fmtKey(k) { return k === " " ? "Space" : k.toUpperCase(); }
    function renderHotkeys() {
      $("hkList").innerHTML = Object.keys(HOTKEY_LABELS).map((act) => `
        <div class="hk-row">
          <span>${HOTKEY_LABELS[act]}</span>
          <button type="button" data-hk="${act}" class="hk-key ${rebindingAction === act ? "listening" : ""}">
            ${rebindingAction === act ? "Press key..." : fmtKey(state.hotkeys[act])}
          </button>
        </div>`).join("");
      $("hkList").querySelectorAll("[data-hk]").forEach((btn) => {
        btn.onclick = () => {
          rebindingAction = btn.dataset.hk;
          renderHotkeys();
        };
      });
    }

    function triggerHkToast(label) {
      const el = $("hotkeyToast");
      el.textContent = label;
      el.classList.add("show");
      clearTimeout(hkToastTimer);
      hkToastTimer = setTimeout(() => el.classList.remove("show"), 1300);
    }

    /* ================= PRESETS & JSON IMPORT/EXPORT ================= */
    function renderPresets() {
      $("presetList").innerHTML = presets.map((p, i) => `
        <div class="list-item">
          <div style="min-width:0;flex:1;">
            <div style="font-weight:800;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${i < 5 ? `[${i + 1}] ` : ""}${esc(p.name)}</div>
          </div>
          <div style="display:flex;gap:4px;">
            <button type="button" data-p-load="${i}" class="btn btn-sm btn-emerald">Load</button>
            <button type="button" data-p-dup="${i}" class="btn btn-sm">Dup</button>
            <button type="button" data-p-del="${i}" class="btn btn-sm btn-rose">&times;</button>
          </div>
        </div>`).join("");
      $("presetList").querySelectorAll("[data-p-load]").forEach((b) => b.onclick = () => loadPreset(+b.dataset.pLoad));
      $("presetList").querySelectorAll("[data-p-dup]").forEach((b) => b.onclick = () => {
        const src = presets[+b.dataset.pDup];
        presets.push({ name: src.name + " Copy", data: structuredClone(src.data) });
        savePresets(); renderPresets(); showToast("Preset duplicated!");
      });
      $("presetList").querySelectorAll("[data-p-del]").forEach((b) => b.onclick = () => {
        presets.splice(+b.dataset.pDel, 1); savePresets(); renderPresets(); showToast("Preset deleted.");
      });
    }

    function loadPreset(idx) {
      const p = presets[idx];
      if (!p) return;
      state = { ...state, ...structuredClone(p.data), hotkeys: { ...state.hotkeys, ...(p.data.hotkeys || {}) } };
      syncInputsFromState();
      renderPickers();
      renderStage();
      showToast(`Loaded preset: ${p.name}`);
      triggerHkToast(`PRESET: ${p.name}`);
    }

    function downloadFile(filename, content, type = "application/json") {
      const blob = new Blob([content], { type });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = filename; a.click();
      URL.revokeObjectURL(url);
    }

    function importJsonFile(file) {
      if (!file) return;
      const r = new FileReader();
      r.onload = (ev) => {
        try {
          const parsed = JSON.parse(ev.target.result);
          if (Array.isArray(parsed)) {
            presets = [...presets, ...parsed.filter((x) => x && x.name && x.data)];
            savePresets(); renderPresets();
            showToast(`Imported ${parsed.length} preset(s)!`);
          } else if (parsed && typeof parsed === "object" && parsed.ltId !== undefined) {
            state = { ...state, ...parsed };
            syncInputsFromState(); renderPickers(); renderStage();
            showToast("Imported studio preset!");
          } else {
            showToast("Invalid preset JSON format.");
          }
        } catch (err) {
          showToast("Could not parse JSON file.");
        }
      };
      r.readAsText(file);
    }

    /* ================= STANDALONE OBS HTML EXPORT ================= */
    function buildObsExportHtml() {
      const css = document.querySelector("style").innerHTML;
      const qrSvg = QRGen.toSvg(state.qrData || "https://example.com");
      return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>OBS Overlay — Universal Broadcast Studio</title>
  <style>
    ${css}
    html, body { width: 1920px; height: 1080px; margin: 0; padding: 0; background: transparent !important; overflow: hidden; }
  </style>
</head>
<body>
  <div id="bugRoot" class="bug-root ${state.bugPos} ${state.showBug ? "show" : ""}">${buildBugHtml(getEatClock(false))}</div>
  <div id="socStack" class="soc-stack ${state.socAlign === "right" ? "align-right" : ""} ${state.showSoc ? "" : "hide"}">${state.socials.filter(x => x.enabled).map(buildSocialHtml).join("")}</div>
  <div id="ltRoot" class="lt-root ${state.showLt ? "show" : ""}">${buildLtHtml(getEatClock(true))}${(state.qrEnabled && state.qrMode === "inline") ? `<div class="lt-qr-inline">${qrSvg}<div class="qr-lbl">${esc(state.qrHeadline)}</div></div>` : ""}</div>
  <div id="qrCorner" class="qr-corner ${(state.qrEnabled && state.qrMode === "corner") ? state.qrCornerPos : "hidden"}">${qrSvg}<div class="qt">${esc(state.qrHeadline)}</div><div class="qs">${esc(state.qrCta)}</div></div>
  <div id="captionsStrip" class="captions-strip ${(state.showCaption && state.cues[state.cueIndex]) ? "show" : ""}">${state.cues[state.cueIndex] ? `<div class="cap-main">${esc(state.cues[state.cueIndex].line1)}</div><div class="cap-sub">${esc(state.cues[state.cueIndex].line2)}</div>` : ""}</div>
  <div id="qrFullscreen" class="qr-fullscreen ${(state.qrEnabled && state.qrMode === "fullscreen") ? "" : "hidden"}"><h2>${esc(state.qrHeadline)}</h2><div class="qr-box">${qrSvg}</div><p>${esc(state.qrCta)}</p></div>
  <script>
    const c24 = ${state.clock24h};
    function tick() {
      const f = new Date().toLocaleTimeString("en-GB", { timeZone: "Africa/Nairobi", hour12: !c24, hour: "2-digit", minute: "2-digit", second: "2-digit" });
      const s = new Date().toLocaleTimeString("en-GB", { timeZone: "Africa/Nairobi", hour12: !c24, hour: "2-digit", minute: "2-digit" });
      document.querySelectorAll(".js-clock").forEach(e => e.textContent = f);
      document.querySelectorAll(".js-clock-short").forEach(e => e.textContent = s);
    }
    tick(); setInterval(tick, 1000);
  <\/script>
</body>
</html>`;
    }

    function showToast(msg) {
      const t = $("toast");
      t.textContent = msg;
      t.classList.add("show");
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => t.classList.remove("show"), 2300);
    }

    function copyText(text, msg) {
      try {
        const ta = document.createElement("textarea");
        ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
        document.body.appendChild(ta); ta.select();
        const ok = document.execCommand("copy");
        document.body.removeChild(ta);
        showToast(ok ? msg : "Unable to copy automatically.");
      } catch (e) { showToast("Unable to copy automatically."); }
    }

    /* ================= EVENT WIRING ================= */
    document.querySelectorAll(".tab-btn").forEach((btn) => {
      btn.onclick = () => {
        document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        document.querySelectorAll(".tab-panel").forEach((p) => p.classList.add("hidden"));
        $(btn.dataset.tab).classList.remove("hidden");
      };
    });

    document.querySelectorAll(".stage-btn").forEach((btn) => {
      btn.onclick = () => {
        const st = $("previewStage");
        st.classList.remove("stage-dark", "stage-checker", "stage-gradient");
        st.classList.add(btn.dataset.stage);
        document.querySelectorAll(".stage-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
      };
    });
    $("btnSafe").onclick = () => $("safeGuide").classList.toggle("hidden");
    $("btnExportHeader").onclick = () => downloadFile("obs-overlay.html", buildObsExportHtml(), "text/html");

    // Quick trigger buttons
    $("btnTgLt").onclick = () => { state.showLt = !state.showLt; renderStage(); };
    $("btnTgBug").onclick = () => { state.showBug = !state.showBug; renderStage(); };
    $("btnTgSoc").onclick = () => { state.showSoc = !state.showSoc; renderStage(); };
    $("btnTgQr").onclick = () => { state.qrEnabled = !state.qrEnabled; $("qrEnabled").checked = state.qrEnabled; renderStage(); };
    $("btnReplay").onclick = () => {
      $("ltRoot").classList.remove("show");
      void $("ltRoot").offsetWidth;
      renderStage();
      triggerHkToast("REPLAY ANIMATIONS");
    };

    // Bind standard inputs
    const bindIn = (id, key) => $(id).addEventListener("input", (e) => { state[key] = e.target.value; renderStage(); });
    bindIn("ltCat", "ltCat"); bindIn("ltTitle", "ltTitle"); bindIn("ltSub", "ltSub"); bindIn("ltTicker", "ltTicker");
    bindIn("ltPrimary", "ltPrimary"); bindIn("ltSecondary", "ltSecondary"); bindIn("ltText", "ltText");
    bindIn("bugP", "bugP"); bindIn("bugS", "bugS"); bindIn("bugTemp", "bugTemp"); bindIn("bugBrand", "bugBrand");
    bindIn("qrData", "qrData"); bindIn("qrHeadline", "qrHeadline"); bindIn("qrCta", "qrCta");

    $("ltShowTicker").onchange = (e) => { state.ltShowTicker = e.target.checked; renderStage(); };
    $("ltShowClock").onchange = (e) => { state.ltShowClock = e.target.checked; renderStage(); };
    $("btnClockFmt").onclick = (e) => { state.clock24h = !state.clock24h; e.target.textContent = state.clock24h ? "24h" : "12h"; renderStage(); };
    $("rngLtScale").oninput = (e) => { state.ltScale = +e.target.value; $("valLtScale").textContent = Math.round(state.ltScale * 100) + "%"; renderStage(); };
    $("rngBugScale").oninput = (e) => { state.bugScale = +e.target.value; $("valBugScale").textContent = Math.round(state.bugScale * 100) + "%"; renderStage(); };
    $("rngSocScale").oninput = (e) => { state.socScale = +e.target.value; $("valSocScale").textContent = Math.round(state.socScale * 100) + "%"; renderStage(); };
    $("rngQrScale").oninput = (e) => { state.qrScale = +e.target.value; $("valQrScale").textContent = Math.round(state.qrScale * 100) + "%"; renderStage(); };

    document.querySelectorAll(".bpos-btn").forEach((btn) => btn.onclick = () => {
      state.bugPos = btn.dataset.bpos;
      document.querySelectorAll(".bpos-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      renderStage();
    });

    $("logoUpload").onchange = (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      const r = new FileReader();
      r.onload = (ev) => { state.logoUrl = ev.target.result; renderStage(); showToast("Logo updated!"); };
      r.readAsDataURL(f);
    };
    $("btnResetLogo").onclick = () => { state.logoUrl = DEFAULT_LOGO; renderStage(); };

    $("socAnim").onchange = (e) => { state.socAnim = e.target.value; renderStage(); };
    $("socAlign").onchange = (e) => { state.socAlign = e.target.value; renderStage(); };
    $("socIdle").onchange = (e) => { state.socIdle = e.target.checked; renderStage(); };
    $("btnAddSoc").onclick = () => {
      const h = $("newSocHandle").value.trim() || "@newhandle";
      const s = $("newSocSub").value.trim() || "Follow us";
      state.socials.push({ id: "s" + Date.now(), platform: state.selectedPlatform, handle: h, sub: s, enabled: true });
      $("newSocHandle").value = ""; $("newSocSub").value = "";
      renderSocialList(); renderStage();
    };

    $("qrEnabled").onchange = (e) => { state.qrEnabled = e.target.checked; renderStage(); };
    $("qrMode").onchange = (e) => { state.qrMode = e.target.value; renderStage(); };
    $("qrCornerPos").onchange = (e) => { state.qrCornerPos = e.target.value; renderStage(); };

    // Lyrics controls
    $("cueTarget").onchange = (e) => { state.cueTarget = e.target.value; saveState(); };
    $("btnParseCues").onclick = () => { parseCues(); showToast(`Loaded ${state.cues.length} cues!`); };
    $("btnClearCue").onclick = () => { state.showCaption = false; renderStage(); showToast("Cleared live caption."); };
    $("btnCuePrev").onclick = () => stepCue(-1);
    $("btnCueNext").onclick = () => stepCue(1);
    $("btnCueLive").onclick = pushCueLive;

    // Hotkeys toggle & reset
    $("hkEnabled").onchange = (e) => { state.hotkeysEnabled = e.target.checked; saveState(); };
    $("btnResetHotkeys").onclick = () => { state.hotkeys = { ...DEFAULT_HOTKEYS }; rebindingAction = null; renderHotkeys(); saveState(); showToast("Hotkeys reset."); };

    // Presets
    $("btnSavePreset").onclick = () => {
      const name = $("presetNameInput").value.trim() || `Preset ${presets.length + 1}`;
      presets.push({ name, data: structuredClone(state) });
      $("presetNameInput").value = "";
      savePresets(); renderPresets(); showToast(`Saved "${name}"`);
    };
    $("btnExportAllJson").onclick = () => downloadFile("broadcast-presets.json", JSON.stringify(presets, null, 2));
    $("btnExportCurrJson").onclick = () => downloadFile("broadcast-current-preset.json", JSON.stringify(state, null, 2));
    $("jsonFileInput").onchange = (e) => importJsonFile(e.target.files[0]);
    const dz = $("jsonDropZone");
    dz.ondragover = (e) => { e.preventDefault(); dz.classList.add("dragover"); };
    dz.ondragleave = () => dz.classList.remove("dragover");
    dz.ondrop = (e) => { e.preventDefault(); dz.classList.remove("dragover"); importJsonFile(e.dataTransfer.files[0]); };

    // Export tab
    $("btnCopyObs").onclick = () => copyText(buildObsExportHtml(), "Copied standalone obs-overlay.html!");
    $("btnDownloadObs").onclick = () => { downloadFile("obs-overlay.html", buildObsExportHtml(), "text/html"); showToast("Downloaded obs-overlay.html!"); };

    function updateScaler() {
      $("obsScaler").style.transform = `scale(${$("previewStage").getBoundingClientRect().width / 1920})`;
    }
    function updateClock() {
      const f = getEatClock(true), s = getEatClock(false);
      $("clockReadout").textContent = `${f} EAT`;
      document.querySelectorAll(".js-clock").forEach((el) => el.textContent = f);
      document.querySelectorAll(".js-clock-short").forEach((el) => el.textContent = s);
    }

    window.addEventListener("resize", updateScaler);
    window.addEventListener("load", () => {
      syncInputsFromState();
      if (!state.cues.length) parseCues(); else renderCues();
      renderPickers();
      renderStage();
      updateScaler();
      updateClock();
      setInterval(updateClock, 1000);
    });
  