// Mergulho 360 no Arpoador. Tudo depende só do tempo T (segundos), então a página e o vídeo saem iguais.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeVertices, mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// cardumes: menos triângulos por peixe (a textura não muda); se a biblioteca não vier, usa a malha original
const enxugar = import('https://cdn.jsdelivr.net/npm/meshoptimizer@0.22.0/meshopt_simplifier.module.js').then(async m => { await m.MeshoptSimplifier.ready; return m.MeshoptSimplifier; }).catch(() => null);
const V3 = THREE.Vector3, DUR = 40, DIVE = 11;
const $ = id => document.getElementById(id);
const phone = matchMedia('(pointer:coarse)').matches;
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = (a, b, v) => { v = clamp((v - a) / (b - a)); return v * v * (3 - 2 * v); };
let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

/* ---------- base ---------- */
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, phone ? 1.5 : 2));
$('tela').append(renderer.domElement);
const scene = new THREE.Scene(), rig = new THREE.Group();
const camera = new THREE.PerspectiveCamera(80, 1, .05, 900);
camera.rotation.order = 'YXZ'; rig.add(camera); scene.add(rig);

const SUN = new V3(.344, .803, .485).normalize();   // posição do sol na foto panorâmica
const U = { uT: { value: 0 }, uSun: { value: SUN }, uPano: { value: null }, uDeep: { value: 0 }, uUnder: { value: 0 }, uCam: { value: new V3() } };

/* ---------- mar: mesma onda em JS e GLSL ---------- */
const WAVES = [[.1, .99, .55, .085], [-.35, .94, .9, .045], [.5, .87, 1.5, .024], [-.7, .71, 2.4, .012], [.9, .44, 3.9, .006]];
const waveH = (x, z, t) => WAVES.reduce((h, [a, b, k, m]) => h + m * Math.sin((a * x + b * z) * k - Math.sqrt(9.8 * k) * t), 0) * smooth(1, -7, z);
const f = n => n.toFixed(4);
const GLSL = `
uniform float uT, uDeep, uUnder; uniform vec3 uSun, uCam; uniform sampler2D uPano;
vec3 onda(vec2 p){ float h=0.; vec2 g=vec2(0.);
${WAVES.map(([a, b, k, m]) => `{ vec2 d=vec2(${f(a)},${f(b)}); float q=dot(d,p)*${f(k)}-${f(Math.sqrt(9.8 * k))}*uT; h+=${f(m)}*sin(q); g+=${f(m * k)}*cos(q)*d; }`).join('\n')}
  float s=smoothstep(1.,-7.,p.y); return vec3(h,g)*s; }
float h21(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
float vn(vec2 p){ vec2 i=floor(p),u=fract(p); u=u*u*(3.-2.*u); return mix(mix(h21(i),h21(i+vec2(1,0)),u.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),u.x),u.y); }
float fbm(vec2 p){ return vn(p)*.5+vn(p*2.1+3.)*.28+vn(p*4.3+7.)*.14+vn(p*8.9)*.08; }
vec3 pano(vec3 d){ d=normalize(d); return texture2D(uPano, vec2(atan(d.x,-d.z)/6.2831853+.5, asin(clamp(d.y,-1.,1.))/3.1415927+.5)).rgb; }
float caus(vec2 q){ vec2 p=mod(q*1.5,6.2831853)-250., i=p; float c=1.;
  for(int n=0;n<4;n++){ float t=uT*.55*(1.-3.5/float(n+1));
    i=p+vec2(cos(t-i.x)+sin(t+i.y), sin(t-i.y)+cos(t+i.x));
    c+=1./length(vec2(p.x/(sin(i.x+t)/.005), p.y/(cos(i.y+t)/.005))); }
  c=1.17-pow(c/4.,1.4); return min(pow(abs(c),8.),3.); }
vec3 sunIn(){ return normalize(vec3(uSun.x*.75,uSun.y,uSun.z*.75)); }
vec3 corAgua(vec3 d){ vec3 c=mix(vec3(.004,.055,.075),vec3(.035,.27,.29),smoothstep(-.75,.55,d.y));
  float s=max(dot(d,sunIn()),0.); return c+vec3(.16,.36,.31)*pow(s,5.)*.7; }
vec3 cor(vec3 c){ c=max(c,0.); float l=dot(c,vec3(.25,.6,.15)); c=mix(vec3(l),c,1.18); vec3 k=clamp(c,0.,1.); return mix(c,pow(k,vec3(1.32))*1.28,.8); }
vec3 agua(vec3 col, vec3 w){ vec3 v=w-cameraPosition; float d=length(v);
  return col*exp(-d*vec3(.105,.042,.048))+corAgua(v/d)*(1.-exp(-d*.062)); }
`;

/* material iluminado que recebe cáusticas e neblina da água */
function aqua(mat, { move = '', tri = 0, sand = false, inst = false, gain = 1, pele = '' } = {}) {
  mat.onBeforeCompile = s => {
    Object.assign(s.uniforms, U, { uPh: { value: mat.userData.ph || 0 } });
    s.vertexShader = 'varying vec3 vW, vNW; varying vec4 vL; uniform float uT, uPh;\n' + (inst ? 'attribute float aPh;\n' : '') + s.vertexShader
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        { vec3 p=transformed; vL=vec4(position,objectNormal.y); float ph=${inst ? 'aPh' : 'uPh'}; ${move} transformed=p; }`)
      .replace('#include <project_vertex>', `vec4 wp=vec4(transformed,1.); vec3 nw=objectNormal;
        #ifdef USE_INSTANCING
        wp=instanceMatrix*wp; nw=mat3(instanceMatrix)*nw;
        #endif
        vW=(modelMatrix*wp).xyz; vNW=mat3(modelMatrix)*nw;
        #include <project_vertex>`);
    s.fragmentShader = 'varying vec3 vW, vNW; varying vec4 vL;\n' + GLSL + s.fragmentShader
      .replace('#include <map_fragment>', tri ? `
        { vec3 b=pow(abs(normalize(vNW)),vec3(4.)); b/=b.x+b.y+b.z; vec3 q=vW*${f(tri)};
          vec3 c=texture2D(map,q.zy).rgb*b.x+texture2D(map,q.xz).rgb*b.y+texture2D(map,q.xy).rgb*b.z;
          diffuseColor.rgb*=c*(.55+.9*fbm(vW.xz*.9+vW.y)); }`
        : sand ? `
        { vec3 a=texture2D(map,vW.xz*.42).rgb, b=texture2D(map,vW.zx*.13+.37).rgb;
          diffuseColor.rgb*=mix(a,b,.35)*(.72+.5*fbm(vW.xz*.5)); }` : '#include <map_fragment>\n' + pele)
      .replace('#include <opaque_fragment>', `#include <opaque_fragment>
        { float up=smoothstep(-.1,.8,normalize(vNW).y), dep=exp(vW.y*.13);
          gl_FragColor.rgb*=${f(gain)}*(.55+caus(vW.xz+vW.y*.35)*2.1*up*dep);
          gl_FragColor.rgb=cor(agua(gl_FragColor.rgb,vW)); }`);
  };
  mat.customProgramCacheKey = () => move + tri + sand + inst + gain + pele;
  return mat;
}

/* ---------- terreno ---------- */
const hash = (x, y, z) => { const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return s - Math.floor(s); };
function noise(x, y, z) {
  const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z), e = v => v * v * (3 - 2 * v), u = e(x - X), v = e(y - Y), w = e(z - Z);
  const L = (a, b, t) => a + (b - a) * t, c = (i, j, k) => hash(X + i, Y + j, Z + k);
  return L(L(L(c(0, 0, 0), c(1, 0, 0), u), L(c(0, 1, 0), c(1, 1, 0), u), v), L(L(c(0, 0, 1), c(1, 0, 1), u), L(c(0, 1, 1), c(1, 1, 1), u), v), w);
}
const floorY = (x, z) => Math.max(-7.5, -.25 + .15 * Math.min(z, 6)) + (noise(x * .22, 0, z * .22) - .5) * .5 * smooth(-3, -12, z);

const under = new THREE.Group(), above = new THREE.Group(); scene.add(under, above);
scene.add(new THREE.HemisphereLight(0xdff6ff, 0xa9a58c, 2.1));
const sunL = new THREE.DirectionalLight(0xfff2d8, 3.3); sunL.position.copy(SUN); scene.add(sunL);

/* ---------- câmera (a pessoa) ---------- */
const camZ = T => -1 - .88 * Math.min(T, 38) - (T > 38 ? 1.76 * (1 - Math.exp(-(T - 38) / 2)) : 0);
function camPos(T, out = new V3()) {
  const z = camZ(T), x = -.9 * Math.sin(smooth(12, 34, T) * Math.PI), fl = floorY(x, z), step = 1 - smooth(6, 10, T);
  const walk = Math.max(fl + 1.62 + Math.abs(Math.sin(T * 3.4)) * .045 * step, .24 + waveH(x, z, T) * .9);
  const swim = -1.45 - 1.25 * smooth(15, 24, T) + .7 * smooth(33, 40, T) + Math.sin(T * .9) * .07;
  const y = walk + (Math.max(swim, fl + .85) - walk) * smooth(DIVE, DIVE + 2.2, T);
  return out.set(x + Math.sin(T * 1.7) * .035 * step, y, z);
}
const END = camPos(60);

/* ---------- animais: rota por pontos [t,x,y,z] e, no fim, volta em torno do mergulhador ---------- */
function route(keys, orb) {
  const n = keys.length, at = i => keys[clamp(i, 0, n - 1)];
  return (T, o) => {
    let i = 0; while (i < n - 2 && T > keys[i + 1][0]) i++;
    const a = at(i - 1), b = at(i), c = at(i + 1), d = at(i + 2), dt = c[0] - b[0], t = clamp((T - b[0]) / dt), t2 = t * t, t3 = t2 * t;
    const p = k => { const m0 = i ? (c[k] - a[k]) / (c[0] - a[0]) * dt : c[k] - b[k], m1 = d !== c ? (d[k] - b[k]) / (d[0] - b[0]) * dt : c[k] - b[k];
      return (2 * t3 - 3 * t2 + 1) * b[k] + (t3 - 2 * t2 + t) * m0 + (3 * t2 - 2 * t3) * c[k] + (t3 - t2) * m1; };
    o.set(p(1), p(2), p(3));
    const w = smooth(36, 48, T); if (orb && w > 0) { const [r, y, sp, ph] = orb, g = T * sp + ph;
      o.lerp(new V3(END.x + r * Math.cos(g), y + Math.sin(T * .4 + ph) * .25, END.z + r * Math.sin(g)), w); }
    return o;
  };
}
const RAY_Z = -29.6, rayY = Math.max(...[-1, -.6, -.3, 0, .3, .6, 1].flatMap(x => [-.4, 0, .45].map(z => floorY(2.2 + x, RAY_Z + z) - .15 * z + Math.abs(x) * .02))) + .045;   // pousada, acompanhando a inclinação da areia
const ROUTES = {
  tartaruga: route([[12, 4.6, -1.4, -25], [16.5, 2.5, -1.7, -20.4], [20, .95, -1.95, -19.5], [24, .95, -1.75, -23.4], [28.5, .9, -1.2, -28.4], [34, -1.4, -1.1, -34.6], [40, -3, -1.5, -40.5]], [3.6, -1.7, .2, 4.2]),
  chita: route([[20, 11, -2.2, -31], [26, 4, -1.35, -28.6], [29.5, .2, -1.15, -30], [34, -3.6, -1.6, -34.4], [40, -3.4, -2.3, -43]], [5.6, -1.9, -.17, 1.2]),
  borboleta: route([[0, 2.2, rayY, RAY_Z], [28, 2.2, rayY, RAY_Z], [30, 2, rayY + .5, RAY_Z - .5], [33, .9, -3.4, -32.9], [36.4, .1, -2.85, -35.6], [40, .5, -2.7, -39.4]], [3.4, -3.6, .22, .4]),
  marimbas: route([[10, 8, -1.3, -21], [17, 2.4, -1.25, -18.3], [22, -1.6, -1.25, -21.6], [30, 1.8, -1.4, -30.5], [40, 3.4, -1.9, -38]], [4.4, -1.6, .26, 2.6]),
  corcorocas: T => new V3(4 + Math.cos(T * .2) * .7, -2.75 + Math.sin(T * .37) * .2, -30.6 + Math.sin(T * .2) * 1.6),
  garoupa: (t, v = new V3()) => v.set(-3.05 + Math.cos(t * .16) * .5, -3.35 + Math.sin(t * .23) * .12, -27.9 + Math.sin(t * .16) * 1.15),
  sarg1: T => new V3(-2.9 + Math.cos(T * .33) * .9, -1.95 + Math.sin(T * .5) * .2, -16.8 + Math.sin(T * .33) * 1.5),
  sarg2: T => new V3(-3 + Math.cos(-T * .28 + 2) * 1.2, -2.5 + Math.sin(T * .4) * .3, -34 + Math.sin(-T * .28 + 2) * 1.9),
};
{ const nado = ROUTES.borboleta; ROUTES.borboleta = (t, o) => t < 28 ? o.set(2.2, rayY, RAY_Z) : nado(t, o); }   // descansa na areia até 28 s
const INFO = {
  raia_borboleta: ['Raia-borboleta', 'Gymnura altavela', 'Criticamente ameaçada. Quatro foram filmadas no próprio Arpoador em março de 2025. Pode passar de 2 m de largura.'],
  raia_chita: ['Raia-chita', 'Aetobatus narinari', 'Comum nos mergulhos das Ilhas Cagarras, em frente a Ipanema.'],
  tartaruga_verde: ['Tartaruga-verde', 'Chelonia mydas', 'Jovens usam as Ilhas Cagarras como casa: 28 foram identificadas lá entre 2020 e 2021.'],
  sargentinho: ['Sargentinho', 'Abudefduf saxatilis', 'Listrado e curioso, vive em grupos perto das pedras das ilhas do Rio.'],
  marimba: ['Marimbá', 'Diplodus argenteus', 'Prateado, com uma mancha preta perto da cauda. Anda em cardume no costão.'],
  moreia: ['Moreia-pintada', 'Gymnothorax moringa', 'Fica nas frestas das pedras. Abre e fecha a boca para respirar, não para ameaçar.'],
  garoupa: ['Garoupa-verdadeira', 'Epinephelus marginatus', 'Moradora das tocas do costão. Ameaçada pela pesca. Nasce fêmea e pode virar macho quando cresce.'],
  frade: ['Paru ou frade', 'Pomacanthus paru', 'Registrado nas Ilhas Cagarras. Costuma nadar em dupla em volta das pedras.'],
  jaguareca: ['Jaguareçá', 'Holocentrus adscensionis', 'O olho grande é para a noite, quando sai para caçar. De dia fica perto das tocas.'],
  corcoroca: ['Corcoroca', 'Haemulon aurolineatum', 'Uma das espécies mais comuns nos arquipélagos do Rio. Anda em cardume junto das pedras.'],
  donzelinha: ['Donzelinha', 'Stegastes fuscus', 'Pequena e brava: defende o seu canteiro de algas na pedra.'],
  borboleta_listrado: ['Peixe-borboleta-listrado', 'Chaetodon striatus', 'Anda quase sempre em casal, beliscando pequenos animais nas pedras.'],
  ourico: ['Ouriço-do-mar', 'Echinometra lucunter', 'Raspa a pedra com os dentes e cava a própria toca. Cuidado onde pisa!'],
  polvo: ['Polvo-comum', 'Octopus vulgaris', 'Muda de cor e textura para sumir entre as pedras.'],
};
/* raias: boca e cinco pares de brânquias ficam na barriga */
const FENDAS = (x0, x1, z0, z1, w, boca, bw) => `if(vL.w<0.){ vec2 q=vec2(abs(vL.x),vL.z); float e=0.;
  for(int i=0;i<5;i++){ float k=float(i)/4.; vec2 c=vec2(mix(${f(x0)},${f(x1)},k),mix(${f(z0)},${f(z1)},k)), r=q-c; r.y+=r.x*.35; e=max(e,(1.-smoothstep(.0014,.0042,abs(r.y)))*(1.-smoothstep(${f(w * .7)},${f(w)},abs(r.x)))); }
  float by=vL.z-${f(boca)}+q.x*q.x*4.; e=max(e,(1.-smoothstep(.0025,.0065,abs(by)))*(1.-smoothstep(${f(bw * .8)},${f(bw)},q.x)));
  e=max(e,(1.-smoothstep(.004,.009,length((q-vec2(${f(bw * .75)},${f(boca + .025)}))*vec2(.7,1.)))));
  diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.10,.035,.03),e*.85); }`;
const PELE = {
  raia_chita: 'if(vL.w<0.) diffuseColor.rgb*=1.5; ' + FENDAS(.075, .058, .335, .215, .022, .405, .045),
  raia_borboleta: `{ float s=abs(vL.x)*2.; vec2 q=vL.xz; vec3 c;
    float m=fbm(q*22.), g=vn(q*95.), v=vn(q*46.+m*3.);
    if(vL.w>=0.){ c=mix(vec3(.085,.052,.030),vec3(.235,.155,.092),smoothstep(.1,.95,m*.6+vn(q*9.)*.4)); c*=.7+.6*g; c=mix(c,vec3(.33,.25,.17),smoothstep(.5,1.,vn(q*60.+m*2.))*.3); c*=1.-.4*smoothstep(.62,.95,vn(q*38.+7.));
      c*=1.-.22*exp(-q.x*q.x*900.); float sp=1.-smoothstep(.006,.012,length((vec2(abs(q.x),q.y)-vec2(.047,.158))*vec2(1.,.65))); c=mix(c,vec3(.012),sp);
      if(q.y<-.262&&abs(q.x)<.013) c=mix(c,vec3(.48,.40,.30),smoothstep(-.2,.35,sin(q.y*150.))*.8); }
    else { c=mix(vec3(.80,.74,.66),vec3(.62,.43,.34),smoothstep(.35,1.05,s+m*.35)*.7); c*=1.45+.25*m; }
    diffuseColor.rgb=c; } ` + FENDAS(.062, .046, .112, .012, .017, .178, .042),
};
const RAIA = { f: s => .262 - .245 * Math.pow(Math.sqrt(s * s + .0016) - .04, .86), r: s => -.248 + .185 * Math.pow(s, 1.5) };   // borda da frente e de trás do disco
const FEITOS = {   // modelos feitos por código
  raia_borboleta() {
    const NX = 96, NZ = 34, part = [], disco = cima => { const P = [], I = [];
      for (let i = 0; i <= NX; i++) { const u = i / NX * 2 - 1, s = Math.abs(u); let a = RAIA.f(s), b = RAIA.r(s); const m = (a + b) / 2, k = s > .9 ? Math.sqrt(Math.max(0, 1 - ((s - .9) / .1) ** 2)) : 1; a = m + (a - m) * k; b = m + (b - m) * k;
        for (let j = 0; j <= NZ; j++) { const v = (1 - Math.cos(j / NZ * Math.PI)) / 2, z = a + (b - a) * v, e = Math.pow(4 * v * (1 - v), .55), corpo = Math.exp(-((s / .2) ** 2)) * (.034 + .012 * Math.exp(-(((z - .17) / .07) ** 2))), h = (corpo + .013 * (1 - s * .8)) * e;
          P.push(u * .5, cima ? h : -h * .38, z); } }
      for (let i = 0; i < NX; i++) for (let j = 0; j < NZ; j++) { const a = i * (NZ + 1) + j, b = a + NZ + 1; cima ? I.push(a, a + 1, b, b, a + 1, b + 1) : I.push(a, b, a + 1, b, b + 1, a + 1); }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setIndex(I); g.computeVertexNormals();
      const n = g.attributes.normal, p = g.attributes.position; if ((n.getY((NX / 2) * (NZ + 1) + (NZ >> 1)) > 0) !== cima) { for (let i = 0; i < I.length; i += 3) [I[i], I[i + 1]] = [I[i + 1], I[i]]; g.setIndex(I); g.computeVertexNormals(); }
      return g; };
    part.push(disco(true), disco(false));
    const add = g => { g.deleteAttribute('uv'); part.push(g); };
    for (const x of [-1, 1]) { add(new THREE.SphereGeometry(.0105, 14, 10).scale(1, .85, 1.25).translate(x * .046, .043, .178)); add(new THREE.SphereGeometry(.05, 18, 10).scale(.72, .11, .95).rotateY(x * -.35).translate(x * .043, .004, -.248)); }
    add(new THREE.CylinderGeometry(.0105, .0022, .15, 10, 10).rotateX(Math.PI / 2).translate(0, .009, -.312)); add(new THREE.ConeGeometry(.0028, .034, 5).rotateX(-Math.PI / 2 + .25).translate(0, .021, -.285));
    const geo = mergeGeometries(part); return { geo, mat: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: .7, side: THREE.DoubleSide }) };
  },
  ourico() {
    const part = [new THREE.IcosahedronGeometry(.42, 2).scale(1, .68, 1)], up = new V3(0, 1, 0), n = new V3(), q = new THREE.Quaternion(); part[0].deleteAttribute('uv');
    for (let i = 0; i < 190; i++) { const y = 1 - (i + .5) / 190 * 1.55, r = Math.sqrt(1 - y * y), a = i * 2.39996, L = .46 + .22 * hash(i, 1, 2); n.set(r * Math.cos(a), y + .12, r * Math.sin(a)).normalize();
      const c = new THREE.ConeGeometry(.026, L, 4, 1, true).translate(0, L / 2, 0); c.deleteAttribute('uv'); q.setFromUnitVectors(up, n); part.push(c.applyQuaternion(q).translate(n.x * .4, n.y * .27, n.z * .4)); }
    return { geo: mergeGeometries(part.map(g => g.index ? g.toNonIndexed() : g)), mat: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: .55 }) };
  },
};
PELE.ourico = '{ float r=length(vL.xyz); diffuseColor.rgb=mix(vec3(.016,.010,.014),vec3(.10,.030,.034),smoothstep(.45,1.,r)); }';
const FISH = 'float s=.5-p.z; p.x+=sin(uT*9.+ph-s*5.)*(.012+.085*s*s);';
const WING = (w, a) => `float a=abs(p.x); p.y+=sin(uT*${f(w)}+ph-a*3.2)*pow(a,1.5)*${f(a)};`;
const MOVES = {
  sargentinho: FISH, marimba: FISH, frade: FISH, corcoroca: FISH, donzelinha: FISH, borboleta_listrado: FISH, jaguareca: FISH,
  garoupa: 'float s=.5-p.z; p.x+=sin(uT*3.2+ph-s*4.)*(.008+.06*s*s);', ourico: 'p+=normalize(p+vec3(.001))*0.+vec3(sin(uT*.9+ph+p.y*4.),0.,cos(uT*.7+ph*2.+p.x*4.))*.035*smoothstep(.45,1.,length(p));', raia_chita: WING(2.3, .62),
  raia_borboleta: `float a=abs(p.x), on=smoothstep(27.5,30.,uT); p.y+=sin(uT*2.1-a*3.2)*pow(a,1.5)*mix(.05,.6,on);`,
  tartaruga_verde: 'float a=abs(p.x), m=smoothstep(.2,.5,a)*step(-.1,p.z); p.y+=sin(uT*2.)*m*.26; p.z-=cos(uT*2.)*m*.12;',
  moreia: 'p.x+=sin(uT*1.4-p.z*3.)*.045*smoothstep(-.1,.5,p.z); p.y+=sin(uT*.9)*.03*smoothstep(.1,.5,p.z);',
  polvo: 'float r=length(p.xz); p.y+=sin(uT*1.3+atan(p.z,p.x)*3.)*.035*smoothstep(.12,.5,r); p*=1.+.02*sin(uT*1.8)*(1.-smoothstep(0.,.3,r));',
};
const hot = [];   // o que dá para clicar: {pos, r, id}
const tick = [];  // funções chamadas a cada quadro
const loader = new GLTFLoader();
async function animal(id) {
  if (FEITOS[id]) return FEITOS[id]();
  const g = (await loader.loadAsync(`${id}.glb`)).scene; g.updateMatrixWorld(true);
  let m; g.traverse(o => { if (o.isMesh) m = o; });
  const geo = new THREE.BufferGeometry().setIndex(m.geometry.index);
  for (const k of ['position', 'normal', 'uv']) { const a = m.geometry.attributes[k], n = a.itemSize, F = new Float32Array(a.count * n);
    for (let i = 0; i < a.count; i++) for (let c = 0; c < n; c++) F[i * n + c] = a.getComponent(i, c); geo.setAttribute(k, new THREE.BufferAttribute(F, n)); }
  geo.applyMatrix4(m.matrixWorld);
  if (!['raia_chita', 'tartaruga_verde', 'polvo'].includes(id))          // nariz em +Z, costas em +Y
    geo.rotateY(-Math.PI / 2);
  geo.center();
  const mat = new THREE.MeshStandardMaterial({ map: m.material.map, roughness: .62, metalness: 0, side: THREE.DoubleSide });
  return { geo, mat };
}
const A = new V3(), B = new V3(), Q = new V3(), M = new THREE.Object3D();
function aim(o, fn, T, maxPitch = .6) {
  fn(T, A).x; o.position.copy(A); fn(T + .12, B); Q.subVectors(B, A);
  const h = Math.hypot(Q.x, Q.z);
  if (h > 1e-3) { o.rotation.set(-clamp(Math.atan2(Q.y, h), -maxPitch, maxPitch), Math.atan2(Q.x, Q.z), 0, 'YXZ'); }
}
async function solo(id, routeFn, size, { lag = 0, off = [0, 0, 0], bank = 0, pouso = 0 } = {}) {
  const { geo, mat } = await cache(id), mm = mat.clone(); mm.map = mat.map; mm.userData = { ph: lag };
  const o = new THREE.Mesh(geo, aqua(mm, { move: MOVES[id], gain: 1.5, pele: PELE[id] })); o.scale.setScalar(size); o.frustumCulled = false; under.add(o);
  const h = { pos: o.position, r: size * .5, id }; hot.push(h);
  tick.push(T => { const fn = (t, v) => routeFn(t - lag, v).add(M.position.set(...off)); aim(o, fn, T);
    if (bank) { const y0 = o.rotation.y; fn(T + .7, A); fn(T + .82, B); const dy = Math.atan2(Math.sin(Math.atan2(B.x - A.x, B.z - A.z) - y0), Math.cos(Math.atan2(B.x - A.x, B.z - A.z) - y0)); o.rotation.z = -clamp(dy * bank, -.5, .5); }
    if (pouso && T < pouso + 2.5) {   // deitada na areia, já virada para onde vai sair, e decolagem suave
      const k = smooth(pouso, pouso + 2.5, T); if (T < pouso + .1) { routeFn(pouso + .1, A); routeFn(pouso + .4, B); o.rotation.y = Math.atan2(B.x - A.x, B.z - A.z); }
      const y = o.rotation.y, mix = (a, b) => a + (b - a) * k; o.rotation.set(mix(-Math.atan(.15 * Math.cos(y)), T < pouso ? 0 : o.rotation.x), y, mix(Math.atan(-.15 * Math.sin(y)), T < pouso + .1 ? 0 : o.rotation.z), 'YXZ'); } });
  return o;
}
async function school(id, routeFn, n, size, [rx, ry, rz], casa = null, amp = .22) {   // casa: um ponto fixo por peixe, junto da pedra
  const { geo, mat } = await cache(id), g = geo.clone(), F = [], S = await enxugar, alvo = 3 * Math.round((size > .3 ? 7000 : 3600) * (phone ? .65 : 1));
  if (S && g.index && g.index.count > alvo) { const [ix] = S.simplify(new Uint32Array(g.index.array), g.attributes.position.array, 3, alvo, .02); g.setIndex(new THREE.BufferAttribute(ix, 1)); (window.malhas ||= {})[id] = ix.length / 3; }
  for (let i = 0; i < n; i++) { let x, y, z; do { x = rnd() * 2 - 1; y = rnd() * 2 - 1; z = rnd() * 2 - 1; } while (x * x + y * y + z * z > 1);
    F.push({ o: casa ? casa[i] : new V3(x * rx, y * ry, z * rz), ph: rnd() * 6.3, s: size * (.75 + rnd() * .5), w: .4 + rnd() * .5 }); if (casa) hot.push(F[i].h = { pos: new V3().copy(casa[i]), r: size * .7, id }); }
  g.setAttribute('aPh', new THREE.InstancedBufferAttribute(new Float32Array(F.map(q => q.ph)), 1));
  const im = new THREE.InstancedMesh(g, aqua(mat.clone(), { move: MOVES[id], inst: true, gain: 1.45 }), n); im.frustumCulled = false; under.add(im);
  const c = new V3(), hp = { pos: c, r: Math.max(rx, rz) * .7, id }; if (!casa) hot.push(hp);
  tick.push(T => { routeFn(T, c.set(0, 0, 0)).x; c.copy(routeFn(T, new V3()));
    F.forEach((q, i) => {
      aim(M, (t, v) => { v.copy(routeFn(t, v)); return v.set(v.x + q.o.x + Math.sin(t * q.w + q.ph) * amp, v.y + q.o.y + Math.sin(t * q.w * .8 + q.ph * 2) * amp * .55, v.z + q.o.z + Math.cos(t * q.w + q.ph) * amp); }, T, .35); if (q.h) q.h.pos.copy(M.position);
      M.scale.setScalar(q.s); M.updateMatrix(); im.setMatrixAt(i, M.matrix); });
    M.scale.setScalar(1); im.instanceMatrix.needsUpdate = true; });
}
const store = {}; const cache = id => store[id] ||= animal(id);

/* ---------- montagem ---------- */
const texL = new THREE.TextureLoader();
const tex = async (u, rep) => { const t = await texL.loadAsync(u); t.colorSpace = THREE.SRGBColorSpace;
  if (rep) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; } else { t.generateMipmaps = false; t.minFilter = THREE.LinearFilter; t.wrapS = THREE.RepeatWrapping; } return t; };
const shader = (vs, fs, o = {}) => new THREE.ShaderMaterial({ uniforms: U, vertexShader: vs, fragmentShader: GLSL + fs + '\n', ...o });
const DIRV = 'varying vec3 vD; void main(){ vD=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }';
const OUT = '\n#include <colorspace_fragment>\n';

const PEDRAS = [];
async function build() {
  let done = 0; const total = 3 + Object.keys(INFO).length, step = p => p.then(v => { $('carga').style.width = ++done / total * 100 + '%'; return v; });
  const [pano, rockT, sandT] = await Promise.all([step(tex('pano.jpg')), step(tex('rocha.jpg', 1)), step(tex('areia.jpg', 1))]);
  U.uPano.value = pano;
  await Promise.all(Object.keys(INFO).map(id => step(cache(id))));

  // céu fotográfico (fora d'água) e fundo azul-esverdeado com raios de sol (dentro)
  const far = new THREE.SphereGeometry(800, 48, 32);
  const sky = new THREE.Mesh(far, shader(DIRV, `varying vec3 vD; void main(){ gl_FragColor=vec4(pano(vD),1.);${OUT}}`, { side: THREE.BackSide, depthWrite: false }));
  const deep = new THREE.Mesh(far, shader(DIRV, `varying vec3 vD; void main(){ vec3 d=normalize(vD), s=sunIn(); vec3 c=corAgua(d);
    vec3 a=normalize(cross(s,vec3(1,0,0))), b=cross(s,a); float g=atan(dot(d,a),dot(d,b));
    vec2 k=vec2(cos(g),sin(g)); float r=vn(k*3.2+uT*.16)*vn(k*8.+4.-uT*.21); c+=vec3(.12,.34,.32)*r*smoothstep(-.35,.8,dot(d,s))*smoothstep(-.02,.45,d.y)*.55; c=cor(c);
    gl_FragColor=vec4(c,1.);${OUT}}`, { side: THREE.BackSide, depthWrite: false }));
  sky.renderOrder = deep.renderOrder = -10; above.add(sky); under.add(deep);
  tick.push(() => { sky.position.copy(rig.position); deep.position.copy(rig.position); });

  // superfície: grade polar que acompanha a câmera
  const P = [], I = [], R = 110, S = 160; P.push(0, 0, 0);
  for (let i = 1; i <= R; i++) for (let j = 0; j < S; j++) { const r = .12 * Math.pow(1.083, i) - .1 + i * .03, a = j / S * 6.2831853; P.push(r * Math.cos(a), 0, r * Math.sin(a)); }
  for (let j = 0; j < S; j++) I.push(0, 1 + (j + 1) % S, 1 + j);
  for (let i = 0; i < R - 1; i++) for (let j = 0; j < S; j++) { const a = 1 + i * S + j, b = 1 + i * S + (j + 1) % S, c = a + S, d = b + S; I.push(a, b, c, b, d, c); }
  const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); sg.setIndex(I);
  const sea = new THREE.Mesh(sg, shader(GLSL.replace(/vec3 pano[\s\S]*/, '') + `varying vec3 vW; void main(){ vec4 w=modelMatrix*vec4(position,1.); float r=length(w.xz-uCam.xz);
      w.y+=onda(w.xz).x*(1.-smoothstep(60.,160.,r)); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
    `varying vec3 vW; void main(){
      vec3 to=vW-cameraPosition; float dist=length(to); vec3 V=to/dist; vec3 o=onda(vW.xz); float fd=1./(1.+dist*.12);
      vec2 q=vW.xz*3.2+vec2(uT*.35,uT*.5); float e=.12; float n0=fbm(q); vec2 g=vec2(fbm(q+vec2(e,0.))-n0,fbm(q+vec2(0.,e))-n0)/e;
      vec3 N=normalize(vec3(-o.y,1.,-o.z)*vec3(1.6,1.,1.6)+vec3(-g.x,0.,-g.y)*.22*fd); vec3 c;
      if(uUnder<.5){
        float praia=vW.z+fbm(vW.xz*.8+uT*.12)*1.6-1.; if(praia>0.) discard;
        vec3 b=V+vec3(N.x,0.,N.z)*.22; b.y=min(b.y,-.006); vec3 foto=pano(b);
        float face=max(dot(-V,N),0.), fr=.03+.97*pow(1.-face,5.); vec3 r=reflect(V,N); r.y=abs(r.y)+.02;
        vec3 corpo=mix(vec3(.012,.13,.14),vec3(.05,.34,.30),clamp(.45+o.x*2.6+face*.25,0.,1.));
        corpo=mix(corpo,foto,.25); vec3 mar=mix(corpo,min(pano(r),vec3(.55,.68,.8)),fr*.85);
        float perto=smoothstep(70.,14.,dist); c=mix(foto,mar,uDeep*perto);
        float esp=smoothstep(.62,.8,fbm(vW.xz*2.4+vec2(0.,uT*.5))+smoothstep(-1.4,0.,praia)*.45+smoothstep(.09,.17,o.x)*.18);
        esp*=smoothstep(.36,.66,fbm(vW.xz*8.+uT*.3))*.8+.12; c=mix(c,vec3(.80,.89,.90),esp*.75*uDeep*perto);
        c+=vec3(1.,.95,.85)*pow(max(dot(r,uSun),0.),160.)*1.1*smoothstep(.56,.74,vn(vW.xz*26.+uT*2.)*.6+vn(vW.xz*57.-uT*3.)*.4)*(.2+.8*uDeep);
      } else {
        vec3 n=-N; vec3 t=refract(V,n,1.33); float cs=max(dot(-V,n),0.);
        vec3 tir=corAgua(reflect(V,n))*1.15+vec3(.03,.10,.09)*n0;
        if(dot(t,t)<.01) c=tir; else { t.y=abs(t.y)+.01; float fr=.02+.98*pow(1.-clamp(t.y,0.,1.),5.); c=mix(pano(t)*vec3(.72,.98,.96)*1.12,tir,fr);
          c+=vec3(1.,.97,.85)*pow(max(dot(normalize(t),uSun),0.),90.)*3.; }
        c=cor(agua(c,vW));
      }
      gl_FragColor=vec4(c,1.);${OUT}}`, { side: THREE.DoubleSide }));
  sea.frustumCulled = false; scene.add(sea);
  tick.push(() => sea.position.set(rig.position.x, 0, rig.position.z));

  // areia
  const fg = new THREE.PlaneGeometry(110, 100, 220, 200).rotateX(-Math.PI / 2).translate(0, 0, -34), fp = fg.attributes.position;
  for (let i = 0; i < fp.count; i++) fp.setY(i, floorY(fp.getX(i), fp.getZ(i)));
  fg.computeVertexNormals();
  under.add(new THREE.Mesh(fg, aqua(new THREE.MeshStandardMaterial({ map: sandT, roughness: 1 }), { sand: true, gain: .95 })));

  // pedras do costão (à esquerda, do lado da Pedra do Arpoador)
  const rocks = PEDRAS, rm = aqua(new THREE.MeshStandardMaterial({ map: rockT, roughness: .95 }), { tri: .55, gain: 1.1 });
  const rock = (x, z, r, sy = .7, dy = 0, det = phone ? 14 : 22) => {
    let g = new THREE.IcosahedronGeometry(1, det); g.deleteAttribute('uv'); g.deleteAttribute('normal'); g = mergeVertices(g, 1e-4);
    const p = g.attributes.position, k = rnd() * 90, v = new V3();
    for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); const n = noise(v.x * 1.3 + k, v.y * 1.3, v.z * 1.3) * .62 + noise(v.x * 3.4 + k, v.y * 3.4, v.z * 3.4) * .24 + noise(v.x * 9 + k, v.y * 9, v.z * 9) * .07;
      v.multiplyScalar(.62 + n * .8); p.setXYZ(i, v.x * r, v.y * r * sy, v.z * r * (.85 + rnd() * 0)); }
    g.computeVertexNormals(); const m = new THREE.Mesh(g, rm); m.position.set(x, floorY(x, z) + dy, z); m.rotation.y = rnd() * 6; m.updateMatrixWorld(true); under.add(m); m.userData.r = [r, r * sy]; rocks.push(m); return m;
  };
  for (const [x, z, r, s] of [[-10, -13, 4.6, .55], [-11, -20, 5.6, .62], [-10.5, -28, 5.8, .68], [-11.5, -37, 6.6, .7], [-9, -46, 5.5, .7], [10, -44, 4, .6]]) rock(x, z, r, s, -.4);
  for (const [x, z, r] of [[-4.6, -15.6, 1.25], [-5.4, -18, 1.5], [-3, -24.5, .55], [-5.2, -26.4, 1.5], [-4.4, -31, 1.2], [-5.4, -34.5, 1.7], [-3.6, -38.6, 1.1], [4.6, -19, .7], [6.5, -27, 1.2], [5.4, -35, 1], [1.6, -42, 1.3], [7.6, -33, .8], [-1.9, -13.6, .4], [2.6, -14.8, .35]]) rock(x, z, r, .75, 0, phone ? 9 : 14);
  const rMor = rock(-3.1, -21, 1.05, .8), rPol = rock(3, -25.2, .85, .7);
  const ray = new THREE.Raycaster(), topOf = (m, x, z) => { ray.set(new V3(x, 5, z), new V3(0, -1, 0)); const h = ray.intersectObject(m)[0]; return h ? h.point.y : floorY(x, z); };

  // algas balançando nas pedras
  const bg = new THREE.PlaneGeometry(.04, 1, 1, 5).translate(0, .5, 0), bp = bg.attributes.position;
  for (let i = 0; i < bp.count; i++) bp.setX(i, bp.getX(i) * (1 - bp.getY(i) * .75));
  const N = phone ? 1100 : 3800, alg = new THREE.InstancedMesh(bg, aqua(new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: .9 }), {
    inst: true, move: 'float k=p.y*p.y; p.x+=(sin(uT*1.1+ph)*.35+sin(uT*.6+ph*.3)*.25)*k; p.z+=cos(uT*.9+ph*1.7)*.2*k;' }), N);
  const nv = new V3(), pv = new V3(), col = new THREE.Color(), phs = new Float32Array(N); let k = 0, tries = 0;
  while (k < N && tries++ < 90000) { const m = rocks[Math.floor(rnd() * rocks.length)], g = m.geometry, i = Math.floor(rnd() * g.attributes.position.count);
    nv.fromBufferAttribute(g.attributes.normal, i); if (nv.y < .35) continue; pv.fromBufferAttribute(g.attributes.position, i).applyMatrix4(m.matrixWorld);
    if (pv.y > -.7 || pv.y < floorY(pv.x, pv.z) || noise(pv.x * 1.4, pv.y, pv.z * 1.4) < .48) continue;
    if (Math.hypot(pv.x + 3.1, pv.z + 21) < .8 || Math.hypot(pv.x - 3, pv.z + 25.2) < .7) continue;
    M.position.copy(pv); M.rotation.set((rnd() - .5) * .7, rnd() * 6, (rnd() - .5) * .7); const h = .12 + rnd() * .3; M.scale.set(.6 + rnd() * .6, h, 1); M.updateMatrix(); alg.setMatrixAt(k, M.matrix);
    alg.setColorAt(k, col.setHSL(.09 + rnd() * .1, .5, .16 + rnd() * .14)); phs[k] = pv.x + pv.z + rnd(); k++; }
  M.scale.setScalar(1); M.rotation.set(0, 0, 0); alg.count = k; bg.setAttribute('aPh', new THREE.InstancedBufferAttribute(phs, 1)); alg.frustumCulled = false; under.add(alg);

  // partículas em suspensão e bolhas
  const sn = phone ? 500 : 1100, sp = new Float32Array(sn * 3).map(() => rnd());
  const pg = new THREE.BufferGeometry(); pg.setAttribute('position', new THREE.BufferAttribute(sp, 3));
  const snow = new THREE.Points(pg, shader(`uniform float uT; uniform vec3 uCam; varying float vA; void main(){ vec3 p=mod(position*14.+vec3(sin(uT*.2+position.y*9.)*.3,-uT*.03,uT*.05)-uCam,14.)-7.+uCam;
      vec4 m=viewMatrix*vec4(p,1.); gl_Position=projectionMatrix*m; float d=length(m.xyz); gl_PointSize=min((4.+position.x*5.)*projectionMatrix[1][1]/d,5.); vA=smoothstep(7.,2.,d)*smoothstep(.2,.8,d)*step(p.y,-.05); }`,
    `varying float vA; void main(){ float r=length(gl_PointCoord-.5); gl_FragColor=vec4(.45,.75,.72,vA*.34*smoothstep(.5,.1,r)); }`, { transparent: true, depthWrite: false }));
  snow.frustumCulled = false; under.add(snow);
  const bs = [], bt = []; const puff = (t0, dur, n, sprd, fr = .35) => { for (let i = 0; i < n; i++) { const t = t0 + rnd() * dur, c = camPos(t); bs.push(c.x + (rnd() - .5) * sprd, c.y - .35 + (rnd() - .5) * sprd * .6, c.z - fr + (rnd() - .5) * sprd); bt.push(t, .3 + rnd() * rnd()); } };
  puff(DIVE + .4, 1.4, 420, 2.8, 1.5); [18.5, 25.5, 32.5, 39].forEach(t => puff(t, 1.1, 34, .35));
  const bgx = new THREE.BufferGeometry(); bgx.setAttribute('position', new THREE.Float32BufferAttribute(bs, 3)); bgx.setAttribute('aB', new THREE.Float32BufferAttribute(bt, 2));
  const bub = new THREE.Points(bgx, shader(`uniform float uT; attribute vec2 aB; varying float vA; void main(){ float l=uT-aB.x; vec3 p=position; p.y+=l*(.28+aB.y*.45); p.x+=sin(l*5.+position.z*40.)*.035; p.z+=cos(l*4.+position.x*40.)*.035;
      vec4 m=viewMatrix*vec4(p,1.); gl_Position=projectionMatrix*m; gl_PointSize=min(aB.y*34.*projectionMatrix[1][1]/length(m.xyz),70.); vA=step(0.,l)*step(p.y,-.05)*smoothstep(.12,.4,length(m.xyz))*step(l,9.); }`,
    `varying float vA; void main(){ vec2 q=gl_PointCoord-.5; float r=length(q)*2.; if(r>1.||vA<.01) discard; float a=.10+.55*smoothstep(.6,.96,r)+.9*smoothstep(.24,.05,length(q-vec2(-.16,-.18))); gl_FragColor=vec4(vec3(.62,.93,.92),a*vA*.8);${OUT}}`, { transparent: true, depthWrite: false }));
  bub.frustumCulled = false; under.add(bub);

  // espuma no rosto na hora do mergulho
  const foam = new THREE.Mesh(new THREE.SphereGeometry(.25, 32, 24), shader(DIRV, `varying vec3 vD; void main(){ vec3 d=normalize(vD); float e=smoothstep(${f(DIVE + .15)},${f(DIVE + .6)},uT)*(1.-smoothstep(${f(DIVE + .7)},${f(DIVE + 2)},uT)); e*=.7;
    vec2 q=vec2(atan(d.x,-d.z)*2.6,d.y*4.-uT*2.4); q.x+=vn(q*1.5+uT)*.6; float n=fbm(q*1.3)*.6+fbm(q*3.1+9.)*.5; float a=smoothstep(1.-e*1.05,1.35-e*1.05,n+.12*e);
    gl_FragColor=vec4(mix(vec3(.30,.66,.66),vec3(.92,.98,.98),n),a*step(.001,e)*.95);${OUT}}`, { side: THREE.BackSide, transparent: true, depthTest: false, depthWrite: false }));
  foam.renderOrder = 20; scene.add(foam); tick.push(T => { foam.position.copy(rig.position); foam.visible = T > DIVE && T < DIVE + 2.8; });

  // bichos
  const n = phone ? .45 : 1;
  await solo('tartaruga_verde', ROUTES.tartaruga, .85, { bank: .7 });
  await solo('raia_chita', ROUTES.chita, 1.9, { bank: .8 });
  await solo('raia_chita', ROUTES.chita, 1.55, { lag: 1.3, off: [1.3, -.45, .5], bank: .8 });
  await solo('raia_borboleta', ROUTES.borboleta, 2, { bank: .6, pouso: 28 });
  await school('sargentinho', ROUTES.sarg1, Math.round(22 * n), .19, [1.5, .7, 1.7]);
  await school('sargentinho', ROUTES.sarg2, Math.round(16 * n), .2, [1.3, .7, 1.5]);
  await school('marimba', ROUTES.marimbas, Math.round(26 * n), .28, [1.5, .6, 1.9]);
  const still = async (id, m, x, z, size, ry, up) => { const { geo, mat } = await cache(id), o = new THREE.Mesh(geo, aqua(mat.clone(), { move: MOVES[id], gain: 1.5 }));
    o.scale.setScalar(size); o.position.set(x, topOf(m, x, z) + up, z); o.rotation.y = ry; o.frustumCulled = false; under.add(o); hot.push({ pos: o.position, r: size * .5, id }); };
  await still('moreia', rMor, -3.05, -20.9, 1.15, 1.1, .07);
  await still('polvo', rPol, 3, -25.2, .8, -1.2, .05);

  // moradores das pedras: cada um tem o seu canto, do lado virado para o mergulhador
  const canto = (n, dist, lo, hi, zs = [-14, -43]) => { const o = []; let k = 0; while (o.length < n && k++ < 20000) { const m = rocks[Math.floor(rnd() * rocks.length)], g = m.geometry, i = Math.floor(rnd() * g.attributes.position.count);
    nv.fromBufferAttribute(g.attributes.normal, i).transformDirection(m.matrixWorld); pv.fromBufferAttribute(g.attributes.position, i).applyMatrix4(m.matrixWorld);
    if (nv.y < lo || nv.y > hi || nv.x * -Math.sign(pv.x) < .1 || Math.abs(pv.x) > 7.5 || pv.z > zs[0] || pv.z < zs[1]) continue; const p = pv.clone().addScaledVector(nv, dist);
    if (p.y > -.8 || p.y < floorY(p.x, p.z) + .2 || Math.abs(p.x) < 1.3 || o.some(q => q.distanceTo(p) < dist * 1.6) || rocks.some(r => { const [a, b] = r.userData.r; return Math.hypot((p.x - r.position.x) / a, (p.y - r.position.y) / b, (p.z - r.position.z) / a) < 1; })) continue; o.push(p); } return o; };
  const zero = (t, v) => v.set(0, 0, 0), peixes = async (id, n, size, dist, amp, lo = -.1, hi = .95, par = 0) => { let c = canto(n, dist, lo, hi); if (par) c = c.flatMap(p => [p, p.clone().add(new V3(.12, par, .25))]); if (c.length) await school(id, zero, c.length, size, [1, 1, 1], c, amp); };
  await peixes('donzelinha', phone ? 9 : 16, .14, .32, .15);
  await peixes('jaguareca', phone ? 4 : 7, .27, .42, .14, -.3, .6);
  await peixes('borboleta_listrado', phone ? 2 : 4, .17, .5, .24, 0, .95, .1);
  await peixes('frade', phone ? 1 : 2, .38, .8, .42, 0, .8, .18);
  await school('corcoroca', ROUTES.corcorocas, Math.round(26 * n), .21, [1, .5, 1.5]);
  await solo('garoupa', ROUTES.garoupa, .85);

  // ouriços agarrados nas pedras, em grupos
  { const { geo, mat } = await cache('ourico'), N = phone ? 60 : 130, g = geo.clone(), im = new THREE.InstancedMesh(g, aqua(mat, { move: MOVES.ourico, pele: PELE.ourico, inst: true, gain: 1.7 }), N), ph = new Float32Array(N), up = new V3(0, 1, 0), pts = []; let k = 0, c = 0;
    while (k < N && c++ < 90000) { const m = rocks[Math.floor(rnd() * rocks.length)], a = m.geometry.attributes, i = Math.floor(rnd() * a.position.count);
      nv.fromBufferAttribute(a.normal, i).transformDirection(m.matrixWorld); pv.fromBufferAttribute(a.position, i).applyMatrix4(m.matrixWorld);
      if (nv.y < -.1 || pv.z > -13 || Math.abs(pv.x) > 8 || pv.y > -.9 || pv.y < floorY(pv.x, pv.z) + .05 || noise(pv.x * 1.7 + 9, pv.y * 1.7, pv.z * 1.7) < .57) continue;
      if (Math.hypot(pv.x + 3.1, pv.z + 21) < .75 || Math.hypot(pv.x - 3, pv.z + 25.2) < .65) continue; const s = .065 + rnd() * .055; if (pts.some(q => q.distanceTo(pv) < s * 1.5)) continue;
      M.position.copy(pv).addScaledVector(nv, s * .12); M.quaternion.setFromUnitVectors(up, nv); M.rotateY(rnd() * 6); M.scale.setScalar(s); M.updateMatrix(); im.setMatrixAt(k, M.matrix); ph[k++] = rnd() * 6; const w = pv.clone(); pts.push(w); hot.push({ pos: w, r: s * .6, id: 'ourico' }); }
    M.scale.setScalar(1); M.rotation.set(0, 0, 0); im.count = k; g.setAttribute('aPh', new THREE.InstancedBufferAttribute(ph, 1)); im.frustumCulled = false; under.add(im); window.ouricos = k; }
}

/* ---------- plaquinha com o nome do animal ---------- */
const card = document.createElement('canvas'); card.width = 1024; card.height = 400;
const cardT = new THREE.CanvasTexture(card); cardT.colorSpace = THREE.SRGBColorSpace;
const label = new THREE.Sprite(new THREE.SpriteMaterial({ map: cardT, transparent: true, depthTest: false })); label.renderOrder = 30; label.visible = false; scene.add(label);
let picked = null, pickedAt = 0;
function show(h) {
  picked = h; pickedAt = performance.now(); if (!h) { label.visible = false; return; }
  const [n, s, d] = INFO[h.id], c = card.getContext('2d'); c.clearRect(0, 0, 1024, 400); c.fillStyle = 'rgba(3,38,46,.86)'; c.beginPath(); c.roundRect(0, 0, 1024, 400, 36); c.fill();
  c.fillStyle = '#ffd23f'; c.font = '700 74px Archivo, sans-serif'; c.fillText(n, 48, 100); c.fillStyle = '#bfe9e6'; c.font = 'italic 42px Archivo, sans-serif'; c.fillText(s, 48, 160);
  c.fillStyle = '#fff'; c.font = '40px Archivo, sans-serif'; let y = 228, l = ''; for (const w of d.split(' ')) { if (c.measureText(l + w).width > 920) { c.fillText(l, 48, y); y += 52; l = ''; } l += w + ' '; } c.fillText(l, 48, y);
  cardT.needsUpdate = true; label.visible = true; $('aviso').textContent = `${n} (${s}). ${d}`;
}
const rc = new THREE.Raycaster(), sph = new THREE.Sphere();
function pick(r) { if (!U.uUnder.value) return null; let best = null, bd = 16; for (const h of hot) { const d = h.pos.distanceTo(rig.position); if (d < bd && r.ray.intersectsSphere(sph.set(h.pos, h.r * 1.1 + .1))) { best = h; bd = d; } } return best; }

/* ---------- quadro no tempo T ---------- */
// solto = instante em que a pessoa assumiu o nado: o passeio guiado para ali, os bichos continuam
const free = new V3(); let T = 0, solto = null; const guiar = () => { free.set(0, 0, 0); solto = null; };
function update(t) {
  camPos(solto ?? t, rig.position).add(free); if (solto != null && solto < DUR) rig.position.y += Math.sin((t - solto) * .9) * .06;
  if (solto != null) { rig.position.y = clamp(rig.position.y, floorY(rig.position.x, rig.position.z) + .5, -.45); }
  U.uT.value = t; U.uCam.value.copy(rig.position); U.uDeep.value = smooth(1.5, 8, t);
  const inW = rig.position.y < waveH(rig.position.x, rig.position.z, t) - .02; U.uUnder.value = inW ? 1 : 0; under.visible = inW; above.visible = !inW;
  for (const fn of tick) fn(t);
}

/* ---------- som (gerado, sem arquivos) ---------- */
function soundtrack(ac, t0 = 0, dest = ac.destination) {   // t0 = posição do filme ao começar a tocar
  const now = ac.currentTime, at = t => Math.max(now, now + t - t0), out = ac.createGain(); out.gain.value = .9; out.connect(dest);
  const nb = ac.createBuffer(2, ac.sampleRate * 6, ac.sampleRate); for (let c = 0; c < 2; c++) { const d = nb.getChannelData(c); let b = 0; for (let i = 0; i < d.length; i++) { b = b * .97 + (Math.random() * 2 - 1) * .1; d[i] = b * 2.2 + (Math.random() * 2 - 1) * .12; }
    for (let i = 0; i < 4000; i++) d[d.length - 4000 + i] = d[d.length - 4000 + i] * (1 - i / 4000) + d[i] * (i / 4000); }
  const loop = (type, fr, keys, q = .7) => { const s = ac.createBufferSource(); s.buffer = nb; s.loop = true; const fl = ac.createBiquadFilter(); fl.type = type; fl.frequency.value = fr; fl.Q.value = q; const g = ac.createGain();
    let v = keys[0][1]; for (const [k, x] of keys) if (k <= t0) v = x; g.gain.setValueAtTime(v, now); for (const [k, x] of keys) if (k > t0) g.gain.linearRampToValueAtTime(x, at(k)); s.connect(fl).connect(g).connect(out); s.start(now); return fl; };
  loop('lowpass', 2600, [[0, .18], [2, .4], [4, .16], [6.5, .42], [8.5, .18], [10.6, .5], [DIVE + .5, .6], [DIVE + .9, 0]]);
  loop('highpass', 2400, [[0, .1], [2.2, .3], [4.5, .08], [6.7, .32], [9, .1], [DIVE + .2, .7], [DIVE + .8, .1], [DIVE + 1.1, 0]]);
  loop('lowpass', 210, [[0, 0], [DIVE + .3, 0], [DIVE + .8, 1.5], [15, .85], [DUR, .85]]);
  loop('bandpass', 520, [[0, 0], [DIVE + .3, 0], [DIVE + .8, .9], [DIVE + 3, .08], [DUR, .08]], 1.4);
  const blip = (t, v) => { if (t < t0) return; const o = ac.createOscillator(), g = ac.createGain(), fr = 260 + Math.random() * 620, a = at(t); o.frequency.setValueAtTime(fr, a); o.frequency.exponentialRampToValueAtTime(fr * 1.9, a + .09); g.gain.setValueAtTime(0, a); g.gain.linearRampToValueAtTime(v, a + .012); g.gain.exponentialRampToValueAtTime(.0008, a + .13); o.connect(g).connect(out); o.start(a); o.stop(a + .15); };
  for (let i = 0; i < 90; i++) blip(DIVE + .6 + Math.pow(Math.random(), 1.6) * 3, .09);
  for (const t of [18.5, 25.5, 32.5, 39]) for (let i = 0; i < 26; i++) blip(t + Math.random() * 1.3, .07);
  return out;
}

/* ---------- controles ---------- */
let yaw = 0, pitch = -.06, playing = false, started = false, ac = null, snd = null, muted = false, last = 0;
const el = renderer.domElement, keys = new Set(), ptr = new Map(); let moved = 0, pinch = 0, swim = false, deitado = false, LW = innerWidth, LH = innerHeight, vw = 0, vh = 0;
const loc = (x, y) => deitado ? [y, innerWidth - x] : [x, y];   // toque na tela -> ponto no palco girado
const gyro = { on: false, q: new THREE.Quaternion(), yaw0: null };
el.addEventListener('pointerdown', e => { el.setPointerCapture(e.pointerId); ptr.set(e.pointerId, loc(e.clientX, e.clientY)); moved = 0; });
el.addEventListener('pointermove', e => {
  const p = ptr.get(e.pointerId);
  if (!p) { if (!phone && started) { ndc(e); el.style.cursor = pick(rc) ? 'pointer' : 'grab'; } return; }
  const [cx, cy] = loc(e.clientX, e.clientY), dx = cx - p[0], dy = cy - p[1]; p[0] = cx; p[1] = cy; moved += Math.abs(dx) + Math.abs(dy);
  if (ptr.size === 2) { const [a, b] = [...ptr.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) zoom((pinch - d) * .12); pinch = d; return; }
  const k = camera.fov / LH * Math.PI / 180; yaw += dx * k; if (!gyro.on) pitch = clamp(pitch + dy * k, -1.5, 1.5);
});
const up = e => { if (!ptr.delete(e.pointerId)) return; pinch = 0; if (moved < 8 && started && e.type === 'pointerup') { ndc(e); show(pick(rc)); } };
el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
function ndc(e) { const [x, y] = loc(e.clientX, e.clientY); rc.setFromCamera(new THREE.Vector2(x / LW * 2 - 1, 1 - y / LH * 2), camera); }
const zoom = d => { camera.fov = clamp(camera.fov + d, 35, 100); camera.updateProjectionMatrix(); };
el.addEventListener('wheel', e => { e.preventDefault(); zoom(e.deltaY * .03); }, { passive: false });
addEventListener('keydown', e => { if (!started) return; const k = e.key.toLowerCase(); if (k === ' ' && e.target.tagName !== 'BUTTON') { e.preventDefault(); toggle(); } if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'w', 's', 'a', 'd'].includes(k) && e.target.tagName !== 'INPUT') keys.add(k); });
addEventListener('keyup', e => keys.delete(e.key.toLowerCase())); addEventListener('blur', () => keys.clear());

// celular: vira a cabeça virando o aparelho
const zee = new V3(0, 0, 1), q1 = new THREE.Quaternion(-Math.SQRT1_2, 0, 0, Math.SQRT1_2), q0 = new THREE.Quaternion(), eu = new THREE.Euler();
function onTilt(e) { if (e.alpha == null) return; const r = Math.PI / 180; eu.set(e.beta * r, e.alpha * r, -e.gamma * r, 'YXZ');
  gyro.q.setFromEuler(eu).multiply(q1).multiply(q0.setFromAxisAngle(zee, -((screen.orientation?.angle ?? window.orientation ?? 0) + (deitado ? 90 : 0)) * r));
  if (gyro.yaw0 == null) { eu.setFromQuaternion(gyro.q, 'YXZ'); gyro.yaw0 = eu.y; yaw = 0; } gyro.on = true; }
async function askTilt() { try { if (typeof DeviceOrientationEvent === 'undefined') return; if (DeviceOrientationEvent.requestPermission && await DeviceOrientationEvent.requestPermission() !== 'granted') return; if (phone) addEventListener('deviceorientation', onTilt); } catch { } }

function sound() { if (snd) { snd.disconnect(); snd = null; } if (!playing || muted) return; try { ac ||= new AudioContext(); ac.resume(); snd = soundtrack(ac, T); } catch { } }
function toggle(v = !playing) { playing = v; $('play').textContent = v ? 'Pausar' : 'Continuar'; sound(); }
function restart() { guiar(); T = 0; dicaAte = 0; show(null); toggle(true); }
$('entrar').onclick = () => { askTilt(); if (phone) deitar(); started = true; document.body.classList.add('rodando'); restart(); };
$('play').onclick = () => toggle(); $('de-novo').onclick = restart;
$('som').onclick = () => { muted = !muted; $('som').textContent = muted ? 'Ligar som' : 'Tirar som'; sound(); };
$('tempo').oninput = e => { T = +e.target.value; guiar(); if (T >= DUR) T = DUR - .01; show(null); sound(); };
$('cheia').onclick = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.())?.catch?.(() => { });
for (const [ev, v] of [['pointerdown', true], ['pointerup', false], ['pointerleave', false], ['pointercancel', false]]) $('nadar').addEventListener(ev, () => swim = v);

// celular: botões de movimento (o quadrado inteiro funciona como direcional) e tela deitada
const nav = { x: 0, y: 0, v: 0 }; let dicaAte = 0;
const dir = e => { const b = $('pad').getBoundingClientRect(), o = loc(b.left + b.width / 2, b.top + b.height / 2), p = loc(e.clientX, e.clientY), R = $('pad').offsetWidth / 2; let x = (p[0] - o[0]) / R, y = (o[1] - p[1]) / R; const l = Math.hypot(x, y);
  if (l < .2) x = y = 0; else { const k = Math.min(1, l * 1.6) / l; x *= k; y *= k; } setNav(x, y); };
const setNav = (x, y) => { nav.x = x; nav.y = y; $('p-c').classList.toggle('on', y > .38); $('p-t').classList.toggle('on', y < -.38); $('p-d').classList.toggle('on', x > .38); $('p-e').classList.toggle('on', x < -.38); };
$('pad').addEventListener('pointerdown', e => { e.preventDefault(); $('pad').setPointerCapture(e.pointerId); dir(e); }); $('pad').addEventListener('pointermove', e => { if ($('pad').hasPointerCapture(e.pointerId)) dir(e); });
for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) $('pad').addEventListener(ev, () => setNav(0, 0));
for (const [id, v] of [['s-c', 1], ['s-b', -1]]) { const b = $(id), set = w => { nav.v = w; b.classList.toggle('on', !!w); }; b.addEventListener('pointerdown', e => { e.preventDefault(); b.setPointerCapture(e.pointerId); set(v); }); for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(ev, () => set(0)); }
addEventListener('contextmenu', e => { if (phone) e.preventDefault(); }); addEventListener('blur', () => { setNav(0, 0); nav.v = 0; });
async function deitar() { try { await document.documentElement.requestFullscreen?.(); await screen.orientation?.lock?.('landscape'); } catch { } size(); }
if (phone) { document.body.classList.add('toque'); $('dica').textContent = 'Agora é com você: use as setas para nadar'; if (!document.documentElement.requestFullscreen) $('cheia').hidden = true; }

// óculos VR
navigator.xr?.isSessionSupported?.('immersive-vr').then(ok => { if (!ok) return; renderer.xr.enabled = true; renderer.xr.setReferenceSpaceType('local'); $('vr').hidden = false;
  $('vr').onclick = async () => { try { const s = await navigator.xr.requestSession('immersive-vr'); await renderer.xr.setSession(s); if (!started) $('entrar').click(); s.addEventListener('select', () => { gaze(); show(pick(rc)); }); } catch (e) { $('aviso').textContent = 'O modo VR não abriu neste aparelho.'; } }; }).catch(() => { });
function gaze() { camera.getWorldPosition(A); camera.getWorldDirection(B); rc.set(A, B); }

function size() {   // celular em pé: o palco inteiro gira 90 graus, então a cena sempre aparece deitada
  vw = innerWidth; vh = innerHeight;
  deitado = phone && innerHeight > innerWidth; LW = deitado ? innerHeight : innerWidth; LH = deitado ? innerWidth : innerHeight;
  const s = $('palco').style; s.width = LW + 'px'; s.height = LH + 'px'; s.transform = deitado ? `translateX(${innerWidth}px) rotate(90deg)` : '';
  renderer.setSize(LW, LH); camera.aspect = LW / LH; camera.updateProjectionMatrix(); } addEventListener('resize', size); size();
let gazeOn = null, gazeT = 0, nq = 0, tq = 0, pr = renderer.getPixelRatio();
function loop(ms) {
  if (window.exporting) return; const dt = Math.min((ms - last) / 1000 || 0, .1); last = ms;
  // aparelho lento: baixa um pouco a nitidez até ficar fluido (mede a cada 45 quadros, só com a aba visível)
  if (started && !document.hidden && !renderer.xr.isPresenting) { tq += dt; if (++nq === 45) { if (tq / nq > 1 / 40 && tq / nq < .09 && pr > .75) { pr = Math.max(.75, pr * .85); renderer.setPixelRatio(pr); size(); } nq = tq = 0; window.nitidez = pr; } } else nq = tq = 0;
  if (playing) T += dt;
  if (!renderer.xr.isPresenting) {
    if (vw !== innerWidth || vh !== innerHeight) size();   // alguns celulares avisam o giro antes de atualizar o tamanho
    if (gyro.on) { camera.quaternion.setFromAxisAngle(A.set(0, 1, 0), yaw - gyro.yaw0).multiply(gyro.q); } else camera.rotation.set(pitch, yaw, 0, 'YXZ');
  } else { gaze(); const h = pick(rc); if (h !== gazeOn) { gazeOn = h; gazeT = ms; } else if (h && h !== picked && ms - gazeT > 1100) show(h); }
  const nado = started && T > DIVE + 1.8, cl = document.body.classList; cl.toggle('nado', nado); cl.toggle('livre', started && T > DUR);
  if (nado && !dicaAte) dicaAte = ms + 7000; cl.toggle('dica', nado && ms < dicaAte);
  if (nado) { let fw = (keys.has('w') || keys.has('arrowup') || swim) - (keys.has('s') || keys.has('arrowdown')) + nav.y, sd = (keys.has('d') || keys.has('arrowright')) - (keys.has('a') || keys.has('arrowleft')) + nav.x;
    if (fw || sd || nav.v) { solto ??= T; if (picked) pickedAt = Math.min(pickedAt, ms - 3000); camera.getWorldDirection(A); B.crossVectors(A, camera.up).normalize(); const c = camPos(solto), a = c.clone().add(free), p = a.clone();
      p.addScaledVector(A, fw * dt * 1.5).addScaledVector(B, sd * dt * 1.1); p.y += nav.v * dt * .9;
      for (const m of PEDRAS) { const [r, h] = m.userData.r, x = (p.x - m.position.x) / (r * 1.05 + .3), y = (p.y - m.position.y) / (h * 1.05 + .3), z = (p.z - m.position.z) / (r * .9 + .3), l = Math.hypot(x, y, z);
        if (l < 1 && l > .01) { const k = Math.min((1 / l - 1), dt * 3); p.x += (p.x - m.position.x) * k; p.y += (p.y - m.position.y) * k; p.z += (p.z - m.position.z) * k; } }
      const lim = (v, lo, hi, o) => clamp(v, Math.min(lo, o), Math.max(hi, o));   // limites do cenário, sem pulo se já estiver fora
      p.x = lim(p.x, END.x - 3.5, END.x + 6, a.x); p.z = lim(p.z, END.z - 7, -9, a.z); p.y = clamp(p.y, floorY(p.x, p.z) + .5, -.45); free.copy(p).sub(c); } }
  update(T); if (document.activeElement !== $('tempo')) $('tempo').value = Math.min(T, DUR);
  if (picked) { const d = picked.pos.distanceTo(rig.position); if (ms - pickedAt > 7000 || !U.uUnder.value) show(null); else { A.subVectors(picked.pos, rig.position).normalize(); const k = Math.min(d, 2.4); label.position.copy(rig.position).addScaledVector(A, k); label.position.y += k * .27; label.scale.set(k * .62, k * .242, 1); } }
  renderer.render(scene, camera);
}

/* ---------- exportar o vídeo 360 (só no servidor local) ---------- */
window.exportar = async ({ w = 3840, fps = 30, de = 0, ate = DUR, face = 2048, mbps = 45, nome = 'mergulho', quadro = false } = {}) => {
  window.exporting = true; const h = w / 2, send = (n, b, a) => fetch(`/salvar?nome=${n}&anexar=${a ? 1 : 0}`, { method: 'POST', body: b });
  guiar(); show(null); renderer.setPixelRatio(1); renderer.setSize(w, h, false);
  const rt = new THREE.WebGLCubeRenderTarget(face, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter }), cc = new THREE.CubeCamera(.05, 900, rt); scene.add(cc);
  const fs = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ uniforms: { c: { value: rt.texture } }, vertexShader: 'varying vec2 u; void main(){ u=uv; gl_Position=vec4(position.xy,0.,1.); }',
    fragmentShader: `uniform samplerCube c; varying vec2 u; void main(){ float a=(u.x-.5)*6.2831853, b=(u.y-.5)*3.1415927; gl_FragColor=vec4(textureCube(c,vec3(sin(a)*cos(b),sin(b),-cos(a)*cos(b))).rgb,1.);${OUT}}`, depthTest: false }));
  const s2 = new THREE.Scene().add(fs), oc = new THREE.Camera(); fs.frustumCulled = false;
  const frame = t => { update(t); cc.position.copy(rig.position); cc.update(renderer, scene); renderer.setRenderTarget(null); renderer.render(s2, oc); };
  const fim = () => { scene.remove(cc); rt.dispose(); renderer.setPixelRatio(Math.min(devicePixelRatio, phone ? 1.5 : 2)); size(); window.exporting = false; };
  if (quadro) { frame(de); const b = await new Promise(r => el.toBlob(r, 'image/jpeg', .92)); await send(nome + '.jpg', b); fim(); return 'quadro ok'; }
  let parts = [], first = true, bytes = 0, err = null; const flush = async () => { if (!parts.length) return; const b = new Blob(parts); parts = []; bytes += b.size; await send(nome + '.h264', b, !first); first = false; };
  const enc = new VideoEncoder({ output: c => { const d = new Uint8Array(c.byteLength); c.copyTo(d); parts.push(d); }, error: e => err = e });
  enc.configure({ codec: 'avc1.640033', width: w, height: h, framerate: fps, bitrate: mbps * 1e6, hardwareAcceleration: 'prefer-hardware', avc: { format: 'annexb' } });
  const n = Math.round((ate - de) * fps), t0 = performance.now();
  for (let i = 0; i < n; i++) {
    if (err) { fim(); throw err; } frame(de + i / fps); const v = new VideoFrame(el, { timestamp: i * 1e6 / fps, duration: 1e6 / fps }); enc.encode(v, { keyFrame: i % fps === 0 }); v.close();
    window.progresso = `${i + 1}/${n} em ${((performance.now() - t0) / 1000).toFixed(0)}s`;
    while (enc.encodeQueueSize > 3) await new Promise(r => setTimeout(r, 4)); if (i % 60 === 59) { await flush(); } else if (i % 4 === 0) await new Promise(r => setTimeout(r));
  }
  await enc.flush(); await flush(); enc.close(); fim(); window.progresso = `pronto ${n} quadros, ${(bytes / 1e6).toFixed(1)} MB`; return window.progresso;
};
window.exportarSom = async () => {
  const sr = 48000, oa = new OfflineAudioContext(2, sr * DUR, sr); soundtrack(oa, 0); const b = await oa.startRendering(), n = b.length, L = b.getChannelData(0), R = b.getChannelData(1), d = new DataView(new ArrayBuffer(44 + n * 4)); let pk = 0; for (let i = 0; i < n; i++) pk = Math.max(pk, Math.abs(L[i]), Math.abs(R[i])); const k = .85 / (pk || 1);
  const s = (o, t) => [...t].forEach((c, i) => d.setUint8(o + i, c.charCodeAt(0))); s(0, 'RIFF'); d.setUint32(4, 36 + n * 4, true); s(8, 'WAVEfmt '); d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 2, true); d.setUint32(24, sr, true); d.setUint32(28, sr * 4, true); d.setUint16(32, 4, true); d.setUint16(34, 16, true); s(36, 'data'); d.setUint32(40, n * 4, true);
  for (let i = 0; i < n; i++) { const fd = Math.min(1, (n - i) / sr / 1.2); d.setInt16(44 + i * 4, L[i] * k * fd * 32767, true); d.setInt16(46 + i * 4, R[i] * k * fd * 32767, true); }
  await fetch('/salvar?nome=mergulho.wav', { method: 'POST', body: d.buffer }); return 'som ok, pico ' + pk.toFixed(2);
};
window.ver = (t, y = 0, p = 0) => { playing = false; T = t; yaw = y; pitch = p; if (snd) { snd.disconnect(); snd = null; } update(t); return rig.position.toArray().map(v => v.toFixed(2)) + ' under ' + U.uUnder.value; };

// foto de perto de um animal, para conferir a anatomia: foto('raia_borboleta', [0,1.5,1], 35)
window.cena = { under, scene, renderer };
window.giro = id => { const h = hot.find(q => q.id === id); const o = under.children.find(c => c.position === h.pos); return o.rotation.toArray().slice(0, 3).map(v => v.toFixed(2)).join(); };
window.foto = (id, d, t = 20, n = 0) => { window.exporting = true; update(t); const h = hot.filter(q => q.id === id)[n]; rig.position.copy(h.pos).add(A.set(...d)); U.uCam.value.copy(rig.position); for (const fn of tick) fn(t); rig.position.copy(h.pos).add(A.set(...d)); camera.up.set(0, 1, 0); camera.lookAt(h.pos); renderer.render(scene, camera); return h.pos.toArray().map(v => v.toFixed(2)).join(); };
build().then(() => { for (const t of [20, 12, 0]) { update(t); renderer.render(scene, camera); } $('entrar').disabled = false; $('entrar').textContent = 'Mergulhar'; $('barra').hidden = true; window.pronto = true; renderer.setAnimationLoop(loop); })
  .catch(e => { console.error(e); $('entrar').textContent = 'Não carregou'; $('aviso').textContent = 'Erro ao carregar: ' + e.message; });
