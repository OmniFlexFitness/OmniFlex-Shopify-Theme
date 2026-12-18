/**
 * OmniFlex glitch + decode effects (runtime)
 * ------------------------------------------------------------------
 * Rebuilt from the OmniTask port in PR #21 (issue #39). Loaded only by
 * sections that turn an effect on, through snippets/ofx-glitch-assets.liquid,
 * never globally by default.
 *
 * Markup API (all opt-in):
 *   data-fx-glitch                   element glitches
 *   data-fx-glitch-type="..."        slice | chromatic-text | chromatic-box |
 *                                    rgb-split | shake | flicker
 *   data-fx-glitch-trigger="..."     hover (default) | click | both
 *   data-scramble                    element plays the decode (text scramble)
 *   data-scramble-trigger="..."      hover (default) | view (first time it scrolls into view)
 *   data-scramble-charset="..."      mixed | blocks | symbols | binary | hex | katakana
 *   data-scramble-duration="1000"    ms
 *   data-scramble-replay="always"    replay on every hover (default: once)
 *
 * Site-wide link decode (Theme settings > Glitch & decode effects >
 * "Decode text links on hover", on by default): every text link and
 * link-styled control decodes on hover, except titles (anything inside
 * h1-h6 or a card heading), buttons (they have their own settings),
 * icon-only links, the logo and links that wrap onto several lines.
 * data-ofx-no-decode on an element or ancestor opts it out.
 *
 * Section scopes: a wrapper with data-ofx-fx tags its own descendants:
 *   data-ofx-glitch-buttons="slice"       every .button inside glitches with that type
 *   data-ofx-glitch-headings="rgb-split"  every h1-h3 inside glitches with that type
 *   data-ofx-decode-headings="view"       every h1-h3 inside decodes (hover | view)
 *   data-ofx-decode-buttons="hover"       every .button inside decodes
 *
 * Safety rules:
 *   - Nothing runs under prefers-reduced-motion: reduce (checked on every
 *     trigger, so changing the OS setting mid-visit takes effect).
 *   - shake and flicker are never applied to buttons or links: moving or
 *     flashing a call to action hurts conversion and accessibility, so they
 *     fall back to slice (buttons) or chromatic-box (other controls).
 *   - The decode draws in an aria-hidden overlay; the real text node is
 *     never rewritten, so screen readers and SEO see the original copy.
 */
(function () {
  'use strict';

  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  // Several sections may each include the script tag: initialise once.
  if (window.OmniFlexGlitch) return;

  // Glyphs are written as \u escapes so the file decodes identically
  // whatever charset the CDN sends.
  var CHARSETS = {
    mixed: '\u2593\u2592\u2591\u2588\u2584\u2580\u25a0\u25a1\u25c6\u25c7\u25b2\u25bc\u25ba\u25c4!@#$%^&*()_+={}[]|\\:;"<>?,./`~',
    blocks: '\u2593\u2592\u2591\u2588\u2584\u2580\u25a0\u25a1\u25c6\u25c7\u25b2\u25bc\u25ba\u25c4',
    symbols: '!@#$%^&*()_+={}[]|\\:;"<>?,./`~',
    binary: '01',
    hex: '0123456789ABCDEF',
    katakana:
      '\u30a2\u30a1\u30ab\u30b5\u30bf\u30ca\u30cf\u30de\u30e4\u30e9\u30ef\u30ac\u30b6\u30c0\u30d0\u30d1\u30a4\u30a3\u30ad\u30b7\u30c1\u30cb\u30d2\u30df\u30ea\u30ae\u30b8\u30c2\u30d3\u30d4\u30a6\u30a5\u30af\u30b9\u30c4\u30cc\u30d5\u30e0\u30e6\u30eb\u30b0\u30ba\u30d6\u30c5\u30d7\u30a8\u30a7\u30b1\u30bb\u30c6\u30cd\u30d8\u30e1\u30ec\u30b2\u30bc\u30c7\u30d9\u30da\u30aa\u30a9\u30b3\u30bd\u30c8\u30ce\u30db\u30e2\u30e8\u30ed\u30f2\u30b4\u30be\u30c9\u30dc\u30dd\u30f3',
  };
  var GLITCH_TYPES = ['slice', 'chromatic-text', 'chromatic-box', 'rgb-split', 'shake', 'flicker'];
  var MOTION_TYPES = ['shake', 'flicker'];
  var BUTTON_SELECTOR = '.button, .shopify-payment-button__button--unbranded';
  var HEADING_SELECTOR = 'h1, h2, h3';
  var INTERACTIVE_SELECTOR = 'a, button, [role="button"], input, select, textarea, summary';
  var LINK_SELECTOR = 'a[href], summary.header__menu-item, summary.menu-drawer__menu-item, .link';
  var LINK_EXCLUDE =
    '.button, h1, h2, h3, h4, h5, h6, .card__heading, .header__heading, .header__heading-link, ' +
    '.skip-to-content-link, .shopify-payment-button, [data-pg-slice], .scramble-overlay, [data-ofx-no-decode]';
  // Text inside these never counts as a link's visible label.
  var HIDDEN_TEXT = '.visually-hidden, svg, script, style, template, [hidden], .scramble-overlay, .loading__spinner';

  var reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');

  function reducedMotion() {
    return reducedMotionQuery.matches;
  }

  function config() {
    return window.OmniFlexNeonConfig || {};
  }

  /** Nearest value of a data attribute on the element or an ancestor. */
  function cascadeAttr(el, attr) {
    var holder = el.closest('[' + attr + ']');
    return holder ? holder.getAttribute(attr) : null;
  }

  function positiveInt(raw, fallback) {
    var n = parseInt(raw, 10);
    return isNaN(n) || n <= 0 ? fallback : n;
  }

  function isButtonLike(el) {
    return el.matches(BUTTON_SELECTOR) || el.tagName === 'BUTTON';
  }

  /* ================================================================
     Decode / text scramble
     ================================================================ */

  function decodeConfig(el) {
    var global = config().decode || {};
    var charsetName = cascadeAttr(el, 'data-scramble-charset') || global.charset || 'mixed';
    return {
      charset: CHARSETS[charsetName] || CHARSETS.mixed,
      colorMode: cascadeAttr(el, 'data-scramble-color') || global.color || 'rotate',
      duration: positiveInt(cascadeAttr(el, 'data-scramble-duration') || global.duration, 1000),
    };
  }

  /** Glyph colors: the scheme-derived --ofx-decode-color-1..4, else brand neon. */
  function decodeColors(el, mode) {
    var styles = window.getComputedStyle(el);
    if (mode === 'match') return [styles.color];
    if (mode && mode !== 'rotate') return [mode];
    var colors = [];
    for (var i = 1; i <= 4; i++) {
      var value = styles.getPropertyValue('--ofx-decode-color-' + i).trim();
      if (value) colors.push(value);
    }
    return colors.length ? colors : ['#0aeaed', '#fa0dfd', '#b9b0ff', '#ff2d55'];
  }

  /**
   * Text of an element as a visitor sees it: skips screen-reader-only text,
   * icons and our own overlay, and collapses whitespace.
   */
  function visibleText(el) {
    var text = '';
    var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    var node;
    while ((node = walker.nextNode())) {
      var parent = node.parentElement;
      if (parent && parent !== el && parent.closest(HIDDEN_TEXT) && el.contains(parent.closest(HIDDEN_TEXT))) continue;
      text += node.nodeValue;
    }
    return text.replace(/\s+/g, ' ').trim();
  }

  /**
   * Time-based decode, so it runs at the same speed on 60 Hz and 120 Hz
   * screens. Each character starts scrambling within the first ~45% of the
   * run and locks in by the end; a scrambling character swaps glyph (and
   * color) every 40-90 ms, slow enough to read as a cipher, not as noise.
   */
  function runScramble(overlay, text, cfg, colors) {
    return new Promise(function (resolve) {
      var D = cfg.duration;
      var queue = [];
      for (var i = 0; i < text.length; i++) {
        var start = Math.random() * 0.45 * D;
        queue.push({
          to: text[i],
          start: start,
          end: Math.min(D, start + 0.25 * D + Math.random() * 0.3 * D),
          glyph: '',
          color: '',
          swapAt: 0,
        });
      }
      // Stretch the timeline so the last character locks in exactly at the
      // configured duration (random ends alone finish early on short words).
      var lastEnd = 0;
      queue.forEach(function (entry) {
        if (!/\s/.test(entry.to)) lastEnd = Math.max(lastEnd, entry.end);
      });
      if (lastEnd > 0) {
        queue.forEach(function (entry) {
          entry.start *= D / lastEnd;
          entry.end *= D / lastEnd;
        });
      }
      var t0 = performance.now();

      function pick(entry, now) {
        entry.glyph = cfg.charset.charAt(Math.floor(Math.random() * cfg.charset.length));
        entry.color = colors[Math.floor(Math.random() * colors.length)];
        entry.swapAt = now + 40 + Math.random() * 50;
      }

      function paint(now) {
        var t = now - t0;
        // Text nodes and spans only (never innerHTML), so characters such
        // as < or & in the source copy cannot become markup.
        var fragment = document.createDocumentFragment();
        var done = 0;
        for (var q = 0; q < queue.length; q++) {
          var entry = queue[q];
          if (t >= entry.end || /\s/.test(entry.to)) {
            done++;
            fragment.appendChild(document.createTextNode(entry.to));
            continue;
          }
          if (!entry.glyph || now >= entry.swapAt) pick(entry, now);
          var span = document.createElement('span');
          // Not started yet: a dim glyph, so the word reads as "encrypted".
          span.style.color = t >= entry.start ? entry.color : 'currentColor';
          if (t < entry.start) span.style.opacity = '0.45';
          span.textContent = entry.glyph;
          fragment.appendChild(span);
        }
        overlay.textContent = '';
        overlay.appendChild(fragment);
        if (done === queue.length) {
          resolve();
        } else {
          requestAnimationFrame(paint);
        }
      }
      paint(t0);
    });
  }

  function bindScramble(el) {
    if (el.hasAttribute('data-scramble-bound')) return;
    el.setAttribute('data-scramble-bound', '');

    // The overlay is created on first play, so tagging every link on a page
    // adds no DOM until a visitor actually hovers one.
    var overlay = null;
    var animating = false;
    var played = false;
    var trigger = cascadeAttr(el, 'data-scramble-trigger') || 'hover';
    var replay = el.getAttribute('data-scramble-replay') || (config().decode || {}).replay || 'once';

    function play() {
      if (animating || reducedMotion()) return;
      if (played && replay !== 'always') return;
      played = true;
      animating = true;

      var text = visibleText(el);
      // An inline link that wraps onto several lines has no single box to
      // draw over; leave it alone rather than misplace the overlay.
      if (!text || el.getClientRects().length > 1) {
        played = false;
        animating = false;
        return;
      }
      if (!overlay) {
        overlay = document.createElement('span');
        overlay.className = 'scramble-overlay';
        overlay.setAttribute('aria-hidden', 'true');
        el.appendChild(overlay);
      }

      var cfg = decodeConfig(el);
      var styles = window.getComputedStyle(el);
      // Lay the overlay over the real text: same box, same alignment.
      overlay.style.padding = styles.padding;
      if (styles.display.indexOf('flex') !== -1) {
        overlay.style.display = 'flex';
        overlay.style.alignItems = 'center';
        overlay.style.justifyContent =
          styles.justifyContent !== 'normal' ? styles.justifyContent : isButtonLike(el) ? 'center' : 'flex-start';
      }
      overlay.style.color = styles.color;
      overlay.style.textShadow = styles.textShadow;
      // Keep the underline visible while the real text is transparent.
      var underline = el.style.textDecorationColor;
      el.style.textDecorationColor = styles.textDecorationColor;
      el.classList.add('is-scrambling');

      runScramble(overlay, text, cfg, decodeColors(el, cfg.colorMode)).then(function () {
        el.classList.remove('is-scrambling');
        el.style.textDecorationColor = underline;
        overlay.textContent = '';
        overlay.removeAttribute('style');
        animating = false;
      });
    }

    if (trigger === 'view' && 'IntersectionObserver' in window) {
      var io = new IntersectionObserver(
        function (entries) {
          if (entries[0].isIntersecting) {
            io.disconnect();
            play();
          }
        },
        { threshold: 0.6 }
      );
      io.observe(el);
    } else {
      el.addEventListener('mouseenter', play);
      el.addEventListener('focusin', play);
    }
  }

  /* ================================================================
     Glitch
     ================================================================ */

  function glitchConfig(el) {
    var global = config().glitch || {};
    var type = el.getAttribute('data-fx-glitch-type');
    if (GLITCH_TYPES.indexOf(type) === -1) {
      if (isButtonLike(el)) type = global.typeButton || 'slice';
      else if (/^H[1-6]$/.test(el.tagName)) type = global.typeHeading || 'chromatic-text';
      else type = global.typeBox || 'chromatic-box';
    }
    // No shake or flicker on calls to action (see header comment).
    if (MOTION_TYPES.indexOf(type) !== -1 && el.matches(INTERACTIVE_SELECTOR)) {
      type = isButtonLike(el) ? 'slice' : 'chromatic-box';
    }
    var trigger = el.getAttribute('data-fx-glitch-trigger') || global.trigger || 'hover';
    if (['hover', 'click', 'both'].indexOf(trigger) === -1) trigger = 'hover';
    return {
      type: type,
      trigger: trigger,
      duration: positiveInt(el.getAttribute('data-fx-glitch-duration') || global.duration, 800),
      slices: Math.min(8, positiveInt(el.getAttribute('data-fx-glitch-slices') || global.slices, 5)),
      velocity: positiveInt(el.getAttribute('data-fx-glitch-velocity') || global.velocity, 28),
    };
  }

  function bindGlitch(el) {
    if (el.hasAttribute('data-gl-bound')) return;
    el.setAttribute('data-gl-bound', '');
    var cfg = glitchConfig(el);
    if (cfg.type !== 'slice') {
      // CSS-keyframe types must not fight Dawn's scroll reveal (see glitchTarget).
      var target = glitchTarget(el);
      if (target !== el) {
        el.removeAttribute('data-fx-glitch-type');
        target.setAttribute('data-gl-bound', '');
      }
      el = target;
    }
    // Reflect the resolved type so the CSS [data-fx-glitch-type] rules fire.
    el.setAttribute('data-fx-glitch-type', cfg.type);
    el.style.setProperty('--ofx-glitch-duration', cfg.duration + 'ms');
    if (cfg.type === 'slice') bindSlice(el, cfg);
  }

  /**
   * Slice glitch (vanilla port of OmniTask's PowerGlitch look): stack N
   * clones of the element on top of it, clip each to a thin band and
   * shift it sideways, re-randomised in steps for the run's duration.
   */
  function bindSlice(el, cfg) {
    var animating = false;

    function trigger() {
      if (animating || reducedMotion()) return;
      animating = true;
      runSlice(el, cfg, function () {
        animating = false;
      });
    }

    if (cfg.trigger === 'hover' || cfg.trigger === 'both') {
      el.addEventListener('mouseenter', trigger);
      el.addEventListener('focus', trigger);
    }
    if (cfg.trigger === 'click' || cfg.trigger === 'both') {
      el.addEventListener('pointerdown', trigger);
      el.addEventListener('keydown', function (event) {
        if (event.key === 'Enter' || event.key === ' ') trigger();
      });
    }
  }

  function makeSliceClone(el) {
    var clone = el.cloneNode(true);
    // Strip ids (the element's and its descendants') and effect markers so
    // clones never duplicate ids, re-bind, or reach assistive tech.
    [clone].concat(Array.prototype.slice.call(clone.querySelectorAll('[id]'))).forEach(function (node) {
      node.removeAttribute('id');
    });
    [
      'data-fx-glitch',
      'data-gl-bound',
      'data-scramble',
      'data-scramble-bound',
      'name',
      'form',
    ].forEach(function (attr) {
      clone.removeAttribute(attr);
    });
    var overlay = clone.querySelector('.scramble-overlay');
    if (overlay) overlay.remove();
    clone.setAttribute('aria-hidden', 'true');
    clone.setAttribute('tabindex', '-1');
    clone.setAttribute('data-pg-slice', 'true');
    // A cloned submit button must never become a form's default button.
    if (clone.tagName === 'BUTTON') clone.setAttribute('type', 'button');
    clone.style.cssText =
      'position:absolute;inset:0;width:100%;height:100%;margin:0;pointer-events:none;' +
      'user-select:none;z-index:1;clip-path:inset(100%);transform:translateX(0);';
    return clone;
  }

  function runSlice(el, cfg, onComplete) {
    var originalPosition = el.style.position;
    if (window.getComputedStyle(el).position === 'static') el.style.position = 'relative';

    // Clone once, before any slice is appended, so slices never contain
    // earlier slices (that nesting doubles the DOM on every band).
    var template = makeSliceClone(el);
    var slices = [];
    for (var i = 0; i < cfg.slices; i++) {
      var clone = i === 0 ? template : template.cloneNode(true);
      slices.push(clone);
    }
    slices.forEach(function (clone, n) {
      // Alternate the two scheme neon colors so bands show even on outline
      // (transparent) buttons; see [data-pg-slice-tone] in ofx-glitch.css.
      clone.setAttribute('data-pg-slice-tone', n % 2 === 0 ? '1' : '2');
      el.appendChild(clone);
    });
    // The real label gets an RGB split for the run (CSS .is-glitching).
    el.classList.add('is-glitching');

    var start = performance.now();
    var stepLength = 55; // re-randomise the bands about 18 times a second
    var lastStep = -1;
    var glitchEnd = 0.85; // bands slip for 85% of the run, then settle

    function tick(now) {
      var elapsed = now - start;
      var progress = elapsed / cfg.duration;
      if (progress >= 1) {
        slices.forEach(function (s) {
          s.remove();
        });
        el.classList.remove('is-glitching');
        el.style.position = originalPosition;
        onComplete();
        return;
      }
      var step = Math.floor(elapsed / stepLength);
      if (step !== lastStep) {
        lastStep = step;
        var active = progress < glitchEnd;
        slices.forEach(function (s) {
          if (!active || Math.random() < 0.15) {
            s.style.clipPath = 'inset(100%)';
            s.style.transform = 'translateX(0)';
            return;
          }
          // Mostly thin bands, with an occasional thick, far-shifted one.
          var big = Math.random() < 0.2;
          var top = Math.random();
          var height = big ? 0.2 + Math.random() * 0.18 : 0.06 + Math.random() * 0.14;
          var offset = (Math.random() - 0.5) * 2 * cfg.velocity * (big ? 1.4 : 1);
          s.style.clipPath =
            'inset(' + (top * 100).toFixed(2) + '% 0 ' + Math.max(0, (1 - top - height) * 100).toFixed(2) + '% 0)';
          s.style.transform = 'translateX(' + offset.toFixed(2) + 'px)';
        });
      }
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }

  /* ================================================================
     Opt-in scanning
     ================================================================ */

  function tag(el, attr, value) {
    if (!el.hasAttribute(attr)) el.setAttribute(attr, value || '');
  }

  function tagEach(root, selector, fn) {
    var nodes = root.querySelectorAll(selector);
    for (var i = 0; i < nodes.length; i++) {
      if (!nodes[i].closest('[data-pg-slice]')) fn(nodes[i]);
    }
  }

  /**
   * Dawn's scroll reveal (.scroll-trigger) drives the element's own
   * `animation`, and its resting state is opacity 0.01. A hover keyframe on
   * the same element would replace the reveal (blanking it) and replay it
   * on mouse-out, so glitch an inner wrapper instead.
   */
  function glitchTarget(el) {
    if (!el.classList.contains('scroll-trigger')) return el;
    var inner = el.querySelector(':scope > .ofx-fx-inner');
    if (!inner) {
      inner = document.createElement('span');
      inner.className = 'ofx-fx-inner';
      while (el.firstChild) inner.appendChild(el.firstChild);
      el.appendChild(inner);
    }
    return inner;
  }

  /** Turn section-level data-ofx-* settings into per-element attributes. */
  function applyScopes() {
    tagEach(document, '[data-ofx-fx]', function (scope) {
      var glitchButtons = scope.getAttribute('data-ofx-glitch-buttons');
      var glitchHeadings = scope.getAttribute('data-ofx-glitch-headings');
      var decodeHeadings = scope.getAttribute('data-ofx-decode-headings');
      var decodeButtons = scope.getAttribute('data-ofx-decode-buttons');

      if (glitchButtons && glitchButtons !== 'none') {
        tagEach(scope, BUTTON_SELECTOR, function (b) {
          tag(b, 'data-fx-glitch');
          tag(b, 'data-fx-glitch-type', glitchButtons);
        });
      }
      if (glitchHeadings && glitchHeadings !== 'none') {
        tagEach(scope, HEADING_SELECTOR, function (h) {
          var target = glitchTarget(h);
          tag(target, 'data-fx-glitch');
          tag(target, 'data-fx-glitch-type', glitchHeadings);
        });
      }
      if (decodeHeadings && decodeHeadings !== 'none') {
        tagEach(scope, HEADING_SELECTOR, function (h) {
          tag(h, 'data-scramble');
          tag(h, 'data-scramble-trigger', decodeHeadings);
        });
      }
      if (decodeButtons && decodeButtons !== 'none') {
        tagEach(scope, BUTTON_SELECTOR, function (b) {
          tag(b, 'data-scramble');
          tag(b, 'data-scramble-trigger', 'hover');
        });
      }
    });
  }

  /** Theme settings: CSS selectors the merchant opted in. */
  function applySelectorOptIns() {
    var cfg = config();
    function each(list, fn) {
      (list || '').split(',').forEach(function (selector) {
        selector = selector.trim();
        if (!selector) return;
        try {
          tagEach(document, selector, fn);
        } catch (err) {
          // A typo in the theme settings must not break the other selectors.
          if (window.console) console.warn('[OmniFlexGlitch] Invalid selector "' + selector + '"', err);
        }
      });
    }
    each(cfg.glitchSelector, function (el) {
      tag(el, 'data-fx-glitch');
    });
    each(cfg.decodeSelector, function (el) {
      tag(el, 'data-scramble');
    });
  }

  /** Theme setting: decode every text link on hover (see header comment). */
  function applyLinkDecode() {
    if (!config().decodeLinks) return;
    tagEach(document, LINK_SELECTOR, function (el) {
      if (el.hasAttribute('data-scramble') || el.closest(LINK_EXCLUDE)) return;
      if (el.querySelector('img, picture, video, h1, h2, h3, h4, h5, h6, .card__heading')) return;
      if (!visibleText(el)) return;
      tag(el, 'data-scramble');
      tag(el, 'data-scramble-trigger', 'hover');
    });
  }

  function scan() {
    applySelectorOptIns();
    applyLinkDecode();
    applyScopes();
    // Glitch first: it may wrap an element's children (glitchTarget), which
    // must happen before the decode overlay is appended.
    tagEach(document, '[data-fx-glitch]:not([data-gl-bound])', bindGlitch);
    tagEach(document, '[data-scramble]:not([data-scramble-bound])', bindScramble);
  }

  var scanQueued = false;
  /**
   * Run work when the main thread is idle, so tagging never competes with
   * page load (Lighthouse showed the scan running during load). Falls back
   * to a short timeout where requestIdleCallback is missing (Safari).
   */
  function whenIdle(fn, timeout) {
    if ('requestIdleCallback' in window) {
      window.requestIdleCallback(fn, { timeout: timeout });
    } else {
      setTimeout(fn, 200);
    }
  }

  // Page changes (theme editor, cart drawer, quick views, apps) can arrive
  // in bursts: batch them into one rescan 150 ms after the last change.
  var scanTimer = null;
  function queueScan() {
    clearTimeout(scanTimer);
    scanTimer = setTimeout(function () {
      scanTimer = null;
      if (!scanQueued) {
        scanQueued = true;
        whenIdle(function () {
          scanQueued = false;
          scan();
        }, 1000);
      }
    }, 150);
  }

  function init() {
    scan();
    // Sections re-rendered by the theme editor, cart drawers, quick views...
    new MutationObserver(function (mutations) {
      for (var i = 0; i < mutations.length; i++) {
        var added = mutations[i].addedNodes;
        for (var j = 0; j < added.length; j++) {
          // Ignore our own slice clones and overlay content.
          var node = added[j];
          if (
            node.nodeType === 1 &&
            !node.hasAttribute('data-pg-slice') &&
            !node.classList.contains('scramble-overlay') &&
            !mutations[i].target.closest('.scramble-overlay')
          ) {
            queueScan();
            return;
          }
        }
      }
    }).observe(document.body, { childList: true, subtree: true });
  }

  window.OmniFlexGlitch = { scan: scan, bindGlitch: bindGlitch, bindScramble: bindScramble };

  function start() {
    whenIdle(init, 2000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})();
