// web/page/film-fx.js -- THE PRINT PASS OF THE EARLY-80s CG LOOK.
//
// The CG in early-80s films was hard-edged and textureless: solids in flat,
// dense colour on a true black, with no bloom. (The glowing look of those films
// came from their backlit live-action shots, not the computer imagery.) The
// look itself is engine settings (web/page/page-config.js LOOKS.solid). This
// pass adds only what film printing gave the computer frames: near-black is
// pushed to a real void, and colour and contrast are denser. It does no blur,
// no glow. Fine fixed dither softens banding on long ramps.
//
// How: a second WebGL canvas sits exactly over the game canvas
// (pointer-events:none, below the touch controls and our menus). Each
// animation frame it copies the game canvas into a texture and draws it once
// through the print shader. The game canvas keeps its drawing buffer
// (shell.html keepTheDrawingBuffer), so the copy is always a finished frame.
// If WebGL is missing or the context is lost, the overlay removes itself and
// the plain game shows through.
var AAFilmFX = (function () {
  'use strict';

  var VS = 'attribute vec2 p; varying vec2 uv; void main(){ uv = p * .5 + .5; gl_Position = vec4(p, 0., 1.); }';
  var PRINT = 'precision mediump float; varying vec2 uv; uniform sampler2D t;' +
    'void main(){' +
    ' vec3 c = texture2D(t, uv).rgb;' +
    ' c = max(c - .012, 0.) / .988;' +                                    // near-black goes black
    ' c = mix(c, c * c * (3. - 2. * c), .3);' +                         // print contrast
    ' float l = dot(c, vec3(.299, .587, .114));' +
    ' c = clamp(mix(vec3(l), c, 1.10) + vec3(.012,.035,.065)*l*(1.-l), 0., 1.);' +                      // denser colour
    ' float d = fract(52.982 * fract(dot(mod(gl_FragCoord.xy,128.),vec2(.06711,.00584))))-.5;' +
    ' c += d * .018 * smoothstep(.015,.17,l);' +
    ' gl_FragColor = vec4(c, 1.); }';

  var create = function (source, opts) {
    opts = opts || {};
    var log = opts.log || function () {};
    var canvas = document.createElement('canvas');
    canvas.id = 'filmfx';
    canvas.setAttribute('aria-hidden', 'true');
    canvas.style.cssText = 'position:fixed;pointer-events:none;z-index:5;display:none;';
    source.parentNode.insertBefore(canvas, source.nextSibling);

    var gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, premultipliedAlpha: false });
    if (!gl) { canvas.remove(); log('[FX] no WebGL for the print pass; plain picture'); return null; }

    var prog = gl.createProgram();
    try {
      [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, PRINT]].forEach(function (x) {
        var s = gl.createShader(x[0]); gl.shaderSource(s, x[1]); gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
        gl.attachShader(prog, s);
      });
      gl.bindAttribLocation(prog, 0, 'p');
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
    } catch (e) { canvas.remove(); log('[FX] print pass shaders failed: ' + e.message); return null; }
    gl.useProgram(prog);
    gl.uniform1i(gl.getUniformLocation(prog, 't'), 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    var frame = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, frame);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);   // 1:1, no smoothing
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);  // a canvas uploads top row first; GL wants bottom first

    var on = false, raf = 0, lost = false;
    var place = function () {
      var r = source.getBoundingClientRect();
      var s = canvas.style;
      s.left = r.left + 'px'; s.top = r.top + 'px'; s.width = r.width + 'px'; s.height = r.height + 'px';
    };
    var draw = function () {
      raf = 0;
      if (!on || lost) return;
      raf = requestAnimationFrame(draw);
      if (!source.width || !source.height) return;
      place();
      if (canvas.width !== source.width || canvas.height !== source.height) {
        canvas.width = source.width; canvas.height = source.height;
      }
      try { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source); }
      catch (e) { return; }
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };

    canvas.addEventListener('webglcontextlost', function (e) {
      e.preventDefault(); lost = true; canvas.style.display = 'none';
      log('[FX] print pass lost its WebGL context; plain picture');
    });

    var enable = function (want) {
      on = !!want && !lost;
      canvas.style.display = on ? 'block' : 'none';
      if (on && !raf) raf = requestAnimationFrame(draw);
      return on;
    };
    enable(opts.enabled !== false);
    log('[FX] print pass ready' + (on ? ', on' : ', off'));
    return { enable: enable, enabled: function () { return on; }, canvas: canvas };
  };

  return { create: create };
})();
