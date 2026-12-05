type Node = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  ox: number;
  oy: number;
  r: number;
  hub: boolean;
  flash: number;
  flashColor: string;
};

type Pulse = {
  from: Node;
  to: Node;
  t: number;
  speed: number;
  color: string;
  hops: number;
};

const names = ["yellow", "orange", "aqua", "green", "purple", "blue", "red"] as const;

export type ColorName = (typeof names)[number];

const ambient: ColorName[] = ["yellow", "orange", "aqua", "purple", "blue"];

const readPalette = () => {
  const style = getComputedStyle(document.documentElement);
  return Object.fromEntries(
    names.map((name) => [name, style.getPropertyValue(`--${name}`).trim()]),
  ) as Record<ColorName, string>;
};
const linkDistance = 165;
const cell = 105;
const pullRadius = 220;
const pulseSpeed = 0.22;
const maxPulses = 80;

const pick = <T>(items: readonly T[]) => items[Math.floor(Math.random() * items.length)]!;

const position = (node: Node) => ({ x: node.x + node.ox, y: node.y + node.oy });

const glow = (color: string) => {
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d")!;
  const gradient = context.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  gradient.addColorStop(0, "#ffffff");
  gradient.addColorStop(0.12, color);
  gradient.addColorStop(0.4, `${color}55`);
  gradient.addColorStop(1, `${color}00`);
  context.fillStyle = gradient;
  context.fillRect(0, 0, size, size);
  return canvas;
};

export function createBackdrop(canvas: HTMLCanvasElement) {
  const context = canvas.getContext("2d")!;
  const colors = readPalette();
  const glows = new Map(Object.values(colors).map((color) => [color, glow(color)]));
  const ambientColors = ambient.map((name) => colors[name]);
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const pointer = { x: -1e4, y: -1e4 };
  let width = 0;
  let height = 0;
  let nodes: Node[] = [];
  let pulses: Pulse[] = [];
  let frame = 0;
  let last = performance.now();
  let spawnIn = 0;

  const neighbors = (node: Node, exclude?: Node) => {
    const { x, y } = position(node);
    return nodes.filter((other) => {
      if (other === node || other === exclude) return false;
      const point = position(other);
      return (point.x - x) ** 2 + (point.y - y) ** 2 < linkDistance ** 2;
    });
  };

  const send = (from: Node, color: string, hops: number, exclude?: Node) => {
    const options = neighbors(from, exclude);
    if (!options.length || pulses.length >= maxPulses) return;
    const to = pick(options);
    const a = position(from);
    const b = position(to);
    const distance = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    pulses.push({ from, to, t: 0, speed: pulseSpeed / distance, color, hops });
  };

  const origin = () => {
    const hubs = nodes.filter((node) => node.hub);
    return hubs.length && Math.random() < 0.6 ? pick(hubs) : pick(nodes);
  };

  const resize = () => {
    if (canvas.clientWidth === width && canvas.clientHeight === height) return;
    const ratio = Math.min(devicePixelRatio, 2);
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    const columns = Math.ceil(width / cell) + 1;
    const rows = Math.ceil(height / cell) + 1;
    nodes = Array.from({ length: columns * rows }, (_, index) => {
      const hub = Math.random() < 0.08;
      return {
        x: ((index % columns) + 0.1 + Math.random() * 0.8) * cell - cell / 2,
        y: (Math.floor(index / columns) + 0.1 + Math.random() * 0.8) * cell - cell / 2,
        vx: (Math.random() - 0.5) * 0.012,
        vy: (Math.random() - 0.5) * 0.012,
        ox: 0,
        oy: 0,
        r: hub ? 2.4 : 0.9 + Math.random() * 1.1,
        hub,
        flash: 0,
        flashColor: colors.yellow,
      };
    });
    pulses = [];
    if (still) draw();
  };

  const step = (dt: number) => {
    for (const node of nodes) {
      node.x += node.vx * dt;
      node.y += node.vy * dt;
      if (node.x < -20) node.x = width + 20;
      if (node.x > width + 20) node.x = -20;
      if (node.y < -20) node.y = height + 20;
      if (node.y > height + 20) node.y = -20;
      const dx = pointer.x - node.x;
      const dy = pointer.y - node.y;
      const distance = Math.hypot(dx, dy);
      const pull = distance < pullRadius ? (1 - distance / pullRadius) ** 2 * 0.18 : 0;
      const ease = 1 - Math.exp(-dt / 180);
      node.ox += (dx * pull - node.ox) * ease;
      node.oy += (dy * pull - node.oy) * ease;
      node.flash = Math.max(0, node.flash - dt / 700);
    }

    spawnIn -= dt;
    if (spawnIn <= 0) {
      send(origin(), pick(ambientColors), 2 + Math.floor(Math.random() * 4));
      spawnIn = 180 + Math.random() * 360;
    }

    const arrived: Pulse[] = [];
    for (const pulse of pulses) {
      pulse.t += pulse.speed * dt;
      if (pulse.t >= 1) arrived.push(pulse);
    }
    pulses = pulses.filter((pulse) => pulse.t < 1);
    for (const pulse of arrived) {
      pulse.to.flash = 1;
      pulse.to.flashColor = pulse.color;
      if (pulse.hops > 0) send(pulse.to, pulse.color, pulse.hops - 1, pulse.from);
    }
  };

  const draw = () => {
    context.clearRect(0, 0, width, height);
    const points = nodes.map(position);

    context.lineWidth = 1;
    for (let i = 0; i < points.length; i++) {
      const a = points[i]!;
      for (let j = i + 1; j < points.length; j++) {
        const b = points[j]!;
        const distanceSquared = (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
        if (distanceSquared > linkDistance ** 2) continue;
        const near = Math.hypot((a.x + b.x) / 2 - pointer.x, (a.y + b.y) / 2 - pointer.y);
        const boost = near < pullRadius ? (1 - near / pullRadius) * 0.18 : 0;
        const alpha = (1 - Math.sqrt(distanceSquared) / linkDistance) * (0.13 + boost);
        context.strokeStyle = `rgba(213, 196, 161, ${alpha})`;
        context.beginPath();
        context.moveTo(a.x, a.y);
        context.lineTo(b.x, b.y);
        context.stroke();
      }
    }

    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i]!;
      const { x, y } = points[i]!;
      context.fillStyle = node.hub ? "rgba(251, 241, 199, 0.75)" : "rgba(213, 196, 161, 0.4)";
      context.beginPath();
      context.arc(x, y, node.r, 0, Math.PI * 2);
      context.fill();
    }

    context.globalCompositeOperation = "lighter";
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i]!;
      const { x, y } = points[i]!;
      const size = node.hub ? 26 : 0;
      const flashSize = 34 * node.flash;
      if (node.hub) {
        context.globalAlpha = 0.25;
        context.drawImage(glows.get(colors.yellow)!, x - size / 2, y - size / 2, size, size);
      }
      if (node.flash > 0) {
        context.globalAlpha = node.flash;
        context.drawImage(glows.get(node.flashColor)!, x - flashSize / 2, y - flashSize / 2, flashSize, flashSize);
      }
    }

    for (const pulse of pulses) {
      const a = position(pulse.from);
      const b = position(pulse.to);
      const tail = Math.max(0, pulse.t - 0.45);
      const head = { x: a.x + (b.x - a.x) * pulse.t, y: a.y + (b.y - a.y) * pulse.t };
      const start = { x: a.x + (b.x - a.x) * tail, y: a.y + (b.y - a.y) * tail };
      const trail = context.createLinearGradient(start.x, start.y, head.x, head.y);
      trail.addColorStop(0, `${pulse.color}00`);
      trail.addColorStop(1, `${pulse.color}cc`);
      context.globalAlpha = 1;
      context.strokeStyle = trail;
      context.lineWidth = 2;
      context.beginPath();
      context.moveTo(start.x, start.y);
      context.lineTo(head.x, head.y);
      context.stroke();
      context.drawImage(glows.get(pulse.color)!, head.x - 16, head.y - 16, 32, 32);
    }
    context.globalAlpha = 1;
    context.globalCompositeOperation = "source-over";
  };

  const tick = (now: number) => {
    step(Math.min(now - last, 50));
    last = now;
    draw();
    frame = requestAnimationFrame(tick);
  };

  const onPointerMove = (event: PointerEvent) => {
    const rect = canvas.getBoundingClientRect();
    pointer.x = event.clientX - rect.left;
    pointer.y = event.clientY - rect.top;
  };

  const onPointerLeave = () => {
    pointer.x = -1e4;
    pointer.y = -1e4;
  };

  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  resize();
  if (!still) {
    addEventListener("pointermove", onPointerMove);
    document.documentElement.addEventListener("pointerleave", onPointerLeave);
    frame = requestAnimationFrame((now) => {
      last = now;
      tick(now);
    });
  }

  return {
    ping: () => {
      if (!still && nodes.length) send(origin(), pick(ambientColors), 3);
    },
    burst: (name: ColorName, count: number) => {
      if (still) return;
      for (let i = 0; i < count; i++) send(origin(), colors[name], 4);
    },
    dispose: () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      removeEventListener("pointermove", onPointerMove);
      document.documentElement.removeEventListener("pointerleave", onPointerLeave);
    },
  };
}
