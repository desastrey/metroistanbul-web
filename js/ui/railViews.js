import { architecture, atmosphere, drawDesk, tunnelBay } from '../render/cabScene.js';
import { boardingExtension } from '../sim/passengers.js';
import { createCab } from '../model/cab.js';
import { nextArrivals } from '../sim/scheduler.js';
import { formatClock } from '../sim/clock.js';
import { t, tn } from './i18n.js';
import { announce } from './keyboard.js';
import { changeSeconds } from '../data/loader.js';
import { fareOf } from '../sim/fares.js';
import { formatTL, formatEta } from './labels.js';

const el = (tag, cls, text = '') => {
  const node = document.createElement(tag);
  node.className = cls;
  node.textContent = text;
  return node;
};
function button(cls, title, click) {
  const node = el('button', cls, title);
  node.type = 'button';
  node.onclick = click;
  return node;
}
function view(title, subtitle) {
  const dialog = el('dialog', 'rail-view');
  dialog.setAttribute('aria-label', title);
  const header = el('header', 'rv-head');
  header.append(el('strong', '', title), button('rv-exit', t('Close'), () => dialog.close()));
  const canvas = el('canvas', 'rv-scene');
  canvas.width = 1600;
  canvas.height = 640;
  const ctx = canvas.getContext('2d');
  ctx.scale(2, 2);
  dialog.append(header, el('div', 'rv-note', subtitle), canvas);
  document.body.append(dialog);
  dialog.onkeydown = (e) => e.stopPropagation();
  dialog.onclose = () => dialog.remove();
  // What goes on, said aloud: when it is something else, not at each new number (in 4.Levent the
  // number is part of the name). where: said before it, only once it has changed.
  let told = ['', ''];
  function says(text, where = '') {
    const words = text.replace(/(^|\s)\d[\d.,:]*(%| (min|s|dk|sn)(?=\s|$))?(?=\s|$)/g, '$1');
    if (words === told[0] && where === told[1]) return;
    announce(where === told[1] ? text : where + ' · ' + text);
    told = [words, where];
  }
  function start(draw) {
    dialog.showModal();
    let last = performance.now();
    function frame(now) {
      if (!dialog.open) return;
      draw(Math.min(0.15, Math.max(0, now - last) / 1000));
      last = now;
      requestAnimationFrame(frame);
    }
    frame(last);
  }
  return { dialog, ctx, canvas, start, says };
}

function rect(c, color, x, y, w, h) {
  c.fillStyle = color;
  c.fillRect(x, y, w, h);
}
function label(c, text, x, y, size = 18) {
  c.fillStyle = '#fff';
  c.font = 'bold ' + size + 'px system-ui';
  c.fillText(text, x, y, 740);
}
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const jackets = ['#d35435','#2d6cb0','#94518c','#088675','#da942b','#465064','#905637'];
const skin = ['#b77955','#f1be97','#82513b','#d99d73'];
function person(c, x, y, i, phase = 0, walking = false, scale = 1) {
  const moving = walking && !reducedMotion.matches;
  const step = moving ? Math.sin(phase+i) : 0;
  const lift = moving ? Math.abs(Math.cos(phase+i)) : 0;
  c.save();
  c.translate(x,y);
  c.scale(scale,scale*(.92+(i%5)*.035));
  c.fillStyle = '#101c3040';
  c.beginPath(); c.ellipse(0,0,6,1.4,0,0,Math.PI*2); c.fill();
  c.translate(0,-Math.abs(step)*.65);
  c.lineCap = 'round';
  function limb(color,w,x1,y1,x2,y2,x3,y3) {
    c.strokeStyle = color; c.lineWidth = w;
    c.beginPath(); c.moveTo(x1,y1); c.lineTo(x2,y2); c.lineTo(x3,y3); c.stroke();
  }
  const jacket = jackets[i%jackets.length];
  for (const d of [-1,1]) {
    const foot = d*(1.45+step*3.6);
    const h = d*step < 0 ? lift*2 : 0;
    limb('#263347',2.6,d*1.4,-10,foot*.6+h,-6,foot,-1.3-h);
    rect(c,'#101823',foot-1.2,-1.7-h,3.4,1.6);
    limb(jacket,2.35,3*d,-17,4.5*d-step*d,-13,4*d-step*d*3,-10);
  }
  c.fillStyle = jacket;
  c.beginPath(); c.roundRect(-4,-19,8,11,2); c.fill();
  if (i%3 === 0) {
    rect(c,'#303a4b',-3,-17,6,7);
    rect(c,'#65798a',-2,-14,4,1);
  }
  c.fillStyle = skin[i%4]; c.beginPath(); c.arc(0,-22,3.65,0,Math.PI*2); c.fill();
  c.fillStyle = ['#362621','#1e222b','#724124','#54535a'][i%4];
  c.beginPath(); c.arc(0,-22,3.95,Math.PI*.93,Math.PI*2.08); c.fill();
  if (i%4 === 1) rect(c,c.fillStyle,-3.8,-22,2.2,5);
  c.restore();
}

// A sample of the queue. An animation never changes simulation totals.
// Stagger each door's queue between fully opening and the closing warning.
export function boardingProgress(arrival, rank, rows) {
  if (!arrival || arrival.arriveIn >= -1.5) return 0;
  const window = arrival.departIn - arrival.arriveIn - 4;
  if (window <= 0) return 0;
  const duration = Math.min(window, 2.6);
  const delay = rank * (window-duration)/Math.max(1,rows-1);
  return Math.max(0,Math.min(1,(-arrival.arriveIn-1.5-delay)/duration));
}

function cardholder(c,x,y,time,moving) {
  c.save();
  c.beginPath();
  c.arc(x, y - 13, 19, 0, Math.PI * 2);
  c.fillStyle = '#ffc343'; c.fill();
  c.strokeStyle = '#15283f'; c.lineWidth = 3; c.stroke();
  person(c, x, y, 1, time*8, moving);
  c.restore();
}

function platformCrowd(c,time,n,arrival,room) {
  const boarding = Math.min(n,Math.max(0,room));
  const rows = Math.ceil(boarding/4);
  for (let i=0; i<n; i++) {
    const row = Math.floor(i/4);
    const center = 98 + 200*(i%4);
    const progress = i < boarding ? boardingProgress(arrival,row,rows) : 0;
    if (progress >= 1) continue;
    const p = reducedMotion.matches ? 0 : progress*progress*(3-2*progress);
    const side = row%2 ? -1 : 1;
    const x = center + side*(18+Math.floor(row/2)*9)*(1-p);
    const y = 299 + row%3*7 - p*(15+row%3*7);
    c.save();
    c.globalAlpha = Math.min(1,(1-p)*5);
    person(c,x,y,i,time*8,p>0,1.18-.25*p);
    c.restore();
  }
}

function cutaway(c, station, svc, time, count, arrival, sinceDeparture, room) {
  const color = svc.line.color;
  rect(c, '#acccd9', 0, 0, 800, 320);
  for (let i = 0; i < 28; i++) {
    const h = 14 + (i * 13 % 30);
    rect(c, '#829fb1', i * 30, 46 - h, 28, h);
    for (let j = 0; j < 3; j++) rect(c, '#c8dce2', i * 30 + 4 + 8 * j, 51 - h, 4, 5);
  }
  rect(c, '#29384d', 0, 46, 800, 274);
  rect(c, '#e4e6df', 0, 58, 800, 80);
  rect(c, '#ccd7da', 0, 151, 800, 135);
  architecture(c, station, color);
  rect(c, color, 0, 167, 800, 8);
  rect(c, '#11263c', 0, 7, 420, 38);
  label(c, svc.line.code + '   ' + station.name, 16, 34, 23);
  rect(c, '#152e42', 254, 65, 196, 30);
  label(c, t('Turnstiles'), 268, 87);
  for (let x = 280; x < 440; x += 36) {
    rect(c, '#4a6373', x, 114, 11, 24);
    rect(c, '#0bbc80', x, 110, 11, 5);
    rect(c, '#647986', x + 11, 120, 18, 3);
  }
  for (let i = 0; i < 22; i++) rect(c, '#526576', 507 + i * 11, 138 + i * 6, 12, 16);
  rect(c, '#14283a', 18, 183, 440, 34);
  label(c, '→ ' + svc.terminus.name, 32, 207, 21);
  const n = Math.min(60, count);
  for (let i = 0; i < Math.min(10, n); i++) {
    const x = (time * 26 + i * 79) % 750;
    person(c, x, 138 + Math.max(0, x - 507) * 6 / 11, i, time*7, true);
  }

  rect(c, '#ffbc39', 0, 278, 800, 6);
  for (let i = 0; i < 800; i += 26) rect(c, '#0e1623', i, 300, 18, 20);
  rect(c, '#93a2aa', 0, 304, 800, 5);
  const departing = sinceDeparture >= 0 && sinceDeparture < 8;
  const trainVisible = departing || (arrival && arrival.arriveIn <= 10);
  const offset = departing ? 800 * (sinceDeparture / 8) ** 2 : -800 * (Math.max(0, arrival?.arriveIn ?? 10) / 10) ** 2;
  const door = departing || !arrival ? 0 : Math.max(0, Math.min(1, -arrival.arriveIn / 1.5, (arrival.departIn - 1) / 1.5));
  if (trainVisible) for (let i = 0; i < 4; i++) {
    const x = offset + i * 200;
    rect(c, '#172331', x + 14, 289, 164, 14);
    rect(c, '#eef2f3', x, 224, 196, 70);
    rect(c, color, x, 264, 196, 9);
    for (let j = 0; j < 4; j++) {
      const windowX = x + 10 + j * 29 + (j > 1 ? 60 : 0);
      rect(c,'#263b4a',windowX,233,24,23);
      c.save();
      c.beginPath(); c.rect(windowX+1,234,22,21); c.clip();
      rect(c,'#f2dfba',windowX+1,234,22,21);
      person(c,windowX+8,262,i*4+j);
      person(c,windowX+18,266,i*4+j+1);
      rect(c,'#30455b55',windowX,233,24,23);
      c.restore();
    }
    rect(c, color, x + 75, 230, 46, 62);
    rect(c, '#162633', x + 97 - door * 19, 230, 2 + door * 38, 62);
    rect(c, door > .9 ? '#51efa2' : '#ffc568', x+91,225,14,3);
    if (door > .2) rect(c,'#d4d1bf',x+98-19*door,282,38*door,8);
  }
  rect(c,'#68777e',0,291,800,29);
  rect(c,'#ffcc58',0,294,800,3);
  for (let i=0;i<800;i+=18) rect(c,'#c7942d',i,294,3,3);
  platformCrowd(c,time,n,departing ? null : arrival,room);
}

function availableRoom(ctx, svc, station, arrival) {
  if (!arrival || arrival.arriveIn > 0) return 0;
  const p = ctx.passengers;
  return p.capacityOf(svc) - p.loadOf(arrival.tripId) + p.alightingAt(arrival.tripId, station.id);
}

export function railWays(services, station) {
  return services.filter((svc) => {
    const i = svc.stopIndex.get(station.id);
    return i !== undefined && svc.profile.stops[i].meters > 0;
  });
}

export function insideStation(station, ways, ctx) {
  const v = view(station.name, t('Illustrative layout · counts and arrivals from the simulation'));
  const select = el('select', 'rv-select');
  select.setAttribute('aria-label', t('Direction'));
  const groups = new Map();
  for (const svc of ways) {
    if (!groups.has(svc.dirKey)) groups.set(svc.dirKey, []);
    groups.get(svc.dirKey).push(svc);
  }
  for (const [key, group] of groups) {
    const names = [...new Set(group.map((s) => s.terminus.name))];
    select.add(new Option(group[0].line.code + ' → ' + names.join(' / '), key));
  }
  const board = el('div', 'rv-board');
  const gates = el('div', 'rv-note');
  const drive = button('rv-drive', t('Driver mode'), () => {
    v.dialog.close();
    driveTrain(current, current.stopIndex.get(station.id), ctx);
  });
  let current;
  v.canvas.before(select);
  const ride = button('rv-ride', t('Passenger mode'), () => {
    v.dialog.close();
    passengerMode(station, ctx, select.value);
  });
  v.dialog.append(board, gates, ride, drive);
  let last, departure, direction;
  v.start(() => {
    const now = ctx.now();
    if (last === now && current?.dirKey === select.value) return;
    last = now;
    const group = groups.get(select.value);
    const first = group.flatMap((svc) => nextArrivals(svc, svc.stopIndex.get(station.id), now, 1).map((a) => ({ ...a, svc })))
      .sort((a, b) => a.departIn - b.departIn)[0];
    current = first?.svc ?? group[0];
    const count = ctx.passengers.waitingByService(station.id).find((q) => q.svcId === select.value)?.count ?? 0;
    if (direction !== select.value) departure = undefined;
    direction = select.value;
    if (first?.arriveIn <= 0) departure = now + first.departIn;
    cutaway(v.ctx, station, current, now, count, first, now - departure, availableRoom(ctx,current,station,first));
    const status = !first ? t('No departures') : first.arriveIn > 0 ? t('Arrives in {eta}', { eta: formatEta(first.arriveIn) })
      : t('Departs in {eta}', { eta: formatEta(first.departIn) });
    board.textContent = formatClock(now) + '   ·   ' + t('{n} waiting', { n: count }) + '   ·   ' + status;
    v.says(t('{n} waiting', { n: count }) + ' · ' + status, select.selectedOptions[0].text);
    const names = ctx.siteOf(station.id)?.entrances.map(([, , ref, name]) => name || ref).filter(Boolean);
    gates.textContent = names?.length ? t('Nearby entrances') + ' · ' + names.join(' · ') : '';
  });
}

// Project trackside points in metres onto a cab windscreen.
function windscreen(c, cab, color, destination, equipment) {
  const { run } = cab;
  const left = cab.remaining();
  const zScale = (z) => 420 / z;
  // Integrate signed curvature along the next 120 m from the cab tangent.
  const offsets = [0];
  let heading = 0;
  for (let z = 0; z < 168; z += 6) {
    const bend = Math.max(-0.009, Math.min(0.009, cab.track(z + 3).bend));
    offsets.push(offsets.at(-1) + 6 * Math.sin(heading + 3 * bend));
    heading += 6 * bend;
  }
  const { junction, conditions } = cab;
  const outside = equipment.outside;
  const branchX = cab.offset(run.position);
  const tangent = (cab.offset(run.position + 1) - cab.offset(run.position - 1)) / 2;
  const centre = (z) => {
    const i = Math.floor(z / 6);
    return 400 + equipment.eye * (86 - zScale(z)) - (branchX + tangent*z) * zScale(z) + (offsets[i] + (offsets[i + 1] - offsets[i]) * (z / 6 - i)) * zScale(z);
  };
  const point = (x, y, z) => [centre(z) + x * zScale(z), 145 + (1.85 - y) * zScale(z)];
  function face(fill, ...points) {
    c.fillStyle = fill;
    c.beginPath();
    for (const p of points) c.lineTo(...point(...p));
    c.closePath();
    c.fill();
  }
  rect(c, '#0a111b', 0, 0, 800, 420);
  if (outside) {
    const sky = c.createLinearGradient(0, 40, 0, 160);
    sky.addColorStop(0, conditions.night ? '#060d21' : '#76bde0');
    sky.addColorStop(1, conditions.night ? '#594563' : '#f2dbc1');
    rect(c, sky, 0, 40, 800, 110);
    rect(c, conditions.night ? '#17222d' : '#606f61', 0, 150, 800, 185);
    for (let i=0; i<40; i++) {
      const x = i*24 - (run.position*0.03)%24;
      const h = 13 + (i*31)%53;
      rect(c, conditions.night ? '#152037' : '#718fa5', x, 151-h, 22, h);
      for (let row=0; row<h/10; row++) for(let col=0; col<3; col++) {
        if ((i+col+row)%3) rect(c, conditions.night ? '#f2c777' : '#b6ccd8', x+2+col*7, 155-h+row*9, 4, 3);
      }
    }
  }
  for (let start = 118 - run.position % 6; start > -5; start -= 6) {
    const z = Math.max(1,start);
    const far = start + 6;
    const bay = Math.round((run.position + start - 4)/6);
    const platform = z > left - Math.min(100, run.distance * 0.15) && z < left + 12;
    const split = junction.enabled && z > cab.signalDistance() && z < cab.signalDistance() + junction.span + 24;
    const tunnel = !outside && !platform && !split;
    if (tunnel) tunnelBay(face,z,far,bay,equipment.lights);
    face('#28323a', [-2,0,z], [split?6:2,0,z], [split?6:2,0,far], [-2,0,far]);
    const s = zScale(z);
    for (const side of [-1, 1]) {
      if (tunnel) continue;
      const x = side * 3.3 + (split && side>0 ? 4.4 : 0);
      if (outside && !platform) {
        if (Math.floor((run.position + z) / 6) % 4 === 0) {
          const [pole, top] = point(x, 4.6, z);
          rect(c,'#596573',pole,top,0.09*s,4.6*s);
          rect(c,conditions.night ? '#fff4ad' : '#efefed',pole-0.15*s,top,0.4*s,0.14*s);
        }
        continue;
      }
      const wall = platform ? side * 5 : x;
      face(platform ? '#bccdd1' : '#263342', [wall, 0, z], [wall, 5, z], [wall, 5, far], [wall, 0, far]);
      face(platform ? color : '#405267', [wall, 2, z], [wall, 2.3, z], [wall, 2.3, far], [wall, 2, far]);
      face('#fef7ca', [x, 3.6, z], [x, 3.7, z], [x, 3.7, z + 3], [x, 3.6, z + 3]);
      if (platform) {
        face('#819298', [side * 1.55, 1, z], [wall, 1, z], [wall, 1, far], [side * 1.55, 1, far]);
        face('#ffd661', [side * 1.6, 1, z], [side * 1.75, 1, z], [side * 1.75, 1, far], [side * 1.6, 1, far]);
        face('#4f585c',[side*1.55,0,z],[side*1.55,1,z],[side*1.55,1,far],[side*1.55,0,far]);
        const column = side*4.15;
        face('#8b989e',[column,1,z],[column,4.7,z],[column+side*.42,4.7,z],[column+side*.42,1,z]);
        face('#ffffff',[column,1,z],[column,4.7,z],[column,4.7,z+.4],[column,1,z+.4]);
        if (bay%2===0 && z>3) {
          const [sx,sy] = point(side*3.32,3.24,z);
          rect(c,'#16242c',sx-s*1.16,sy-s*.38,s*2.32,s*.49);
          c.save();
          c.textAlign='center'; c.font='bold '+s*.26+'px system-ui'; c.fillStyle='#fff';
          c.fillText(equipment.station,sx,sy,s*2.15);
          c.restore();
        }
        // Spread a sample of the waiting queue across consecutive bays.
        const row = Math.floor((left+12-start)/6);
        for (let j=0; j<3; j++) {
          if (row*6 + 2*j + (side>0 ? 1 : 0) >= equipment.waiting) break;
          const depth = z+1+j*1.4;
          const [px,py] = point(side*(2.26+.28*((bay+j)%4)),1,depth);
          person(c,px,py,Math.abs(bay*3+j+side),0,false,zScale(depth)*.066);
        }
      }
    }
    if (!outside && !tunnel) {
      face('#485762',[-5,4.7,z],[6,4.7,z],[6,4.7,far],[-5,4.7,far]);
      rect(c,'#82939c',centre(z)-5*s,145-2.85*s,11*s,.1*s);
    }
    for (let d = far; d > z; d--) {
      const k = zScale(d);
      face('#55575a',[-1.21,0,d],[1.21,0,d],[1.21,0,d+.24],[-1.21,0,d+.24]);
      for (const x of [-.77,.68]) rect(c,'#171c21',centre(d)+x*k,145+1.85*k,.22*k,.038*k);
    }
    if (split || (junction.enabled && cab.offset(run.position + far,true))) {
      const a = cab.offset(run.position+z,true), b = cab.offset(run.position+far,true);
      for (const x of [-0.72,0.72]) face(junction.branch ? '#ffcc72' : '#83919b',
        [x+b,0,far],[x+b+0.09,0,far],[x+a+0.09,0,z],[x+a,0,z]);
    }
    for (const x of [-0.72, 0.72]) {
      face('#161b21',[x,-.1,far],[x+.14,-.1,far],[x+.14,-.1,z],[x,-.1,z]);
      face('#d2dce0', [x, 0, far], [x + 0.08, 0, far], [x + 0.08, 0, z], [x, 0, z]);
    }
  }
  const signalZ = cab.signalDistance();
  if (junction.enabled && signalZ > 1 && signalZ < 150) {
    const [sx, sy] = point(-1.8, 2.55, signalZ);
    const scale = Math.min(180,zScale(signalZ));
    rect(c,'#818d99',sx-0.05*scale,sy,0.1*scale,2.55*scale);
    rect(c,'#0a0d10',sx-0.26*scale,sy-0.3*scale,0.52*scale,1.06*scale);
    c.save();
    c.fillStyle = junction.clear ? (junction.branch ? '#ffbf35' : '#65ff99') : '#ff4437';
    c.shadowColor = c.fillStyle; c.shadowBlur = 12;
    c.beginPath(); c.arc(sx,sy+(junction.clear?0.48:0)*scale,Math.max(3,0.17*scale),0,Math.PI*2); c.fill();
    c.restore();
  }
  if (left < 160 && left > -5) {
    const z = left + 11;
    const [x, y] = point(1.95, 2.3, z);
    const k = zScale(z);
    rect(c, '#eef4f7', x, y, k * 0.08, 1.3 * k);
    rect(c, '#ffb33d', x - k * 0.4, y - k * 0.4, k * 0.8, k * 0.8);
  }
  rect(c, '#101d2b', 0, 0, 800, 44);
  rect(c, color, 0, 42, 800, 4);
  c.save();
  c.beginPath(); c.rect(0, 0, 646, 42); c.clip();
  label(c, destination, 22, 31, 25);
  c.restore();
  const track = cab.track();
  rect(c, run.speed > track.cap + 0.3 ? '#be4029' : '#226555', 648, 3, 144, 36);
  label(c, Math.round(track.cap * 3.6) + ' km/h', 663, 30, 23);
  if (equipment.lights) {
    const beam = c.createRadialGradient(400, 217, 1, 400, 217, 262);
    beam.addColorStop(0, '#fff3b543');
    beam.addColorStop(1, '#fff3b500');
    rect(c, beam, 0, 90, 800, 190);
  }
  atmosphere(c, cab, equipment);
  if (equipment.wiper) {
    const angle = Math.sin(equipment.phase) * 1.04;
    c.save();
    c.translate(400, 284);
    c.rotate(angle);
    rect(c, '#07121b', -4, -213, 8, 216);
    rect(c, '#3e5361', -2, -218, 3, 152);
    c.restore();
  }
  drawDesk(c, cab, equipment);
}

const notchLabel = (n) => n > 0 ? 'P' + n : n < 0 ? 'B' + -n : 'N';

export function driveTrain(svc, index, ctx) {
  const v = view(t('Driver mode') + ' · ' + svc.line.code, t('Practice run · independent of the network clock'));
  v.dialog.classList.add('rv-cab');
  v.canvas.height = 840;
  v.ctx.scale(2, 2);
  const equipment = { lights: true, wiper: false, phase: 0, eye: 0, outside: svc.line.type !== 'metro' };
  let drag = null;
  v.canvas.onpointerdown = (e) => {
    drag = { x: e.clientX, eye: equipment.eye };
    v.canvas.setPointerCapture(e.pointerId);
  };
  v.canvas.onpointermove = (e) => {
    if (!drag) return;
    equipment.eye = Math.max(-0.26, Math.min(0.26, drag.eye + (drag.x-e.clientX)/v.canvas.clientWidth));
    paint();
  };
  v.canvas.onlostpointercapture = () => { drag = null; };
  v.canvas.ondblclick = () => { equipment.eye = 0; paint(); };
  const switches = el('div', 'rv-switches');
  for (const [key, title] of [['lights', t('Headlights')], ['wiper', t('Wiper')]]) {
    const control = button('rv-' + key, title, () => {
      equipment[key] = !equipment[key];
      control.setAttribute('aria-pressed', String(equipment[key]));
      paint();
    });
    control.setAttribute('aria-pressed', String(equipment[key]));
    switches.append(control);
  }
  const cab = createCab(svc, index);
  const { run, junction, conditions } = cab;
  Object.assign(conditions, ctx.cabConditions());
  const scenario = el('details', 'rv-scenario');
  const settings = el('div', 'rv-options');
  const sky = el('select', 'rv-weather');
  sky.setAttribute('aria-label', t('Driving weather'));
  for (const [id, name] of [['clear', t('Clear skies')], ['rain', t('Rain')], ['fog', t('Fog')], ['snow', t('Snow')]])
    sky.add(new Option(name, id, false, conditions.weather === id));
  sky.onchange = () => {
    conditions.weather = sky.value;
    if (sky.value !== 'clear') equipment.outside = true;
    paint();
  };
  const night = button('rv-night', t('Night'), () => { conditions.night = !conditions.night; paint(); });
  const outside = button('rv-outside', t('Open air'), () => { equipment.outside = !equipment.outside; paint(); });
  const exercise = button('rv-exercise', t('Junction exercise'), () => { cab.signal('enable'); paint(); });
  const points = button('rv-points', '', () => { cab.signal('switch'); paint(); });
  const release = button('rv-release', '', () => { cab.signal('release'); paint(); });
  const aspect = el('div', 'rv-aspect');
  const routing = el('div', 'rv-routing');
  routing.append(aspect, points, release);
  settings.append(sky, night, outside, exercise);
  scenario.append(el('summary', '', t('Weather, night and switches')), settings,
    el('small', '', t('Drag the cab to look around. Enable the junction before departure.')));
  const stops = svc.profile.stops;
  const meters = el('div', 'rv-meters');
  const readings = [t('Speed'), t('To marker'), t('Braking distance'), t('Target time')].map((name) => {
    const box = el('div', '');
    const value = el('b', '');
    box.append(el('small', '', name), value);
    meters.append(box);
    return value;
  });
  const message = el('div', 'rv-message');
  const controls = el('div', 'rv-controls');
  const driveInfo = el('div', 'rv-info');
  const lever = el('input', 'rv-lever');
  lever.type = 'range';
  lever.min = '-4';
  lever.max = '4';
  lever.step = '1';
  lever.setAttribute('aria-label', t('Brake and power notches'));
  const leverValue = el('b', 'rv-notch');
  const leverBox = el('div', 'rv-lever-box');
  leverBox.append(el('span', '', 'B4'), lever, el('span', '', 'P4'), leverValue);
  const alignment = el('div', 'rv-alignment');
  const pointer = el('i', '');
  alignment.append(pointer);
  const report = el('div', 'rv-report');
  const keys = { ArrowUp: 'up', ArrowDown: 'down', e: 'emergency', E: 'emergency', ArrowRight: 'coast', d: 'doors', D: 'doors' };
  let paused = false;
  let rate = 1;
  const set = (action) => {
    if (action === 'retry') {
      paused = false;
      cab.command(action);
    } else if (!paused) {
      if (action === 'doors' && run.phase === 'run') {
        const station = stops[run.index + 1].station;
        const queue = ctx.passengers.waitingByService(station.id).find((q) => q.svcId === svc.dirKey)?.count ?? 0;
        run.boardingSeconds = 4 + boardingExtension(queue, 0, ctx.passengers.capacityOf(svc));
      }
      cab.command(action);
    }
    paint();
  };
  lever.oninput = () => { cab.notch(+lever.value); paint(); };
  const assist = button('rv-assist', t('Brake assist'), () => set('assist'));
  const emergency = button('rv-emergency', t('Emergency · E'), () => set('emergency'));
  switches.append(assist, emergency);
  const buttons = {};
  for (const [action, title] of [['power', t('Full power')], ['coast', t('Coast →')], ['brake', t('Full brake')], ['doors', t('Doors · D')]]) {
    buttons[action] = button('rv-' + action, title, () => set(action));
    controls.append(buttons[action]);
  }
  const footer = el('div', 'rv-foot');
  const score = el('span', '');
  const pause = button('', '', () => { paused = !paused; paint(); });
  const speed = button('', '1×', () => {
    rate = rate === 1 ? 3 : 1;
    speed.textContent = rate + '×';
  });
  const retry = button('', t('Retry segment'), () => set('retry'));
  footer.append(score, speed, pause, retry);
  v.canvas.before(scenario);
  v.dialog.append(driveInfo, routing, meters, alignment, message, leverBox, controls, switches, footer, report);
  const onVisibility = () => {
    if (document.hidden) { paused = true; paint(); }
  };
  document.addEventListener('visibilitychange', onVisibility);
  v.dialog.addEventListener('close', () => document.removeEventListener('visibilitychange', onVisibility), { once: true });
  v.dialog.addEventListener('keydown', (event) => {
    if (event.target === lever && event.key === 'ArrowLeft') return;
    if (event.altKey || event.ctrlKey || event.metaKey || !Object.hasOwn(keys, event.key)) return;
    event.preventDefault();
    if (!event.repeat) set(keys[event.key]);
  });

  function paint() {
    const here = stops[run.index].station.name;
    const next = stops[run.index + 1].station.name;
    const left = cab.remaining();
    const brake = cab.braking();
    const running = run.phase === 'run';
    night.setAttribute('aria-pressed', String(conditions.night));
    outside.setAttribute('aria-pressed', String(equipment.outside));
    exercise.setAttribute('aria-pressed', String(junction.enabled));
    exercise.disabled = !!run.position || junction.clear;
    routing.hidden = !junction.enabled;
    const passed = cab.signalDistance() <= 0;
    points.disabled = passed || junction.clear || !running;
    release.disabled = passed || !running;
    points.textContent = junction.branch ? t('Diverging · 35 km/h') : t('Straight track');
    release.textContent = junction.clear ? t('Set red') : t('Clear signal');
    const red = junction.enabled && !junction.clear && !passed;
    aspect.textContent = passed ? t('Signal passed') : (red ? '🔴 ' : junction.branch ? '🟡 ' : '🟢 ') + Math.ceil(cab.signalDistance()) + ' m';
    const stopped = !run.speed && Math.abs(left) <= 5;
    const boarding = run.phase === 'boarding';
    equipment.station = next;
    if (left < 230 && equipment.stop !== run.index) {
      equipment.stop = run.index;
      equipment.waiting = ctx.passengers.waitingByService(stops[run.index+1].station.id).find(q => q.svcId === svc.dirKey)?.count ?? 0;
    }
    windscreen(v.ctx, cab, svc.line.color, here + '   →   ' + next, equipment);
    readings[0].textContent = (run.speed * 3.6).toFixed(1) + ' km/h';
    readings[1].textContent = left.toFixed(1) + ' m';
    readings[2].textContent = brake.toFixed(1) + ' m';
    readings[3].textContent = Math.floor(run.elapsed) + ' / ' + Math.round(run.target) + ' s';
    const track = cab.track();
    const km = (n) => Math.round(n * 3.6);
    const overspeed = run.speed > track.cap + 0.3;
    const info = t('Limit {cap} · guide {guide} km/h', { cap: km(track.cap), guide: km(track.guide) });
    driveInfo.textContent = info + '   ·   ' + t('Overspeed {n} s', { n: run.overspeed.toFixed(1) });
    driveInfo.classList.toggle('warning', overspeed);
    lever.disabled = !running || paused || run.emergency;
    lever.value = String(run.notch);
    leverValue.textContent = notchLabel(run.notch);
    lever.setAttribute('aria-valuetext', leverValue.textContent);
    assist.setAttribute('aria-pressed', String(run.assist));
    assist.disabled = paused || !running;
    emergency.disabled = paused || !running || !run.speed || run.emergency;
    emergency.setAttribute('aria-pressed', String(run.emergency));
    // The green band is ±5 metres. The pointer shows the predicted stop.
    const error = (red ? cab.signalDistance() - 3 : left) - brake;
    alignment.hidden = !running || (red ? cab.signalDistance() : left) > 60;
    pointer.style.left = Math.min(99, Math.max(1, 50 - error * 2)) + '%';
    let hint = t('Stop within 5 m of the marker, then open the doors.');
    if (!run.speed && !stopped) hint = t('Select power to depart. Stop within 5 m of the marker.');
    // At constant speed the brake point advances by one metre per metre
    // travelled. Under power the stopping distance grows as well.
    const closing = run.speed * (run.setting === 'power' && run.speed < run.limit ? 1 + run.notch / 4 : 1);
    if (closing && run.setting !== 'brake' && left - brake <= closing * 5) {
      hint = t('Prepare to brake · {n} m to braking point', { n: Math.ceil(left - brake) });
    }
    if (run.speed && left - brake <= 5) hint = run.setting === 'brake' ? t('Braking') : t('Brake now');
    if (run.speed && left <= 60 && (run.setting === 'brake' || error > 5)) hint = t('Predicted stop · {n} m from marker', { n: error.toFixed(1) });
    if (run.speed > track.guide + 0.5 && !run.assist && run.setting !== 'brake') hint = t('Brake now');
    if (run.setting === 'brake' && run.notch > -4 && error < -5) hint = t('Increase braking');
    if (run.intervention && run.speed) hint = t('Brake assist active');
    if (overspeed) hint = t('Above the limit · slow down');
    if (run.emergency) hint = t('Emergency braking');
    if (stopped) hint = t('Open doors to board passengers') + ' · ' + left.toFixed(1) + ' m';
    if (boarding) hint = run.dwell ? t('Boarding · {n} s', { n: Math.ceil(run.dwell) }) : t('Close doors to continue');
    if (red && running && !run.emergency) {
      hint = run.speed && error <= 5 && !run.intervention ? t('Brake now') : t('Stop before red or clear the signal');
    }
    if (run.phase === 'red') hint = t('Red signal passed · retry this segment');
    if (run.phase === 'missed') hint = t('Past the marker · retry this segment');
    if (run.phase === 'finished') hint = t('Terminus reached');
    message.textContent = paused ? t('Paused') : hint;
    v.says(message.textContent, here + ' → ' + next);
    message.classList.toggle('warning', red || run.phase === 'red' || run.phase === 'missed' || (running && (overspeed || run.emergency || (run.speed > 0 && left - brake <= 5 && run.setting !== 'brake' && !run.assist))));
    for (const [action, btn] of Object.entries(buttons)) {
      btn.disabled = paused || run.emergency || (action === 'doors' ? !(running && stopped || boarding && !run.dwell) : !running);
      btn.setAttribute('aria-pressed', String(action === 'doors' ? boarding : running && run.setting === action && (action === 'coast' || Math.abs(run.notch) === 4)));
    }
    score.textContent = t('{n} points', { n: run.points });
    pause.textContent = paused ? t('Resume') : t('Pause');
    retry.disabled = run.phase === 'finished';
    if (run.history.length > report.childElementCount) {
      const leg = run.history.at(-1);
      const delta = Math.round(leg.delay);
      report.prepend(el('div', '', leg.station + ' · ' + leg.points + '/100 · ' + leg.error.toFixed(1) + ' m · ' +
        (delta > 0 ? '+' : '') + delta + ' s' + (leg.assisted ? ' · ' + t('Brake assist') : '')));
    }
  }
  v.start((dt) => {
    if (dt && (paused || ['red', 'missed', 'finished'].includes(run.phase))) return;
    // Keep the brake window controllable even during accelerated practice.
    const target = junction.enabled && !junction.clear ? cab.signalDistance() - 3 : cab.remaining();
    const approach = run.speed > 0 && target - cab.braking() < 5 * run.speed;
    const actualRate = approach ? 1 : rate;
    speed.textContent = actualRate === rate ? rate + '×' : '3× → 1×';
    if (!paused) {
      equipment.phase += dt * 3;
      cab.step(dt * actualRate);
    }
    paint();
  });
}

// Passenger mode watches an actual simulated trip. Its ticket belongs to
// this session only and does not change the network's passenger counts.
function carriage(c, tr, time, ratio) {
  const color = tr.line.color;
  rect(c, '#dbe5e9', 0, 0, 800, 320);
  rect(c, color, 0, 42, 800, 8);
  rect(c, '#354454', 0, 257, 800, 63);
  for (const x of [20, 530]) {
    rect(c, '#44576a', x, 68, 250, 120);
    rect(c, '#162638', x + 7, 75, 236, 106);
    const motion = (tr.elapsed * 90) % 230;
    if (tr.state === 'moving') rect(c, '#fce7a1', x + 7 + motion, 85, 5, 65);
    else label(c, tr.at.name.slice(0, 18), x + 15, 136, 18);
    rect(c, color, x, 197, 250, 44);
    rect(c, '#98aab8', x, 240, 250, 15);
  }
  rect(c, '#152b3f', 290, 55, 220, 203);
  for (const i of [-1, 1]) {
    const x = 400 + (i < 0 ? -108 : 0) + i * 66 * tr.doors;
    rect(c, '#9eafb8', x, 60, 106, 196);
    rect(c, '#35536a', x + 10, 77, 86, 98);
  }
  for (const x of [140, 275, 520, 650]) {
    rect(c, '#8499a8', x, 55, 8, 238);
    rect(c, '#f3f7fa', x, 55, 3, 238);
  }
  for (let i = 0; i < Math.round(26 * ratio); i++) {
    c.save();
    c.translate(38 + i * 137 % 724 + Math.sin(time + i) * 2, 269 + (i * 7 % 45));
    c.scale(4.3, 4.3);
    person(c, 0, 0, i);
    c.restore();
  }
  rect(c, '#152a3c', 0, 0, 800, 42);
  label(c, tr.line.code + '   ' + tr.at.name + (tr.next ? '   →   ' + tr.next.name : ''), 20, 30, 23);
}

export function passengerMode(origin, ctx, preferred) {
  const v = view(t('Passenger mode'), t('Simulated İstanbulkart · follows the network clock'));
  const clock = ctx.passengerClock();
  const legs = [];
  const choose = el('select', 'rv-select');
  const dest = el('select', 'rv-select');
  choose.setAttribute('aria-label', t('Direction'));
  dest.setAttribute('aria-label', t('Get off at'));
  const ticket = el('div', 'rv-note');
  const board = el('div', 'rv-board');
  const action = button('rv-action', '', act);
  const speeds = el('div', 'rv-switches');
  function rate(n) {
    clock(n);
    for (const b of speeds.children) b.setAttribute('aria-pressed', String(+b.value === n));
  }
  for (const n of [0, 1, 10, 60]) {
    const b = button('rv-rate', n ? n + '×' : t('Pause'), () => rate(n));
    b.value = n;
    speeds.append(b);
  }
  rate(1);
  v.dialog.addEventListener('close', () => clock(), { once: true });
  v.canvas.before(choose, dest);
  v.dialog.append(board, ticket, action, speeds);
  let station = origin, options, svc, index, target, trip, ready, phase, boarded, walkStart;
  let boardingView = null;
  function destinations() {
    const option = options[+choose.value];
    svc = option.svc;
    index = svc.stopIndex.get(option.st.id);
    dest.replaceChildren();
    svc.profile.stops.forEach((s, i) => {
      if (i > index) dest.add(new Option('↓ ' + s.station.name, String(i)));
    });
    target = index + 1;
  }
  function platform() {
    phase = 'gate';
    choose.disabled = dest.disabled = false;
    choose.replaceChildren();
    const locations = [{ st: station, seconds: 0 }];
    for (const w of ctx.network.walks ?? []) {
      if (!w.between.includes(station.id)) continue;
      const st = ctx.network.stations.get(w.between.find((id) => id !== station.id));
      if (st) locations.push({ st, seconds: w.seconds });
    }
    options = locations.flatMap(({ st, seconds }) => railWays(ctx.services, st).map((s) => ({ svc: s, st, seconds })));
    options.forEach((o, i) => choose.add(new Option((o.seconds ? '↗ ' + o.st.name + ' · ' : '') + o.svc.line.code + ' → ' + o.svc.terminus.name, String(i))));
    if (preferred) choose.selectedIndex = Math.max(0, options.findIndex((o) => o.svc.dirKey === preferred));
    preferred = null;
    if (options.length) destinations();
    action.textContent = legs.length ? t('Transfer · tap card') : t('Tap İstanbulkart');
    action.disabled = !options.length;
    const total = fareOf({ legs }, 'full', ctx.dateOf?.(legs[0]?.board ?? ctx.now()) ?? undefined).total;
    ticket.textContent = origin.name + '   ·   ' + tn(legs.length, '{n} ride', '{n} rides') + '   ·   ' + formatTL(total);
  }
  function alight(i) {
    const stops = svc.profile.stops.slice(index, i + 1);
    station = stops.at(-1).station;
    legs.push({ kind: 'ride', line: svc.line, from: stops[0].station.id, to: station.id, stops, board: boarded });
    rate(1);
    platform();
  }
  function act() {
    if (phase === 'gate') {
      const o = options[+choose.value];
      const last = legs.at(-1);
      const walk = o.seconds || (last ? changeSeconds(station, last.line.code, svc.line.code) : 12);
      station = o.st;
      walkStart = ctx.now();
      ready = walkStart + walk;
      choose.disabled = dest.disabled = true;
      phase = 'wait';
      action.textContent = t('Cancel boarding');
    } else if (phase === 'wait') {
      station = legs.length ? ctx.network.stations.get(legs.at(-1).to) : origin;
      platform();
    } else if (phase === 'ride') {
      const tr = ctx.trains().find((x) => x.id === trip);
      if (tr?.doors && tr.stopIndex > index) alight(tr.stopIndex);
      else if (tr?.next) {
        target = tr.stopIndex + 1;
        dest.value = String(target);
      }
    }
  }
  choose.onchange = destinations;
  dest.onchange = () => { target = +dest.value; };
  platform();
  v.start(() => {
    const now = ctx.now();
    let status;
    if (phase === 'ride') {
      const tr = ctx.trains().find((x) => x.id === trip);
      if (!tr || tr.stopIndex > target || (tr.stopIndex === target && tr.doors > 0)) {
        alight(target);
        return;
      }
      const ratio = ctx.passengers.loadOf(tr.id) / ctx.passengers.capacityOf(svc);
      // The ticket is already valid. Animate the last steps through the door
      // without holding the train or changing the fare or simulation clock.
      const progress = boardingView ? (now-boarded)/boardingView.duration : 1;
      if (progress < 1 && tr.doors > 0 && !reducedMotion.matches) {
        const { st, count, first, room } = boardingView;
        const elapsed = now-boarded;
        cutaway(v.ctx, st, svc, now, count, { arriveIn: first.arriveIn-elapsed, departIn: first.departIn-elapsed }, NaN, room);
        cardholder(v.ctx,498,305-23*progress,now,true);
      } else {
        boardingView = null;
        carriage(v.ctx, tr, now, ratio);
      }
      status = tr.at.name + ' · ' + tn(target - tr.stopIndex, '{n} stop left', '{n} stops left') + ' · ' + Math.round(ratio * 100) + '%';
      action.textContent = tr.doors && tr.stopIndex > index ? t('Get off here') : t('Get off at next stop');
    } else if (options.length) {
      const st = options[+choose.value].st;
      const first = nextArrivals(svc, index, now, 1)[0];
      const count = ctx.passengers.waitingByService(st.id).find((q) => q.svcId === svc.dirKey)?.count ?? 0;
      cutaway(v.ctx, st, svc, now, count, first, NaN, availableRoom(ctx,svc,st,first));
      status = station.name;
      if (phase === 'wait') {
        // Follow the cardholder from the turnstiles down to the platform.
        const f = Math.min(1, (now - walkStart) / Math.max(1, ready - walkStart));
        const x = f < 0.75 ? 250 + f * 660 : 745 - (f - 0.75) * 988;
        const y = f < 0.75 ? 138 + Math.max(0, x - 507) * 6 / 11 : 268 + (f-.75)*148;
        cardholder(v.ctx,x,y,now,f<1);
        status = ready > now ? t('Walking to platform · {eta}', { eta: formatEta(ready - now) })
          : !first ? t('No departures') : t('Arrives in {eta}', { eta: formatEta(first.arriveIn) });
        const tr = first && ctx.trains().find((x) => x.id === first.tripId);
        if (ready <= now && tr?.stopIndex === index && tr.doors > 0) {
          const room = ctx.passengers.capacityOf(svc) - ctx.passengers.loadOf(tr.id) + ctx.passengers.alightingAt(tr.id, st.id);
          if (room <= count) status = t('Full train · waiting for the next one');
          else {
            phase = 'ride';
            trip = tr.id;
            boarded = now;
            boardingView = { st, count, first, room, duration: Math.max(.1,Math.min(1.6,first.departIn-1)) };
          }
        }
      }
    } else status = t('No departures');
    const text = formatClock(now) + ' · ' + status;
    if (board.textContent !== text) board.textContent = text;
    v.says(status);
  });
}

// A longitudinal section with schematic, explicitly simulated depths.
// Positions along each span come from the running services, not wall time.
export function underground(line, ctx) {
  const v = view(t('Underground view') + ' · ' + line.code, t('Illustrative tunnel and depths · train positions from the simulation'));
  const ids = line.stationIds;
  const select = el('select', 'rv-select');
  select.setAttribute('aria-label', t('Station'));
  const depth = ids.map((id, i) => {
    const st = ctx.network.stations.get(id);
    select.add(new Option(st.name, String(i)));
    return 14 + 5 * (st.lines.length > 1 ? 1 : 0) + Math.round(8 * (1 + Math.sin(i * 0.91)));
  });
  const controls = el('div', 'rv-profile');
  const prev = button('', '←', () => { select.selectedIndex--; });
  const next = button('', '→', () => { select.selectedIndex++; });
  prev.setAttribute('aria-label', t('Previous station'));
  next.setAttribute('aria-label', t('Next station'));
  controls.append(prev, select, next);
  v.canvas.before(controls);
  const board = el('div', 'rv-board');
  v.dialog.append(board);
  const c = v.ctx;
  let last = -1;
  v.start(() => {
    const index = select.selectedIndex;
    if (last !== index) {
      last = index;
      prev.disabled = !index;
      next.disabled = index === ids.length - 1;
    }
    const x = (i) => 400 + (i - index) * 255;
    const y = (i) => 95 + depth[i] * 4;
    rect(c, '#94cbdc', 0, 0, 800, 72);
    for (let i = 0; i < 32; i++) {
      const height = 18 + ((i * 17 + index * 19) % 45);
      rect(c, '#536d83', i * 25, 72 - height, 23, height);
      for (let j = 0; j < 3; j++) rect(c, '#d7e3e4', i * 25 + 3 + j * 6, 79 - height, 4, 6);
    }
    rect(c, '#443e3d', 0, 72, 800, 248);
    for (let i = 0; i < 5; i++) rect(c, i % 2 ? '#36353b' : '#302e34', 0, 92 + 50 * i, 800, 50);
    const lo = Math.max(0, index - 2), hi = Math.min(ids.length - 1, index + 2);
    for (let i = lo; i <= hi; i++) {
      rect(c, '#89959f', x(i) - 10, 68, 20, y(i) - 68);
      for (let j = 80; j < y(i); j += 8) rect(c, '#516070', x(i) - 6, j, 12, 4);
      if (i < hi) {
        for (const [width, color] of [[42, '#67717b'], [35, '#091727'], [3, line.color]]) {
          c.beginPath(); c.moveTo(x(i), y(i)); c.lineTo(x(i + 1), y(i + 1));
          c.strokeStyle = color; c.lineWidth = width; c.stroke();
        }
      }
      rect(c, i === index ? '#fbc469' : '#b8c7ce', x(i) - 74, y(i) - 29, 148, 58);
      rect(c, '#101d2b', x(i) - 72, y(i) - 23, 144, 46);
      rect(c, line.color, x(i) - 70, y(i) - 2, 140, 4);
      c.save();
      c.textAlign = 'center';
      rect(c, '#0d2133', x(i) - 115, 8, 230, 39);
      c.fillStyle = '#fff'; c.font = 'bold 22px system-ui';
      c.fillText(select.options[i].text, x(i), 35, 218);
      label(c, '−' + depth[i] + ' m', x(i), y(i) + 56, 21);
      c.restore();
    }
    const trains = ctx.trains().filter((tr) => tr.line === line);
    for (const tr of trains) {
      const a = ids.indexOf(tr.at.id), b = tr.next ? ids.indexOf(tr.next.id) : a;
      if (a < 0 || b < 0 || Math.max(a, b) < lo || Math.min(a, b) > hi) continue;
      const f = tr.fraction ?? 0;
      const px = x(a) + (x(b) - x(a)) * f;
      const py = y(a) + (y(b) - y(a)) * f + (tr.dir ? -10 : 10);
      for (let j = -1; j <= 1; j++) rect(c, '#eef7fb', px + j * 15 - 7, py - 5, 13, 10);
      rect(c, '#ff674c', px + (tr.dir ? 18 : -22), py - 5, 4, 10);
    }
    board.textContent = formatClock(ctx.now()) + ' · ' + t('{n} trains', { n: trains.length }) + ' · ' + t('Simulated depth {n} m', { n: depth[index] });
    v.says(t('Simulated depth {n} m', { n: depth[index] }), select.options[index].text);
  });
}
