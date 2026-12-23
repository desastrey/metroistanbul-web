export function expose(hub, parts) {
Object.defineProperties(hub, Object.getOwnPropertyDescriptors(parts));
}
