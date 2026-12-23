// Astronomy helpers and the renderer. WebGL paints sky, Milky Way, stars and ground;
// a 2D canvas on top holds lines, planets, the Moon and labels.
const A = Astronomy, D = Math.PI / 180;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x)), mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = a => { const l = Math.hypot(...a); return a.map(v => v / l); };
const vec = (ra, dec) => [Math.cos(dec * D) * Math.cos(ra * D), Math.cos(dec * D) * Math.sin(ra * D), Math.sin(dec * D)];

// Rows turn a J2000 vector into [east, north, up].
function horizonMatrix(date, obs) {
  const r = A.Rotation_EQJ_HOR(date, obs).rot;
  return [[-r[0][1], -r[1][1], -r[2][1]], [r[0][0], r[1][0], r[2][0]], [r[0][2], r[1][2], r[2][2]]];
}
const apply = (m, v) => [dot(m[0], v), dot(m[1], v), dot(m[2], v)];
const altOf = e => Math.asin(clamp(e[2], -1, 1)) / D;
const azOf = e => (Math.atan2(e[0], e[1]) / D + 360) % 360;
const bodyVec = (b, date, obs) => { const q = A.Equator(b, date, obs, false, true); return { v: unit([q.vec.x, q.vec.y, q.vec.z]), au: q.dist }; };

const hill = az => 1.5 + .9 * Math.sin(az * 3 + 1) + .55 * Math.sin(az * 7 + 2) + .3 * Math.sin(az * 17); // az in radians, result in degrees

function starColour(bv) {
  const s = [[-.3, 160, 190, 255], [0, 205, 220, 255], [.4, 248, 247, 255], [.8, 255, 240, 214], [1.2, 255, 212, 165], [1.7, 255, 178, 122]];
  const b = clamp(bv, -.3, 1.7); let i = 0; while (i < 4 && b > s[i + 1][0]) i++;
  const t = (b - s[i][0]) / (s[i + 1][0] - s[i][0]);
  return [1, 2, 3].map(k => Math.round(mix(s[i][k], s[i + 1][k], t)));
}

const STARS = SKY.stars.map(s => ({ kind: 'star', ra: s[0], dec: s[1], mag: s[2], bv: s[3], name: s[4], des: s[5], con: s[6], v: vec(s[0], s[1]) }));
const CONS = SKY.cons.map(c => ({ kind: 'con', id: c[0], name: c[1], en: c[2], gen: c[3], rank: c[4], ra: c[5], dec: c[6], v: vec(c[5], c[6]) }));
const CON = Object.fromEntries(CONS.map(c => [c.id, c]));
const DEEPS = DEEP.map(d => ({ kind: 'deep', name: d[0], type: d[1], ra: d[2], dec: d[3], mag: d[4], size: d[5], note: d[6], v: vec(d[2], d[3]) }));
const LINES = Object.entries(SKY.lines).map(([id, ls]) => [id, ls.map(l => l.map(p => vec(p[0], p[1])))]);
const BODIES = ['Sun', 'Moon', ...Object.keys(PLANETS)].map(n => ({ kind: 'body', name: n, v: [1, 0, 0], mag: 0 }));
const BODY = Object.fromEntries(BODIES.map(b => [b.name, b]));

const SKYFRAG = `precision highp float;
uniform vec3 F,R,U,sun,moon;uniform mat3 toEq;uniform vec2 c;uniform float s,moonB,atmo,dark,pass,mwOn;uniform sampler2D mw;
float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
float h3(vec3 p){p=fract(p*.1031);p+=dot(p,p.zyx+31.32);return fract((p.x+p.y)*p.z);}
float n3(vec3 p){p+=40.;vec3 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);vec2 o=vec2(0,1);
 return mix(mix(mix(h3(i),h3(i+o.yxx),f.x),mix(h3(i+o.xyx),h3(i+o.yyx),f.x),f.y),mix(mix(h3(i+o.xxy),h3(i+o.yxy),f.x),mix(h3(i+o.xyy),h3(i+o.yyy),f.x),f.y),f.z);}
void main(){
 vec2 p=(gl_FragCoord.xy-c)/s;float q=dot(p,p);
 vec3 d=normalize(4.*p.x*R+4.*p.y*U+(4.-q)*F);
 float alt=degrees(asin(clamp(d.z,-1.,1.))),az=atan(d.x,d.y),sa=degrees(asin(clamp(sun.z,-1.,1.)));
 float hl=1.5+.9*sin(az*3.+1.)+.55*sin(az*7.+2.)+.3*sin(az*17.);
 vec2 sd=normalize(sun.xy+1e-5),dd=normalize(d.xy+1e-5);float near=dot(sd,dd)*.5+.5;
 float day=smoothstep(-13.,3.,sa)*atmo,up=clamp(d.z,0.,1.);
 if(pass>.5){
  float a=smoothstep(-.12,.12,hl-alt);
  float k=n(vec2(az*140.,alt*9.))*.5+n(vec2(az*36.,alt*3.))*.5;
  vec3 g=mix(vec3(.012,.036,.043),vec3(.13,.2,.16),day)*(.7+.6*k)*(1.-.35*smoothstep(0.,25.,-alt));
  g+=vec3(.02,.035,.04)*moonB*atmo;
  gl_FragColor=vec4(g*a,a);return;
 }
 vec3 col=mix(vec3(.022,.105,.135),vec3(.006,.026,.052),pow(up,.42));
 col=mix(vec3(.006,.016,.026),col,atmo);
 col+=vec3(.10,.075,.05)*(1.-dark)*exp(-up*4.)*atmo;
 vec3 dcol=mix(vec3(.62,.80,.86),vec3(.13,.40,.62),pow(up,.5));
 col=mix(col,dcol,pow(day,2.2));
 float tw=smoothstep(-17.,-5.,sa)*(1.-smoothstep(0.,9.,sa))*atmo;
 col+=tw*pow(near,3.)*(vec3(.95,.36,.22)*exp(-up*9.)+vec3(.12,.24,.26)*exp(-up*2.4))*.75;
 float ma=max(dot(d,moon),0.);
 col+=moonB*atmo*step(-.03,moon.z)*(vec3(.012,.040,.056)+vec3(.07,.12,.13)*pow(ma,14.)+vec3(.22,.24,.22)*pow(ma,300.));
 col+=smoothstep(-2.,1.,sa)*atmo*vec3(.7,.6,.4)*pow(max(dot(d,sun),0.),400.);
 if(mwOn>.5){
  vec3 e=toEq*d;vec2 uv=vec2(fract(atan(e.y,e.x)/6.2831853+1.),.5-asin(clamp(e.z,-1.,1.))/3.14159265);
  float m=texture2D(mw,uv).r;
  float w=n3(e*9.)*.45+n3(e.yzx*21.)*.3+n3(e.zxy*47.)*.25;
  m=m*(.5+1.1*smoothstep(.2,.8,w))*smoothstep(0.,14.,alt);
  float vis=(1.-day)*(1.-day)*(1.-day)*mix(1.,.28,moonB*atmo*step(0.,moon.z))*mix(.12,1.,dark);
  col+=m*vis*mix(vec3(.30,.46,.52),vec3(.72,.60,.52),smoothstep(.12,.55,m));
 }
 col+=(h(gl_FragCoord.xy)-.5)/200.;
 gl_FragColor=vec4(col,1.);
}`;
const STARVERT = `attribute vec3 p;attribute vec4 k;uniform vec3 F,R,U;uniform mat3 toHor;uniform vec2 c,res;uniform float s,lim,dpr,t,zoom,twk;varying vec4 v;
void main(){vec3 d=toHor*p;float f=dot(d,F);float q=2./(1.+f);vec2 x=c+s*q*vec2(dot(d,R),dot(d,U));
 float m=k.w+.18/max(d.z+.08,.08);float a=clamp((lim-m)*.8+.25,0.,1.);
 float ph=fract(sin(dot(p,vec3(91.7,37.3,57.1)))*4375.)*6.28;
 float w=1.-twk*(.10+.22*(1.-clamp(d.z*1.6,0.,1.)))*(sin(t*5.+ph)*.5+sin(t*8.3+ph*3.)*.5);
 gl_Position=vec4(x/res*2.-1.,0.,1.);if(f<-.6||d.z<-.03||a<=0.){gl_Position=vec4(9.,9.,9.,1.);}
 float b=pow(max(6.6-k.w,0.),1.32);
 gl_PointSize=dpr*(3.6+b*2.15)*zoom*mix(1.,w,.5);
 v=vec4(k.rgb,a*w*mix(.5,1.,smoothstep(5.5,1.5,k.w)));}`;
const STARFRAG = `precision mediump float;varying vec4 v;void main(){float r=length(gl_PointCoord-.5)*2.;if(r>1.)discard;
 float core=smoothstep(.34,.12,r),g=pow(1.-r,3.)*.55;gl_FragColor=vec4(mix(v.rgb,vec3(1.),core*.55)*(core+g)*v.a,0.);}`;

class Sky {
  constructor(glc, cv) {
    this.glc = glc; this.cv = cv; this.g = cv.getContext('2d');
    this.az = 180; this.alt = 30; this.fov = 80; this.cx = .5; this.cy = .5;
    this.opt = { lines: true, names: true, deep: true, grid: false, atmo: true, mw: true, dark: 1 };
    this.initGL();
  }
  initGL() {
    const gl = this.gl = this.glc.getContext('webgl', { antialias: false, alpha: false });
    if (!gl) return;
    const prog = (vs, fs) => {
      const p = gl.createProgram();
      for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
        const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o);
        if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(o));
        gl.attachShader(p, o);
      }
      gl.linkProgram(p); const u = {};
      for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) { const n = gl.getActiveUniform(p, i).name; u[n] = gl.getUniformLocation(p, n); }
      return { p, u };
    };
    try {
      this.pSky = prog('attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}', SKYFRAG);
      this.pStar = prog(STARVERT, STARFRAG);
    } catch (e) { console.warn(e); this.gl = null; return; }
    const buf = a => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(a), gl.STATIC_DRAW); return b; };
    this.bQuad = buf([-1, -1, 3, -1, -1, 3]);
    this.bStar = buf(STARS.flatMap(s => [...s.v, ...starColour(s.bv).map(c => c / 255), s.mag]));
    this.tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    const im = new Image();
    im.onload = () => {
      gl.bindTexture(gl.TEXTURE_2D, this.tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, im);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.REPEAT], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      this.mwReady = true; this.dirty = true;
    };
    im.src = SKY.milkyWay;
    this.glc.addEventListener('webglcontextlost', e => { e.preventDefault(); this.gl = null; });
    this.glc.addEventListener('webglcontextrestored', () => { this.initGL(); this.dirty = true; });
  }
  resize() {
    this.dpr = Math.min(devicePixelRatio || 1, 2); this.W = this.cv.clientWidth; this.H = this.cv.clientHeight;
    for (const c of [this.glc, this.cv]) { c.width = Math.round(this.W * this.dpr); c.height = Math.round(this.H * this.dpr); }
    this.dirty = true;
  }
  setTime(date, obs) {
    this.date = date; this.obs = obs; this.M = horizonMatrix(date, obs);
    for (const b of BODIES) {
      const r = bodyVec(b.name, date, obs); b.v = r.v; b.au = r.au;
      b.ra = (Math.atan2(r.v[1], r.v[0]) / D + 360) % 360; b.dec = Math.asin(r.v[2]) / D;
      if (b.name !== 'Sun') { const i = A.Illumination(b.name, date); b.mag = i.mag; b.lit = i.phase_fraction; b.tilt = i.ring_tilt; } else b.mag = -26.7;
      const e = apply(this.M, b.v); b.altNow = altOf(e); b.azNow = azOf(e);
    }
    this.dirty = true;
  }
  view() {
    const a = this.az * D, h = this.alt * D, sa = Math.sin(a), ca = Math.cos(a), sh = Math.sin(h), ch = Math.cos(h);
    this.F = [ch * sa, ch * ca, sh]; this.R = [ca, -sa, 0]; this.U = [-sh * sa, -sh * ca, ch];
    this.s = Math.min(this.freeW || this.W, this.freeH || this.H) / 2 / (2 * Math.tan(this.fov * D / 4));
    this.X = this.cx * this.W; this.Y = this.cy * this.H;
  }
  proj(e) { // [east, north, up] -> screen x, y; null when far behind
    const f = dot(e, this.F); if (f < -.6) return null;
    const k = 2 * this.s / (1 + f); return [this.X + k * dot(e, this.R), this.Y - k * dot(e, this.U)];
  }
  unproj(x, y) {
    const p = (x - this.X) / this.s, q = (this.Y - y) / this.s, r = p * p + q * q;
    return unit([0, 1, 2].map(i => 4 * p * this.R[i] + 4 * q * this.U[i] + (4 - r) * this.F[i]));
  }
  up(e) { return altOf(e) > hill(Math.atan2(e[0], e[1])) - .2; }
  limit() { // faintest magnitude on show
    const o = this.opt; let l = mix(3.6, 6.3, o.dark) + Math.max(0, Math.log2(60 / this.fov)) * .9;
    if (!o.atmo) return Math.max(l, 6.3);
    l -= 9.5 * smooth(-14, 1, BODY.Sun.altNow);
    if (BODY.Moon.altNow > 0) l -= 1.1 * BODY.Moon.lit ** 2 * o.dark;
    return l;
  }
  draw(t, twinkle) {
    this.view(); this.lim = this.limit();
    if (this.gl) this.drawGL(t, twinkle);
    if (this.dirty) { this.draw2D(); this.dirty = false; }
  }
  drawGL(t, twinkle) {
    const gl = this.gl, { width: w, height: h } = this.glc, dp = this.dpr, M = this.M, o = this.opt;
    gl.viewport(0, 0, w, h); const c = [this.X * dp, h - this.Y * dp], sun = apply(M, BODY.Sun.v), moon = apply(M, BODY.Moon.v);
    const sky = pass => {
      const { p, u } = this.pSky; gl.useProgram(p); gl.bindBuffer(gl.ARRAY_BUFFER, this.bQuad);
      const l = gl.getAttribLocation(p, 'p'); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, 2, gl.FLOAT, false, 0, 0);
      for (const [n, v] of [['F', this.F], ['R', this.R], ['U', this.U], ['sun', sun], ['moon', moon]]) gl.uniform3fv(u[n], v);
      gl.uniformMatrix3fv(u.toEq, false, M.flat()); // M's rows as columns: the transpose, which is the inverse
      gl.uniform2fv(u.c, c);
      for (const [n, v] of [['s', this.s * dp], ['moonB', BODY.Moon.lit ** 2 * smooth(-1, 12, BODY.Moon.altNow) * mix(.2, 1, smooth(2, 25, this.fov))], ['atmo', +o.atmo], ['dark', o.dark], ['pass', pass], ['mwOn', +(o.mw && !!this.mwReady)]]) gl.uniform1f(u[n], v);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    gl.disable(gl.BLEND); sky(0);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
    const { p, u } = this.pStar; gl.useProgram(p); gl.bindBuffer(gl.ARRAY_BUFFER, this.bStar);
    const lp = gl.getAttribLocation(p, 'p'), lk = gl.getAttribLocation(p, 'k');
    gl.enableVertexAttribArray(lp); gl.vertexAttribPointer(lp, 3, gl.FLOAT, false, 28, 0);
    gl.enableVertexAttribArray(lk); gl.vertexAttribPointer(lk, 4, gl.FLOAT, false, 28, 12);
    for (const [n, v] of [['F', this.F], ['R', this.R], ['U', this.U]]) gl.uniform3fv(u[n], v);
    gl.uniformMatrix3fv(u.toHor, false, [0, 1, 2].flatMap(i => [M[0][i], M[1][i], M[2][i]]));
    gl.uniform2fv(u.c, c); gl.uniform2f(u.res, w, h);
    for (const [n, v] of [['s', this.s * dp], ['lim', this.lim], ['dpr', dp], ['t', t % 1000], ['zoom', this.starZoom()], ['twk', twinkle && o.atmo ? 1 : 0]]) gl.uniform1f(u[n], v);
    gl.drawArrays(gl.POINTS, 0, STARS.length);
    gl.disableVertexAttribArray(lk);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); sky(1);
  }
  starZoom() { return clamp(1 + .22 * Math.log2(70 / this.fov), .75, 2) * clamp(this.W / 900 + .35, .8, 1.1); }

  draw2D() {
    const g = this.g, o = this.opt, M = this.M, W = this.W, H = this.H; this.hits = []; this.boxes = [];
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0); g.clearRect(0, 0, W, H); g.lineCap = 'round';
    if (!this.gl) this.fallback(g);
    const on = p => p && p[0] > -40 && p[0] < W + 40 && p[1] > -40 && p[1] < H + 40;
    const bright = o.atmo ? smooth(-8, 2, BODY.Sun.altNow) : 0;
    if (o.grid) this.grid(g);
    const hi = [].concat(this.focus?.con || []);
    for (const [id, ls] of LINES) {
      const lit = hi.includes(id); if (!lit && !o.lines) continue;
      g.strokeStyle = lit ? 'rgba(255,150,132,.85)' : `rgba(150,205,205,${.24 - .12 * bright})`; g.lineWidth = lit ? 1.6 : 1; g.beginPath();
      for (const l of ls) {
        let a = apply(M, l[0]);
        for (let i = 1; i < l.length; i++) { const b = apply(M, l[i]); this.seg(g, a, b); a = b; }
      }
      g.stroke();
    }
    // Labels are placed most important first; later ones give way.
    const label = (text, x, y, font, col, align = 'left', force) => {
      g.font = font; const w = g.measureText(text).width, bx = align === 'center' ? x - w / 2 : x, box = [bx - 3, y - 9, bx + w + 3, y + 9];
      if (!force && this.boxes.some(b => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) return false;
      this.boxes.push(box); g.textAlign = align; g.textBaseline = 'middle';
      g.lineWidth = 3; g.strokeStyle = 'rgba(3,16,22,.6)'; g.strokeText(text, x, y); g.fillStyle = col; g.fillText(text, x, y); return true;
    };
    const F1 = '15px Figtree,system-ui,sans-serif', F2 = '13px Figtree,system-ui,sans-serif';
    for (const [a, n] of [[0, 'North'], [45, 'NE'], [90, 'East'], [135, 'SE'], [180, 'South'], [225, 'SW'], [270, 'West'], [315, 'NW']]) {
      const p = this.proj([Math.sin(a * D) * .9998, Math.cos(a * D) * .9998, -.02]);
      if (on(p)) label(n, p[0], p[1] + 12, n.length > 2 ? '600 17px "Josefin Sans",Figtree,sans-serif' : F2, n.length > 2 ? '#e6f1ee' : '#a9c4c4', 'center');
    }
    const fo = this.focus;
    if (fo?.v) {
      const e = apply(M, fo.v), p = this.proj(e);
      if (on(p) && this.up(e)) {
        const r = fo.kind === 'body' ? Math.max(20, this.bodyR(BODY[fo.name]) * (fo.name === 'Saturn' ? 2.5 : 1) + 9) : fo.ring === 0 ? 0 : 20, close = fo.kind === 'body' && this.angSize(BODY[fo.name]) * this.s > 40;
        if (r && !close) { g.strokeStyle = '#ff9684'; g.lineWidth = 1.6; for (let i = 0; i < 4; i++) { g.beginPath(); g.arc(p[0], p[1], r, i * Math.PI / 2 + .3, i * Math.PI / 2 + 1.27); g.stroke(); } }
        if (fo.name && r && !close) label(fo.name, p[0] + r + 7, p[1], '600 ' + F1, '#ffb3a5', 'left', true);
      }
    }
    for (const b of BODIES) {
      const e = apply(M, b.v), p = this.proj(e); if (!on(p) || !this.up(e)) continue;
      if (b.kind === 'body' && b.name !== 'Sun' && b.name !== 'Moon' && b.mag > Math.max(this.lim + 1, 2 - 6 * bright) && fo?.name !== b.name) continue;
      const r = this.body(g, b, p); this.hits.push([p[0], p[1], b, 30]);
      if (fo?.name !== b.name) label(b.name, p[0] + r + 7, p[1], '600 ' + F1, '#fdf3e2');
    }
    const maxName = this.fov > 90 ? 1.3 : this.fov > 55 ? 2.1 : this.fov > 25 ? 3.4 : 6.5;
    for (const s of STARS) {
      if (s.mag > this.lim + .2) break;
      const e = apply(M, s.v); if (e[2] < 0) continue; const p = this.proj(e); if (!on(p) || !this.up(e)) continue;
      this.hits.push([p[0], p[1], s, 14 + Math.max(0, 3 - s.mag) * 3]);
      if (o.names && s.name && s.mag < maxName && fo?.name !== s.name) label(s.name, p[0] + 9, p[1], F2, '#c3d6d6');
    }
    if (o.names) for (const c of CONS) {
      if (this.fov > 75 && c.rank > 2) continue; const e = apply(M, c.v), p = this.proj(e); if (!on(p) || !this.up(e)) continue;
      const lit = hi.includes(c.id);
      if (label(c.name, p[0], p[1], '400 16px "Josefin Sans",Figtree,sans-serif', lit ? '#ffb3a5' : 'rgba(150,205,205,.78)', 'center')) this.hits.push([p[0], p[1], c, 26]);
    }
    if (o.deep) for (const d of DEEPS) {
      const e = apply(M, d.v), p = this.proj(e); if (!on(p) || !this.up(e) || d.mag > this.lim + 3.2) continue;
      const r = Math.max(4, d.size * D * this.s / 2), a = .45 * (1 - bright); g.save(); g.translate(...p);
      const G = g.createRadialGradient(0, 0, 0, 0, 0, r); G.addColorStop(0, `rgba(190,225,225,${a})`); G.addColorStop(1, 'rgba(150,205,210,0)');
      g.fillStyle = G; g.beginPath(); g.arc(0, 0, r, 0, 7); g.fill(); g.restore(); this.hits.push([p[0], p[1], d, 18]);
      if (o.names && this.fov < 70 && fo?.name !== d.name) label(d.name, p[0] + Math.min(r, 40) + 5, p[1], F2, '#9fd3cf');
    }
  }
  seg(g, a, b) {
    if (a[2] < .02 && b[2] < .02) return;
    if (a[2] < .02 || b[2] < .02) { const t = (.02 - a[2]) / (b[2] - a[2]), m = unit([0, 1, 2].map(i => mix(a[i], b[i], t))); if (a[2] < .02) a = m; else b = m; }
    const p = this.proj(a), q = this.proj(b); if (p && q && Math.hypot(p[0] - q[0], p[1] - q[1]) < 4000) { g.moveTo(...p); g.lineTo(...q); }
  }
  grid(g) {
    const at = (az, alt) => [Math.cos(alt * D) * Math.sin(az * D), Math.cos(alt * D) * Math.cos(az * D), Math.sin(alt * D)];
    g.strokeStyle = 'rgba(150,205,205,.16)'; g.lineWidth = 1; g.beginPath();
    for (let az = 0; az < 360; az += 30) for (let h = 0; h < 90; h += 5) this.seg(g, at(az, h), at(az, h + 5));
    for (let h = 15; h < 90; h += 15) for (let az = 0; az < 360; az += 5) this.seg(g, at(az, h), at(az + 5, h));
    g.stroke(); g.fillStyle = 'rgba(170,215,215,.7)'; g.font = '13px Figtree,sans-serif'; g.textAlign = 'center';
    for (let h = 15; h < 90; h += 15) { const p = this.proj(at(this.az, h)); if (p) g.fillText(h + '°', ...p); }
  }
  angSize(b) { const km = { Sun: 1391400, Moon: 3474.8, Mercury: 4879, Venus: 12104, Mars: 6779, Jupiter: 139820, Saturn: 116460, Uranus: 50724, Neptune: 49244 }[b.name]; return km / (b.au * 149597870.7); }
  bodyR(b) { return Math.max(this.angSize(b) * this.s / 2, b.name === 'Sun' ? 13 : b.name === 'Moon' ? 11 : clamp(3.2 - b.mag * .75, 1.6, 6)); }
  // Screen angle of the direction from body b towards a J2000 vector.
  toward(b, v, p) {
    const w = unit([0, 1, 2].map(i => b.v[i] + v[i] * 1e-3)), q = this.proj(apply(this.M, w)); return Math.atan2(q[1] - p[1], q[0] - p[0]);
  }
  body(g, b, p) {
    const r = this.bodyR(b), real = this.angSize(b) * this.s / 2, zoomed = real > 4;
    g.save(); g.translate(...p);
    if (b.name === 'Sun') { const G = g.createRadialGradient(0, 0, r * .6, 0, 0, r * 4); G.addColorStop(0, 'rgba(255,240,200,.9)'); G.addColorStop(1, 'rgba(255,220,160,0)'); g.fillStyle = G; g.beginPath(); g.arc(0, 0, r * 4, 0, 7); g.fill(); g.fillStyle = '#fffbe8'; g.beginPath(); g.arc(0, 0, r, 0, 7); g.fill(); g.restore(); return r; }
    const col = b.name === 'Moon' ? '#f1efe4' : PLANETS[b.name][1];
    if (!zoomed && b.name !== 'Moon') {
      const R = r * 4.5, G = g.createRadialGradient(0, 0, 0, 0, 0, R); G.addColorStop(0, col); G.addColorStop(.2, col + '66'); G.addColorStop(1, col + '00');
      g.fillStyle = G; g.beginPath(); g.arc(0, 0, R, 0, 7); g.fill(); g.fillStyle = '#fff'; g.beginPath(); g.arc(0, 0, r * .62, 0, 7); g.fill(); g.restore(); return r;
    }
    const ax = A.RotationAxis(b.name, this.date).north, north = this.toward(b, unit([ax.x, ax.y, ax.z]), p), S = BODY.Sun.v;
    const sunA = this.toward(b, S.map((v, i) => v - b.v[i] * dot(S, b.v)), p);
    if (b.name === 'Jupiter') this.jovian(b, p, g);
    const ring = front => {
      const B = Math.sin(b.tilt * D); g.save(); g.rotate(north + Math.PI / 2); g.lineWidth = r * .62; g.strokeStyle = 'rgba(226,205,160,.85)';
      const y = Math.max(Math.abs(B), .015); g.scale(1, y); g.beginPath(); // the near half crosses below the disc when north tips towards us
      const nearDown = b.tilt > 0; g.arc(0, 0, r * 1.88, front === nearDown ? 0 : Math.PI, front === nearDown ? Math.PI : 2 * Math.PI); g.stroke();
      g.strokeStyle = 'rgba(20,24,26,.8)'; g.lineWidth = r * .07; g.beginPath(); g.arc(0, 0, r * 1.98, front === nearDown ? 0 : Math.PI, front === nearDown ? Math.PI : 2 * Math.PI); g.stroke(); g.restore();
    };
    if (b.name === 'Saturn') ring(false);
    g.save(); g.beginPath(); g.arc(0, 0, r, 0, 7); g.clip();
    const G = g.createRadialGradient(0, 0, r * .3, 0, 0, r); G.addColorStop(0, col); G.addColorStop(1, b.name === 'Moon' ? '#d9d8cd' : '#a88f72'); g.fillStyle = G; g.fillRect(-r, -r, 2 * r, 2 * r);
    g.rotate(north + Math.PI / 2);
    if (b.name === 'Moon') { // maria as [x east-of-disc-centre, y north, rx, ry] in lunar radii
      for (const [x, y, a, c] of [[-.28, .52, .3, .25], [.27, .45, .19, .17], [.48, .14, .24, .19], [.83, .29, .08, .13], [.77, -.06, .15, .2], [.53, -.26, .11, .13], [-.62, .2, .3, .42], [-.36, -.34, .19, .16], [-.61, -.41, .1, .11], [-.15, -.2, .2, .16], [0, .82, .5, .05], [.06, .22, .09, .08]]) { // soft edge: a radial fade squeezed into an ellipse
        g.save(); g.translate(x * r, -y * r); g.scale(a * r * 1.15, c * r * 1.15); const m = g.createRadialGradient(0, 0, 0, 0, 0, 1); m.addColorStop(0, 'rgba(104,113,118,.5)'); m.addColorStop(.65, 'rgba(108,116,121,.42)'); m.addColorStop(1, 'rgba(112,120,124,0)');
        g.fillStyle = m; g.beginPath(); g.arc(0, 0, 1, 0, 7); g.fill(); g.restore();
      }
      g.fillStyle = 'rgba(255,255,250,.75)'; for (const [x, y, a] of [[-.14, -.68, .055], [-.34, .17, .045], [-.61, .14, .03], [-.67, .39, .03]]) { g.beginPath(); g.arc(x * r, -y * r, a * r, 0, 7); g.fill(); }
    } else if (b.name === 'Jupiter' || b.name === 'Saturn') {
      g.fillStyle = b.name === 'Jupiter' ? 'rgba(150,96,62,.5)' : 'rgba(165,130,80,.25)'; for (const [y, h] of [[-.34, .17], [.17, .2], [.58, .08], [-.66, .07]]) g.fillRect(-r, y * r, 2 * r, h * r);
    }
    g.restore();
    if (b.lit < .995) { // shadow: dark half plus or minus the terminator ellipse
      g.save(); g.rotate(sunA); g.fillStyle = b.name === 'Moon' ? 'rgba(10,26,34,.93)' : 'rgba(6,16,22,.95)'; g.beginPath(); g.arc(0, 0, r + .4, Math.PI / 2, Math.PI * 1.5);
      const k = 2 * b.lit - 1; g.ellipse(0, 0, Math.abs(k) * r, r + .4, 0, -Math.PI / 2, Math.PI / 2, k > 0); g.fill(); g.restore();
    }
    if (b.name === 'Saturn') ring(true);
    g.restore(); return b.name === 'Saturn' ? r * 2.3 : r;
  }
  jovian(b, p, g) {
    const back = new Date(+this.date - b.au * 499005), m = A.JupiterMoons(back), px = this.s / b.au, used = [];
    for (const [k, n] of [['io', 'Io'], ['europa', 'Europa'], ['ganymede', 'Ganymede'], ['callisto', 'Callisto']]) {
      const w = unit([b.v[0] * b.au + m[k].x, b.v[1] * b.au + m[k].y, b.v[2] * b.au + m[k].z]), q = this.proj(apply(this.M, w)), x = q[0] - p[0], y = q[1] - p[1];
      if (Math.hypot(x, y) < this.bodyR(b)) continue;
      g.fillStyle = '#fff'; g.beginPath(); g.arc(x, y, 2.4, 0, 7); g.fill();
      if (px * .003 > 25) { // two moons close together: label one below, the next to the left, then above
        const spot = [[0, 18, 'center'], [-9, 0, 'right'], [0, -14, 'center']].find(q => !used.some(u => Math.abs(u[0] - x - q[0]) < 56 && Math.abs(u[1] - y - q[1]) < 17)) || [9, 0, 'left'];
        used.push([x + spot[0], y + spot[1]]); g.fillStyle = '#d6e4e2'; g.font = '13px Figtree,sans-serif'; g.textAlign = spot[2]; g.fillText(n, x + spot[0], y + spot[1]);
      }
    }
  }
  fallback(g) { // no WebGL: flat sky, plain dots, flat ground
    const day = this.opt.atmo ? smooth(-13, 3, BODY.Sun.altNow) : 0; g.fillStyle = `rgb(${mix(4, 90, day)},${mix(16, 150, day)},${mix(24, 185, day)})`; g.fillRect(0, 0, this.W, this.H);
    for (const s of STARS) { if (s.mag > this.lim) break; const e = apply(this.M, s.v); if (e[2] < 0) continue; const p = this.proj(e); if (!p) continue; g.fillStyle = `rgb(${starColour(s.bv)})`; g.beginPath(); g.arc(p[0], p[1], clamp(2.9 - s.mag * .45, .5, 4), 0, 7); g.fill(); }
    g.fillStyle = '#06161b'; g.beginPath();
    for (let i = -90; i <= 90; i += 3) { const a = (this.az + i) * D, h = hill(a) * D, p = this.proj([Math.cos(h) * Math.sin(a), Math.cos(h) * Math.cos(a), Math.sin(h)]); if (p) g[i === -90 ? 'moveTo' : 'lineTo'](...p); }
    g.lineTo(this.W * 3, this.H * 4); g.lineTo(-this.W * 2, this.H * 4); g.fill();
  }
  pick(x, y) {
    let best = null, bd = 1e9;
    for (const [px, py, o, r] of this.hits || []) { const d = Math.hypot(px - x, py - y); if (d < r + 6) { const w = d - (o.kind === 'body' ? 14 : o.kind === 'star' ? Math.max(0, 4 - o.mag) * 2 : 0); if (w < bd) { bd = w; best = o; } } }
    return best;
  }
}
