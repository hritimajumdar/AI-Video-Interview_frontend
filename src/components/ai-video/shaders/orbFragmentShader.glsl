precision highp float;
varying vec2 vUv;
float fbm(vec3 p){
  float a=0.6,s=0.0;
  for(int i=0;i<3;i++){
    s+=a*ns(p);
    p=p*1.95+vec3(3.1,1.7,2.3);
    a*=0.36;
  }
  return s;
}
void main(){
  vec2 p=(vUv-0.5)*2.2;
  float r=length(p);
  vec3 S=sunDir(uSun);
  vec2 s2=normalize(S.xy);
  float cs=dot(p/max(r,1e-3),s2);
  vec3 c=vec3(0.0);
  float al=0.0;
  float Rr=orbRadius(p);
  float reach=smoothstep(0.5-1.5*uLevel,1.05-0.25*uLevel,cs);
  // Rim light: blue at rest, warm at the sun; reach widens with the voice.
  vec3 cool=vec3(0.16,0.42,1.0),warm=vec3(1.0,0.55,0.3);
  float wm=smoothstep(0.45,1.0,cs);
  vec3 rimC=mix(cool,warm,wm*0.85);
  if(r<Rr){
    vec3 n=vec3(p,sqrt(Rr*Rr-r*r))/Rr;
    // Drifting sky inside the glass.
    vec3 q=n;
    q.xy=rot(-uSun*0.35)*q.xy;
    q.xz=rot(uTime*0.13)*q.xz;
    q*=0.95;
    vec3 w=vec3(fbm(q+vec3(0.0,uTime*0.1,0.0)),fbm(q+vec3(5.2,-uTime*0.08,1.3)),fbm(q+vec3(1.7,9.2,uVoice*0.16)))-0.5;
    float f=fbm(q*1.15+w*(2.1+0.9*uLevel)+vec3(0.0,-uVoice*0.12,0.0));
    float h=dot(n,S);
    float cloud=smoothstep(0.22,0.82,f+h*0.2+0.06*uLevel);
    vec3 sky=mix(vec3(0.06,0.05,0.36),vec3(0.05,0.3,1.0),smoothstep(-0.8,0.6,h+0.55*(f-0.5)));
    vec3 mist=mix(vec3(0.24,0.3,1.0),vec3(0.5,0.88,1.0),smoothstep(-0.55,0.6,h+w.x*0.6));
    mist=mix(mist,vec3(1.0,0.56,0.42),smoothstep(0.35,0.95,h+w.y*0.5)*0.8);
    float lit=0.3+0.7*smoothstep(-0.75,0.8,h);
    c=mix(sky,mist,cloud*(0.8+0.2*uLevel))*lit*(0.85+0.75*uLevel);
    c+=mist*exp(-(1.0-h)*(4.2-2.1*uLevel))*(0.22+0.75*uLevel);
    // Voice ripples travelling away from the sun.
    float wave=pow(0.5+0.5*sin(acos(clamp(h,-1.0,1.0))*15.0-uVoice*6.5),5.0);
    c+=mist*wave*uLevel*0.42*smoothstep(-0.6,0.7,h);
    c*=0.5+0.5*pow(n.z,0.6);
    float fr=pow(1.0-n.z,3.0);
    c+=rimC*fr*(0.16+reach*(1.0+1.5*uLevel));
    c+=vec3(0.6,0.75,1.0)*pow(max(dot(n,normalize(vec3(-0.42,0.62,0.66))),0.0),26.0)*0.16;
    al=smoothstep(Rr,Rr-0.012,r);
    c*=al;
  }
  float d=r-Rr;
  // Bright horizon line and outer glow.
  float line=exp(-abs(d)/(0.007+0.01*uLevel*reach));
  c+=mix(rimC,vec3(1.0,0.95,0.88),0.6*wm+0.2)*line*(0.1+reach*(1.0+1.5*uLevel));
  if(d>0.0){
    float b=exp(-d*(12.0-6.0*uLevel))*0.55+exp(-d*(34.0-14.0*uLevel))*0.7;
    c+=rimC*b*(0.05+reach*(0.4+1.05*uLevel)+0.16*uLevel)*smoothstep(1.34,0.95,r);
  }
  c=1.0-exp(-c*1.3);
  c+=(h31(vec3(gl_FragCoord.xy,uTime))-0.5)/255.0;
  gl_FragColor=vec4(c,clamp(max(al,max(c.r,max(c.g,c.b))),0.0,1.0))*uDim;
}
