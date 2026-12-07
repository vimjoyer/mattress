export function trackKeyboard() {
  const viewport = visualViewport;
  if (!viewport) return () => {};
  const root = document.documentElement;
  const portrait = matchMedia("(orientation: portrait)");
  const update = () => {
    const height = innerHeight - viewport.height;
    const open = height > 120 && Math.abs(viewport.scale - 1) < 0.01;
    root.classList.toggle("keyboard-open", open);
    root.style.setProperty("--viewport-top", `${viewport.offsetTop}px`);
    root.style.setProperty("--viewport-height", `${viewport.height}px`);
    root.style.setProperty("--keyboard-inset", `${innerHeight - viewport.height - viewport.offsetTop}px`);
    if (open) root.style.setProperty("--keyboard-height", `${height}px`);
  };
  const forget = () => root.style.removeProperty("--keyboard-height");
  viewport.addEventListener("resize", update);
  viewport.addEventListener("scroll", update);
  portrait.addEventListener("change", forget);
  update();
  return () => {
    viewport.removeEventListener("resize", update);
    viewport.removeEventListener("scroll", update);
    portrait.removeEventListener("change", forget);
    root.classList.remove("keyboard-open");
  };
}
