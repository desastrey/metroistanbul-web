// Small architectural models in local meters. Project their height onto the
// map plane before the stage's 52° rotation, just like the nearby buildings.
const ns = 'http://www.w3.org/2000/svg';
const names = ['Galata Kulesi', 'Kız Kulesi', 'Ayasofya'];
const stone = [206,177,142], ivory = [240,220,185], lead = [95,119,131];
const brick = [200,121,91], slate = [65,78,89], gold = [248,188,82];

export function landmarkModel(name) {
  if (!names.includes(name)) return null;
  const group = document.createElementNS(ns, 'g');
  group.setAttribute('class', 'lm-model');
  group.setAttribute('aria-label', name);
  group.dataset.depth = [10,20,30][names.indexOf(name)];
  const lift = Math.tan(52*Math.PI/180);
  const project = ([x,y,h]) => x.toFixed(2) + ',' + (y-h*lift).toFixed(2);
  function paint(points, color, light = 1, cls = '') {
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('d', 'M' + points.map(project).join('L') + 'Z');
    p.setAttribute('fill', 'rgb(' + color.map(v => Math.min(255,Math.round(v*light))).join(',') + ')');
    if (cls) p.setAttribute('class', cls);
    group.append(p);
  }
  function block(x,y,z,w,d,h,color,roof = lead) {
    const a = [x-w/2,y+d/2,z], b = [x+w/2,y+d/2,z];
    paint([a,b,[b[0],b[1],z+h],[a[0],a[1],z+h]],color,.83);
    paint([[a[0],a[1],z+h],[b[0],b[1],z+h],[b[0],y-d/2,z+h],[a[0],y-d/2,z+h]],roof);
  }
  // Revolve a radius/height profile. Far facets first, with light from the left.
  function turn(x,y,profile,n = 16) {
    const vertex = (i,r,z) => [x+r*Math.cos(i*2*Math.PI/n),y+r*Math.sin(i*2*Math.PI/n),z];
    for (let j=1;j<profile.length;j++) {
      const [r,z] = profile[j-1], [s,h,color] = profile[j];
      for (let i=-n/2;i<n/2;i++) {
        if (i<0 && s>=r) continue;
        const light = .85-.22*Math.cos((i+.5)*2*Math.PI/n)+.12*(r>s);
        paint([vertex(i,r,z),vertex(i+1,r,z),vertex(i+1,s,h),vertex(i,s,h)],color,light);
      }
    }
  }
  function windows(x,y,z,r,count,h) {
    const marks = [];
    for (let i=0;i<count;i++) {
      const angle = Math.PI*(i+.5)/count;
      const a = x+r*Math.cos(angle), b = y+r*Math.sin(angle);
      const w = Math.sin(angle)*r/count*.68;
      marks.push([[a-w,b,z],[a+w,b,z],[a+w,b,z+h*.74],[a,b,z+h],[a-w,b,z+h*.74]]);
    }
    const path = document.createElementNS(ns,'path');
    path.setAttribute('class','lm-windows');
    path.setAttribute('d',marks.map(m => 'M'+m.map(project).join('L')+'Z').join(''));
    group.append(path);
  }
  function spire(x,y,z) {
    turn(x,y,[[1.2,z],[1.2,z+3,gold],[0,z+7,gold]],8);
  }
  if (name === names[0]) {
    turn(0,0,[[10,0],[9,4,slate],[8.5,35,stone],[10,37,ivory],[10,39,slate],[8.5,40,ivory],[8.5,45,stone],[10,46,lead],[.6,64,slate]]);
    for (const z of [7,17,27,40]) windows(0,0,z,8.6,z===40?10:5,4);
    spire(0,0,62);
  } else if (name === names[1]) {
    turn(0,0,[[20,0],[19,1.8,stone],[0,1.8,ivory]]);
    block(-4,0,2,23,14,7,ivory,brick);
    block(5,0,2,11,11,14,stone,ivory);
    block(5,0,16,13,13,1,slate);
    block(5,0,17,9,9,5,ivory);
    windows(5,4.6,18,4,4,3);
    turn(5,0,[[6,22],[5,23,lead],[3,25,lead],[2,29,slate],[0,31,lead]]);
    block(5,0,30,.42,.42,9,ivory);
    paint([[5,0,39],[13,0,38],[13,0,35],[5,0,36]], [218,51,50]);
  } else {
    function minaret(x,y) {
      turn(x,y,[[3.6,0],[3.6,8,stone],[2.2,11,ivory],[1.8,41,ivory],[3.4,43,stone],[3.4,45,ivory],[1.6,45,lead],[1.6,51,stone],[2.1,51,lead],[0,63,slate]],10);
    }
    function dome(x,y,z,r) {
      turn(x,y,[[r,z],[r,z+4,ivory],[r*1.04,z+5,lead],[r*.94,z+5+r*.24,lead],
        [r*.72,z+5+r*.52,lead],[r*.4,z+5+r*.68,lead],[0,z+5+r*.75,lead]]);
      windows(x,y,z,r,10,3.3);
    }
    for (const x of [-36,36]) minaret(x,-26);
    block(0,0,0,66,49,18,brick);
    block(0,0,18,38,35,16,stone);
    for (const x of [-22,22]) dome(x,0,18,12);
    dome(0,0,34,17);
    spire(0,0,51);
    for (const x of [-15,15]) block(x,18,0,7,9,33,ivory);
    for (const x of [-24,0,24]) dome(x,22,13,8);
    for (const x of [-36,36]) minaret(x,26);
  }
  return group;
}
