const digits = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz#$%*+,-.:;=?@[]^_{|}~";

const decode83 = (text: string) => [...text].reduce((value, char) => value * 83 + digits.indexOf(char), 0);

const toLinear = (value: number) => {
  const v = value / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};

const toSrgb = (value: number) => {
  const v = Math.max(0, Math.min(1, value));
  return Math.round((v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055) * 255);
};

const signPow = (value: number, exponent: number) => Math.sign(value) * Math.abs(value) ** exponent;

export function blurhashUrl(hash: string, width = 32, height = 32) {
  if (hash.length < 6) return undefined;
  const size = decode83(hash[0]!);
  const columns = (size % 9) + 1;
  const rows = Math.floor(size / 9) + 1;
  if (hash.length !== 4 + 2 * columns * rows) return undefined;
  const maximum = (decode83(hash[1]!) + 1) / 166;
  const colors = Array.from({ length: columns * rows }, (_, index) => {
    if (index === 0) {
      const value = decode83(hash.slice(2, 6));
      return [toLinear(value >> 16), toLinear((value >> 8) & 255), toLinear(value & 255)];
    }
    const value = decode83(hash.slice(4 + index * 2, 6 + index * 2));
    return [Math.floor(value / 361), Math.floor(value / 19) % 19, value % 19].map(
      (part) => signPow((part - 9) / 9, 2) * maximum,
    );
  });
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) return undefined;
  const image = context.createImageData(width, height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const pixel = [0, 0, 0];
      for (let j = 0; j < rows; j++) {
        for (let i = 0; i < columns; i++) {
          const basis = Math.cos((Math.PI * x * i) / width) * Math.cos((Math.PI * y * j) / height);
          const color = colors[i + j * columns]!;
          for (let channel = 0; channel < 3; channel++) pixel[channel]! += color[channel]! * basis;
        }
      }
      const offset = 4 * (x + y * width);
      image.data.set([toSrgb(pixel[0]!), toSrgb(pixel[1]!), toSrgb(pixel[2]!), 255], offset);
    }
  }
  context.putImageData(image, 0, 0);
  return canvas.toDataURL();
}
