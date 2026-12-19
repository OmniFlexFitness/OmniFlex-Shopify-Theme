/**
 * OmniFlex glitch + decode effects (runtime)
 * ------------------------------------------------------------------
 * Rebuilt from the OmniTask port in PR #21 (issue #39). Loaded only by
 * sections that turn an effect on, through snippets/ofx-glitch-assets.liquid,
 * never globally by default.
 *
 * Markup API (all opt-in):
 *   data-fx-glitch                   element glitches
 *   data-fx-glitch-type="..."        grid (buttons) | chromatic-text | chromatic-box |
 *                                    rgb-split | shake | flicker
 *   data-fx-glitch-trigger="..."     hover (default) | click | both
 *   data-scramble                    element plays the decode (text scramble)
 *   data-scramble-trigger="..."      hover (default) | view (first time it scrolls into view)
 *   data-scramble-charset="..."      mixed | blocks | symbols | binary | hex | katakana
 *   data-scramble-duration="325"     ms
 *   data-scramble-replay="always"    replay on every hover (default: once)
 *
 * Site-wide link decode (Theme settings > Glitch & decode effects >
 * "Decode text links on hover", on by default): every text link and
 * link-styled control decodes on hover, except titles (anything inside
 * h1-h6 or a card heading), buttons (they have their own settings),
 * icon-only links, the logo and links that wrap onto several lines.
 * data-ofx-no-decode on an element or ancestor opts it out.
 *
 * Image lock-on (Theme settings > "HUD lock-on on product and
 * collection images", on by default): HUD corner brackets snap onto product
 * media and product / collection card images on hover, in the color
 * scheme's button color or a custom color.
 *
 * Section scopes: a wrapper with data-ofx-fx tags its own descendants:
 *   data-ofx-glitch-buttons="grid"        every .button inside glitches with that type
 *                                         ("slice", the earlier name, means grid)
 *   data-ofx-glitch-headings="rgb-split"  every h1-h3 inside glitches with that type
 *   data-ofx-decode-buttons="hover"       every .button inside decodes
 *
 * Safety rules:
 *   - Nothing runs under prefers-reduced-motion: reduce (checked on every
 *     trigger, so changing the OS setting mid-visit takes effect).
 *   - The grid boot runs only on buttons; anything else asking for it
 *     gets the CSS chromatic-box glitch. It draws in an aria-hidden overlay
 *     and never changes the button's size, shape or click target.
 *   - The decode runs only on interactive text (links, buttons, menu
 *     items), never on headings, titles or plain text, however tagged.
 *   - The CSS shake and flicker types are never applied to buttons or
 *     links: they fall back to grid (buttons) or chromatic-box (other
 *     controls).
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
  var GLITCH_TYPES = ['grid', 'chromatic-text', 'chromatic-box', 'rgb-split', 'shake', 'flicker'];
  var MOTION_TYPES = ['shake', 'flicker'];
  var BUTTON_SELECTOR = '.button, .shopify-payment-button__button--unbranded';
  var HEADING_SELECTOR = 'h1, h2, h3';
  var INTERACTIVE_SELECTOR = 'a, button, [role="button"], input, select, textarea, summary';
  var LINK_SELECTOR = 'a[href], summary.header__menu-item, summary.menu-drawer__menu-item, .link';
  var LINK_EXCLUDE =
    '.button, h1, h2, h3, h4, h5, h6, .card__heading, .header__heading, .header__heading-link, ' +
    '.skip-to-content-link, .shopify-payment-button, .ofx-boot, .scramble-overlay, [data-ofx-no-decode]';
  // Decode only ever runs on text a visitor can interact with (links, nav
  // items, buttons), never on titles or plain text, whatever tagged it.
  var DECODE_ALLOWED =
    'a[href], button, summary, [role="button"], [role="link"], [role="menuitem"], .link, ' +
    'input[type="submit"], input[type="button"]';
  var DECODE_NEVER = 'h1, h2, h3, h4, h5, h6, .card__heading';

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
      duration: positiveInt(cascadeAttr(el, 'data-scramble-duration') || global.duration, 325),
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
    if (!el.matches(DECODE_ALLOWED) || el.closest(DECODE_NEVER)) return;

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
    // "slice" is the earlier name of the button effect (saved settings).
    if (type === 'slice') type = 'grid';
    if (GLITCH_TYPES.indexOf(type) === -1) {
      if (isButtonLike(el)) type = global.typeButton || 'grid';
      else if (/^H[1-6]$/.test(el.tagName)) type = global.typeHeading || 'chromatic-text';
      else type = global.typeBox || 'chromatic-box';
    }
    // The grid boot is for buttons only. (Shopify's dynamic checkout button
    // gets it through an overlay, see bindGrid.)
    if (type === 'grid' && !isButtonLike(el)) type = 'chromatic-box';
    // No shake or flicker on calls to action (see header comment).
    if (MOTION_TYPES.indexOf(type) !== -1 && el.matches(INTERACTIVE_SELECTOR)) {
      type = isButtonLike(el) ? 'grid' : 'chromatic-box';
    }
    var trigger = el.getAttribute('data-fx-glitch-trigger') || global.trigger || 'hover';
    if (['hover', 'click', 'both'].indexOf(trigger) === -1) trigger = 'hover';
    return {
      type: type,
      trigger: trigger,
      duration: positiveInt(el.getAttribute('data-fx-glitch-duration') || global.duration, 400),
      idle: global.idle === 'off' ? 'off' : 'pulse',
    };
  }

  function bindGlitch(el) {
    if (el.hasAttribute('data-gl-bound')) return;
    el.setAttribute('data-gl-bound', '');
    var cfg = glitchConfig(el);
    if (cfg.type !== 'grid') {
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
    if (cfg.type === 'grid') bindGrid(el, cfg);
  }

  /* ---------------- Button glitch: grid boot ----------------
   * A Tron-style boot on hover: a light line draws along the base of the
   * button while a grid rolls through it and fades, glowing in the button's
   * own color. Outline buttons draw it in their outline color. Filled
   * buttons draw it in white with an overlay blend, so the lines read as a
   * brighter shade of the fill.
   *
   *   - The effect lives in one aria-hidden span.ofx-boot inside the button
   *     (absolute, pointer-events: none), so the button keeps its size,
   *     shape, label and click target. No library.
   *   - Shopify's dynamic checkout button (Buy it now) lives inside
   *     Shopify's own custom elements, which manage it: nothing is added to
   *     it. The span is laid over it from outside those elements (overlay
   *     mode) and follows its size.
   *   - Idle: while the button is on screen it replays every IDLE_EVERY ms
   *     (theme setting "Idle glitch"). Never under reduced motion.
   */
  var MANAGED_SELECTOR = '.shopify-payment-button, shopify-accelerated-checkout, shopify-buy-it-now-button';
  var BOOT_LIGHTEN = 0.15; // outline buttons: a touch brighter than the outline
  var IDLE_EVERY = 4000;

  function parseRgb(value) {
    var m = /rgba?\(([^)]+)\)/.exec(value || '');
    if (!m) return null;
    var p = m[1].split(/[\s,\/]+/).filter(Boolean).map(parseFloat);
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  }

  function luminance(c) {
    return (0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b) / 255;
  }

  /**
   * How the button is drawn and its own color: { kind: 'fill' | 'outline',
   * color }. Outline: Dawn's secondary / tertiary buttons, a see-through
   * fill, or a near-black fill behind a bright label (a dark-scheme outline
   * button); its color is the label, else the border. Fill: the fill color.
   * See-through values are skipped (a label is transparent while it
   * decodes); the scheme's button color is the last resort.
   */
  function buttonLook(el) {
    var cs = window.getComputedStyle(el);
    var solid = function (c) {
      return c && c.a > 0.3 ? c : null;
    };
    var fill = solid(parseRgb(cs.backgroundColor));
    var label = solid(parseRgb(cs.color));
    var border = parseFloat(cs.borderTopWidth) > 0 ? solid(parseRgb(cs.borderTopColor)) : null;
    var outline =
      el.classList.contains('button--secondary') ||
      el.classList.contains('button--tertiary') ||
      !fill ||
      (label && luminance(fill) < 0.1 && luminance(label) - luminance(fill) > 0.15);
    var scheme = (cs.getPropertyValue('--color-button') || '').trim();
    var color = outline ? label || border : fill;
    if (!color) color = scheme ? solid(parseRgb('rgb(' + scheme + ')')) : null;
    return color ? { kind: outline ? 'outline' : 'fill', color: color } : null;
  }

  function rgbList(c, lighten) {
    return [c.r, c.g, c.b]
      .map(function (v) {
        return Math.round(v + (255 - v) * (lighten || 0));
      })
      .join(', ');
  }

  function bindGrid(el, cfg) {
    var managed = el.closest(MANAGED_SELECTOR);
    var fx = document.createElement('span');
    fx.className = 'ofx-boot';
    fx.setAttribute('aria-hidden', 'true');
    fx.innerHTML = '<span class="ofx-boot__grid"></span><span class="ofx-boot__line"></span>';
    var host = null;
    var gone = false;

    // Overlay mode: lay the span exactly over the real button.
    function place() {
      if (!host) return true;
      if (!el.isConnected) return false;
      var r = el.getBoundingClientRect();
      var h = host.getBoundingClientRect();
      fx.style.left = r.left - h.left - host.clientLeft + 'px';
      fx.style.top = r.top - h.top - host.clientTop + 'px';
      fx.style.width = r.width + 'px';
      fx.style.height = r.height + 'px';
      return true;
    }

    if (managed) {
      host = (el.closest('.shopify-payment-button') || managed).parentElement;
      if (window.getComputedStyle(host).position === 'static') host.style.position = 'relative';
      fx.className += ' ofx-boot--overlay';
      host.appendChild(fx);
      place();
      if ('ResizeObserver' in window) new ResizeObserver(place).observe(el);
      window.addEventListener('resize', place);
    } else {
      if (window.getComputedStyle(el).position === 'static') el.style.position = 'relative';
      el.appendChild(fx);
    }

    var lastLook = { kind: 'fill', color: { r: 0, g: 171, b: 255, a: 1 } }; // OmniFlex neon blue until read
    function tint() {
      var look = buttonLook(el) || lastLook;
      lastLook = look;
      var fill = look.kind === 'fill';
      fx.classList.toggle('ofx-boot--fill', fill);
      fx.style.setProperty('--ofx-boot-rgb', fill ? '255, 255, 255' : rgbList(look.color, BOOT_LIGHTEN));
      fx.style.setProperty('--ofx-boot-glow', rgbList(look.color, 0));
      fx.style.setProperty('--ofx-glitch-duration', cfg.duration + 'ms');
      fx.style.borderRadius = window.getComputedStyle(el).borderRadius;
    }

    function teardown() {
      gone = true;
      fx.remove();
      window.removeEventListener('resize', place);
    }

    var endTimer = null;
    var lastPlay = 0;
    function play() {
      if (gone || reducedMotion()) return;
      if (host && !place()) return teardown();
      // The theme may re-render a button's contents.
      if (!host && fx.parentNode !== el) el.appendChild(fx);
      tint();
      fx.classList.remove('is-playing');
      void fx.offsetWidth; // restart the animation
      fx.classList.add('is-playing');
      lastPlay = Date.now();
      clearTimeout(endTimer);
      endTimer = setTimeout(function () {
        fx.classList.remove('is-playing');
      }, cfg.duration + 50);
    }

    // Idle replay while on screen.
    if (cfg.idle !== 'off') {
      var idleTimer = null;
      var idleTick = function () {
        if (Date.now() - lastPlay >= IDLE_EVERY - 50) play();
      };
      var startIdle = function () {
        if (!idleTimer) idleTimer = setInterval(idleTick, IDLE_EVERY);
      };
      var stopIdle = function () {
        clearInterval(idleTimer);
        idleTimer = null;
      };
      if ('IntersectionObserver' in window) {
        var io = new IntersectionObserver(function (entries) {
          if (!el.isConnected) {
            io.disconnect();
            stopIdle();
            if (host) teardown();
            return;
          }
          if (entries[0].isIntersecting) startIdle();
          else stopIdle();
        });
        io.observe(el);
      } else {
        startIdle();
      }
    }

    if (cfg.trigger === 'hover' || cfg.trigger === 'both') {
      el.addEventListener('mouseenter', play);
      el.addEventListener('focus', play);
    }
    if (cfg.trigger === 'click' || cfg.trigger === 'both') {
      el.addEventListener('pointerdown', play);
      el.addEventListener('keydown', function (event) {
        if (event.key === 'Enter' || event.key === ' ') play();
      });
    }
  }

  /* ---------------- Image lock-on ----------------
   * HUD corner brackets snap in from outside and lock onto the corners of a
   * big image, then release (or, with "Keep locked while hovered", stay
   * until the pointer leaves). Drawn by one aria-hidden, click-through
   * span.ofx-lock inside the image's box; colors and timing are in CSS.
   */
  var LOCK_ARM_MIN = 16;
  var LOCK_ARM_MAX = 40;
  var LOCK_MS = 560;

  function bindLock(target, trigger, hold) {
    if (target.hasAttribute('data-ofx-lock-bound')) return;
    target.setAttribute('data-ofx-lock-bound', '');
    if (window.getComputedStyle(target).position === 'static') target.style.position = 'relative';
    var fx = document.createElement('span');
    fx.className = 'ofx-lock';
    fx.setAttribute('aria-hidden', 'true');
    target.appendChild(fx);
    var timer = null;

    function play() {
      if (reducedMotion()) return;
      if (fx.parentNode !== target) target.appendChild(fx);
      // Bracket arms scale with the image: about 9% of its short side.
      var r = target.getBoundingClientRect();
      var arm = Math.round(Math.max(LOCK_ARM_MIN, Math.min(LOCK_ARM_MAX, Math.min(r.width, r.height) * 0.09)));
      fx.style.setProperty('--ofx-lock-arm', arm + 'px');
      fx.classList.remove('is-playing', 'is-held');
      void fx.offsetWidth; // restart the animation
      fx.classList.add(hold ? 'is-held' : 'is-playing');
      if (!hold) {
        clearTimeout(timer);
        timer = setTimeout(function () {
          fx.classList.remove('is-playing');
        }, LOCK_MS + 50);
      }
    }
    function release() {
      fx.classList.remove('is-held');
    }
    trigger.addEventListener('mouseenter', play);
    trigger.addEventListener('focusin', play);
    if (hold) {
      trigger.addEventListener('mouseleave', release);
      trigger.addEventListener('focusout', release);
    }
  }

  /** Theme setting: lock-on for product media and card images. */
  function applyLockOn() {
    var c = config().lockon;
    if (!c || !c.enabled) return;
    var hold = !!c.hold;
    // Product and collection cards: the image box, triggered by the whole card.
    tagEach(document, '.card__inner .card__media', function (media) {
      var inner = media.closest('.card__inner');
      if (inner) bindLock(inner, inner.closest('.card-wrapper') || inner, hold);
    });
    // Product pages and Featured product: each media item.
    tagEach(document, '.product-media-container', function (el) {
      bindLock(el, el, hold);
    });
  }

  /* ================================================================
     Opt-in scanning
     ================================================================ */

  function tag(el, attr, value) {
    if (!el.hasAttribute(attr)) el.setAttribute(attr, value || '');
  }

  // Never given an effect: the grid boot's own span, and accessibility helpers
  // that are hidden until focused (Dawn's "Skip to product information"
  // link is a .button, so section button scopes would otherwise tag it).
  var NEVER_FX = '.ofx-boot, .ofx-lock, .skip-to-content-link, .visually-hidden';

  function tagEach(root, selector, fn) {
    var nodes = root.querySelectorAll(selector);
    for (var i = 0; i < nodes.length; i++) {
      if (!nodes[i].closest(NEVER_FX)) fn(nodes[i]);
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
    applyLockOn();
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
          // Ignore our own effect spans and overlay content.
          var node = added[j];
          if (
            node.nodeType === 1 &&
            !node.classList.contains('ofx-boot') &&
            !node.classList.contains('ofx-lock') &&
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
