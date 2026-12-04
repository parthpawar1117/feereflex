// The WebGL field behind the page. One set of points takes three shapes:
//   ring  the 6 second hold, driven by the times of a recorded run
//   cliff the recovered share for each loop time, from the replay
//   word  the project name
// Plain WebGL 1 and no library, so the page also works offline. Sets window.Scene, or null without WebGL.
window.Scene = (() => {
  const canvas = document.getElementById("scene");
  const gl = canvas.getContext("webgl", { antialias: false, alpha: false, powerPreference: "high-performance" });
  if (!gl) return null;
  const { speed } = window.DATA;
  const small = Math.min(innerWidth, innerHeight) < 640;
  const N = small ? 13000 : 26000;
  const FOCAL = 1.9;
  const DIST = 4;

  // ---------- points ----------
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-9)) * Math.cos(6.28318 * rnd());
  const recovered = (s) => {
    const i = Math.max(1, speed.findIndex((p) => p.loopSeconds >= s));
    const [a, b] = [speed[i - 1], speed[i]];
    const k = Math.max(0, (s - a.loopSeconds) / (b.loopSeconds - a.loopSeconds));
    return a.hold6s.estimate + k * (b.hold6s.estimate - a.hold6s.estimate);
  };
  const cliffX = (s) => (s - 5) * 0.34;
  const cliffY = (v) => v * 1.7 - 0.75;

  const ring = new Float32Array(N * 3);
  const cliff = new Float32Array(N * 3);
  const word = new Float32Array(N * 3);
  const info = new Float32Array(N * 4);
  const KIND = { ring: 0, dust: 1, comet: 2, signal: 3, pool: 4, share: 5 };
  const parts = [[KIND.comet, 0.05], [KIND.signal, 0.05], [KIND.share, 0.012], [KIND.pool, 0.13], [KIND.dust, 0.12]];
  for (let i = 0; i < N; i++) {
    let u = i / N;
    let kind = KIND.ring;
    for (const [k, part] of parts) {
      if (u < part) { kind = k; break; }
      u -= part;
    }
    if (kind === KIND.pool) {
      const y = 1 - 2 * rnd();
      const a = 6.28318 * rnd();
      const r = Math.sqrt(1 - y * y);
      ring.set([Math.cos(a) * r, y, Math.sin(a) * r], i * 3);
    } else if (kind === KIND.dust) ring.set([gauss() * 2.4, gauss() * 1.6, gauss() * 1.3], i * 3);
    else if (kind === KIND.ring) ring.set([rnd(), gauss() * (rnd() < 0.2 ? 0.1 : 0.028), gauss() * (rnd() < 0.2 ? 0.1 : 0.03)], i * 3);
    else ring.set([gauss(), gauss(), gauss()], i * 3);
    const s = 0.5 + rnd() * 9.5;
    cliff.set([cliffX(s), cliffY(recovered(s)) + gauss() * 0.012, (Math.round(rnd() * 46) / 46 - 0.5) * 2.1], i * 3);
    info.set([kind, rnd(), rnd(), rnd()], i * 4);
  }
  function sampleWord() {
    const c = document.createElement("canvas");
    c.width = 1000;
    c.height = 220;
    const g = c.getContext("2d", { willReadFrequently: true });
    g.font = "800 190px Archivo, sans-serif";
    g.textBaseline = "middle";
    const k = 960 / g.measureText("FeeReflex").width;
    g.setTransform(k, 0, 0, k, 20, 110);
    g.fillText("FeeReflex", 0, 0);
    const px = g.getImageData(0, 0, c.width, c.height).data;
    const on = [];
    for (let y = 0; y < c.height; y += 2) for (let x = 0; x < c.width; x += 2) if (px[(y * c.width + x) * 4 + 3] > 128) on.push(x, y);
    for (let i = 0; i < N; i++) {
      const j = 2 * Math.floor(rnd() * (on.length / 2));
      word.set([(on[j] + 2 * rnd()) / 500 - 1, (110 - on[j + 1] - 2 * rnd()) / 500, gauss() * 0.012], i * 3);
    }
  }
  sampleWord();

  // ---------- shaders ----------
  const program = (vs, fs) => {
    const p = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    const cache = {};
    return { p, u: (n) => (cache[n] ??= gl.getUniformLocation(p, n)) };
  };

  const back = program("attribute vec2 a; varying vec2 v; void main(){ v = a; gl_Position = vec4(a, 0., 1.); }", `
    precision highp float;
    varying vec2 v; uniform float uTime, uGlow, uHeat; uniform vec2 uAspect, uSource;
    float h(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
    float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f); return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
    float fbm(vec2 p){ return n(p)*.55 + n(p*2.1+3.)*.3 + n(p*4.3+7.)*.15; }
    void main(){
      vec2 p = v * uAspect;
      vec2 q = mat2(.94, -.34, .34, .94) * p;
      float w = fbm(vec2(q.x*.55 - uTime*.025, q.y*1.7 + uTime*.015));
      float band = q.y + .62 + (w - .5) * .55;
      float beam = exp(-band*band*7.) * smoothstep(1.9, -1.7, q.x);
      float under = exp(-pow(band + .32, 2.) * 6.) * smoothstep(2.1, -1.4, q.x);
      float over = exp(-pow(band - .34, 2.) * 14.) * smoothstep(1.4, -1.6, q.x);
      vec2 s = (v - uSource) * uAspect;
      float halo = exp(-dot(s, s) * 1.5) * (.6 + .8*w);
      vec3 c = vec3(.020, .023, .029);
      c += uGlow * (vec3(.50, .60, .68)*beam*.42 + vec3(.02, .16, .30)*under*.75 + vec3(.62, .23, .06)*over*.30);
      c += halo * mix(vec3(.07, .12, .17), vec3(.34, .11, .03), uHeat);
      c *= 1. - .35 * dot(v*.75, v*.75);
      gl_FragColor = vec4(c, 1.);
    }`);
  // The glow is soft, so it is drawn at a quarter of the width and height and then stretched. The grain stays sharp and hides the steps.
  const stretch = program("attribute vec2 a; varying vec2 v; void main(){ v = a*.5 + .5; gl_Position = vec4(a, 0., 1.); }", `
    precision highp float;
    varying vec2 v; uniform sampler2D uGlowMap; uniform float uTime;
    float h(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
    void main(){ gl_FragColor = vec4(texture2D(uGlowMap, v).rgb + (h(gl_FragCoord.xy + fract(uTime)*61.) - .5) * .035, 1.); }`);
  const glow = { map: gl.createTexture(), target: gl.createFramebuffer(), w: 0, h: 0 };
  gl.bindTexture(gl.TEXTURE_2D, glow.map);
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);

  const dots = program(`
    precision highp float;
    attribute vec3 aRing, aCliff, aWord; attribute vec4 aInfo;
    uniform vec4 uShape; // ring, cliff, word, open space
    uniform vec4 uRun;   // now, bot, warning, end (seconds after the Base move)
    uniform float uTime, uAspect, uPx, uScale, uLoop, uReveal, uDense;
    uniform vec2 uShift, uRot, uScreen; // uScreen: page size in CSS pixels
    uniform vec4 uPush;  // the pointer: x, y, how far it pushes, how wide
    varying vec3 vColor;
    const vec3 ICE = vec3(.70, .87, 1.), HOT = vec3(1., .34, .10);
    vec3 spot(float turn, float r){ return vec3(sin(turn*6.28318)*r, cos(turn*6.28318)*r, 0.); }
    void main(){
      float kind = aInfo.x, s = aInfo.y, t = uRun.x;
      float held = clamp((t - uRun.y) / (uRun.w - uRun.y), 0., 1.);
      float open = step(uRun.y, t) * step(t, uRun.w);
      float known = smoothstep(0., .7, t - uRun.z);
      float done = step(uRun.w, t), after = max(0., t - uRun.w);
      vec3 p = aRing, c = ICE; float b = 1., size = .7 + 1.1*aInfo.z*aInfo.z;

      if (kind < .5) {                                    // the hold, a clock that fills in 6 s
        float turn = fract(aRing.x + uTime*.006*(s - .5));
        float wave = exp(-after*1.6) * done;
        float shake = exp(-pow((t - .35) * 3.5, 2.)) * .05;
        p = spot(turn, 1. + aRing.y*(1. + 4.*wave) + shake*sin(turn*75.) + wave*.10);
        p.z = aRing.z * (1. + 4.*wave);
        float lit = open * step(turn, held);
        float head = open * exp(-pow((turn - held)*26., 2.));
        c = mix(vec3(.52, .62, .72), mix(HOT, ICE, known), lit);
        b = .20 + .36*lit + 1.5*head + 1.1*wave;
      } else if (kind < 1.5) {                            // dust
        p.x += sin(uTime*.05 + s*40.)*.12; p.y += cos(uTime*.04 + aInfo.w*40.)*.12;
        b = .30 * s; size *= 1.5;
      } else if (kind < 2.5) {                            // the bot, straight through the pool
        float k = (t - uRun.y) / .62 * .5 + .5 - s*s*.42;
        p = mix(vec3(-1.15, -2.3, .9), vec3(1.15, 2.3, -.9), k) + aRing * .035 * (1. + 2.5*s);
        c = mix(vec3(1., .82, .62), HOT, min(1., s*1.7)); b = 2.6*(1. - s) * smoothstep(0., .08, k) * smoothstep(1., .92, k);
        size *= 1.5;
      } else if (kind < 3.5) {                            // the price on its way from Base
        float k = t / uRun.z - s*.22;
        vec3 from = vec3(1.75, 1.45, -.8), mid = vec3(.15, 2.0, .5);
        p = mix(mix(from, mid, k), mix(mid, vec3(0.), k), k) + aRing*.016*(1. + 2.*s);
        c = vec3(.86, .95, 1.); b = 2.2*(1. - s) * step(0., k) * step(k, 1.);
        float rest = step(t, 0.);                         // waits at Base
        p = mix(p, from + aRing*.035, rest); b = mix(b, .45*smoothstep(-1., 0., t), rest);
        size *= 1.25;
      } else if (kind < 4.5) {                            // the pool
        float hit = exp(-pow((t - uRun.y) * 4., 2.)), got = exp(-pow((after - .8) * 2.2, 2.)) * done;
        float a = uTime*.12; p.xz = mat2(cos(a), -sin(a), sin(a), cos(a)) * p.xz;
        p *= .27 + .05*hit + .05*got + .05*exp(-pow((t - uRun.z)*3., 2.));
        c = mix(ICE, HOT, clamp(hit*1.4, 0., 1.)); b = .5 - .2*open + 1.1*hit + 1.4*got;
      } else {                                            // the bot's 0.10%: held, then paid out
        vec3 at = mix(vec3(0.), spot(held, 1.), smoothstep(0., .35, t - uRun.y));
        p = mix(at, vec3(0.), smoothstep(0., .8, after)) + aRing*.026;
        c = mix(vec3(1., .5, .2), vec3(.9, .97, 1.), known); b = 2.4 * step(uRun.y, t) * (1. - smoothstep(.7, 1.2, after));
        size *= 1.7;
      }

      vec3 q = aCliff;                                    // the cliff, with a marker at the chosen loop time
      float fall = smoothstep(.34, 1.05, q.x);
      q.y += sin(uTime*.7 + q.x*3. + q.z*4.)*.012 - fall * fract(uTime*.11*(.4 + s) + aInfo.w) * .9 * step(.72, aInfo.z);
      float near = exp(-pow((q.x - uLoop) * 22., 2.));
      vec3 qc = mix(ICE, HOT, smoothstep(.30, .62, q.x));
      float qb = .46 + 1.9*near;

      vec3 w = aWord; w.y += sin(uTime*.8 + w.x*5.)*.006;
      vec3 d = vec3((s - .5)*7., (aInfo.z - .5)*4.4, (aInfo.w - .5)*3.);
      d.y = mod(d.y + uTime*.03*(.3 + s) + 2.2, 4.4) - 2.2;

      vec4 m = uShape; m = m*m*(3. - 2.*m); m /= dot(m, vec4(1.));
      vec3 pos = p*m.x + q*m.y + w*m.z + d*m.w;
      float spread = 1. - max(max(m.x, m.y), max(m.z, m.w));
      pos += (aInfo.yzw - .5) * spread * 1.6;
      vec3 col = c*b*m.x + (qc*qb*m.y + ICE*.50*m.z)*uDense + ICE*.16*s*m.w;

      float cx = cos(uRot.x), sx = sin(uRot.x), cy = cos(uRot.y), sy = sin(uRot.y);
      pos.xz = mat2(cy, -sy, sy, cy) * pos.xz;
      pos.yz = mat2(cx, sx, -sx, cx) * pos.yz;
      pos *= uScale;
      float depth = ${DIST}.0 - pos.z;
      gl_Position = vec4(pos.xy * ${FOCAL} / vec2(uAspect, 1.) / depth + uShift, 0., 1.);
      vec2 away = gl_Position.xy*uScreen*.5 - uPush.xy;     // the name opens up around the pointer
      float push = exp(-dot(away, away) / (2.*uPush.w*uPush.w)) * m.z * step(.01, uPush.z);
      gl_Position.xy += normalize(away + .001) * push * uPush.z * (.75 + .5*s) / (uScreen*.5);
      col = mix(col, HOT*.75*uDense, min(1., push*1.3) * min(1., uPush.z/20.));
      if (depth < .3) gl_Position = vec4(9.);
      gl_PointSize = clamp(size * uPx * ${DIST}.0 / depth, 1.2, 60.);
      vColor = col * uReveal * smoothstep(.3, 1.2, depth);
      if (max(vColor.r, vColor.b) < .006) { gl_Position = vec4(9.); gl_PointSize = 1.; } // don't draw what nobody can see
    }`, `
    precision mediump float;
    varying vec3 vColor;
    void main(){ vec2 d = gl_PointCoord - .5; float r = dot(d, d)*4.; if (r > 1.) discard; gl_FragColor = vec4(vColor * (exp(-r*5.)*.95 + (1. - r)*.10), 1.); }`);

  const buffer = (p, name, data, size) => {
    const b = gl.createBuffer();
    const loc = gl.getAttribLocation(p.p, name);
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    return () => {
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
    };
  };
  const triangle = new Float32Array([-1, -1, 3, -1, -1, 3]);
  const quad = buffer(back, "a", triangle, 2);
  const stretchQuad = buffer(stretch, "a", triangle, 2);
  const wordBuffer = buffer(dots, "aWord", word, 3);
  const attributes = [buffer(dots, "aRing", ring, 3), buffer(dots, "aCliff", cliff, 3), wordBuffer, buffer(dots, "aInfo", info, 4)];
  document.fonts?.load("800 40px Archivo").then(() => {
    sampleWord();
    wordBuffer();
    gl.bufferData(gl.ARRAY_BUFFER, word, gl.STATIC_DRAW);
  }).catch(() => {});

  // ---------- camera ----------
  // Each section asks for a shape and a view. The camera moves there smoothly.
  const wide = () => innerWidth / innerHeight > 1.05;
  const VIEWS = {
    hero: () => ({ shape: [1, 0, 0, 0], rot: [-0.82, 0.42], scale: wide() ? 1.0 : 0.62, shift: wide() ? [0.5, 0.3] : [0.05, 0.38], glow: 1 }),
    quiet: () => ({ shape: [0, 0, 0, 1], rot: [0, 0], scale: 1, shift: [0, 0], glow: 0.18 }),
    race: () => ({ shape: [1, 0, 0, 0], rot: [-0.34, -0.36], scale: wide() ? 1.02 : 0.46, shift: wide() ? [0.36, 0.1] : [0, 0.45], glow: 0.12 }),
    cliff: () => ({ shape: [0, 1, 0, 0], rot: [0.36, -0.5], scale: wide() ? 0.96 : 0.46, shift: wide() ? [0.46, 0.02] : [0, 0.42], glow: 0.1 }),
    word: () => ({ shape: [0, 0, 1, 0], rot: [0, 0], scale: (0.9 * DIST * innerWidth) / innerHeight / FOCAL, shift: [0, 0.12], glow: 0.55 }),
  };
  const flat = (v) => [...v.shape, ...v.rot, v.scale, ...v.shift, v.glow];
  let want = "hero";
  let cam = flat(VIEWS.hero());
  let run = { now: 0, bot: 0.6, warning: 1.6, end: 6.6 };
  let loop = cliffX(2);
  let loopNow = loop;
  const mouse = { x: 0, y: 0, tx: 0, ty: 0 };
  addEventListener("pointermove", (e) => {
    if (e.pointerType !== "mouse") return;
    mouse.tx = e.clientX / innerWidth - 0.5;
    mouse.ty = e.clientY / innerHeight - 0.5;
  }, { passive: true });
  // The pointer pushes the points of the name away. Measured from the middle of the page, in CSS pixels.
  const push = { x: 0, y: 0, tx: 0, ty: 0, on: false, now: 0 };
  const pushAt = (e) => {
    push.tx = e.clientX - page.w / 2;
    push.ty = page.h / 2 - e.clientY;
    if (!push.on && push.now < 0.05) [push.x, push.y] = [push.tx, push.ty];
    push.on = true;
  };
  const pushEnd = () => { push.on = false; };
  addEventListener("pointermove", pushAt, { passive: true });
  addEventListener("pointerdown", pushAt, { passive: true });
  addEventListener("pointerup", (e) => { if (e.pointerType !== "mouse") pushEnd(); }, { passive: true });
  addEventListener("pointercancel", pushEnd, { passive: true });
  document.documentElement.addEventListener("pointerleave", pushEnd);
  addEventListener("blur", pushEnd);
  const tilt = () => {
    const k = 1 - cam[2] * 0.6;
    return [cam[4] + mouse.y * 0.14 * k, cam[5] + mouse.x * 0.24 * k];
  };

  // At most 1.5 million pixels, so a weak graphics chip keeps up.
  let quality = Math.min(devicePixelRatio || 1, 1.6, Math.sqrt(1.5e6 / (innerWidth * innerHeight)));
  const page = { w: 0, h: 0 }; // the size in CSS pixels, so no frame has to measure the layout
  const resize = () => {
    canvas.width = Math.round(canvas.clientWidth * quality);
    canvas.height = Math.round(canvas.clientHeight * quality);
    page.w = canvas.clientWidth;
    page.h = canvas.clientHeight;
    glow.w = Math.ceil(canvas.width / 4);
    glow.h = Math.ceil(canvas.height / 4);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, glow.w, glow.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, glow.target);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, glow.map, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  };
  addEventListener("resize", resize);
  resize();

  let average = 1 / 60;
  let settled = 0;
  let born = 0;
  function draw(ms, dt, still) {
    born ||= ms;
    // Lower the resolution on computers that can't keep up.
    if (!still && dt > 0 && dt < 0.2) {
      average += (dt - average) * 0.012; // about 1.5 s, so a short hiccup changes nothing
      if (++settled > 90 && average > 0.0195 && quality > 0.6) {
        quality = Math.max(0.6, quality * 0.85);
        average = 1 / 60;
        settled = 0;
        resize();
      }
    }
    const goal = flat(VIEWS[want]());
    const k = still ? 1 : 1 - Math.exp(-dt * 2.6);
    cam = cam.map((v, i) => v + (goal[i] - v) * k);
    loopNow += (loop - loopNow) * (still ? 1 : 1 - Math.exp(-dt * 7));
    if (!still) {
      mouse.x += (mouse.tx - mouse.x) * Math.min(1, dt * 3);
      mouse.y += (mouse.ty - mouse.y) * Math.min(1, dt * 3);
      const follow = 1 - Math.exp(-dt * 18);
      push.x += (push.tx - push.x) * follow;
      push.y += (push.ty - push.y) * follow;
      push.now += ((push.on ? 1 : 0) - push.now) * (1 - Math.exp(-dt * 6));
    }
    const time = still ? 12 : ms / 1000;
    const aspect = canvas.width / canvas.height;

    gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, glow.target);
    gl.viewport(0, 0, glow.w, glow.h);
    gl.useProgram(back.p);
    quad();
    gl.uniform1f(back.u("uTime"), time);
    gl.uniform1f(back.u("uGlow"), cam[9]);
    gl.uniform1f(back.u("uHeat"), cam[0] * Math.exp(-(((run.now - run.bot) * 1.6) ** 2)));
    gl.uniform2f(back.u("uAspect"), aspect, 1);
    gl.uniform2f(back.u("uSource"), cam[7], cam[8]);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.useProgram(stretch.p);
    stretchQuad();
    gl.uniform1f(stretch.u("uTime"), time);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.useProgram(dots.p);
    for (const a of attributes) a();
    gl.uniform4f(dots.u("uShape"), cam[0], cam[1], cam[2], cam[3]);
    gl.uniform4f(dots.u("uRun"), run.now, run.bot, run.warning, run.end);
    gl.uniform2f(dots.u("uRot"), ...tilt());
    gl.uniform1f(dots.u("uScale"), cam[6]);
    gl.uniform2f(dots.u("uShift"), cam[7], cam[8]);
    gl.uniform1f(dots.u("uTime"), time);
    gl.uniform1f(dots.u("uAspect"), aspect);
    const reach = Math.min(72, Math.max(20, innerWidth * 0.05));
    gl.uniform2f(dots.u("uScreen"), page.w, page.h);
    gl.uniform4f(dots.u("uPush"), push.x, push.y, still ? 0 : reach * push.now, reach * 1.35);
    gl.uniform1f(dots.u("uLoop"), loopNow);
    gl.uniform1f(dots.u("uDense"), wide() ? 1 : 0.5); // the points are closer together on a narrow screen
    gl.uniform1f(dots.u("uPx"), (Math.min(canvas.height, canvas.width * 1.35) / 900) * 4);
    gl.uniform1f(dots.u("uReveal"), still ? 1 : Math.min(1, (ms - born) / 1400));
    gl.drawArrays(gl.POINTS, 0, N);
  }

  // Where a point of the scene is on the screen, for the labels. The same maths as in the shader.
  function project([x, y, z]) {
    const [rx, ry] = tilt();
    const [cx, sx, cy, sy] = [Math.cos(rx), Math.sin(rx), Math.cos(ry), Math.sin(ry)];
    const x1 = cy * x + sy * z;
    const z1 = -sy * x + cy * z;
    const y2 = cx * y - sx * z1;
    const z2 = sx * y + cx * z1;
    const depth = DIST - z2 * cam[6];
    const nx = (x1 * cam[6] * FOCAL) / (canvas.width / canvas.height) / depth + cam[7];
    const ny = (y2 * cam[6] * FOCAL) / depth + cam[8];
    return [((nx + 1) / 2) * page.w, ((1 - ny) / 2) * page.h];
  }

  return { draw, project, wide, view: (v) => { want = v; }, run: (r) => { run = r; }, loopTime: (s) => { loop = cliffX(s); } };
})();
