export const STORE = 'metroistanbul.lang';
export const LANGS = ['tr', 'en'];
export function langFor(languages) {
const asked = (languages ?? []).filter(Boolean).map((l) => l.toLowerCase().split('-')[0]);
return asked.find((l) => LANGS.includes(l)) ?? (asked.length ? 'en' : 'tr');
}
export const lang = (() => {
try {
const saved = localStorage.getItem(STORE);
if (LANGS.includes(saved)) return saved;
} catch {
}
return langFor(navigator.languages?.length ? navigator.languages : [navigator.language]);
})();
export const STORE_TEXT = 'metroistanbul.text';
export const STORE_TIPS = 'metroistanbul.tips';
export const firstVisit = (() => {
try {
if (location.hash) return false;
const tips = localStorage.getItem(STORE_TIPS);
return tips ? tips === 'open' : !Object.keys(localStorage).some((k) => k.startsWith('metroistanbul.'));
} catch {
return false;
}
})();
export const TEXT_SIZES = ['normal', 'large', 'largest'];
export const MAP_TEXT = { normal: 1, large: 1.17, largest: 1.35 };
export const mapText = () => MAP_TEXT[document.documentElement.dataset.text] ?? 1;
export function sizeText(size) {
if (size === undefined) {
try {
size = JSON.parse(localStorage.getItem(STORE_TEXT));
} catch {}
}
if (!TEXT_SIZES.includes(size)) size = 'normal';
if (size === 'normal') delete document.documentElement.dataset.text;
else document.documentElement.dataset.text = size;
return size;
}
export const PAGE_TR = {
Map: 'Harita',
Favorites: 'Favoriler',
'Go to the map': 'Haritaya geç',
'Go to the details': 'Ayrıntılara geç',
'Find a station or a place': 'İstasyon ya da yer',
Search: 'Ara',
Menu: 'Menü',
Lines: 'Hatlar',
'Show or hide lines': 'Hatları göster ya da gizle',
'Hide all': 'Tümünü gizle',
'Under construction': 'Yapım aşamasında',
'Lines under construction': 'Yapım aşamasındaki hatlar',
'Map view options': 'Harita görünümü seçenekleri',
View: 'Görünüm',
'Map view': 'Harita görünümü',
'Plan a route (R)': 'Rota planla (R)',
Route: 'Rota',
'Find a meeting point (M)': 'Buluşma noktası bul (M)',
Meet: 'Buluşma',
'Draw your own line (D)': 'Kendi hattını çiz (D)',
Draw: 'Hat çiz',
'The network year by year (Y)': 'Yıl yıl ağ (Y)',
History: 'Tarih',
More: 'Daha fazla',
Commands: 'Komutlar',
'Copy a link to this view': 'Bu görünümün bağlantısını kopyala',
'Copy link': 'Bağlantıyı kopyala',
'Keyboard shortcuts (?)': 'Klavye kısayolları (?)',
'Keyboard shortcuts': 'Klavye kısayolları',
Help: 'Yardım',
'Istanbul rail network map': 'İstanbul raylı sistem haritası',
'Stop following': 'Takibi bırak',
'What if': 'Ya olsaydı',
'Back to today': 'Bugüne dön',
'The network year by year': 'Yıl yıl ağ',
Occupancy: 'Doluluk',
empty: 'boş',
full: 'dolu',
'Hours lost a day if closed (thousands)': 'Kapanırsa günde kaybedilen saat (bin)',
'Hide the critical stretches': 'Kritik kesimleri gizle',
'Hide the access map': 'Erişim haritasını gizle',
'Bosphorus crossings': 'Boğaz geçişleri',
'Hide the crossings': 'Geçişleri gizle',
'To Europe': 'Avrupa’ya',
'To Asia': 'Asya’ya',
'Simulation controls': 'Simülasyon kontrolleri',
'Full screen': 'Tam ekran',
'Map tools': 'Harita araçları',
'Stations near me (L)': 'Yakınımdaki istasyonlar (L)',
'Stations near me': 'Yakınımdaki istasyonlar',
'Zoom in (+)': 'Yakınlaş (+)',
'Zoom in': 'Yakınlaş',
'Zoom out (−)': 'Uzaklaş (−)',
'Zoom out': 'Uzaklaş',
'Fit network (0)': 'Tüm ağı sığdır (0)',
'Fit network': 'Tüm ağı sığdır',
'Schematic map (S)': 'Şematik harita (S)',
'Schematic map': 'Şematik harita',
'3D view (3)': '3B görünüm (3)',
'3D view': '3B görünüm',
'Cinematic tour (T)': 'Sinematik tur (T)',
'Cinematic tour': 'Sinematik tur',
'Live camera': 'Sinematik kamera',
'Record the day as a video (V)': 'Günü video olarak kaydet (V)',
'Record the day as a video': 'Günü video olarak kaydet',
'Take a picture of the map': 'Haritanın fotoğrafını çek',
'Main menu': 'Ana menü',
'Near me': 'Yakınımda',
Overview: 'Genel bakış',
Details: 'Ayrıntılar',
'Not an official app': 'Resmî uygulama değildir',
'Close': 'Kapat',
Space: 'Boşluk',
'Play / pause': 'Oynat / duraklat',
'Zoom in / out': 'Yakınlaş / uzaklaş',
'Fit the whole network': 'Tüm ağı ekrana sığdır',
'Commands, lines and stations': 'Komutlar, hatlar ve istasyonlar',
'Plan a route': 'Rota planla',
'Find a meeting point': 'Buluşma noktası bul',
'Draw your own line': 'Kendi hattını çiz',
'Schematic map / geographic map': 'Şematik harita / coğrafi harita',
'Replay the network’s history': 'Ağın tarihçesini yeniden oynat',
'Back to the overview / close menus': 'Genel bakışa dön / menüleri kapat',
'Show this help': 'Bu yardımı göster',
'Shortcuts with a single key': 'Tek tuşluk kısayollar',
'Turn them off if they start things by accident, as with voice control.': 'Sesle kontroldeki gibi, istemeden bir şey başlatıyorlarsa kapatın.',
'The map with the keyboard': 'Klavyeyle harita',
'To the map, which the ring then shows': 'Haritaya geçer; halka nerede olduğunuzu gösterir',
'To the next station that way': 'O yöndeki sonraki istasyona gider',
'To the next station along the line': 'Hat boyunca sonraki istasyona gider',
'Show the station’s details': 'İstasyonun ayrıntılarını gösterir',
'A route from or to that point': 'O noktadan ya da noktaya rota',
'Anywhere on the map, not only to stations': 'Yalnız istasyonlara değil, haritanın her yerine gider',
'Mouse and touch': 'Fare ve dokunmatik',
'Scroll / pinch': 'Tekerlek / iki parmak',
Zoom: 'Yakınlaştır',
Drag: 'Sürükle',
Pan: 'Haritayı kaydır',
'Double-click': 'Çift tıklama',
'Zoom in (Shift: out)': 'Yakınlaş (Shift: uzaklaş)',
'Click a station, train or line': 'Bir istasyona, araca ya da hatta tıklayın',
'Show its details; a line is highlighted': 'Ayrıntılarını gösterir; hat vurgulanır',
'Right-click / press and hold': 'Sağ tık / basılı tut',
About: 'Hakkında',
'Stations nearby': 'Yakındaki istasyonlar',
'Measure distance': 'Mesafe ölç',
'Copy coordinates': 'Koordinatları kopyala',
'Share location': 'Konumu paylaş',
'Cinematic follow': 'Sinematik takip',
'Route from here': 'Buradan rota',
'Route to here': 'Buraya rota',
'My home is here': 'Evim burası',
'My work is here': 'İş yerim burası',
Share: 'Paylaş',
'Share this view': 'Bu görünümü paylaş',
};
export const TR_HTML = {
mapKeys:
'<span><kbd aria-label="Yön tuşları">← ↑ ↓ →</kbd> sonraki istasyon</span> <span><kbd>Enter</kbd> ayrıntıları</span> <span><kbd>⇧ Enter</kbd> rota</span> <span><kbd>⇧</kbd> ile ok: her yer</span>',
legendHint:
'Göstermek ya da gizlemek için bir hatta dokunun. Yapım aşamasındaki hatlar kesikli çizilir; <strong>Aç</strong> bir hattı bitmiş gibi çalıştırır, seyahat süreleri bugünle karşılaştırılır.',
attribution: '<span class="at-long">Kıyı çizgisi ve sokaklar </span>© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a><span class="at-long"> katkıcıları</span> · <span class="at-long">Arazi: </span><a href="https://registry.opendata.aws/terrain-tiles/" target="_blank" rel="noopener">Mapzen<span class="at-long"> / AWS</span></a> · <span class="at-long">Arazi örtüsü: </span><a href="https://esa-worldcover.org" target="_blank" rel="noopener">ESA<span class="at-long"> WorldCover</span></a>',
about:
'<p>MetroIstanbul bağımsız bir projedir. Resmî bir uygulama değildir; Metro İstanbul, İBB, İETT, Şehir Hatları ya da TCDD ile bir bağlantısı yoktur. Araçlar, yolcular ve kalabalık bir simülasyondur: yola çıkmadan önce saatleri ve ücretleri işletmecilerden kontrol et.</p><p>Veriler: istasyonlar, raylar, sokaklar ve kıyı © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> katkıcıları (ODbL) · binişler, İETT otobüsleri ve trafik: <a href="https://data.ibb.gov.tr/" target="_blank" rel="noopener">İBB Açık Veri Portalı</a> (İBB Açık Veri Lisansı) · tarifeler: Metro İstanbul ve Şehir Hatları · asansörler, yürüyen merdivenler ve aksamalar: Metro İstanbul · otoparklar: İSPARK · nüfus: Avrupa Komisyonu JRC, <a href="https://human-settlement.emergency.copernicus.eu/" target="_blank" rel="noopener">GHSL</a> (CC BY 4.0) · arazi örtüsü: <a href="https://esa-worldcover.org" target="_blank" rel="noopener">ESA WorldCover</a> 2021 (CC BY 4.0) · yükselti: <a href="https://registry.opendata.aws/terrain-tiles/" target="_blank" rel="noopener">Mapzen / AWS</a> · hava tahmini: <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo</a> (CC BY 4.0) · arazi ve uydu karoları: Esri</p>',
};
let translated = false;
export function translatePage(root = document) {
if (translated) return;
translated = true;
const t = (en) => PAGE_TR[en] ?? en;
document.documentElement.lang = lang === 'en' ? 'en-US' : 'tr';
if (lang === 'en') return;
for (const el of root.querySelectorAll('[data-i18n]')) el.textContent = t(el.textContent.trim());
for (const el of root.querySelectorAll('[data-i18n-attr]')) {
for (const a of el.dataset.i18nAttr.split(',')) if (el.hasAttribute(a)) el.setAttribute(a, t(el.getAttribute(a)));
}
for (const el of root.querySelectorAll('[data-i18n-html]')) if (TR_HTML[el.dataset.i18nHtml]) el.innerHTML = TR_HTML[el.dataset.i18nHtml];
}
export function foldBar() {
const bar = document.querySelector('.topbar');
bar.classList.remove('compact');
const folded =
window.innerWidth <= 700 ||
bar.scrollWidth > bar.clientWidth + 1 ||
bar.querySelector('.topbar-actions').getBoundingClientRect().right > window.innerWidth ||
bar.querySelector('.search').getBoundingClientRect().width < 220;
bar.classList.toggle('compact', folded);
return folded;
}
