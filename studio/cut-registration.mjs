export const CUT_PAPERS=Object.freeze({Letter:[215.9,279.4],A4:[210,297]});
export const REGISTRATION_PROFILES=Object.freeze([
  Object.freeze({name:'Standard marks',inset:15.9,arm:20,stroke:.5}),
  Object.freeze({name:'Compact marks',inset:10,arm:10,stroke:.5})
]);

export function portraitRegistration(reg,paper){
  if(!reg||!Object.hasOwn(CUT_PAPERS,paper))return null;
  const [width,height]=CUT_PAPERS[paper];
  const profile=REGISTRATION_PROFILES.find(p=>p.inset===reg.inset&&p.arm===reg.arm&&p.stroke===reg.stroke);
  const x=Math.round((width-2*reg.inset)*100)/100,y=Math.round((height-2*reg.inset)*100)/100;
  if(!profile||reg.id!=='type-2-sangala-trial-v1'||reg.square!==5||reg.mat_width!==width||
    reg.mat_height!==height||reg.span_x!==x||reg.span_y!==y)return null;
  return profile;
}
