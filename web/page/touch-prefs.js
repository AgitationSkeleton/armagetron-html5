// web/page/touch-prefs.js -- THE TOUCH SETTINGS: WHAT THEY ARE, THEIR
// DEFAULTS, AND WHAT THEY DO TO THE PAGE.
//
// Settings > Touch (web/page/shell-ui.js) saves them in localStorage as h5.*;
// the page (web/shell.html) reads them at load and again whenever the shell
// says they changed (the 'aa-touchprefs' event on window), and applies them
// with apply(): classes and custom properties on <html>, which the
// stylesheet's touch rules read. Laid out like ShareDoom's Touch Controls
// screen, cut down to a game of two turns and a brake.
//
//   h5.touch    auto | on | off        Touch controls: on touch screens, always, off
//   h5.orient   auto | portrait | landscape
//                                      Orientation: turn with the phone, or keep one
//   h5.tscheme  halves | buttons | swipe | pad
//                                      Steering: each half of the screen / only the
//                                      round buttons / swipe / a cross
//   h5.tbrake   on | off               the brake button
//   h5.tsize    small | medium | large the landscape buttons' size
//   h5.topacity 20 | 40 | 60 | 80 | 100  the controls' opacity, in percent
//
// No line in this file may start with '#' (emcc's shell preprocessor).
var AATouchPrefs = (function () {
  'use strict';

  var CHOICES = {
    touch:    ['auto', 'on', 'off'],
    orient:   ['auto', 'portrait', 'landscape'],
    tscheme:  ['halves', 'buttons', 'swipe', 'pad'],
    tbrake:   ['on', 'off'],
    tsize:    ['small', 'medium', 'large'],
    topacity: ['20', '40', '60', '80', '100'],
  };
  var DEFAULTS = { touch: 'auto', orient: 'auto', tscheme: 'halves', tbrake: 'on',
                   tsize: 'medium', topacity: '100' };
  var SIZE = { small: 0.8, medium: 1, large: 1.25 };

  // get(key) -> the stored string or null. Anything unknown is the default.
  var read = function (get) {
    var p = {};
    Object.keys(DEFAULTS).forEach(function (k) {
      var v = null;
      try { v = get(k); } catch (e) { v = null; }
      p[k] = CHOICES[k].indexOf(String(v)) >= 0 ? String(v) : DEFAULTS[k];
    });
    return p;
  };

  // From localStorage (h5.<key>), or the defaults where there is none.
  var load = function (store) {
    return read(function (k) { return store ? store.getItem('h5.' + k) : null; });
  };

  // ?layout= (the touch gates) wins over the setting; null = follow the phone.
  var layout = function (prefs, urlLayout) {
    if (urlLayout) return urlLayout;
    return prefs.orient === 'auto' ? null : prefs.orient;
  };

  // The classes and properties apply() puts on <html>.
  var styleOf = function (prefs) {
    return {
      classes: ['aa-scheme-' + prefs.tscheme].concat(prefs.tbrake === 'off' ? ['aa-nobrake'] : []),
      props: { '--aa-tk': String(SIZE[prefs.tsize]), '--aa-to': String(+prefs.topacity / 100) },
    };
  };

  var ALL_CLASSES = CHOICES.tscheme.map(function (s) { return 'aa-scheme-' + s; }).concat(['aa-nobrake']);
  var apply = function (root, prefs) {
    var s = styleOf(prefs);
    ALL_CLASSES.forEach(function (c) { root.classList.toggle(c, s.classes.indexOf(c) >= 0); });
    Object.keys(s.props).forEach(function (k) { root.style.setProperty(k, s.props[k]); });
  };

  return { CHOICES: CHOICES, DEFAULTS: DEFAULTS, read: read, load: load, layout: layout,
           styleOf: styleOf, apply: apply };
})();
