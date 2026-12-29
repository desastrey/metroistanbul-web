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
