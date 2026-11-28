// Landing-page motion layer: a WebGL light field behind the hero and the closing band, a scroll progress bar,
// wider scroll reveals, count-up figures, pointer tilt and magnetic buttons. No dependencies.
// Everything degrades: no WebGL keeps the CSS aurora; reduced motion gets one still frame and no movement.

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const finePointer = () => matchMedia('(hover: hover) and (pointer: fine)').matches;

const VERT = `attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}`;
// Domain-warped noise in near-black, lit by chartreuse and lavender, with a slow "voice" ripple from the focus point.
const FRAG = `precision mediump float;
uniform vec2 r;uniform float t;uniform vec2 m;uniform vec2 f;uniform float fade;
float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float n(vec2 p){vec2 i=floor(p),u=fract(p);u=u*u*(3.-2.*u);
 return mix(mix(h(i),h(i+vec2(1,0)),u.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),u.x),u.y);}
float fbm(vec2 p){float v=0.,a=.5;for(int i=0;i<5;i++){v+=a*n(p);p=p*2.03+vec2(1.7,9.2);a*=.5;}return v;}
void main(){
 vec2 uv=gl_FragCoord.xy/r;vec2 p=uv*vec2(r.x/r.y,1.)*2.2;
 vec2 q=vec2(fbm(p+t*.05),fbm(p+vec2(5.2,1.3)-t*.04));
 float w=fbm(p+3.*q+(m-.5)*1.4);
 vec3 base=vec3(.043,.051,.035);
 vec3 lime=vec3(.83,.95,.42);vec3 lav=vec3(.73,.66,1.);
 vec3 c=base;
 c+=lime*smoothstep(.45,1.,w)*.55*smoothstep(1.05,.1,uv.y+.15*q.x);
 c+=lav*smoothstep(.5,1.,fbm(p*1.3-q*2.+t*.03))*.32*smoothstep(0.,.9,uv.y);
 vec2 d=(uv-f)*vec2(r.x/r.y,1.);float dist=length(d);
 float ring=sin(dist*28.-t*2.2)*.5+.5;ring*=smoothstep(.55,.0,dist)*smoothstep(0.,.08,dist);
 c+=lime*ring*.07;
 c+=lime*.16*smoothstep(.35,0.,length((uv-m)*vec2(r.x/r.y,1.)));
 c*=1.-.55*length(uv-vec2(.5,.45));
 gl_FragColor=vec4(c*fade,1.);
}`;

function lightField(host: HTMLElement, focus: [number, number]): void {
  const canvas = document.createElement('canvas');
  canvas.className = 'fx-gl';
  canvas.setAttribute('aria-hidden', 'true');
  const gl = canvas.getContext('webgl', { antialias: false, alpha: false, powerPreference: 'low-power' });
  if (!gl) return; // the CSS aurora stays
  const sh = (type: number, src: string) => { const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s); return s; };
  const prog = gl.createProgram()!;
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT));
  gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return;
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, 'p');
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const u = (k: string) => gl.getUniformLocation(prog, k);
  const [uR, uT, uM, uF, uFade] = ['r', 't', 'm', 'f', 'fade'].map(u);
  host.prepend(canvas);
  host.classList.add('gl-on');

  const mouse = [0.7, 0.5], target = [0.7, 0.5];
  const resize = () => {
    const dpr = Math.min(devicePixelRatio || 1, 1.5);
    canvas.width = Math.max(1, Math.round(host.clientWidth * dpr * 0.6)); // rendered at 60% and scaled by CSS: soft light needs no detail
    canvas.height = Math.max(1, Math.round(host.clientHeight * dpr * 0.6));
    gl.viewport(0, 0, canvas.width, canvas.height);
  };
  resize();
  addEventListener('resize', resize);
  host.addEventListener('pointermove', (e) => {
    const b = host.getBoundingClientRect();
    target[0] = (e.clientX - b.left) / b.width; target[1] = 1 - (e.clientY - b.top) / b.height;
  });

  let visible = true, raf = 0;
  const t0 = performance.now();
  const draw = (now: number) => {
    mouse[0] += (target[0] - mouse[0]) * 0.05; mouse[1] += (target[1] - mouse[1]) * 0.05;
    const b = host.getBoundingClientRect();
    const fade = Math.max(0.35, 1 - Math.max(0, -b.top) / (b.height * 1.1));
    gl.uniform2f(uR, canvas.width, canvas.height);
    gl.uniform1f(uT, reduced() ? 8 : (now - t0) / 1000);
    gl.uniform2f(uM, mouse[0], mouse[1]);
    gl.uniform2f(uF, focus[0], focus[1]);
    gl.uniform1f(uFade, fade);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    raf = visible && !reduced() && !document.hidden ? requestAnimationFrame(draw) : 0;
  };
  const wake = () => { if (!raf && visible && !document.hidden) raf = requestAnimationFrame(draw); };
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; wake(); }).observe(host);
  document.addEventListener('visibilitychange', wake);
  raf = requestAnimationFrame(draw);
}

function progressBar(): void {
  const bar = document.createElement('div');
  bar.className = 'fx-progress';
  bar.setAttribute('aria-hidden', 'true');
  document.body.append(bar);
  let queued = false;
  const tick = () => {
    queued = false;
    const max = document.documentElement.scrollHeight - innerHeight;
    bar.style.transform = `scaleX(${max > 0 ? Math.min(1, scrollY / max) : 0})`;
  };
  addEventListener('scroll', () => { if (!queued) { queued = true; requestAnimationFrame(tick); } }, { passive: true });
  tick();
}

/** Marks more blocks for the existing position-checked reveal (landing.ts wireReveals). Call before it runs. */
export function prepReveals(): void {
  const sel = '.h2, .statement, .beats li, .tile, .bezel, .safety li, .fair figure, .pays li, .team li, .band .actions';
  document.querySelectorAll<HTMLElement>(sel).forEach((el, i) => {
    if (el.closest('.hero') || el.hasAttribute('data-reveal') || el.closest('[data-reveal]')) return;
    el.setAttribute('data-reveal', '');
    el.dataset.fx = el.matches('.tile, .bezel, figure') ? 'zoom' : i % 2 ? 'left' : 'rise';
  });
}

/** Figures count up from zero the first time they are revealed; the final text is the original, exactly. */
function countUps(): void {
  const nums = document.querySelectorAll<HTMLElement>('.fig .n, .fig2 dt');
  nums.forEach((el) => {
    const node = Array.from(el.childNodes).find((c) => c.nodeType === 3 && /\d/.test(c.textContent ?? '')) as Text | undefined;
    if (!node) return;
    const text = node.textContent ?? '';
    const value = parseFloat(text.replace(/[^\d.]/g, ''));
    const decimals = (text.split('.')[1] ?? '').replace(/\D/g, '').length;
    if (!isFinite(value)) return;
    const holder = el.closest('[data-reveal]') ?? el;
    let done = false;
    const run = () => {
      if (done) return; done = true;
      const start = performance.now(), dur = 1400;
      const step = (now: number) => {
        const k = Math.min(1, (now - start) / dur), e = 1 - Math.pow(1 - k, 4);
        node.textContent = k < 1 ? (value * e).toFixed(decimals) : text;
        if (k < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    };
    new MutationObserver(() => { if (holder.classList.contains('in')) run(); }).observe(holder, { attributes: true, attributeFilter: ['class'] });
    if (holder.classList.contains('in')) run();
  });
}

/** Cards lean toward the pointer; uses the CSS `rotate` property so it composes with reveal and parallax transforms. */
function tilt(): void {
  document.querySelectorAll<HTMLElement>('.tile:not(.phone), .device, .fig, .beats li, .pays li').forEach((el) => {
    el.classList.add('fx-tilt');
    el.addEventListener('pointermove', (e) => {
      const b = el.getBoundingClientRect();
      const x = (e.clientX - b.left) / b.width - 0.5, y = (e.clientY - b.top) / b.height - 0.5;
      const mag = Math.min(1, Math.hypot(x, y) * 2);
      el.style.rotate = `${-y} ${x} 0 ${(mag * 6).toFixed(2)}deg`;
      el.style.setProperty('--gx', `${(x + 0.5) * 100}%`);
      el.style.setProperty('--gy', `${(y + 0.5) * 100}%`);
    });
    el.addEventListener('pointerleave', () => { el.style.rotate = ''; });
  });
}

/** Primary buttons drift a few pixels toward the pointer. */
function magnetic(): void {
  document.querySelectorAll<HTMLElement>('.btn-big, .nav-cta, .btn-light').forEach((el) => {
    el.addEventListener('pointermove', (e) => {
      const b = el.getBoundingClientRect();
      el.style.translate = `${((e.clientX - b.left) / b.width - 0.5) * 10}px ${((e.clientY - b.top) / b.height - 0.5) * 8}px`;
    });
    el.addEventListener('pointerleave', () => { el.style.translate = ''; });
  });
}

export function initFx(): void {
  const hero = document.querySelector<HTMLElement>('.hero');
  const close = document.querySelector<HTMLElement>('.close');
  if (hero) lightField(hero, [0.74, 0.5]);
  if (close) lightField(close, [0.5, 0.35]);
  if (reduced()) return;
  progressBar();
  countUps();
  if (finePointer()) { tilt(); magnetic(); }
}
