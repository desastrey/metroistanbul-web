// A route from or to any point on the map.

import { t as tr } from '../ui/i18n.js';
import { hideTooltip, svg, wrap } from './page.js';
import { expose } from '../share.js';

export function createPoints(hub) {
  // What the other parts use of this one.
  Object.assign(hub, {
    openMenuAt,
  });
  expose(hub, {
    get pointsHere() { return pointsHere; },
  });
  const {
    drawMode, openRoute, placeToSave, pointAt, saved, showOverview, showToast,
  } = hub;

  // ---- A route from or to any point ----
  // Right-click (or press and hold on a touch screen) opens a menu there: a route from or to
  // the point, or the station under it. Points only on the real map: on the schematic one a
  // place between stations is nowhere in particular.
  const mapMenu = document.getElementById('map-menu');
  const menuBox = mapMenu.querySelector('.map-menu-box');
  let menuEnd = null; // the station id or point the open menu is for
  const pointsHere = () => !svg.classList.contains('schematic') && !svg.classList.contains('morphing') && !drawMode?.active();
  function openMapMenu(clientX, clientY, target) {
    const station = target?.closest?.('.station')?.dataset.id;
    if (drawMode?.active() || (!station && !pointsHere())) return false;
    return showMapMenu(clientX, clientY, station ?? pointAt(clientX, clientY));
  }
  // The menu for a place found by name (search), where it is on the map now.
  function openMenuAt(point) {
    const box = wrap.getBoundingClientRect(); // (what viewport.toScreen counts from: not the <svg>, Safari)
    const s = hub.viewport.toScreen(point.x, point.y);
    showMapMenu(box.left + s.x, box.top + s.y, point);
  }
  function showMapMenu(clientX, clientY, end) {
    menuEnd = end;
    if (!menuEnd) return false;
    hideTooltip();
    mapMenu.style.left = `${clientX}px`;
    mapMenu.style.top = `${clientY}px`;
    mapMenu.classList.remove('flip-x', 'flip-y');
    mapMenu.hidden = false;
    const r = menuBox.getBoundingClientRect();
    mapMenu.classList.toggle('flip-x', r.right > window.innerWidth - 8);
    mapMenu.classList.toggle('flip-y', r.bottom > window.innerHeight - 8);
    menuBox.querySelector('button').focus({ preventScroll: true });
    return true;
  }
  function closeMapMenu() {
    if (mapMenu.hidden) return;
    mapMenu.hidden = true;
    menuEnd = null;
  }
  menuBox.addEventListener('click', (e) => {
    const mine = e.target.closest('button[data-save]')?.dataset.save;
    if (mine && menuEnd) {
      // Home or work: kept in this browser (data/saved.js).
      saved.set(mine, placeToSave(menuEnd));
      closeMapMenu();
      showToast(mine === 'home' ? tr('Home saved, in this browser only') : tr('Work saved, in this browser only'));
      return;
    }
    const b = e.target.closest('button[data-end]');
    if (!b || !menuEnd) return;
    const end = menuEnd;
    closeMapMenu();
    if (hub.panel.view().kind === 'route') hub.panel.setRouteEnd(b.dataset.end, end);
    else openRoute({ [b.dataset.end]: end });
  });
  menuBox.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const items = [...menuBox.querySelectorAll('button')];
    const i = items.indexOf(document.activeElement);
    items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus();
  });
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Escape' || mapMenu.hidden) return;
      e.stopPropagation(); // (only the menu closes)
      closeMapMenu();
    },
    true,
  );
  // Press and hold: a touch that stays put for LONG_PRESS ms. Its release is not a click.
  const LONG_PRESS = 550;
  let press = null; // { id, x, y, timer }
  let pressedAt = 0;
  let swallowClick = false;
  const endPress = () => {
    clearTimeout(press?.timer);
    press = null;
  };
  window.addEventListener(
    'pointerdown',
    (e) => {
      swallowClick = false;
      if (!mapMenu.contains(e.target)) closeMapMenu();
    },
    true,
  );
  svg.addEventListener('pointerdown', (e) => {
    endPress(); // (a second finger: a pinch)
    if (e.pointerType === 'mouse' || !e.isPrimary) return;
    const { clientX, clientY, target } = e;
    press = {
      id: e.pointerId,
      x: clientX,
      y: clientY,
      timer: setTimeout(() => {
        press = null;
        if (!openMapMenu(clientX, clientY, target)) return;
        pressedAt = Date.now();
        swallowClick = true;
        navigator.vibrate?.(10);
      }, LONG_PRESS),
    };
  });
  window.addEventListener('pointermove', (e) => {
    if (press && e.pointerId === press.id && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 10) endPress();
  });
  window.addEventListener('pointerup', endPress);
  window.addEventListener('pointercancel', endPress);
  window.addEventListener(
    'click',
    (e) => {
      if (!swallowClick) return;
      swallowClick = false;
      e.stopPropagation();
      e.preventDefault();
    },
    true,
  );
  svg.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    // (Android opens a context menu on a long press too: the press has opened ours.)
    if (Date.now() - pressedAt < 1000) return;
    openMapMenu(e.clientX, e.clientY, e.target);
  });
  svg.addEventListener('wheel', closeMapMenu, { passive: true });
  window.addEventListener('resize', closeMapMenu);
  window.addEventListener('keydown', (e) => {
    // (Esc inside a text box only closes its suggestions.)
    if (e.key === 'Escape' && hub.panel.view().kind !== 'overview' && !(e.target instanceof HTMLInputElement)) showOverview();
  });
}
