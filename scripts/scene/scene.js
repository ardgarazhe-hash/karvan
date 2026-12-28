import * as T from 'three';
const CIRCUIT='M600 540H190C80 540 50 470 85 405C115 345 60 300 70 225C82 115 190 62 290 80C385 98 400 165 485 165C570 165 570 62 675 62H800C935 62 965 170 905 240C850 302 765 275 742 335C722 392 800 412 860 404C955 392 965 540 850 540Z';
const PIT='M850 540C790 540 785 478 730 478H300C245 478 245 540 190 540';
const sample=(id,d,n)=>{const e=document.getElementById(id);e.setAttribute('d',d);const L=e.getTotalLength();return{L,pts:Array.from({length:n},(_,i)=>{const p=e.getPointAtLength(L*i/n);return[p.x-500,p.y-300]})}};
const NC=1200,C=sample('c',CIRCUIT,NC),P=sample('p',PIT,300);
// tangent and smoothed signed curvature
const tan=C.pts.map((p,i)=>{const a=C.pts[(i+NC-3)%NC],b=C.pts[(i+3)%NC],l=Math.hypot(b[0]-a[0],b[1]-a[1]);return[(b[0]-a[0])/l,(b[1]-a[1])/l]});
let cur=tan.map((t,i)=>{const a=tan[(i+NC-6)%NC],b=tan[(i+6)%NC];return(a[0]*b[1]-a[1]*b[0])/(12*C.L/NC)});
for(let k=0;k<30;k++)cur=cur.map((c,i)=>(cur[(i+NC-1)%NC]+c*2+cur[(i+1)%NC])/4);
// noise
const hash=(x,y)=>{let n=Math.imul(x|0,374761393)+Math.imul(y|0,668265263)|0;n=Math.imul(n^n>>>13,1274126177);return((n^n>>>16)>>>0)/4294967295};
const noise=(x,y)=>{const i=Math.floor(x),j=Math.floor(y),f=x-i,g=y-j,u=f*f*(3-2*f),v=g*g*(3-2*g);return(hash(i,j)*(1-u)+hash(i+1,j)*u)*(1-v)+(hash(i,j+1)*(1-u)+hash(i+1,j+1)*u)*v};
const fbm=(x,y,o=5)=>{let s=0,a=.5;for(let i=0;i<o;i++){s+=a*noise(x,y);x=x*2.03+17.1;y=y*2.03+9.2;a*=.5}return s};
const ridge=(x,y,o=7)=>{let s=0,a=.55,w=1;for(let i=0;i<o;i++){let n=1-Math.abs(noise(x,y)*2-1);n*=n;s+=a*n*w;w=Math.min(1,n*1.6);x=x*2.07+31.7;y=y*2.07+11.3;a*=.5}return s};
const st=(a,b,x)=>{x=Math.min(1,Math.max(0,(x-a)/(b-a)));return x*x*(3-2*x)};
const near=C.pts.filter((_,i)=>i%6===0);
const dist=(x,z)=>{let m=1e9;for(const p of near){const d=(p[0]-x)**2+(p[1]-z)**2;if(d<m)m=d}return Math.sqrt(m)};
const height=(x,z,d=dist(x,z))=>{const inside=x>-430&&x<430&&z>-235&&z<235;if(inside)return 0;const out=st(75,330,d);
 const hill=out*(fbm(x/260+5,z/260)*70-14);const far=st(300,1500,-z)+st(720,1700,Math.abs(x))*.75;
 return Math.max(-6,hill)+Math.min(1,far)*(ridge(x/900+3.3,z/900+8.1)*980+60)-(z>330?st(330,900,z)*60:0)};
// signed distance, curvature, pit distance, length along the track
const GW=1400,GH=1000,data=new Float32Array(GW*GH*4);
for(let j=0;j<GH;j++)for(let i=0;i<GW;i++){const x=i-GW/2+.5,z=j-GH/2+.5;let b=1e9,bi=0;for(let k=0;k<NC;k+=4){const p=C.pts[k],d=(p[0]-x)**2+(p[1]-z)**2;if(d<b){b=d;bi=k}}
 for(let k=bi-4;k<=bi+4;k++){const q=(k+NC)%NC,p=C.pts[q],d=(p[0]-x)**2+(p[1]-z)**2;if(d<b){b=d;bi=q}}
 const p=C.pts[bi],t=tan[bi],rx=x-p[0],rz=z-p[1],al=rx*t[0]+rz*t[1],sd=t[0]*rz-t[1]*rx;const d=Math.sqrt(Math.max(0,b-al*al*(b<9e3?1:0)))*Math.sign(sd||1);
 let pb=1e9;if(z>120&&z<300&&x>-360&&x<400)for(let k=0;k<300;k++){const p=P.pts[k],d=(p[0]-x)**2+(p[1]-z)**2;if(d<pb)pb=d}
 data.set([d,cur[bi]*1000,Math.min(200,Math.sqrt(pb)),bi*C.L/NC+al],(j*GW+i)*4)}
const map=new T.DataTexture(data,GW,GH,T.RGBAFormat,T.FloatType);map.minFilter=map.magFilter=T.LinearFilter;map.needsUpdate=true;

const glsl=`
float h21(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float ns(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y);}
float fb(vec2 p){float s=0.,a=.5;for(int i=0;i<5;i++){s+=a*ns(p);p=p*2.03+17.;a*=.5;}return s;}
float band(float x,float a,float b,float e){return smoothstep(a-e,a+e,x)*(1.-smoothstep(b-e,b+e,x));}
vec3 ground(vec3 w,vec3 n){vec2 p=w.xz;float big=fb(p/90.),mid=fb(p/14.),fine=fb(p*1.3);
 vec3 grass=mix(vec3(.085,.135,.035),vec3(.17,.215,.065),big*.9+mid*.35-.1)*(.72+.56*fine);
 vec4 m=texture2D(tmap,(p+vec2(700.,500.))/vec2(1400.,1000.));float inside=step(abs(p.x),698.)*step(abs(p.y),498.);float d=abs(m.r),s=m.a,k=m.g;
 float stripe=smoothstep(-.25,.25,sin(d/5.5));grass=mix(grass,grass*(.86+.3*stripe),inside*band(d,30.,130.,6.));
 float slope=1.-n.y;vec3 rock=mix(vec3(.20,.185,.17),vec3(.33,.30,.27),fb(p/30.+w.y/22.))*(.7+.6*mid);
 vec3 wood=mix(vec3(.035,.06,.022),vec3(.075,.10,.035),mid);float up=smoothstep(18.,70.,w.y);
 vec3 c=mix(grass,wood,up*.8);c=mix(c,rock,smoothstep(.22,.42,slope+up*.05+big*.1)*smoothstep(40.,120.,w.y));c=mix(c,rock,smoothstep(330.,520.,w.y+big*160.));
 float snow=smoothstep(430.,640.,w.y+big*230.-slope*420.);c=mix(c,vec3(.80,.84,.90),snow);
 if(inside<.5)return c;
 float road=28.,corner=smoothstep(2.6,4.4,abs(k)),outer=step(0.,-m.r*k),a=.45+.0*d;
 // gravel, run-off
 float gr=corner*outer*band(d,43.,78.+14.*(big-.5),3.);vec3 sand=vec3(.40,.345,.26)*(.75+.5*fine)*(.93+.12*sin(d*1.9+mid*3.));c=mix(c,sand,gr);
 float ro=corner*outer*band(d,road,43.,.6);c=mix(c,vec3(.135,.14,.15)*(.85+.3*fine),ro);
 // the infield side of the straight: concrete between track, pit lane and garages
 float ap=step(-318.,p.x)*step(p.x,352.)*step(136.,p.y)*step(p.y,240.)*step(road-1.,d);c=mix(c,vec3(.30,.295,.285)*(.82+.3*mid),ap*smoothstep(0.,6.,p.y-136.));
 // asphalt
 vec3 as=vec3(.088,.09,.096)*(.78+.32*fine+.22*mid);float line=-sign(k)*(9.*corner);float rub=exp(-pow((m.r-line)/9.5,2.));as*=1.-.38*rub;as*=.93+.12*fb(vec2(s/40.,m.r/2.));
 float skid=smoothstep(.62,.72,fb(vec2(s/70.,m.r*1.1)))*corner;as*=1.-.4*skid;
 c=mix(c,as,1.-smoothstep(road-a,road+a,d));
 float pl=1.-smoothstep(13.5-a,13.5+a,m.b);c=mix(c,vec3(.125,.127,.132)*(.8+.35*fine),pl*step(road,d+a));c=mix(c,vec3(.75),band(m.b,12.4,13.4,.3)*step(road+1.,d));
 // lines and kerbs
 c=mix(c,vec3(.78),band(d,road-2.,road-.7,.35)*.95);
 float kb=corner*band(d,road-.4,road+4.6,.35);float al=step(.5,fract(s/15.));c=mix(c,mix(vec3(.80),KERB,al)*(.85+.2*fine),kb);
 // grid places and the finish line
 float fromLine=s<700.?s:s-LEN;float g=step(14.,-fromLine)*step(-fromLine,150.);float sl=fract(-fromLine/17.);float sd=step(0.,m.r)*2.-1.;float od=step(1.,mod(floor(-fromLine/17.),2.))*2.-1.;
 float br=g*step(0.,sd*od)*(band(d,5.,21.,.3)*band(sl,.10,.17,.01)+band(sl,.10,.42,.01)*(band(d,5.,6.1,.2)+band(d,19.9,21.,.2)));c=mix(c,vec3(.8),clamp(br,0.,1.)*.9);
 if(abs(fromLine)<4.5&&d<road-2.){float q=mod(floor((fromLine+4.5)/3.)+floor((m.r+60.)/3.),2.);c=mix(vec3(.03),vec3(.85),q);}
 return c;}`;
const FOG=`#ifdef USE_FOG
 float fogFactor=1.-exp(-fogDensity*fogDensity*vFogDepth*vFogDepth);fogFactor=min(fogFactor,.93);gl_FragColor.rgb=mix(gl_FragColor.rgb,fogColor,fogFactor);
#endif`;
const patch=(m,extra)=>{m.onBeforeCompile=s=>{s.fragmentShader=s.fragmentShader.replace('#include <fog_fragment>',FOG);if(extra)extra(s)};return m};
const groundMat=()=>patch(new T.MeshStandardMaterial({roughness:.95}),s=>{s.uniforms.tmap={value:map};s.vertexShader=s.vertexShader.replace('#include <common>','#include <common>\nvarying vec3 vW;varying vec3 vN2;').replace('#include <begin_vertex>','#include <begin_vertex>\nvW=position;vN2=normal;');
 s.fragmentShader=s.fragmentShader.replace('#include <common>','#include <common>\nvarying vec3 vW;varying vec3 vN2;uniform sampler2D tmap;\n#define LEN '+C.L.toFixed(2)+'\n#define KERB vec3(.50,.055,.03)\n'+glsl).replace('#include <color_fragment>','diffuseColor.rgb=ground(vW,normalize(vN2));')});
const mat=(c,r=.8,x={})=>patch(new T.MeshStandardMaterial({color:c,roughness:r,...x}));

const scene=new T.Scene();
const terrain=(w,d,sx,sz,cx,cz)=>{const g=new T.PlaneGeometry(w,d,sx,sz);g.rotateX(-Math.PI/2);g.translate(cx,0,cz);const p=g.attributes.position;for(let i=0;i<p.count;i++)p.setY(i,height(p.getX(i),p.getZ(i)));g.computeVertexNormals();const m=new T.Mesh(g,groundMat());m.receiveShadow=true;m.castShadow=true;return m};
const world=new T.Group();scene.add(world);world.add(terrain(5200,3400,760,500,0,-900));

const box=(x,y,z,w,h,d,m,ry=0)=>{const b=new T.Mesh(new T.BoxGeometry(w,h,d),m);b.position.set(x,y+h/2,z);b.rotation.y=ry;b.castShadow=b.receiveShadow=true;world.add(b);return b};
{ // pit building
 const wall=mat(0xd9d6cf,.7),dark=mat(0x15171a,.4),glass=mat(0x1c2a36,.12,{metalness:.6}),bronze=mat(0xa8773f,.5,{metalness:.2}),roof=mat(0xb9bbbd,.8);
 box(10,0,147,560,9,20,wall);box(10,9,145,560,8,18,glass);box(10,17,146,572,1.6,26,roof);
 for(let i=0;i<28;i++){box(-260+i*20,0,157.2,14,7,.5,dark);box(-250+i*20,0,157.3,1.2,17,.6,wall)}box(10,7.4,157.6,560,1.5,.5,bronze);
 for(let i=0;i<12;i++)box(-240+i*46,18.6,144,9,2.4,6,wall);box(300,0,146,22,40,20,glass);box(300,40,146,26,1.6,24,roof);box(300,41,146,2,12,2,wall);
 box(10,0,209,470,2.6,1.4,wall);for(let i=0;i<10;i++)box(-190+i*44,2.6,209,12,3.4,3,bronze);}
{ // stands with spectators
 const seat=(x,z,ry,len)=>{const g=new T.Group(),grey=mat(0x9c9fa3,.9),steps=9;const cs=[0xc9b28a,0xe8e6e0,0x27313d,0x8b3a32,0x3f6b8a,0xa8773f,0x5c7a4a,0xf0ede4];for(let i=0;i<steps;i++){const s=new T.Mesh(new T.BoxGeometry(len,2.2*(i+1),4),grey);s.position.set(0,1.1*(i+1),-i*4);g.add(s)}
  const n=Math.floor(len/2.1)*steps,im=new T.InstancedMesh(new T.BoxGeometry(1.25,1.9,1.1),mat(0xffffff,.9),n),o=new T.Object3D();let k=0;for(let i=0;i<steps;i++)for(let j=0;j<Math.floor(len/2.1);j++){const h=hash(k,7+i);o.position.set(-len/2+1+j*2.1,2.2*(i+1)+.95,-i*4);o.scale.setScalar(h>.86?.001:1);o.updateMatrix();im.setMatrixAt(k,o.matrix);im.setColorAt(k,new T.Color(cs[Math.floor(hash(k,99+i)*cs.length)]));k++}g.add(im);
  const r=new T.Mesh(new T.BoxGeometry(len+4,1,26),mat(0xe9e7e2,.6));r.position.set(0,33,-27);r.rotation.x=.1;g.add(r);for(let i=0;i<=6;i++){const q=new T.Mesh(new T.BoxGeometry(1,34,1),grey);q.position.set(-len/2+i*len/6,17,-36);g.add(q)}
  g.traverse(m=>{m.castShadow=m.receiveShadow=true});g.position.set(x,0,z);g.rotation.y=ry;world.add(g)};
 seat(238,-300,0,190);seat(-215,-292,.12,130);}
{ // barriers with banners
 const mk=(off,h,skip)=>{const pos=[],col=[];const a=new T.Color(0xcfd2d4),b=new T.Color(0x9a6d3a),c=new T.Color(0x23262a);for(let i=0;i<NC;i++){const j=(i+1)%NC,p=C.pts[i],q=C.pts[j],t=tan[i],u=tan[j];const A=[p[0]-t[1]*off,p[1]+t[0]*off],B=[q[0]-u[1]*off,q[1]+u[0]*off];if(skip(A)||Math.min(...near.map(n=>Math.hypot(n[0]-A[0],n[1]-A[1])))<Math.abs(off)-4)continue;
  const w=Math.floor(i/14)%5,cc=w<3?a:w===3?b:c;for(const v of[[A,0],[B,0],[B,h],[A,0],[B,h],[A,h]]){pos.push(v[0][0],v[1],v[0][1]);col.push(cc.r,cc.g,cc.b)}}
  const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(pos,3));g.setAttribute('color',new T.Float32BufferAttribute(col,3));g.computeVertexNormals();const m=new T.Mesh(g,mat(0xffffff,.7,{vertexColors:true,side:T.DoubleSide}));m.castShadow=m.receiveShadow=true;world.add(m)};
 const infield=p=>p[1]>120&&p[0]>-330&&p[0]<370&&p[1]<300;mk(92,4,p=>false);mk(-92,4,p=>false);mk(-46,3.4,p=>!(p[1]>280));mk(46,3.4,p=>!(p[1]>280));void infield}
{ // paddock: trucks and hospitality behind the garages
 const w=mat(0xe6e3dc,.6),d=mat(0x1b1d20,.5),b=mat(0xa8773f,.5);for(let i=0;i<18;i++){const x=-235+i*27,m=[w,d,b,w][i%4];box(x,1.4,118,8,8,22,m);box(x,.6,132.5,7,6.5,5,d)}}
// trees
{const o=new T.Object3D(),con=[],leaf=[];let i=0;const tries=42000;while(i<tries){i++;const r1=hash(i,1),r2=hash(i,2),r3=hash(i,3);const x=(r1-.5)*2300,z=640-r2*1750;const d=dist(x,z);if(d<104)continue;const inside=x>-420&&x<420&&z>-220&&z<230;if(inside){if(z>70||(x>-300&&x<230&&z>-110)||r3>.05)continue}
  if(z<-262&&z>-352&&(Math.abs(x-238)<115||Math.abs(x+215)<85))continue;const f=fbm(x/170+40,z/170+3);const dense=st(.36,.56,f)*(d<190?.35:.9);if(r3>dense&&!inside)continue;const y=height(x,z,d);if(y>330||(-z>1100&&r3>.4))continue;(f+hash(i,5)*.25>.62||y>70?con:leaf).push([x,y,z,i])}
 const cone=[];for(const[k,r,h,y]of[[0,3.6,8,2],[1,2.8,7,6],[2,1.8,6.5,10.5]]){const g=new T.ConeGeometry(r,h,8,1,true);g.translate(0,y+h/2,0);cone.push(g)}
 const merge=gs=>{const p=[],n=[];for(const g of gs){const q=g.index?g.toNonIndexed():g;p.push(...q.attributes.position.array);n.push(...q.attributes.normal.array)}const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(p,3));g.setAttribute('normal',new T.Float32BufferAttribute(n,3));return g};
 const blob=(x,y,z,r,s)=>{const g=new T.IcosahedronGeometry(r,1),p=g.attributes.position;for(let i=0;i<p.count;i++){const X=p.getX(i),Y=p.getY(i),Z=p.getZ(i),k=.78+.5*noise(X*1.3+s,Y*1.3+Z*1.7+s);p.setXYZ(i,X*k,Y*k,Z*k)}g.computeVertexNormals();g.translate(x,y,z);return g};
 const tree=merge([blob(0,7,0,4.6,1),blob(2.6,5.6,1.4,3.2,5),blob(-2.4,6,-1.5,3.3,9)]);
 const put=(list,g,base,vary,lo,hi)=>{const m=new T.InstancedMesh(g,mat(0xffffff,.95,{side:T.DoubleSide}),list.length);list.forEach(([x,y,z,i],k)=>{o.position.set(x,y-.6,z);const s=lo+hash(i,11)*hi;o.scale.set(s*(.85+hash(i,12)*.35),s,s*(.85+hash(i,13)*.35));o.rotation.set(0,hash(i,14)*6.3,0);o.updateMatrix();m.setMatrixAt(k,o.matrix);const h=hash(i,15);m.setColorAt(k,new T.Color(...base).lerp(new T.Color(...vary),h))});m.castShadow=m.receiveShadow=true;m.frustumCulled=false;world.add(m)};
 put(con,merge(cone),[.022,.05,.022],[.055,.09,.03],1.15,1.1);put(leaf,tree,[.05,.095,.022],[.15,.17,.04],.95,.9);console.log('trees',con.length,leaf.length)}

// one van, facing +x
const vanGroup=(mask)=>{const g=new T.Group();const M=(c,r,x)=>mask?new T.MeshBasicMaterial({color:0}):mat(c,r,x),body=mask?new T.MeshBasicMaterial({color:0xffffff}):mat(0xf4f4f2,.35,{metalness:.05}),glass=M(0x0b1016,.08,{metalness:.7}),black=M(0x121315,.6),bronze=M(0xb07a3c,.4,{metalness:.2});
 const s=new T.Shape();s.moveTo(-23,3);s.lineTo(-23,18.5);s.quadraticCurveTo(-22.6,20.4,-20,20.5);s.lineTo(7,20.8);s.quadraticCurveTo(10,20.6,12,18.8);s.lineTo(17,12.6);s.quadraticCurveTo(22,11.6,23,8);s.lineTo(23,3);s.closePath();
 const e=new T.ExtrudeGeometry(s,{depth:15.4,bevelEnabled:true,bevelSize:.9,bevelThickness:1.1,bevelSegments:3});e.translate(0,0,-7.7);g.add(new T.Mesh(e,body));
 const quad=(a,m)=>{const q=new T.BufferGeometry();q.setAttribute('position',new T.Float32BufferAttribute([...a[0],...a[1],...a[2],...a[0],...a[2],...a[3]],3));q.computeVertexNormals();m=m.clone();m.side=T.DoubleSide;const x=new T.Mesh(q,patch(m));g.add(x)};
 quad([[12.9,19.4,-6.6],[12.9,19.4,6.6],[18.2,13.1,7.4],[18.2,13.1,-7.4]],glass);
 for(const z of[8.95,-8.95]){quad([[4,18.6,z],[10.5,18.4,z],[15,12.9,z],[4,12.6,z]],glass);quad([[-20,9.2,z],[14,5.2,z],[14,7.4,z],[-20,10.6,z]],bronze);for(const x of[-14,14]){const w=new T.Mesh(new T.CylinderGeometry(3.7,3.7,2.4,18),black);w.rotation.x=Math.PI/2;w.position.set(x,3.6,Math.sign(z)*7.9);g.add(w);const r=new T.Mesh(new T.CylinderGeometry(2.2,2.2,2.6,14),M(0xb8babd,.3,{metalness:.5}));r.rotation.x=Math.PI/2;r.position.copy(w.position);r.position.z+=Math.sign(z)*.1;g.add(r)}
  const lamp=mask?new T.MeshBasicMaterial({color:0}):new T.MeshStandardMaterial({color:0xffffff,emissive:0xfff2d0,emissiveIntensity:2});const l=new T.Mesh(new T.BoxGeometry(1.4,1.8,3.4),lamp);l.position.set(23.6,8.4,Math.sign(z)*6);g.add(l);const t=new T.Mesh(new T.BoxGeometry(.8,5,1.6),mask?M(0):new T.MeshStandardMaterial({color:0x990000,emissive:0xff1800,emissiveIntensity:.9}));t.position.set(-24,11,Math.sign(z)*7.4);g.add(t)}
 quad([[-19,22,-5.6],[-19,22,5.6],[5,22.2,5.6],[5,22.2,-5.6]],mask?body:mat(0xe9e9e6,.5));quad([[-10,22.4,-2],[-10,22.4,2],[2,22.5,2],[2,22.5,-2]],bronze);
 const bl=new T.Mesh(new T.BoxGeometry(47,2.6,17.4),black);bl.position.y=3;g.add(bl);g.traverse(m=>{m.castShadow=m.receiveShadow=true});g.scale.setScalar(.98);return g};

const R=new T.WebGLRenderer({antialias:false,alpha:true,preserveDrawingBuffer:true});R.shadowMap.enabled=true;R.shadowMap.type=T.PCFShadowMap;R.toneMapping=T.NoToneMapping;R.outputColorSpace=T.LinearSRGBColorSpace;R.autoClear=true;
const themes={day:{sun:[-.52,.70,.42],sunC:[1.0,.93,.80],sunI:5.6,sky:[.46,.66,1.0],skyI:1.15,fog:[.42,.58,.80],dens:.00021,exp:.86,jit:.02},dusk:{sun:[-.66,.36,.58],sunC:[1.0,.60,.31],sunI:5.4,sky:[.42,.55,1.0],skyI:1.25,fog:[.40,.31,.36],dens:.0002,exp:.92,jit:.035}};
const quadScene=new T.Scene(),qc=new T.OrthographicCamera(-1,1,1,-1,0,1),add=new T.ShaderMaterial({uniforms:{t:{value:null},w:{value:1}},vertexShader:'varying vec2 v;void main(){v=uv;gl_Position=vec4(position.xy,0,1);}',fragmentShader:'varying vec2 v;uniform sampler2D t;uniform float w;void main(){vec4 c=texture2D(t,v);gl_FragColor=min(c,vec4(20.))*w;}',blending:T.CustomBlending,blendSrc:T.OneFactor,blendDst:T.OneFactor,blendEquation:T.AddEquation,depthTest:false,depthWrite:false,transparent:true});
const out=new T.ShaderMaterial({uniforms:{t:{value:null},e:{value:1}},vertexShader:add.vertexShader,fragmentShader:`varying vec2 v;uniform sampler2D t;uniform float e;vec3 aces(vec3 x){return clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),0.,1.);}void main(){vec4 c=texture2D(t,v);vec3 k=aces(c.rgb/max(c.a,.001)*e);k=mix(k*12.92,1.055*pow(k,vec3(1./2.4))-.055,step(.0031308,k));gl_FragColor=vec4(k*c.a,c.a);}`,depthTest:false,blending:T.NoBlending});
const plane=new T.Mesh(new T.PlaneGeometry(2,2),add);quadScene.add(plane);
const light=new T.DirectionalLight(0xffffff,1);light.castShadow=true;light.shadow.mapSize.set(2048,2048);scene.add(light,light.target);
const halton=(i,b)=>{let f=1,r=0;while(i>0){f/=b;r+=f*(i%b);i=Math.floor(i/b)}return r};
/** Adds up many pictures, each with one ray of sun or sky, so shadows are soft like in a photo. */
const shoot=async(cam,W,H,th,N,{ext=900,center=[0,0,-60],bg=null}={})=>{const o={type:T.HalfFloatType,minFilter:T.LinearFilter,magFilter:T.LinearFilter},one=new T.WebGLRenderTarget(W,H,o),sum=new T.WebGLRenderTarget(W,H,{...o,type:T.FloatType,depthBuffer:false});
 R.setRenderTarget(sum);R.setClearColor(0,0);R.clear();scene.background=bg;const s=new T.Vector3(...th.sun).normalize(),sh=light.shadow.camera;sh.left=sh.bottom=-ext;sh.right=sh.top=ext;sh.near=10;sh.far=ext*5;sh.updateProjectionMatrix();light.shadow.bias=-.0006;light.shadow.normalBias=ext/900;light.target.position.set(...center);light.target.updateMatrixWorld();
 for(let i=0;i<N;i++){const sunny=i%2===0,a=halton(i+1,2),b=halton(i+1,3);let d;if(sunny){d=s.clone().add(new T.Vector3(a-.5,(b-.5),halton(i+1,5)-.5).multiplyScalar(th.jit*2)).normalize();light.color.setRGB(...th.sunC);light.intensity=th.sunI*2}else{const y=Math.sqrt(a)*.94+.06,r=Math.sqrt(1-y*y);d=new T.Vector3(r*Math.cos(b*6.283),y,r*Math.sin(b*6.283));light.color.setRGB(...th.sky);light.intensity=th.skyI*2}
  light.position.copy(light.target.position).addScaledVector(d,ext*2.4);cam.setViewOffset(cam.userData.fw||W,cam.userData.fh||H,(cam.userData.ox||0)+halton(i+1,7)-.5,(cam.userData.oy||0)+halton(i+1,11)-.5,W,H);
  R.setRenderTarget(one);R.setClearColor(0,0);R.clear();R.render(scene,cam);add.uniforms.t.value=one.texture;add.uniforms.w.value=1/N;plane.material=add;R.setRenderTarget(sum);R.autoClear=false;R.render(quadScene,qc);R.autoClear=true;if(i%8===7){R.getContext().finish();await new Promise(r=>setTimeout(r))}}
 R.setSize(W,H,false);R.setRenderTarget(null);R.setClearColor(0,0);R.clear();out.uniforms.t.value=sum.texture;out.uniforms.e.value=th.exp;plane.material=out;R.render(quadScene,qc);one.dispose();sum.dispose();const c=document.createElement('canvas');c.width=W;c.height=H;c.getContext('2d').drawImage(R.domElement,0,0);return c};
const cam=(W,H)=>{const c=new T.PerspectiveCamera(40,W/H,20,7000);c.position.set(0,760,905);c.lookAt(0,0,-38);c.userData={fw:W,fh:H,ox:W*.118,oy:H*.03};c.setViewOffset(W,H,c.userData.ox,c.userData.oy,W,H);c.updateMatrixWorld();return c};
const fogOf=th=>new T.FogExp2(new T.Color(...th.fog),th.dens);
const b64=async(c,type='image/png',q)=>{const b=await new Promise(r=>c.toBlob(r,type,q)),u=new Uint8Array(await b.arrayBuffer());let s='';for(let i=0;i<u.length;i+=32768)s+=String.fromCharCode(...u.subarray(i,i+32768));return btoa(s)};
window.track=async(name,W,H,N)=>{const th=themes[name];scene.fog=fogOf(th);world.visible=true;return b64(await shoot(cam(W,H),W,H,th,N))};
window.lanes=()=>{const W=1600,H=900,c=cam(W,H),v=new T.Vector3(),view=(x,z)=>{v.set(x,0,z).project(c);const d=new T.Vector3(x,0,z).applyMatrix4(c.matrixWorldInverse).z;return{x:+((v.x+1)*50).toFixed(2),y:+((1-v.y)*50).toFixed(2),u:H/2/Math.tan(20*Math.PI/180)/-d/W*100}};
 const line=(pts,L,off,n,closed)=>Array.from({length:n+(closed?0:1)},(_,k)=>{const N=pts.length,i=Math.min(N-1,Math.round(k*N/n)),a=pts[closed?(i+N-2)%N:Math.max(0,i-2)],b=pts[closed?(i+2)%N:Math.min(N-1,i+2)],l=Math.hypot(b[0]-a[0],b[1]-a[1]),t=[(b[0]-a[0])/l,(b[1]-a[1])/l],x=pts[i][0]-t[1]*off,z=pts[i][1]+t[0]*off,q=view(x,z);let h=Math.atan2(t[1],t[0])-Math.atan2(x-c.position.x,-(z-c.position.z));h=((h/(2*Math.PI))%1+1)%1;return[q.x,q.y,+q.u.toFixed(4),+(h*48).toFixed(1)]});
 return{length:C.L,pit:P.L,lap:line(C.pts,C.L,12.5,240,true),stand:line(C.pts,C.L,-12.5,240,true),left:line(C.pts,C.L,29.5,240,true).map(p=>p.slice(0,2)),right:line(C.pts,C.L,-29.5,240,true).map(p=>p.slice(0,2)),pits:line(P.pts,P.L,0,60,false)}};
/** 48 directions of the van, in 8 x 6 squares of 64 units. "mask" is the painted body only. */
window.vans=async(name,S,N)=>{const th=themes[name]||themes.day,sheet=document.createElement('canvas');sheet.width=S*8;sheet.height=S*6;const x=sheet.getContext('2d');world.visible=false;scene.fog=null;const pitch=Math.atan2(760,905);const c=new T.OrthographicCamera(-32,32,32,-32,1,900);c.position.set(0,Math.sin(pitch)*400,Math.cos(pitch)*400);c.lookAt(0,0,0);c.updateMatrixWorld();
 const v=vanGroup(name==='mask');scene.add(v);const floor=new T.Mesh(new T.PlaneGeometry(400,400),new T.MeshStandardMaterial({color:0xffffff,roughness:1}));floor.rotation.x=-Math.PI/2;floor.receiveShadow=true;
 for(let i=0;i<48;i++){v.rotation.y=-i/48*Math.PI*2;const opt={ext:60,center:[0,0,0]};if(name==='mask'){light.castShadow=false;const a=await shoot(c,S,S,{...th,exp:9},8,opt);const q=a.getContext('2d'),d=q.getImageData(0,0,S,S);for(let k=0;k<d.data.length;k+=4){d.data[k+3]=d.data[k]*d.data[k+3]/255;d.data[k]=d.data[k+1]=d.data[k+2]=255}q.putImageData(d,0,0);x.drawImage(a,i%8*S,Math.floor(i/8)*S);continue}
  const a=await shoot(c,S,S,th,N,opt);scene.add(floor);v.traverse(m=>{if(m.material){m.material.colorWrite=true}});const f=await shoot(c,S,S,th,N,opt);v.visible=false;const e=await shoot(c,S,S,th,8,opt);v.visible=true;scene.remove(floor);
  const A=a.getContext('2d').getImageData(0,0,S,S),F=f.getContext('2d').getImageData(0,0,S,S),E=e.getContext('2d').getImageData(0,0,S,S);const lin=q=>(q/255)**2.2;for(let k=0;k<A.data.length;k+=4){const al=A.data[k+3]/255,r=Math.min(1,lin(F.data[k+1])/Math.max(.001,lin(E.data[k+1])));const sh=al>.98?0:Math.max(0,(1-r)-.03)*.85*(1-al);const t=al+sh;for(let q=0;q<3;q++)A.data[k+q]=t?A.data[k+q]*al/t+(q===2?10:6)*sh/t:0;A.data[k+3]=t*255}
  const q=a.getContext('2d');q.putImageData(A,0,0);x.drawImage(a,i%8*S,Math.floor(i/8)*S)}scene.remove(v);world.visible=true;light.castShadow=true;return b64(sheet)};
window.ready=true;
/** Mountains and sky at eye level, for the login page. Shown mirrored next to itself, so it can pass by without an end. */
window.vista=async(name,W,H,N)=>{const th=themes[name];world.visible=true;const day=name==='day';scene.fog=new T.FogExp2(new T.Color(...(day?[.50,.66,.88]:[.74,.42,.26])),.00034);const c=new T.PerspectiveCamera(30,W/H,5,7000);c.position.set(-60,125,-330);c.lookAt(-60,250,-1800);c.userData={fw:W,fh:H};c.updateMatrixWorld();
 const land=await shoot(c,W,H,{...th,sun:day?th.sun:[-.75,.42,.5]},N,{ext:1500,center:[0,0,-1300]});
 const k=document.createElement('canvas');k.width=W;k.height=H;const x=k.getContext('2d'),im=x.createImageData(W,H),mix=(a,b,t)=>a.map((v,i)=>v+(b[i]-v)*t),top=day?[58,116,190]:[52,56,84],mid=day?[142,186,226]:[168,112,96],low=day?[214,230,242]:[255,186,112];
 for(let j=0;j<H;j++)for(let i=0;i<W;i++){const v=j/H,u=i/W;let col=v<.35?mix(top,mid,v/.35):mix(mid,low,Math.min(1,(v-.35)/.3));const p=1/(.12+Math.max(0,.62-v)),n=st(.47,.72,fbm(u*5+p*.35,p*2.2,6)),shade=fbm(u*5+p*.35+.05,p*2.2+.12,6);const cloud=day?mix([255,255,255],[176,190,206],st(.45,.8,shade)):mix([255,190,130],[92,70,80],st(.42,.72,shade));col=mix(col,cloud,n*(day?.85:.8)*(v>.6?.5:1));const g=Math.exp(-(((u-.26)*2.2)**2+((v-.5)*1.7)**2)*7);col=mix(col,day?[255,252,240]:[255,226,170],g*(day?.35:.75));const q=(j*W+i)*4;im.data[q]=col[0];im.data[q+1]=col[1];im.data[q+2]=col[2];im.data[q+3]=255}
 x.putImageData(im,0,0);x.drawImage(land,0,0);return b64(k)};
