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
 *   data-scramble-duration="400"     ms
 *   data-scramble-replay="always"    replay on every hover (default: once)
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
    var duration = positiveInt(cascadeAttr(el, 'data-scramble-duration') || global.duration, 400);
    return {
      charset: CHARSETS[charsetName] || CHARSETS.mixed,
      colorMode: cascadeAttr(el, 'data-scramble-color') || global.color || 'rotate',
      // Frame budget is tuned for ~400ms; longer durations spread the
      // scramble over proportionally more frames.
      frameScale: duration / 400,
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

  function runScramble(overlay, text, cfg, colors) {
    return new Promise(function (resolve) {
      var queue = [];
      var fs = cfg.frameScale;
      for (var i = 0; i < text.length; i++) {
        var start = Math.floor(Math.random() * 8 * fs);
        queue.push({
          to: text[i],
          start: start,
          end: start + Math.floor(Math.random() * 8 * fs) + Math.round(4 * fs),
          glyph: '',
        });
      }
      var frame = 0;

      function paint() {
        // Text nodes and spans only (never innerHTML), so characters such
        // as < or & in the source copy cannot become markup.
        var fragment = document.createDocumentFragment();
        var done = 0;
        for (var q = 0; q < queue.length; q++) {
          var entry = queue[q];
          if (frame >= entry.end || /\s/.test(entry.to)) {
            done++;
            fragment.appendChild(document.createTextNode(entry.to));
          } else if (frame >= entry.start) {
            if (!entry.glyph || Math.random() < 0.28) {
              entry.glyph = cfg.charset.charAt(Math.floor(Math.random() * cfg.charset.length));
            }
            var span = document.createElement('span');
            span.style.color = colors[Math.floor(Math.random() * colors.length)];
            span.textContent = entry.glyph;
            fragment.appendChild(span);
          } else {
            // Not started yet: show a glyph so the word reads as "encrypted".
            fragment.appendChild(document.createTextNode(cfg.charset.charAt(q % cfg.charset.length)));
          }
        }
        overlay.textContent = '';
        overlay.appendChild(fragment);
        if (done === queue.length) {
          resolve();
        } else {
          frame++;
          requestAnimationFrame(paint);
        }
      }
      paint();
    });
  }

  function bindScramble(el) {
    if (el.hasAttribute('data-scramble-bound')) return;
    el.setAttribute('data-scramble-bound', '');

    var overlay = document.createElement('span');
    overlay.className = 'scramble-overlay';
    overlay.setAttribute('aria-hidden', 'true');
    el.appendChild(overlay);

    var animating = false;
    var played = false;
    var trigger = cascadeAttr(el, 'data-scramble-trigger') || 'hover';
    var replay = el.getAttribute('data-scramble-replay') || (config().decode || {}).replay || 'once';

    function play() {
      if (animating || reducedMotion()) return;
      if (played && replay !== 'always') return;
      played = true;
      animating = true;

      var text = '';
      el.childNodes.forEach(function (node) {
        if (node !== overlay) text += node.textContent || '';
      });
      text = text.replace(/\s+/g, ' ').trim();
      if (!text) {
        animating = false;
        return;
      }

      var cfg = decodeConfig(el);
      var styles = window.getComputedStyle(el);
      // Lay the overlay over the real text: same box, same alignment.
      overlay.style.padding = styles.padding;
      if (styles.display.indexOf('flex') !== -1) {
        overlay.style.display = 'flex';
        overlay.style.alignItems = 'center';
        overlay.style.justifyContent = styles.justifyContent === 'normal' ? 'center' : styles.justifyContent;
      }
      overlay.style.color = styles.color;
      overlay.style.textShadow = styles.textShadow;
      el.classList.add('is-scrambling');

      runScramble(overlay, text, cfg, decodeColors(el, cfg.colorMode)).then(function () {
        el.classList.remove('is-scrambling');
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
      duration: positiveInt(el.getAttribute('data-fx-glitch-duration') || global.duration, 400),
      slices: Math.min(8, positiveInt(el.getAttribute('data-fx-glitch-slices') || global.slices, 3)),
      velocity: positiveInt(el.getAttribute('data-fx-glitch-velocity') || global.velocity, 18),
      steps: 12,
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
    slices.forEach(function (clone) {
      el.appendChild(clone);
    });

    var start = performance.now();
    var stepLength = cfg.duration / cfg.steps;
    var lastStep = -1;
    var glitchEnd = 0.6; // bands slip for the first 60% of the run, then settle

    function tick(now) {
      var elapsed = now - start;
      var progress = elapsed / cfg.duration;
      if (progress >= 1) {
        slices.forEach(function (s) {
          s.remove();
        });
        el.style.position = originalPosition;
        onComplete();
        return;
      }
      var step = Math.floor(elapsed / stepLength);
      if (step !== lastStep) {
        lastStep = step;
        var active = progress < glitchEnd;
        slices.forEach(function (s) {
          if (!active || Math.random() < 0.18) {
            s.style.clipPath = 'inset(100%)';
            s.style.transform = 'translateX(0)';
            return;
          }
          var top = Math.random();
          var height = 0.05 + Math.random() * 0.1;
          var offset = (Math.random() - 0.5) * 2 * cfg.velocity;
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

  function scan() {
    applySelectorOptIns();
    applyScopes();
    // Glitch first: it may wrap an element's children (glitchTarget), which
    // must happen before the decode overlay is appended.
    tagEach(document, '[data-fx-glitch]:not([data-gl-bound])', bindGlitch);
    tagEach(document, '[data-scramble]:not([data-scramble-bound])', bindScramble);
  }

  var scanQueued = false;
  function queueScan() {
    if (scanQueued) return;
    scanQueued = true;
    requestAnimationFrame(function () {
      scanQueued = false;
      scan();
    });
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

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
