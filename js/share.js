// The parts of a big closure (js/main.js, js/ui/sidePanel.js) share one object, `hub`. Functions
// are put on it as they are; variables go through expose(), as getters (and setters, when another
// part sets them), so that every part sees the value of the moment.
export function expose(hub, parts) {
  Object.defineProperties(hub, Object.getOwnPropertyDescriptors(parts));
}
