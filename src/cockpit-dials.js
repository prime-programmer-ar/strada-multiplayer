import * as T from 'three'
import {heading,roadPoint,LENGTH,clamp,mix,smooth,stageAt,sections,finishName,bridges,tunnels} from './route.js'
import {label} from './instrument-type.js'
import {extent,routeScale} from './chart-extent.js'

const {PI,sin,cos,round,max,min,abs}=Math
const TAU=2*PI, left=PI*.716, right=PI*2.284
const white='#edece7',steel='#afb7ba',orange='#ffb551',red='#ff442b',aqua='#76d4ad'
const sideSweep=[PI*1.122,PI*1.878]
export const auxiliarySweep=[PI*.852,PI*2.15]
const distanceUnit=imperial=>imperial?.621371192:1
const scaleSpeed=(s,imperial)=>(s.kmh??Math.abs(s.vel)*3.6)*distanceUnit(imperial)

// The numeric and mechanical dials use the same physical range. The split
// thermal instruments show the hotter rotor on each axle, not elapsed time.
export function mechanicalReadings(s,imperial,out){
  const wheels=s.ride?.wheels
  const front=max(wheels?.[0]?.rotorC??0,wheels?.[1]?.rotorC??0)
  const rear=max(wheels?.[2]?.rotorC??0,wheels?.[3]?.rotorC??0)
  const temp=deg=>sideSweep[0]+(sideSweep[1]-sideSweep[0])*clamp(imperial?(deg*1.8+32)/1800:deg/900,0,1)
  return out.set(
    left+(right-left)*clamp(s.rpm/8000,0,1),
    left+(right-left)*clamp(scaleSpeed(s,imperial)/(imperial?180:300),0,1),
    temp(front),temp(rear)
  )
}

export function paddleTravel(s,out){
  const armed=s.manual&&!s.autopilot&&!s.wrecked&&s.gear>0&&s.shiftLength>0
  const t=armed?clamp(s.shift/s.shiftLength,0,1):0
  // Spring-loaded travel, a firm pull and a slower release.
  const q=sin(PI*t*(.53+.47*t))
  return out.set(s.downshift?q:0,s.downshift?0:q)
}
// Local fore/aft and cross-gate throws, in metres at the gear knob.
// Lateral travel is possible only when the lever has cleared the slots.
// Sample the drivetrain directly, so a saved photo cannot drift out of gear.
const slots=[[0,0],[-.055,-.063],[-.055,.063],[0,-.063],[0,.063],[.055,-.063],[.055,.063]]
const slot=gear=>slots[gear<0?6:gear]??slots[0]
export function consoleTravel(s,index,out){
  const gear=s.gear||0,reverse=gear<0
  const reversing=reverse&&s.reverseHold>.39
  const gas=clamp(s.throttle||0,0,1),stop=clamp(s.brake||0,0,1)
  const pressed=s.wrecked?0:reverse?(reversing?stop:0):gas
  const brake=s.wrecked?.845:reverse?(reversing?0:max(.22,gas)):stop
  if(index!==2)return out.set(pressed,brake,0,Math.sign(gear)*(index?.012:.018))
  const [x,z]=slot(gear)
  if(!s.shift||!s.shiftLength||gear<1||s.wrecked)return out.set(pressed,brake,x,z)
  const [fromX,fromZ]=slot(s.shiftFrom??(gear+(s.downshift?1:-1)))
  const t=clamp(1-s.shift/s.shiftLength,0,1)
  if(x===fromX)return out.set(pressed,brake,x,mix(fromZ,z,smooth(.085,.875,t)))
  return out.set(pressed,brake,mix(fromX,x,smooth(.355,.625,t)),
    fromZ*(1-smooth(.085,.351,t))+z*smooth(.629,.884,t))
}

export function clutchTravel(s,index){
  if(index!==2||s.wrecked)return 0
  const t=s.shiftLength>0&&s.shift?s.shift/s.shiftLength:0
  const travel=smooth(1,.864,t)*smooth(0,.224,t)
  // The automatic clutch also disengages when the gearbox would stall.
  const kmh=abs(s.vel||0)*3.6
  const low=1-smooth(1.6,s.gear<0?6.6:10.4,kmh)
  return max(travel,low*(1-.83*clamp(s.driveLoad||0,0,1)))
}

function sheet(w,h){
  const c=document.createElement('canvas')
  c.width=w;c.height=h
  return c.getContext('2d',{alpha:false})
}
function image(c,name){
  const t=new T.CanvasTexture(c.canvas)
  t.name=name
  return t
}
function line(c,x,y,u,v,tone=white,width=1){
  c.strokeStyle=tone
  c.lineWidth=width
  c.beginPath()
  c.moveTo(x,y)
  c.lineTo(u,v)
  c.stroke()
}
function box(c,x,y,w,h,tone,r=0,stroke=0){
  c.beginPath()
  c.roundRect(x,y,w,h,r)
  if(stroke){c.lineWidth=stroke;c.strokeStyle=tone;c.stroke()}
  else{c.fillStyle=tone;c.fill()}
}
function arc(c,x,y,r,a,b,tone=white,width=1,fill=false){
  c.beginPath()
  c.arc(x,y,r,a,b)
  if(fill){c.fillStyle=tone;c.fill()}
  else{c.strokeStyle=tone;c.lineWidth=width;c.stroke()}
}
function gradient(c,x1,y1,x2,y2,stops){
  const g=c.createLinearGradient(x1,y1,x2,y2)
  stops.forEach(([offset,color])=>g.addColorStop(offset,color))
  return g
}
function face(c,x,y,r,classic=false){
  // The printed scale follows the outer shoulder of the bowl. A second,
  // flatter pressing inside it carries the speed window or spindle ferrule.
  const g=c.createRadialGradient(x-.13*r,y+.27*r,.08*r,x,y,r)
  g.addColorStop(0,classic?'#211e18':'#182128')
  g.addColorStop(.52,classic?'#161513':'#101619')
  g.addColorStop(.73,classic?'#1f1b16':'#1b2024')
  g.addColorStop(.92,classic?'#100e0c':'#0a0d11')
  g.addColorStop(1,'#050505')
  arc(c,x,y,r,0,TAU,g,0,true)
  const inset=classic?.535:.558
  const enamel=gradient(c,x,y-r*inset,x,y+r*inset,
    [[0,'#060709'],[.56,classic?'#161511':'#111417'],[1,classic?'#25201a':'#1b2025']])
  arc(c,x,y,r*inset,0,TAU,enamel,0,true)
  arc(c,x,y,r*inset,0,TAU,classic?'#3a3229':'#31393c',1.22)
  arc(c,x,y,r*inset+1.25,0,TAU,'#080909',1.18)
}
// Draw the switch markings at physical cap proportions so they are legible
// even on a system where the UI typeface has no automotive pictograms.
function pictogram(c,i,x,y){
  function mark(pts,w=8,solid=false){
    c.beginPath()
    c.moveTo(x+pts[0][0],y+pts[0][1])
    for(let j=1;j<pts.length;j++)c.lineTo(x+pts[j][0],y+pts[j][1])
    if(solid){c.fillStyle=white;c.fill()}
    else{c.strokeStyle=white;c.lineWidth=w;c.stroke()}
  }
  if(i===5){
    for(const s of [-1,1])mark([[s*13,-18],[s*36,0],[s*13,18],[s*13,-18]],8)
  }else if(i===6){
    mark([[-33,23],[-22,-22],[0,-29],[22,-22],[33,23],[0,17],[-33,23]],6)
    mark([[0,17],[16,-18]],7)
  }else if(i===15){
    arc(c,x,y+7,29,PI*.79,PI*2.21,white,8)
    mark([[-6,14],[16,-8]],9)
  }else if(i===16){
    for(const a of [-23,0,23])mark([[-31,a],[31,a]],10)
  }else if(i===18||i===19||i===26||i===27){
    const side=i===18||i===26?-1:1
    mark([[-side*12,-27],[side*14,0],[-side*12,27]],13)
  }else if(i===22){
    mark([[0,-32],[31,0],[0,32],[-31,0],[0,-32]],7)
    mark([[0,-14],[14,0],[0,14],[-14,0]],0,true)
  }else if(i===30){
    mark([[-36,-10],[-18,-10],[8,-29],[8,29],[-18,10],[-36,10],[-36,-10]],7)
    arc(c,x+10,y,13,-1,1,white,6)
    arc(c,x+10,y,26,-1,1,white,6)
  }else if(i===34){
    for(let j=0;j<4;j++){
      const a=PI*.5*j
      mark([[4,-6],[8,-23],[17,-36],[31,-33],[34,-16],[25,-7],[10,3]]
        .map(([u,v])=>[.69*(u*cos(a)-v*sin(a)),u*sin(a)+v*cos(a)]),0,true)
    }
    arc(c,x,y,6,0,TAU,white,0,true)
  }else if(i===35){
    mark([[0,-34],[31,27],[-31,27],[0,-34]],9)
    mark([[0,-7],[10,13],[-10,13],[0,-7]],4)
  }else if(i===46){
    mark([[-33,23],[-22,-23],[33,-23],[22,23],[-33,23]],8)
    mark([[-19,8],[18,8]],7)
  }else if(i===47){
    arc(c,x,y+4,30,-1.03,4.17,white,9)
    mark([[0,-35],[0,5]],10)
  }else if(i===51||i===52){
    if(i===51)mark([[-36,-19],[-21,-27],[0,-30],[21,-27],[36,-19],[26,19],[-26,19],[-36,-19]],5.8)
    else mark([[-33,-26],[33,-26],[33,19],[-33,19],[-33,-26]],5.8)
    for(const a of [-15,0,15]){
      mark([[a,34],[a+2,18],[a-2,7],[a,-8]],5.8)
      mark([[a-6,-6],[a,-16],[a+6,-6]],0,true)
    }
  }else if(i===13||i===14||i===28||i===29||i===31||i===32){
    mark([[-27,0],[27,0]],7.2)
    if(i===13||i===29||i===32)mark([[0,-27],[0,27]],7.2)
  }else return false
  return true
}
function engravings(){
  const density=typeof Path2D==='undefined'?1:2
  const c=sheet(768*density,768*density)
  c.scale(density,density)
  const codes=[
    'VERONA','6 S','FALCO  R','STRALE  82','AIRBAG','↔','◒','PIT',
    'RS','TC','ABS','M','SPORT','+','–','◉',
    '≡','LIM','‹','›','SET','RES','◈','TEL',
    'SRC','OK','‹','›','−','+','◁','−',
    '+','AUTO','◌','△','A/C','SYNC','MAX','ABS',
    'TC','BRAKE','RAIN','4','5','6','▰','◴'
  ]
  codes.forEach((v,i)=>{
    const x=(i%8)*96+48,y=Math.floor(i/8)*96+48
    if(pictogram(c,i,x,y))return
    // The mask cells are square. Most of the mapped keycaps are not.
    // Give narrow legend strips enough cap height after the perspective fit.
    const witness=i>=39&&i<=42
    const scale=witness?1.28:v.length===1?1:i<5?1.6:i<11?1.55:i<33?1.72:1.51
    c.save()
    c.translate(x,y)
    c.scale(1,scale)
    label(c,v,0,0,v.length>1?witness?39:32:57,white,570,'center',i<4?'wide':'',82)
    c.restore()
  })
  for(let i=0;i<3;i++){
    const x=48+96*i,y=624
    if(i===0){
      for(let j=0;j<60;j++){
        const a=j*TAU/60
        const inner=j%5===0?38:42
        line(c,x+inner*cos(a),y+inner*sin(a),x+45*cos(a),y+45*sin(a),white,j%5===0?2:1)
      }
      for(const [txt,dx,dy] of [['60',0,-29],['30',0,29],['15',27.5,0],['45',-27.5,0]])
        label(c,txt,x+dx,y+dy,12.7,white,507)
      arc(c,x,y,18,0,TAU,'#656565',.8)
      arc(c,x,y,20,0,TAU,'#404040',.45)
    }else{
      const [a0,a1]=auxiliarySweep
      for(let j=0;j<=16;j++){
        const a=a0+(a1-a0)*j/16
        const inner=j%4===0?35:39
        line(c,x+inner*cos(a),y+inner*sin(a),x+44*cos(a),y+44*sin(a),white,j%4===0?2:1)
        if(j%4===0)label(c,i===1?j*6.25:(j-8)/4,x+27*cos(a),y+27*sin(a),11.7,white,540,'center','classic')
      }
      label(c,i===1?'Load %':'Lat. g',x,y+20.5,11.5,white,500)
    }
  }
  for(let i=51;i<=52;i++)pictogram(c,i,48+96*(i%8),624)
  return image(c,'Wheel | engraving masks')
}
function graduations(c,x,y,r,range,count,minor,threshold,tint,classic=false,sweep=[left,right]){
  face(c,x,y,r,classic)
  const [a0,a1]=sweep,span=a1-a0
  const thermal=sweep===sideSweep,velocity=!thermal&&range>=180
  const small=r<82,edge=r*.935
  // The continuous vermilion band ends at the physical stop. Its brighter
  // inner lip is the cut-off itself. The leading part matches the shift cue.
  if(threshold>0){
    const limit=a0+span*min(.999,threshold)
    const band=a0+span*threshold*(thermal?1:.92)
    arc(c,x,y,r*.894,band,a1,classic?'#91422c':'#af291d',r*.098)
    arc(c,x,y,r*.94,band,a1,classic?'#e08e62':'#ff623f',1.72)
    if(!thermal)arc(c,x,y,r*.894,limit,a1,classic?'#bd5833':'#f14829',r*.097)
  }
  for(let i=0;i<=count*minor;i++){
    const t=i/(count*minor),a=a0+span*t,u=cos(a),v=sin(a)
    const major=i%minor===0
    const lens=major?.815:.893
    const col=major?tint:classic?'#bbb099':'#9fa8af'
    const w=major?(small?2.16:classic?2.87:3.26):small?1.13:1.55
    if(major&&!small){
      // A printed foot sits underneath each applied index.
      line(c,x+u*edge+1,y+v*edge+2,x+u*r*lens+1,y+v*r*lens+2,'#090905',w+1.25)
    }
    line(c,x+u*edge,y+v*edge,x+u*r*lens,y+v*r*lens,col,w)
    if(!major)continue
    const size=r*(thermal?(small?.189:.153):velocity?(classic?.154:.165):.18)
    const ring=r*(thermal?.595:velocity?.661:.672)
    // Clear the wider number-wheel aperture without changing the angles
    // of the physical zero and full-scale stops.
    const offset=classic&&velocity?(t===0?.08:t===1?-.08:0):0
    const shift=!classic&&!velocity&&!thermal?r*.029:0
    const limit=thermal?r*.386:velocity?r*.274:99
    label(c,round(range*t),x+cos(a+offset)*ring,y+sin(a+offset)*ring-shift,size,tint,classic?464:498,'center',classic?'classic':'',limit)
  }
}
function lamps(c,s,id,headlights){
  const park=s.hand>.02||s.brake>.95,abs=s.abs>.02,tc=s.tcs>.02,beam=headlights>.12
  const damaged=s.wrecked||s.bodyWear>.45
  const service=damaged||s.ride?.frontFade>.05||s.ride?.rearFade>.05
  const code=damaged?'SVC':'TEMP'
  // Unlit tell-tales disappear into the dial. No coloured frames remain.
  function warning(x,y,name,color,width=49){
    label(c,name,x,y,18,color,615,'center','',width-5)
  }
  function headlamp(x,y){
    c.beginPath()
    c.moveTo(x-3,y-8)
    c.bezierCurveTo(x+13,y-10,x+14,y+10,x-3,y+8)
    c.lineTo(x-3,y-8)
    c.strokeStyle=aqua;c.lineWidth=2.1;c.stroke()
    for(let i=-1;i<=1;i++)line(c,x-15,y+2+i*5,x-7,y-1+i*5,aqua,2.1)
  }
  if(id===2){
    if(park)warning(92,285,'(!)',red)
    if(abs)warning(153,285,'ABS',orange)
    if(tc)warning(807,285,'TCS',orange)
    if(beam)headlamp(869,285)
    if(service)warning(480,53,code,red,62)
    return
  }
  const race=id===1,y=race?307:314,x=race?234:180,spacing=race?58:45
  if(park)warning(x-spacing,y,'(!)',red,42)
  if(abs)warning(x,y,'ABS',orange,42)
  if(tc)warning(x+spacing,y,'TCS',orange,42)
  if(beam)headlamp(race?718:751,y)
  if(service)warning(race?779:804,y,code,red,54)
}
function corsaPlate(c,imperial,limit){
  c.fillStyle='#070809';c.fillRect(0,0,960,360)
  graduations(c,480,180,158,8,8,5,limit/8000,white)
  graduations(c,180,180,108,imperial?180:300,6,imperial?3:5,0,white)
  graduations(c,780,180,108,imperial?1800:900,3,5,.76,white,false,sideSweep)
  const speedUnit=imperial?'mph':'km/h'
  // The cut-out separates the selected gear from the '4' at the top
  // of the tachometer. Both remain on axis at maximum steering lock.
  box(c,459,86,42,36,'#343b3c',10)
  box(c,459,85,42,35,'#0a0c0d',10)
  label(c,'giri ×1000',480,269,15,steel,475)
  label(c,speedUnit,480,233,22,'#d0d5d4',488)
  label(c,speedUnit,180,147,18,steel,493)
  label(c,'Load',180,249,17,steel,470)
  label(c,imperial?'Front °F':'Front °C',780,149,16,steel,480)
  label(c,imperial?'mi left':'km left',780,249,17,steel,470)
}
function corsa(c,s,v,g,leftDist,headlights){
  const load=clamp(s.driveLoad??s.throttle??0,0,1)
  const hot=s.rpm>s.maxRPM*.92
  label(c,round(load*100)+'%',180,221,28,white,524,'center','',71)
  label(c,leftDist.toFixed(1),780,221,29,white,524,'center','',75)
  label(c,v,480,182,82,'#fbf8ef',537,'center','',148)
  label(c,g,480,103,30,hot?red:'#f5c995',591)
  lamps(c,s,0,headlights)
}

// One machined arc across the race binnacle. Its live band moves along
// exactly the same radius as the printed scale under the smoked cover.
const revStart=PI*1.33,revSpan=PI*.34,revX=477,revY=489,revRadius=430
function trackPlate(c,imperial,limit){
  c.fillStyle=gradient(c,0,0,0,360,[[0,'#1b2025'],[.47,'#06080a'],[1,'#0d1013']])
  c.fillRect(0,0,960,360)
  const end=revStart+revSpan,redline=clamp(limit/9000,.79,1)
  const mark=revStart+revSpan*redline*.927
  arc(c,revX,revY,revRadius,revStart,end,'#292f34',11.4)
  arc(c,revX,revY,revRadius+6,revStart,mark,'#868e97',1.68)
  arc(c,revX,revY,revRadius,mark,end,'#6a211b',11.4)
  arc(c,revX,revY,revRadius+6,mark,end,'#ff4328',2.55)
  for(let i=0;i<=36;i++){
    const a=revStart+revSpan*i/36
    const major=i%4===0
    const r=revRadius+(major?21:11.5)
    const col=i>=32?red:major?white:'#889197'
    line(c,revX+r*cos(a),revY+r*sin(a),revX+(revRadius+6)*cos(a),revY+(revRadius+6)*sin(a),col,major?3.46:1.55)
    if(major)label(c,i*.25,revX+398*cos(a),revY+398*sin(a),27,col,535,'center','race')
  }
  label(c,imperial?'mph':'km/h',614,168,22,'#ced4d6',507)
  // The caliper faces the axle being read. Both sensors report the
  // hotter of the two rotors, including during a long descent.
  for(const [y,side] of [[152,-1],[196,1]]){
    const x=150
    arc(c,x,y,13.3,0,TAU,'#bec4c8',2.05)
    label(c,side<0?'F':'R',x,y,15,'#d1d5d5',614)
    const h=side<0?-1.57:1.57
    arc(c,x,y,16.9,h-.68,h+.68,'#dae1e2',3.3)
  }
  line(c,135,228,249,228,'#454e52',1.3)
}
const route=new T.Vector3(),vehicle=new T.Vector3()
const path=new Float32Array(1260)
function sectorRibbon(c,s){
  // The small scale follows the upcoming kilometre and is fitted to the
  // actual bends. Unlike the navigation plate it stays north-up.
  const at=clamp(s.d,0,LENGTH)
  const h=1545
  const start=clamp(at-h*.18,0,LENGTH-h)
  let x0=1e6,x1=-1e6,z0=1e6,z1=-1e6,k=0
  for(let j=0;j<=103;j++){
    roadPoint(start+j*15,0,0,route)
    path[k++]=route.x;path[k++]=route.z
    x0=min(x0,route.x);x1=max(x1,route.x)
    z0=min(z0,route.z);z1=max(z1,route.z)
  }
  const fx=min(.403,89/max(1,x1-x0)),fz=139/max(1,z1-z0)
  const px=x=>778+fx*(x-(x0+x1)*.5),py=z=>194+fz*(z-(z0+z1)*.5)
  c.lineJoin='round'
  function ribbon(start,tone,thickness){
    if(start>=k-2)return
    c.beginPath()
    c.moveTo(px(path[start]),py(path[start+1]))
    for(let i=start+2;i<k;i+=2)c.lineTo(px(path[i]),py(path[i+1]))
    c.strokeStyle=tone;c.lineWidth=thickness;c.stroke()
  }
  ribbon(0,'#343c42',4.2)
  ribbon(2*round((at-start)/15),'#c4cace',3.3)
  roadPoint(at,0,0,vehicle)
  const x=px(vehicle.x),y=py(vehicle.z)
  arc(c,x,y,9.5,0,TAU,'#110e0c',0,true)
  arc(c,x,y,6.6,0,TAU,red,0,true)
  arc(c,x,y,2.4,0,TAU,'#f9d1ac',0,true)
}
function falco(c,s,v,g,leftDist,imperial,headlights){
  const p=clamp(s.rpm/9000,0,1),hot=s.rpm/s.maxRPM>.927
  const stop=revStart+revSpan*p
  const tone=hot?red:white
  arc(c,revX,revY,revRadius,revStart,stop,tone,9.2)
  line(c,revX+cos(stop)*446,revY+sin(stop)*446,revX+cos(stop)*417,revY+sin(stop)*417,hot?white:red,5.1)
  const wheels=s.ride?.wheels
  for(const [i,y] of [[0,152],[2,196]]){
    const peak=max(wheels?.[i]?.rotorC??0,wheels?.[i+1]?.rotorC??0)
    const t=round(imperial?peak*1.8+32:peak)
    label(c,t+(imperial?'°F':'°C'),249,y,26,peak>690?orange:'#e0e5e6',530,'right','',77)
  }
  label(c,leftDist.toFixed(1)+(imperial?' mi':' km'),140,257,25,steel,502,'left','',125)
  label(c,g,451,208,127,tone,732,'center','race',125)
  label(c,v,612,224,77,white,569,'center','race',155)
  sectorRibbon(c,s)
  lamps(c,s,1,headlights)
}
const amber='#ead8b2'
function stralePlate(c,imperial,limit){
  c.fillStyle='#0c0c0b';c.fillRect(0,0,960,360)
  graduations(c,329,180,137,imperial?180:300,imperial?9:10,5,0,amber,true)
  graduations(c,631,180,137,8,8,5,limit/8000,amber,true)
  label(c,imperial?'mph':'km/h',329,142,19,amber,481)
  label(c,'giri ×1000',631,142,16.3,amber,466,'center','classic')
  for(const [x,txt] of [[94,'Front'],[866,'Rear']]){
    graduations(c,x,180,71,imperial?1800:900,3,5,.76,amber,true,sideSweep)
    label(c,txt+(imperial?' °F':' °C'),x,208,15.5,amber,482,'center','',65)
  }
  // Recess both number wheels behind the face. The top cut catches
  // almost no light and the lower cut picks up the brass housing.
  const drum=gradient(c,0,236,0,284,[[0,'#030303'],[.47,'#27241f'],[.63,'#201e1a'],[1,'#050504']])
  for(const [x,width] of [[329,82],[631,43]]){
    box(c,x-width*.5-2,236,width+4,50,'#4c4030',3.3)
    box(c,x-width*.5-2,234,width+4,50,'#050505',3.3)
    box(c,x-width*.5,237,width,45,drum,1.3)
  }
}
function strale(c,s,v,g,headlights){
  label(c,v,329,260,45,'#f8eaca',589,'center','classic',76)
  label(c,g,631,260,45,'#f8eaca',589,'center','classic',36)
  lamps(c,s,2,headlights)
}
function tripCounter(c,s,imperial){
  // Separate ratchet drums with carry-over travel during the last metre.
  // Light rolls off either side of the crown and into the aperture recess.
  c.fillStyle=gradient(c,0,0,0,256,[[0,'#24221e'],[.52,'#12120f'],[1,'#1c1b19']])
  c.fillRect(0,0,512,256)
  const scale=distanceUnit(imperial)*.1
  for(const [name,y,val] of [['TRIP',81,max(0,s.d-(s.entry??0))],['TO GO',177,max(0,LENGTH-s.d)]]){
    label(c,name,34,y-12,27,amber,521,'left','wide',111)
    label(c,imperial?'mi':'km',34,y+20,22,'#c7bda3',504,'left')
    const units=val*scale
    const shade=gradient(c,0,y-38,0,y+38,[[0,'#090905'],[.38,'#34302a'],[.57,'#25231f'],[1,'#0b0a08']])
    const color=gradient(c,0,y-38,0,y+38,[[0,'#210d07'],[.4,'#843822'],[.67,'#542115'],[1,'#1e0e08']])
    box(c,159,y-40,319,82,'#645744',4)
    box(c,159,y-42,319,81,'#080806',4)
    for(let i=0;i<4;i++){
      const step=10**(3-i),x=168+73*i+(i>1?12:0)
      const drum=Math.floor(units/step)%10
      const t=clamp(units%step-(step-1),0,1)
      box(c,x,y-35,69,69,i>1?color:shade,1)
      line(c,x+1,y-31,x+1,y+31,i>1?'#a56443':'#5f5647',1.8)
      c.save()
      c.beginPath();c.rect(x,y-34,70,67);c.clip()
      for(let j=0;j<=1;j++){
        label(c,(drum+j)%10,x+35,y+(j-t)*67,65,i>1?'#f4e3c9':'#f1e4c9',548,'center','classic')
      }
      c.restore()
    }
    arc(c,318,y+21,4.2,0,TAU,amber,0,true)
    box(c,164,y-35,310,70,gradient(c,0,y-35,0,y+35,[[0,'rgba(3,3,3,.89)'],[.33,'rgba(3,3,3,.0)'],[.66,'rgba(3,3,3,.0)'],[1,'rgba(3,3,3,.82)']]))
  }
}
function guidance(c,turn,color){
  // The head follows the tangent of the next bend. Keep it upright on
  // a straight so the unbroken route cannot read as a turn instruction.
  c.save()
  c.translate(42,53)
  c.lineJoin='round';c.lineCap='round'
  c.beginPath()
  c.moveTo(-turn*8,18);c.lineTo(-turn*8,9)
  c.bezierCurveTo(-turn*8,-3,turn*10,-2,turn*10,-14)
  c.strokeStyle=color;c.lineWidth=5.1;c.stroke()
  c.translate(turn*10,-13)
  c.beginPath()
  c.moveTo(-10,2);c.lineTo(0,-12);c.lineTo(10,2);c.closePath()
  c.fillStyle=color;c.fill()
  c.restore()
}
function profile(c,s,imperial){
  // The track car carries a live road-book profile. Sample the actual
  // gradient over the next kilometre, and keep the near end to the left.
  const at=clamp(s.d,0,LENGTH),span=min(1000,LENGTH-at)
  const elevation=roadPoint(at,0,0,route).y
  const height=round(elevation*(imperial?3.28084:1))
  label(c,height+(imperial?' ft':' m'),25,165,23,'#dbe1e3',525,'left')
  if(span<25)return
  let lo=Infinity,hi=-Infinity
  const reach=145*span/1000
  for(let i=0;i<=36;i++){
    const y=roadPoint(at+i*span/36,0,0,route).y
    path[i]=y;lo=min(lo,y);hi=max(hi,y)
  }
  const py=i=>207-(path[i]-(lo+hi)*.5)*29/max(19,hi-lo)
  c.beginPath()
  c.moveTo(28,py(0))
  for(let i=1;i<=36;i++)c.lineTo(28+reach*i/36,py(i))
  c.strokeStyle='#c1cbd2';c.lineWidth=2.55;c.stroke()
  c.lineTo(28+reach,226);c.lineTo(28,226);c.closePath()
  c.fillStyle=gradient(c,0,189,0,226,[[0,'rgba(138,162,183,.55)'],[1,'rgba(68,91,117,.04)']])
  c.fill()
  arc(c,28,py(0),4.8,0,TAU,red,0,true)
}
function plot(c,s,imperial,track,atlas){
  const stage=stageAt(s.d)
  const upcoming=sections[stage+1]??{name:finishName,start:LENGTH}
  const dist=max(0,upcoming.start-s.d)
  const factor=distanceUnit(imperial)
  const x=301,y=174,z=routeScale
  const theta=heading(s.d)+(s.yaw||0)
  roadPoint(s.d,s.l||0,0,vehicle)
  if(atlas){
    // At the outer survey boundary draw water under the rotated chart.
    // An uncovered corner must never contain a previous frame's route.
    c.fillStyle='#153e59';c.fillRect(0,0,512,256)
    c.save()
    c.translate(x,y)
    c.rotate(-theta)
    c.scale(z,z)
    const {west,north,pitch,cols,rows}=extent
    // Draw only the visible piece. The source remains in north-up metres,
    // free of overlays so the guidance line stays sharp at every heading.
    const u=(vehicle.x-west)/pitch,v=(vehicle.z-north)/pitch
    const span=251,left=clamp(Math.floor(u)-span,0,cols-2*span)
    const top=clamp(Math.floor(v)-span,0,rows-2*span)
    c.drawImage(atlas,left,top,span*2,span*2,(left-u)*pitch,(top-v)*pitch,span*2*pitch,span*2*pitch)
    c.restore()
    if(track){
      c.fillStyle='rgba(6,14,24,.52)'
      c.fillRect(0,0,512,256)
    }
  }else{
    c.fillStyle=gradient(c,0,0,512,0,[[0,'#203f5b'],[.43,'#294c61'],[.59,'#3b4e40'],[1,'#263925']])
    c.fillRect(0,0,512,256)
  }
  c.save()
  c.lineJoin='round';c.lineCap='round'
  const ct=cos(theta),sn=sin(theta)
  let k=0
  const origin=max(0,Math.floor((s.d-900)/5)*5)
  const end=min(LENGTH,origin+1980)
  for(let d=origin;d<=end;d+=5){
    roadPoint(d,0,0,route)
    route.sub(vehicle)
    path[k++]=x+(route.x*ct+route.z*sn)*z
    path[k++]=y+(route.z*ct-route.x*sn)*z
  }
  function road(a,b,color,width){
    c.beginPath()
    const begin=max(0,round((a-origin)/5))*2
    const stop=min(k-2,round((b-origin)/5)*2)
    if(begin>=stop)return
    c.moveTo(path[begin],path[begin+1])
    for(let i=begin+2;i<=stop;i+=2)c.lineTo(path[i],path[i+1])
    c.strokeStyle=color;c.lineWidth=width;c.stroke()
  }
  function overlay(areas,color,width){
    for(const [a,b] of areas)if(a<end&&b>origin)road(a,b,color,width)
  }
  overlay(bridges,'#a2b3b0',13.5)
  overlay(tunnels,'#15201e',14.3)
  road(origin,end,'#131d1f',10.1)
  road(origin,s.d,'#afbcc1',5.4)
  road(s.d,end,track?'#f55438':'#ffb04b',6.6)
  road(s.d,end,track?'#ff8b67':'#ffe19d',2.45)
  overlay(tunnels,'#899692',3.1)
  if(dist<850&&upcoming.start<=end){
    const i=2*round((upcoming.start-origin)/5)
    arc(c,path[i],path[i+1],8.3,0,TAU,'#0b1417',0,true)
    arc(c,path[i],path[i+1],6.1,0,TAU,'#f8ce89',3.3)
  }
  c.translate(x,y)
  c.beginPath();c.moveTo(0,-22);c.lineTo(15,15);c.lineTo(0,9);c.lineTo(-15,15);c.closePath()
  c.strokeStyle='#10171c';c.lineWidth=8.8;c.stroke()
  c.strokeStyle='#fff9e8';c.lineWidth=4.6;c.stroke()
  c.fillStyle=track?'#f1f5f8':'#d52917';c.fill()
  c.beginPath();c.moveTo(0,-20);c.lineTo(14,14);c.lineTo(0,8);c.closePath()
  c.fillStyle=track?'#9ca8b0':'#ff6240';c.fill()
  c.restore()
  box(c,0,0,273,256,gradient(c,0,0,273,0,[[0,'rgba(4,9,14,.91)'],[.46,'rgba(4,9,14,.68)'],[1,'rgba(4,9,14,.0)']]))
  box(c,0,0,512,128,gradient(c,0,0,0,128,[[0,'rgba(3,7,9,.48)'],[1,'rgba(3,7,9,.0)']]))
  guidance(c,clamp((heading(s.d+63)-heading(s.d))*2.35,-1,1),track?'#ff6145':'#ffd691')
  const remain=dist<155?round(dist*(imperial?3.28084:1))+(imperial?' ft':' m')
                        :(dist*.001*factor).toFixed(1)+(imperial?' mi':' km')
  label(c,remain,77,51,39,'#fcf9f2',569,'left',track?'race':'',147)
  label(c,upcoming.name,24,101,28,'#edf1ee',503,'left','',205)
  if(track)profile(c,s,imperial)
  else{
    const span=(imperial?500*.3048:200)*z
    label(c,imperial?'500 ft':'200 m',24,195,20,'#c8d1d2',470,'left')
    for(const a of [26,26+span])line(c,a,211,a,218,'#cad2d4',2.4)
    line(c,26,218,26+span,218,'#cad2d4',2.4)
  }
  const rx=462,ry=53
  label(c,'N',rx-sn*25,ry-ct*25,18,white,552)
  for(const side of [1,-1]){
    c.beginPath()
    c.moveTo(rx-cos(theta)*4,ry+sin(theta)*4)
    c.lineTo(rx-sin(theta)*14*side,ry-cos(theta)*14*side)
    c.lineTo(rx+cos(theta)*4,ry-sin(theta)*4)
    c.closePath()
    c.fillStyle=side>0?'#ff6342':'#edece8';c.fill()
  }
}
const customCockpitBadge={
  3:['BMW M5','#38a6ff'],
  4:['AMG GT R','#ff3b30'],
  5:['PORSCHE 911','#ffcb47'],
  6:['CLASSIC 65','#ffbe66'],
  7:['LAFERRARI','#ff2d20'],
  8:['BUGATTI CHIRON','#2c94ff'],
  9:['AVENTADOR SVJ','#ffd41f'],
}
function stampBrand(c,carId,id){
  const entry=customCockpitBadge[carId]
  if(!entry)return
  const [name,accent]=entry
  const x=id===1?480:480,y=id===1?54:332
  c.save()
  c.fillStyle='rgba(8,12,16,.78)'
  c.fillRect(x-124,y-15,248,26)
  c.fillStyle=accent
  c.fillRect(x-124,y-15,248,3)
  label(c,name,x,y-1,16,accent,640,'center',id===1?'race':'')
  c.restore()
}
// Backplates and engravings are drawn once. Needles and readouts share a single
// upload near 30 Hz, plus immediate shifts and beam changes. Navigation is 8 Hz.
export function makeInstruments(atlas=null){
  const base=sheet(960,360),live=sheet(960,360),aux=sheet(512,256)
  const dials=image(live,'Instrument canvas')
  const radio=image(aux,'Navigation / rally trip counter')
  const stamps=engravings()
  dials.anisotropy=2
  radio.anisotropy=2
  let previous=-1,units=false,lastTime=-1,lastMap=-1,lastD=-100,lastRedline=0,lastCarId=-1
  let lastGear,lastBeam
  function update(s,id,imperial,headlights=s.lamps){
    const t=s.time??0
    const reset=previous!==id||units!==imperial||lastRedline!==s.maxRPM||lastCarId!==s.carId||t<lastTime||Math.abs(lastD-s.d)>20
    if(reset){
      previous=id;units=imperial;lastRedline=s.maxRPM;lastCarId=s.carId
      ;[corsaPlate,trackPlate,stralePlate][id](base,imperial,s.maxRPM)
    }
    const beam=headlights>.12
    if(reset||t-lastTime>=.032||s.gear!==lastGear||beam!==lastBeam){
      const v=round(scaleSpeed(s,imperial))
      const g=s.gear<0?'R':s.gear||'N'
      const remaining=max(0,LENGTH-s.d)*.001*distanceUnit(imperial)
      live.drawImage(base.canvas,0,0)
      if(id===0)corsa(live,s,v,g,remaining,headlights)
      else if(id===1)falco(live,s,v,g,remaining,imperial,headlights)
      else strale(live,s,v,g,headlights)
      stampBrand(live,s.carId,id)
      dials.needsUpdate=true
      lastTime=t
      lastD=s.d
      lastGear=s.gear
      lastBeam=beam
    }
    if(reset||t-lastMap>=.122){
      if(id===2)tripCounter(aux,s,imperial)
      else plot(aux,s,imperial,id===1,atlas)
      radio.needsUpdate=true
      lastMap=t
    }
  }
  return {dials,radio,stamps,update}
}
