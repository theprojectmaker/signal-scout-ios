// How far the bars at the bottom must move up for an iOS keyboard frame (window coordinates).
// Docked = about as wide as the window and reaching its bottom edge. Anything else that is on screen is the iPad's
// floating (or undocked) keyboard, which must not move the layout.
export function keyboardFit(k, win) {
  const visible = k.height > 0 && k.width > 0 && k.screenY < win.height;
  if (!visible) return { lift: 0, floating: false };
  const docked = k.width >= win.width * 0.9 && k.screenY + k.height >= win.height - 2;
  return docked ? { lift: Math.max(0, win.height - k.screenY), floating: false } : { lift: 0, floating: true };
}
