// Software perspective projection. World axes are right, up and forward.
// One camera looks through the glass and down over a desk built in metres.
export function drawDesk(c, cab, equipment) {
  const eye = equipment.eye;
  const { run } = cab;
  const project = ([x, y, z]) => [400 + (x - eye) * 420 / z + eye * 86, 145 + (1.85 - y) * 420 / z];
  function poly(fill, ...vertices) {
    c.fillStyle = fill;
    c.beginPath();
    for (const vertex of vertices) c.lineTo(...project(vertex));
    c.closePath();
    c.fill();
  }
  function box(x, y, z, w, h, d, top, front, side = '#101a26') {
    const a = x - w / 2, b = x + w / 2, back = z + d;
    poly(top, [a,y,z], [b,y,z], [b,y,back], [a,y,back]);
    const edge = eye < a ? a : eye > b ? b : null;
    if (edge !== null) poly(side, [edge,y,z], [edge,y,back], [edge,y-h,back], [edge,y-h,z]);
    poly(front, [a,y,z], [b,y,z], [b,y-h,z], [a,y-h,z]);
  }
  c.save();
  c.beginPath(); c.rect(0, 44, 800, 390); c.clip();
  for (const sign of [-1, 1]) {
    const x = sign * 1.22;
    box(x, 2.36, 1.16, 0.32, 1.3, 0.32, '#34465b', '#192837', '#435163');
    poly('#162334', [sign*1.28,2.36,1.48], [sign*2,2.36,1.48], [sign*2,1.16,1.48], [sign*1.28,1.16,1.48]);
  }
  box(0, 1.46, 0.67, 2.6, 0.48, 0.87, '#364656', '#162130');
  box(0, 1.48, 0.91, 1.92, 0.04, 0.52, '#1e2d3b', '#101925');
  // Instrument binnacles and inset analogue gauges.
  for (const sign of [-1, 1]) {
    const x = sign * 0.67;
    box(x, 1.64, 1.06, 0.42, 0.18, 0.29, '#485767', '#1b2836');
    const [cx,cy] = project([x, 1.47, 1.05]);
    c.save(); c.translate(cx,cy);
    const tint = sign === -1 ? '#7dead7' : '#ffc172';
    const f = sign === -1 ? run.speed / run.limit : (4 - run.notch) / 8;
    for (const [r, color] of [[65,'#0e1821'],[61,'#647180'],[58,'#091622']]) {
      c.beginPath(); c.arc(0,0,r,0,2*Math.PI); c.fillStyle=color; c.fill();
    }
    for (let i=0;i<=20;i++) {
      c.save(); c.rotate(-2.2+4.4*i/20);
      c.fillStyle=tint; c.fillRect(-1,-53,2,i%2?4:9); c.restore();
    }
    c.save(); c.rotate(-2.2+4.4*f); c.fillStyle=tint; c.fillRect(-2,-43,4,50); c.restore();
    c.textAlign='center'; c.fillStyle='#f6fafc'; c.font='bold 16px system-ui';
    c.fillText(sign === -1 ? Math.round(run.speed*3.6)+' km/h' : (run.notch ? (run.notch>0?'P':'B')+Math.abs(run.notch) : 'N'),0,33);
    c.restore();
  }
  box(0,1.61,1.07,0.78,0.24,0.22,'#455567','#0c1824');
  const [cx,cy] = project([0,1.58,1.06]);
  c.fillStyle='#112f3a'; c.fillRect(cx-142,cy,284,73);
  c.fillStyle='#89f5dd'; c.textAlign='center'; c.font='bold 23px monospace';
  c.fillText(Math.round(cab.remaining())+' m   '+Math.round(run.elapsed)+' / '+Math.round(run.target)+' s',cx,cy+32);
  c.fillStyle='#415566'; c.fillRect(cx-125,cy+50,250,7);
  c.fillStyle='#5bdeb2'; c.fillRect(cx-125,cy+50,250*Math.min(1,run.position/run.distance),7);
  box(0,1.46,0.54,1.92,0.16,0.31,'#283847','#172332');
  for (let i=0;i<7;i++) {
    const on = [equipment.lights,equipment.wiper,run.assist,run.emergency,cab.junction.enabled,cab.junction.branch,cab.junction.clear][i];
    box(-0.35 + i*0.08,1.48,0.66,0.065,0.019,0.065,on ? (i===3?'#ff6d46':'#56ddbc') : '#566878','#111e2d');
  }
  box(0.29,1.475,0.58,0.13,0.02,0.29,'#101824','#122331');
  const z = 0.67 + run.notch*0.019;
  box(0.29,1.53,z,0.032,0.065,0.04,'#b3c7ce','#8798ab');
  box(0.29,1.56,z,0.15,0.045,0.065,'#a9bbc9','#536779');
  c.restore();
}

export function atmosphere(c, cab, equipment) {
  const { night, weather } = cab.conditions;
  const fog = weather === 'fog';
  c.save();
  c.beginPath(); c.rect(0,46,800,250); c.clip();
  if (night) {
    c.fillStyle = equipment.lights ? '#04112752' : '#010611bf';
    c.fillRect(0,46,800,250);
  }
  if (!equipment.outside) { c.restore(); return; }
  if (fog || weather === 'snow') {
    const haze = c.createRadialGradient(400,145,3,400,145,390);
    haze.addColorStop(0, fog ? '#abbecadb' : '#c5e0ed75');
    haze.addColorStop(1, '#a9c6d40f');
    c.fillStyle=haze; c.fillRect(0,46,800,250);
  }
  if (weather === 'rain' || weather === 'snow') {
    const snow = weather === 'snow';
    const time = equipment.phase;
    c.lineWidth = snow ? 2.8 : 1.2;
    c.strokeStyle = snow ? '#f6faffd0' : '#bbdbed99';
    c.beginPath();
    for (let i=0;i<185;i++) {
      const x = (i*137.36 + 20*Math.sin(time*0.55+i) + 810)%800;
      const y = 46 + (i*63.9 + time*(snow?13:42) + cab.run.position*0.4)%250;
      const radius = Math.hypot(x-400,284-y);
      const angle = Math.atan2(x-400,284-y);
      if (equipment.wiper && radius<216 && Math.abs(angle)<1.04) {
        const phase = Math.asin(angle/1.04);
        const age = Math.min(...[phase,Math.PI-phase].map((p)=>(time-p+8*Math.PI)%(2*Math.PI)));
        if (age < 2.4) continue;
      }
      c.moveTo(x,y); c.lineTo(x+(snow?1:-2),y+(snow?2:8+i%6));
    }
    c.stroke();
  }
  c.restore();
}

// Custom architectural motifs. These are illustrations, not surveys.
const designs = {
  levent: ['glass','#275573','#80cedc'], '4-levent': ['glass','#185c79','#e2d5bc'],
  taksim: ['arch','#842f3a','#efca91'], sishane: ['arch','#476373','#e5cba7'],
  yenikapi: ['tile','#156678','#c4e5df'], uskudar: ['tile','#14518d','#f8dbac'],
  kadikoy: ['wave','#1e6699','#edc154'], halic: ['wave','#1d7487','#d5eaea'],
  seyrantepe: ['glass','#8d2435','#f7b94b'], olimpiyat: ['glass','#345f98','#d6e7ea'],
  'sisli-mecidiyekoy': ['glass','#4e417d','#dfcaeb'], osmanbey: ['arch','#9a5648','#f0dbc1'],
};
export function architecture(c, station, color) {
  let seed = 0;
  for (const ch of station.id) seed = (seed*31+ch.charCodeAt(0))>>>0;
  const [kind, ink, trim] = designs[station.id] ?? [['arch','glass','tile','wave'][seed%4],color,'#dfebe9'];
  c.save();
  c.beginPath(); c.rect(0,58,800,80); c.rect(0,151,800,121); c.clip();
  const w = 90 + seed%32;
  for (let x=-w; x<800; x+=w) {
    c.fillStyle=ink; c.strokeStyle=trim; c.lineWidth=3;
    c.fillRect(x,58,w,26);
    if (kind==='arch') {
      c.fillStyle=trim; c.fillRect(x,58,w,80);
      c.beginPath(); c.arc(x+w/2,111,w/2-6,Math.PI,2*Math.PI);
      c.lineTo(x+w-6,138); c.lineTo(x+6,138); c.closePath();
      c.fillStyle='#f8efe3'; c.fill(); c.strokeStyle=ink; c.lineWidth=7; c.stroke();
    } else if (kind==='glass') {
      const glass=c.createLinearGradient(x,58,x+w,128);
      glass.addColorStop(0,ink); glass.addColorStop(0.5,trim); glass.addColorStop(1,'#6891a3');
      c.fillStyle=glass; c.fillRect(x,58,w,80);
      for(let i=0;i<4;i++) c.fillRect(x+i*w/4,58,2,79);
      c.beginPath(); c.moveTo(x,58); c.lineTo(x+w,136); c.lineTo(x+w,58); c.stroke();
    } else if (kind==='tile') {
      for(let i=0;i<6;i++) for(let j=0;j<4;j++) {
        c.fillStyle=(i+j)%2?trim:ink;
        c.fillRect(x+i*w/6,58+j*17,w/6-1,16);
      }
    } else {
      c.fillStyle=trim; c.fillRect(x,58,w,80);
      for(let j=0;j<4;j++) {
        c.beginPath(); c.moveTo(x,72+14*j);
        c.bezierCurveTo(x+w/3,50+14*j,x+2*w/3,94+14*j,x+w,72+14*j);
        c.strokeStyle=ink; c.stroke();
      }
    }
    c.fillStyle=ink; c.fillRect(x,152,12,120);
    c.fillStyle=trim; c.fillRect(x+2,155,3,117);
    c.fillStyle='#fff6ce'; c.fillRect(x+17,154,w-26,5);
    for(let j=0;j<6;j++) {
      c.fillStyle=j%2?trim:ink;
      c.fillRect(x+j*w/6,218,w/6,7);
    }
  }
  c.restore();
}
