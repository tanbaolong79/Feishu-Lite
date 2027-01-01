(function () {
  'use strict';
  // 只在顶层页面运行，避免注入到子 frame
  if (window.top !== window.self) return;
  if (window.__liteFeishuInstalled) return;
  window.__liteFeishuInstalled = true;
  var nativeOpen = typeof window.open === 'function' ? window.open.bind(window) : null;

  var STORAGE_KEY = 'lite_feishu_settings_v1';
  var DEFAULT_VISIBLE = ['消息', '通讯录', '任务'];
  // 常见侧栏入口名：用于在页面中定位侧栏"行"，并据此自动发现同级的新入口
  var KNOWN_LABELS = [
    '消息', '通讯录', '任务', '会议', '日历', '云文档', '邮箱', '工作台',
    '豆包工作', '知识库', '审批', '考勤', '打卡', '多维表格', '文档', '妙记',
    '服务台', '视频会议', '公告', '智能伙伴', '更多', '应用'
  ];
  // 入口名过滤：字母/中文开头，不含括号等符号，排除 "搜索(Ctrl+K)"、数字角标之类
  var LABEL_RE = /^[\u4e00-\u9fa5A-Za-z][\u4e00-\u9fa5A-Za-z0-9·]{0,9}$/;
  var HIDE_ATTR = 'data-lite-feishu-hidden';

  var state = {
    visible: loadVisible(),
    detected: [],
    rowEls: [],
    rowLabels: []
  };

  function normalize(s) {
    return (s || '').replace(/\s+/g, '');
  }

  function loadVisible() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        var obj = JSON.parse(raw);
        if (obj && Array.isArray(obj.visible)) {
          return obj.visible.filter(function (x) { return typeof x === 'string'; });
        }
      }
    } catch (e) {}
    return DEFAULT_VISIBLE.slice();
  }

  function saveVisible() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ visible: state.visible }));
    } catch (e) {}
  }

  function ensureStyle() {
    if (document.getElementById('lite-feishu-hide-style')) return;
    var parent = document.head || document.documentElement;
    if (!parent) return;
    var style = document.createElement('style');
    style.id = 'lite-feishu-hide-style';
    style.textContent = '[' + HIDE_ATTR + '="1"]{display:none !important;}';
    parent.appendChild(style);
  }

  function looksLikeRow(el) {
    if (!el || el.nodeType !== 1) return false;
    var tag = el.tagName;
    if (tag === 'A' || tag === 'LI' || tag === 'BUTTON') return true;
    var role = el.getAttribute('role');
    if (role && /^(menuitem|link|button|tab|option|treeitem|listitem)$/.test(role)) return true;
    var cls = typeof el.className === 'string' ? el.className : '';
    if (/(nav|menu|item|tab|entry|cell|sidebar|sider)/i.test(cls)) return true;
    return false;
  }

  // 从入口文字所在的文本节点向上爬到"一整行"元素（包含图标、角标的那一层）：
  // 取文本内容仍然只含该入口名（+角标数字）的最高祖先，不按 class 名提前停，
  // 否则容易停在只包住文字的 span 上，导致图标残留。
  function climbToRow(el, label) {
    var cur = el;
    var best = null;
    for (var i = 0; i < 14 && cur && cur !== document.body && cur !== document.documentElement; i++) {
      if (cur.nodeType !== 1) { cur = cur.parentElement; continue; }
      var tag = cur.tagName;
      if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT') return null;
      var txt = normalize(cur.textContent);
      if (txt.indexOf(label) !== 0) break;
      if (txt.length > label.length + 12) break;
      best = cur;
      cur = cur.parentElement;
    }
    return best;
  }

  // 读取一行元素里的入口名：跳过纯数字角标，取第一个像名字的文本
  function labelOfRow(el) {
    if (!el || el.nodeType !== 1) return '';
    var tag = el.tagName;
    if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT') return '';
    var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null);
    var n;
    while ((n = walker.nextNode())) {
      var p = n.parentElement;
      if (!p) continue;
      var pt = p.tagName;
      if (pt === 'SCRIPT' || pt === 'STYLE' || pt === 'NOSCRIPT') continue;
      var t = normalize(n.nodeValue);
      if (!t) continue;
      if (/^\d+$/.test(t)) continue;
      if (t.length > 10) continue;
      return t;
    }
    return '';
  }

  function depthOf(el) {
    var d = 0;
    var cur = el;
    while (cur && cur.parentElement) {
      d++;
      cur = cur.parentElement;
    }
    return d;
  }

  function collectRows() {
    if (!document.body) return [];

    // 1) 一次文本遍历，找出已知入口名命中的候选行
    var knownSet = {};
    for (var i = 0; i < KNOWN_LABELS.length; i++) knownSet[KNOWN_LABELS[i]] = true;
    var hits = {};
    var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null);
    var n;
    while ((n = walker.nextNode())) {
      var parent = n.parentElement;
      if (!parent) continue;
      var pt = parent.tagName;
      if (pt === 'SCRIPT' || pt === 'STYLE' || pt === 'NOSCRIPT') continue;
      var t = normalize(n.nodeValue);
      if (!t || !knownSet[t]) continue;
      (hits[t] || (hits[t] = [])).push(n);
    }

    var candidates = [];
    var candEls = [];
    function addCandidate(el, label) {
      if (!el || !label) return;
      if (el === document.body || el === document.documentElement) return;
      for (var k = 0; k < candEls.length; k++) {
        var e = candEls[k];
        if (e === el || e.contains(el) || el.contains(e)) return;
      }
      candEls.push(el);
      candidates.push({ el: el, label: label });
    }

    for (var li = 0; li < KNOWN_LABELS.length; li++) {
      var lbl = KNOWN_LABELS[li];
      var nodes = hits[lbl];
      if (!nodes) continue;
      for (var ni = 0; ni < nodes.length; ni++) {
        var row = climbToRow(nodes[ni].parentElement, lbl);
        if (row) {
          addCandidate(row, lbl);
          break;
        }
      }
    }
    if (!candidates.length) return [];

    // 2) 侧栏导航容器：统计每个祖先包含多少种"不同的已知入口名"，
    //    取数量最多（封顶 5，避免正文里的偶发同名文字干扰）、同分取最深的那一个。
    //    侧栏列表通常同时包含 消息/通讯录/任务/会议/日历/云文档... 多种入口名。
    var boxLabels = new Map();
    for (var ci = 0; ci < candidates.length; ci++) {
      var cur = candidates[ci].el.parentElement;
      var steps = 0;
      while (cur && cur !== document.body && cur !== document.documentElement && steps < 14) {
        var set = boxLabels.get(cur);
        if (!set) {
          set = {};
          boxLabels.set(cur, set);
        }
        set[candidates[ci].label] = true;
        cur = cur.parentElement;
        steps++;
      }
    }
    var navBox = null;
    var navScore = 0;
    var navDepth = -1;
    boxLabels.forEach(function (set, anc) {
      var size = Object.keys(set).length;
      var score = Math.min(size, 5);
      if (score < 2) return;
      var d = depthOf(anc);
      if (score > navScore || (score === navScore && d > navDepth)) {
        navScore = score;
        navDepth = d;
        navBox = anc;
      }
    });
    if (!navBox) return [];

    // 3) 只保留侧栏容器内的行；容器外（正文、联系人卡片等）碰巧同名的文字一律不动
    var found = [];
    function overlapsFound(el) {
      for (var k = 0; k < found.length; k++) {
        var f = found[k].el;
        if (f === el || f.contains(el) || el.contains(f)) return true;
      }
      return false;
    }
    function addRow(el, label) {
      if (!el || !label) return false;
      if (el === document.body || el === document.documentElement) return false;
      if (!navBox.contains(el)) return false;
      if (overlapsFound(el)) return false;
      found.push({ el: el, label: label });
      return true;
    }
    for (var fi = 0; fi < candidates.length; fi++) {
      if (navBox.contains(candidates[fi].el)) addRow(candidates[fi].el, candidates[fi].label);
    }

    // 4) 只在这个侧栏容器里自动发现未知的新入口
    var listEl = navBox;
    var guard = 0;
    while (listEl.children.length === 1 && listEl.children[0].children.length > 0 && guard++ < 3) {
      var only = listEl.children[0];
      if (overlapsFound(only)) break;
      listEl = only;
    }
    for (var k2 = 0; k2 < listEl.children.length; k2++) {
      var ch = listEl.children[k2];
      if (overlapsFound(ch)) continue;
      if (normalize(ch.textContent).length > 12) continue;
      var label = labelOfRow(ch);
      if (!label || !LABEL_RE.test(label)) continue;
      var iconish = ch.querySelector('svg,img') || /icon/i.test(String(ch.className || ''));
      if (!(looksLikeRow(ch) || iconish)) continue;
      addRow(ch, label);
    }

    found.sort(function (a, b) {
      if (a.el === b.el) return 0;
      return a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
    });
    return found;
  }

  function apply() {
    ensureStyle();
    for (var i = 0; i < state.rowEls.length; i++) {
      var el = state.rowEls[i];
      var label = state.rowLabels[i];
      if (!el || !el.isConnected) continue;
      if (state.visible.indexOf(label) === -1) {
        if (el.getAttribute(HIDE_ATTR) !== '1') el.setAttribute(HIDE_ATTR, '1');
      } else if (el.getAttribute(HIDE_ATTR) === '1') {
        el.removeAttribute(HIDE_ATTR);
      }
    }
  }

  function scan() {
    ensureStyle();
    var found = collectRows();
    state.rowEls = found.map(function (f) { return f.el; });
    state.rowLabels = found.map(function (f) { return f.label; });
    state.detected = [];
    for (var i = 0; i < found.length; i++) {
      if (state.detected.indexOf(found[i].label) === -1) state.detected.push(found[i].label);
    }
    apply();
    updateUnread();
    if (overlayHost()) scheduleRefresh();
  }

  var scanTimer = null;
  function scheduleScan() {
    if (scanTimer) return;
    scanTimer = setTimeout(function () {
      scanTimer = null;
      scan();
    }, 200);
  }

  // ---------------- 设置弹窗（Shadow DOM 隔离样式） ----------------

  var hintTimer = null;
  var refreshTimer = null;

  function overlayHost() {
    return document.getElementById('lite-feishu-settings-host');
  }

  function scheduleRefresh() {
    if (refreshTimer) return;
    refreshTimer = setTimeout(function () {
      refreshTimer = null;
      refreshSettings();
    }, 50);
  }

  var OVERLAY_CSS = [
    '.wrap{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:rgba(15,23,42,.45);}',
    '.card{width:360px;max-width:calc(100vw - 48px);max-height:calc(100vh - 80px);display:flex;flex-direction:column;background:#fff;border-radius:14px;box-shadow:0 18px 48px rgba(0,0,0,.28);overflow:hidden;color:#1f2329;font-family:"Microsoft YaHei",system-ui,-apple-system,"Segoe UI",sans-serif;}',
    '.hd{display:flex;align-items:center;justify-content:space-between;padding:16px 18px 8px;}',
    '.title{font-size:16px;font-weight:600;}',
    '.x{width:28px;height:28px;border:0;border-radius:8px;background:transparent;color:#646a73;font-size:18px;line-height:1;cursor:pointer;}',
    '.x:hover{background:#f2f3f5;}',
    '.sub{padding:0 18px 10px;font-size:12px;color:#646a73;line-height:1.6;}',
    '.list{flex:1;overflow-y:auto;padding:4px 10px 10px;}',
    '.row{display:flex;align-items:center;justify-content:space-between;padding:8px 10px;border-radius:8px;cursor:pointer;}',
    '.row:hover{background:#f5f6f7;}',
    '.row .name{font-size:14px;}',
    '.row input{width:16px;height:16px;accent-color:#3370ff;cursor:pointer;}',
    '.empty{padding:18px 10px;font-size:13px;color:#8f959e;text-align:center;}',
    '.ft{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:12px 18px 16px;border-top:1px solid #eff0f1;}',
    '.acts{display:flex;align-items:center;gap:6px;flex-shrink:0;}',
    '.reset{border:0;background:transparent;color:#3370ff;font-size:13px;cursor:pointer;padding:4px 8px;border-radius:6px;white-space:nowrap;transition:background-color .15s ease,color .15s ease;}',
    '.reset:hover:not(:disabled){background:#eef4ff;color:#245bdb;}',
    '.reset:active:not(:disabled){background:#dbe7ff;}',
    '.reset:disabled{color:#8f959e;cursor:default;}',
    '.hint{font-size:12px;color:#646a73;text-align:right;flex:1;line-height:1.4;}'
  ].join('');

  function onOverlayKey(e) {
    if (e.key === 'Escape') {
      e.stopPropagation();
      closeSettings();
    }
  }

  function openSettings() {
    var host = overlayHost();
    if (host) {
      host.style.display = 'block';
      refreshSettings();
      return;
    }
    host = document.createElement('div');
    host.id = 'lite-feishu-settings-host';
    host.style.cssText = 'position:fixed;left:0;top:0;width:100vw;height:100vh;z-index:2147483647;';
    var root = host.attachShadow({ mode: 'open' });
    var style = document.createElement('style');
    style.textContent = OVERLAY_CSS;
    root.appendChild(style);

    var wrap = document.createElement('div');
    wrap.className = 'wrap';
    wrap.innerHTML =
      '<div class="card" role="dialog" aria-modal="true">' +
      '  <div class="hd"><div class="title">飞书精简版 · 侧栏设置</div><button class="x" id="close" title="关闭">×</button></div>' +
      '  <div class="sub">勾选要在侧栏显示的入口，未勾选的入口将被隐藏；修改立即生效，无需重启。</div>' +
      '  <div class="list" id="list"></div>' +
      '  <div class="ft"><div class="acts"><button class="reset" id="reset" title="只保留 消息 / 通讯录 / 任务">恢复默认</button><button class="reset" id="clear-cache" title="清理网页缓存（图片、脚本等，不掉登录、不丢设置）">清理缓存</button></div><span class="hint" id="hint"></span></div>' +
      '</div>';
    root.appendChild(wrap);

    host.addEventListener('click', function (e) { e.stopPropagation(); });
    host.addEventListener('mousedown', function (e) { e.stopPropagation(); });
    host.addEventListener('keydown', function (e) { e.stopPropagation(); });
    wrap.addEventListener('click', function (e) {
      if (e.target === wrap) closeSettings();
    });
    root.getElementById('close').addEventListener('click', closeSettings);
    root.getElementById('clear-cache').addEventListener('click', clearCache);
    root.getElementById('reset').addEventListener('click', function () {
      state.visible = DEFAULT_VISIBLE.slice();
      saveVisible();
      apply();
      refreshSettings();
      showHint('已恢复默认');
    });

    document.documentElement.appendChild(host);
    window.addEventListener('keydown', onOverlayKey, true);
    refreshSettings();
  }

  function closeSettings() {
    var host = overlayHost();
    if (!host) return;
    host.style.display = 'none';
    window.removeEventListener('keydown', onOverlayKey, true);
  }

  function showHint(text, ms) {
    var host = overlayHost();
    if (!host || !host.shadowRoot) return;
    var hint = host.shadowRoot.getElementById('hint');
    if (!hint) return;
    hint.textContent = text;
    if (hintTimer) clearTimeout(hintTimer);
    hintTimer = setTimeout(function () {
      if (hint) hint.textContent = '';
    }, ms || 1500);
  }

  function clearCache() {
    var internals = window.__TAURI_INTERNALS__;
    if (!internals || typeof internals.invoke !== 'function') {
      showHint('当前环境不支持清理缓存', 3000);
      return;
    }
    var host = overlayHost();
    var btn = host && host.shadowRoot ? host.shadowRoot.getElementById('clear-cache') : null;
    if (btn) btn.disabled = true;
    showHint('正在清理…', 60000);
    Promise.resolve(internals.invoke('clear_cache'))
      .then(function (res) {
        var mb = ((res && res.freed) || 0) / 1048576;
        var text = '已清理缓存约 ' + mb.toFixed(1) + ' MB';
        if (res && res.pending) text += '，占用中的部分将在下次启动时自动清除';
        showHint(text, 5000);
        if (btn) btn.disabled = false;
      })
      .catch(function () {
        showHint('清理失败，可退出应用后重试', 4000);
        if (btn) btn.disabled = false;
      });
  }

  function refreshSettings() {
    var host = overlayHost();
    if (!host || !host.shadowRoot) return;
    var list = host.shadowRoot.getElementById('list');
    if (!list) return;
    // 列表内容签名不变时跳过重建，避免闪烁/打断点击
    var sig = state.detected.join('|');
    if (list.getAttribute('data-sig') === sig) return;
    list.setAttribute('data-sig', sig);
    list.innerHTML = '';

    if (!state.detected.length) {
      var empty = document.createElement('div');
      empty.className = 'empty';
      empty.textContent = '暂未识别到侧栏入口，请等页面加载完成后再打开本窗口。';
      list.appendChild(empty);
      return;
    }

    state.detected.forEach(function (label) {
      var row = document.createElement('label');
      row.className = 'row';
      var name = document.createElement('span');
      name.className = 'name';
      name.textContent = label;
      var cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = state.visible.indexOf(label) !== -1;
      cb.addEventListener('change', function () {
        if (cb.checked) {
          if (state.visible.indexOf(label) === -1) state.visible.push(label);
        } else {
          state.visible = state.visible.filter(function (x) { return x !== label; });
        }
        saveVisible();
        apply();
        showHint('已保存');
      });
      row.appendChild(name);
      row.appendChild(cb);
      list.appendChild(row);
    });
  }

  window.__liteOpenSettings = openSettings;

  // ---------------- 外链交给系统浏览器 ----------------
  // 页面内指向非飞书域名的链接：阻止在应用内跳转/开新窗，改为 window.open，
  // 由 Rust 侧 on_new_window 判定为外部链接后用系统浏览器打开。
  function isFeishuHost(host) {
    host = (host || '').toLowerCase();
    return (
      host === 'feishu.cn' ||
      host.endsWith('.feishu.cn') ||
      host === 'larksuite.com' ||
      host.endsWith('.larksuite.com')
    );
  }

  function handleExternalAnchor(e) {
    var t = e.target;
    if (!t || !t.closest) return;
    var a = t.closest('a[href]');
    if (!a) return;
    var raw = a.getAttribute('href') || '';
    if (!raw || raw.charAt(0) === '#') return;
    var u;
    try {
      u = new URL(a.href, location.href);
    } catch (err) {
      return;
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return;
    if (isFeishuHost(u.hostname)) return;
    e.preventDefault();
    e.stopPropagation();
    if (nativeOpen) {
      try {
        nativeOpen(u.href, '_blank', 'noopener');
      } catch (err) {}
    }
  }

  document.addEventListener('click', handleExternalAnchor, true);
  document.addEventListener('auxclick', function (e) {
    if (e.button === 1) handleExternalAnchor(e);
  }, true);

  // ---------------- 未读监听（新消息提示音 + 托盘闪烁） ----------------

  var lastUnread = null;
  var bootLogged = false;

  function liteLog(msg) {
    var internals = window.__TAURI_INTERNALS__;
    if (!internals || typeof internals.invoke !== 'function') return;
    try {
      Promise.resolve(internals.invoke('lite_log', { msg: String(msg) })).catch(function () {});
    } catch (err) {}
  }

  function digitsIn(el) {
    if (!el) return { found: false, total: 0 };
    var w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null);
    var n, found = false, total = 0;
    while ((n = w.nextNode())) {
      var t = normalize(n.nodeValue);
      if (/^\d+$/.test(t)) {
        total += parseInt(t, 10);
        found = true;
      } else if (/^(\d+)\+$/.test(t)) {
        total += parseInt(t, 10);
        found = true;
      }
    }
    return { found: found, total: total };
  }

  // 读取侧栏"消息"入口上的未读角标数字；没识别到行时返回 null
  // 角标可能和文字不在同一个子元素里，所以从行元素逐层向外找，
  // 只允许上探到"文本仍然很短"的行级祖先，避免把别的区域的数字算进来
  function readUnreadCount() {
    for (var i = 0; i < state.rowEls.length; i++) {
      if (state.rowLabels[i] !== '消息') continue;
      var base = state.rowEls[i];
      if (!base || !base.isConnected) continue;
      var cur = base;
      var result = { found: false, total: 0 };
      for (var up = 0; up < 4 && cur && cur !== document.body; up++) {
        var r = digitsIn(cur);
        if (r.found) {
          result = r;
          break;
        }
        var parent = cur.parentElement;
        if (!parent) break;
        if (normalize(parent.textContent).length > 20) break;
        cur = parent;
      }
      return result.found ? result.total : 0;
    }
    return null;
  }

  // 一次性把"消息"行往上 4 层祖先的结构写到日志，便于排查角标位置
  var rowDumped = false;
  function dumpMsgRow() {
    for (var i = 0; i < state.rowEls.length; i++) {
      if (state.rowLabels[i] !== '消息') continue;
      var cur = state.rowEls[i];
      var parts = [];
      for (var up = 0; up < 4 && cur && cur !== document.body; up++) {
        parts.push(
          cur.tagName + '.' + String(cur.className || '').slice(0, 40) +
          '[' + normalize(cur.textContent).slice(0, 20) + ']'
        );
        cur = cur.parentElement;
      }
      liteLog('msgRow: ' + parts.join(' < '));
      return;
    }
  }

  function notifyUnread(count) {
    var internals = window.__TAURI_INTERNALS__;
    if (!internals || typeof internals.invoke !== 'function') return;
    try {
      Promise.resolve(internals.invoke('notify_unread', { count: count })).catch(function (e) {
        liteLog('notify_unread failed: ' + e);
      });
    } catch (err) {
      liteLog('notify_unread error: ' + err);
    }
  }

  // 合成提示音已移到 Rust 端用 Windows 系统音频播放（不依赖 WebView2 音频输出）

  function updateUnread() {
    if (!bootLogged && state.detected.length) {
      bootLogged = true;
      liteLog('detected: ' + state.detected.join(','));
    }
    if (!rowDumped && state.detected.length) {
      rowDumped = true;
      dumpMsgRow();
    }
    var cur = readUnreadCount();
    if (cur === null) return;
    if (lastUnread === null) {
      lastUnread = cur;
      liteLog('unread baseline(js): ' + cur);
      return;
    }
    if (cur === lastUnread) return;
    var prev = lastUnread;
    lastUnread = cur;
    liteLog('unread change(js): ' + prev + ' -> ' + cur + ' hidden=' + document.hidden + ' focus=' + document.hasFocus());
  }

  document.addEventListener('visibilitychange', function () {
    liteLog('visibility: hidden=' + document.hidden + ' state=' + document.visibilityState + ' focus=' + document.hasFocus());
  });
  window.addEventListener('focus', function () {
    liteLog('window focus');
  });
  window.addEventListener('blur', function () {
    liteLog('window blur, hidden=' + document.hidden);
  });

  // ---------------- 启动 ----------------

  function boot() {
    if (!document.documentElement) {
      document.addEventListener('readystatechange', function onRc() {
        if (document.documentElement) {
          document.removeEventListener('readystatechange', onRc);
          boot();
        }
      });
      return;
    }
    ensureStyle();
    try {
      var mo = new MutationObserver(function () { scheduleScan(); });
      mo.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    } catch (e) {}
    scan();
    // 页面异步渲染兜底：前 10 秒内持续重扫
    var tries = 0;
    var iv = setInterval(function () {
      tries++;
      scan();
      if (tries >= 20) clearInterval(iv);
    }, 500);
  }

  boot();
})();
