/*!
 * 用户行为分析 SDK · 一期
 * 自动采集 + 声明式事件，批量上报，断网缓存重发。
 *
 * window.UB.init({ endpoint, appVersion, channel, apiKey, appId })
 * window.UB.identify('u_1024')
 * window.UB.track('cart.add', { sku: 'A1' })
 * 声明式：<button data-ub-event="cart.add" data-ub-props='{"sku":"A1"}'>
 *
 * 鉴权：平台开了写接口鉴权后，init 里必须给 apiKey（对应请求头 X-API-Key），
 * appId 可选（X-App-Id，缺省用密钥在服务端映射的来源名）。
 * 注意：sendBeacon 不能带自定义请求头，所以配了 apiKey 后改用 fetch(keepalive)。
 */
(function (global) {
  'use strict';

  var cfg = {
    endpoint: 'http://127.0.0.1:8100',
    appVersion: '1.0.0',
    channel: null,
    apiKey: null,
    appId: null,
    replay: false,
    flushInterval: 3000,
    maxBatch: 20,
    debug: false
  };

  function authHeaders() {
    var headers = { 'Content-Type': 'application/json' };
    if (cfg.apiKey) {
      headers['X-API-Key'] = cfg.apiKey;
      if (cfg.appId) headers['X-App-Id'] = cfg.appId;
    }
    return headers;
  }

  var queue = [];
  var timer = null;
  var userId = null;
  var isNewUser = true;
  var started = false;

  function uuid() {
    if (global.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      var r = (Math.random() * 16) | 0;
      var v = c === 'x' ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  function readStore(store, key) {
    try { return store.getItem(key); } catch (e) { return null; }
  }

  function writeStore(store, key, value) {
    try { store.setItem(key, value); } catch (e) { /* 隐私模式下忽略 */ }
  }

  var anonId = readStore(localStorage, '_ub_anon');
  if (!anonId) {
    anonId = 'a_' + uuid().slice(0, 12);
    writeStore(localStorage, '_ub_anon', anonId);
  } else {
    isNewUser = false;
  }

  // 会话：30 分钟无事件即新会话
  var SESSION_GAP = 30 * 60 * 1000;
  var sessionId = readStore(sessionStorage, '_ub_session');
  var lastActive = Number(readStore(sessionStorage, '_ub_last') || 0);

  function touchSession() {
    var now = Date.now();
    if (!sessionId || now - lastActive > SESSION_GAP) {
      sessionId = 's_' + uuid().slice(0, 12);
      writeStore(sessionStorage, '_ub_session', sessionId);
    }
    lastActive = now;
    writeStore(sessionStorage, '_ub_last', String(now));
  }

  function currentChannel() {
    if (cfg.channel) return cfg.channel;
    var ref = document.referrer || '';
    if (/weixin|wechat/.test(ref)) return '微信';
    if (/baidu|google|bing/.test(ref)) return '自然搜索';
    if (!ref) return '直接访问';
    return '外部链接';
  }

  function pageId() {
    var path = location.pathname.replace(/\/+$/, '');
    var last = path.split('/').pop() || 'index';
    return last.replace(/\.[a-z]+$/, '') || 'index';
  }

  function enqueue(name, props) {
    touchSession();
    queue.push({
      event_id: 'e_' + uuid().slice(0, 16),
      event_name: name,
      event_time: new Date().toISOString(),
      session_id: sessionId,
      user_id: userId,
      anon_id: anonId,
      platform: 'web',
      channel: currentChannel(),
      app_version: cfg.appVersion,
      page_id: pageId(),
      page_url: location.href,
      element_id: (props && props.element_id) || null,
      is_new_user: isNewUser,
      props: props || null
    });
    if (cfg.debug) console.log('[ub] queue', name, queue.length);
    if (queue.length >= cfg.maxBatch) flush();
    else schedule();
  }

  function schedule() {
    if (timer) return;
    timer = setTimeout(function () { timer = null; flush(); }, cfg.flushInterval);
  }

  function flush() {
    if (!queue.length) return;
    var batch = queue.slice(0, cfg.maxBatch * 2);
    var body = JSON.stringify({ events: batch });
    var url = cfg.endpoint.replace(/\/$/, '') + '/v1/collect';

    var ok = false;
    try {
      // sendBeacon 无法设置自定义请求头，配了 apiKey 就只能走 fetch(keepalive)
      if (!cfg.apiKey && navigator.sendBeacon && document.visibilityState === 'hidden') {
        ok = navigator.sendBeacon(url, new Blob([body], { type: 'application/json' }));
      }
    } catch (e) { ok = false; }
    if (ok) {
      queue = queue.slice(batch.length);
      return;
    }

    fetch(url, {
      method: 'POST',
      headers: authHeaders(),
      body: body,
      keepalive: true
    })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        queue = queue.slice(batch.length);
        if (cfg.debug) console.log('[ub] sent', batch.length);
      })
      .catch(function (err) {
        // 失败留在队列里，下次 flush 重试；页面关闭前写入本地兜底
        if (cfg.debug) console.warn('[ub] 上报失败', err);
        writeStore(localStorage, '_ub_backlog', JSON.stringify(queue.slice(0, 200)));
      })
      .then(schedule);
  }

  // ---------- 性能采集 ----------
  function collectPerf() {
    try {
      var nav = performance.getEntriesByType('navigation')[0];
      if (nav) {
        enqueue('perf.page.load', { value: Math.round(nav.loadEventEnd - nav.startTime), metric: 'load' });
        enqueue('perf.page.ttfb', { value: Math.round(nav.responseStart - nav.startTime), metric: 'ttfb' });
        enqueue('perf.page.dom', { value: Math.round(nav.domContentLoadedEventEnd - nav.startTime), metric: 'dom' });
      }
    } catch (e) {}

    // 长任务：单次超过 50ms 的阻塞，直接影响"卡顿感"，与卡点指标配合看
    try {
      if (global.PerformanceObserver) {
        var po = new PerformanceObserver(function (list) {
          list.getEntries().forEach(function (e) {
            enqueue('perf.long_task', { value: Math.round(e.duration), metric: 'long_task' });
          });
        });
        po.observe({ entryTypes: ['longtask'] });
      }
    } catch (e) {}

    // 报错：脚本异常与未处理的 Promise 拒绝，进卡点/报错看板
    global.addEventListener('error', function (ev) {
      enqueue('error.js', { value: 0, message: (ev.message || '').slice(0, 200), src: (ev.filename || '').slice(0, 200) });
    }, true);
    global.addEventListener('unhandledrejection', function (ev) {
      var r = ev.reason;
      enqueue('error.promise', { value: 0, message: String((r && r.message) || r || '').slice(0, 200) });
    });
  }

  // ---------- 会话回放（rrweb 可用则录，否则静默跳过） ----------
  var replay = { on: false, buf: [], chunk: 0, t0: 0, timer: null };

  function replayFlush(beacon) {
    if (!replay.on || !replay.buf.length) return;
    var events = replay.buf;
    replay.buf = [];
    var url = cfg.endpoint.replace(/\/$/, '') + '/v1/replay/' + sessionId + '/chunk';
    var body = JSON.stringify({
      chunk_no: replay.chunk++,
      events: events,
      started_at: new Date(replay.t0).toISOString(),
      ended_at: new Date().toISOString()
    });
    if (beacon && !cfg.apiKey && navigator.sendBeacon) {
      try { navigator.sendBeacon(url, new Blob([body], { type: 'application/json' })); return; } catch (e) {}
    }
    fetch(url, {
      method: 'POST',
      headers: authHeaders(),
      body: body,
      keepalive: true
    }).catch(function (err) { if (cfg.debug) console.warn('[ub] 回放分片失败', err); });
  }

  function startReplay() {
    if (replay.on) return true;
    if (!global.rrweb || !global.rrweb.record) {
      if (cfg.debug) console.warn('[ub] rrweb 未加载，跳过回放录制');
      return false;
    }
    replay.on = true;
    replay.buf = [];
    replay.chunk = 0;
    replay.t0 = Date.now();
    // maskAllInputs 默认开，输入框内容不进回放，避免采集到手机号、地址这类个人信息
    replay.stopFn = global.rrweb.record({
      emit: function (ev) { replay.buf.push(ev); },
      maskAllInputs: true,
      blockClass: 'ub-norecord',
      sampling: { mousemove: 50, scroll: 100 }
    });
    replay.timer = setInterval(function () { replayFlush(false); }, 10000);
    global.addEventListener('pagehide', function () { replayFlush(true); });
    return true;
  }

  function autoCapture() {
    // 页面浏览
    enqueue('page.view', { element_id: null });

    // 点击：优先取声明式事件名，否则记录 element.click
    document.addEventListener('click', function (ev) {
      var el = ev.target.closest('[data-ub-event]');
      var props = { element_id: el ? (el.id || el.getAttribute('data-ub-event')) : null };
      var name = 'element.click';
      if (el) {
        name = el.getAttribute('data-ub-event');
        var raw = el.getAttribute('data-ub-props');
        if (raw) {
          try { props = Object.assign(props, JSON.parse(raw)); } catch (e) {}
        }
      }
      enqueue(name, props);
    }, true);

    // 页面隐藏时立刻冲队列
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') flush();
    });
    global.addEventListener('pagehide', flush);

    // 性能：等 load 之后再测，避免把资源加载中的中间态写进去
    if (document.readyState === 'complete') setTimeout(collectPerf, 0);
    else global.addEventListener('load', function () { setTimeout(collectPerf, 0); });

    // 兜底：把上次没发出去的补上
    var backlog = readStore(localStorage, '_ub_backlog');
    if (backlog) {
      try {
        var old = JSON.parse(backlog);
        if (Array.isArray(old) && old.length) queue = old.concat(queue);
        localStorage.removeItem('_ub_backlog');
      } catch (e) {}
    }
  }

  global.UB = {
    init: function (options) {
      Object.assign(cfg, options || {});
      if (!started) {
        started = true;
        autoCapture();
        if (cfg.replay) startReplay();
      }
      return this;
    },
    identify: function (id) {
      userId = id;
      isNewUser = false;
      return this;
    },
    track: function (name, props) {
      enqueue(name, props || {});
      return this;
    },
    flush: flush,
    startReplay: startReplay,
    stopReplay: function () {
      if (!replay.on) return;
      replayFlush(true);
      if (replay.stopFn) try { replay.stopFn(); } catch (e) {}
      if (replay.timer) clearInterval(replay.timer);
      replay.on = false;
    },
    sessionId: function () { return sessionId; },
    userId: function () { return userId; },
    anonId: function () { return anonId; },
    pending: function () { return queue.length; },
    _debug: function (on) { cfg.debug = !!on; return this; }
  };
})(window);
