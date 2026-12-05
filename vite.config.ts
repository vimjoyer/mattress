import { defineConfig, type Plugin } from "vite";
import solid from "vite-plugin-solid";

const twemojiPath = "/node_modules/@twemoji/svg/";
const twemojiFile = /^[0-9a-f]+(-[0-9a-f]+)*\.svg$/;

const twemoji = (): Plugin => {
  let root = "";
  return {
    name: "twemoji",
    configResolved(config) {
      root = config.root;
    },
    configureServer(server) {
      server.middlewares.use((request, _response, next) => {
        const file = /^\/twemoji\/([^/?]+)/.exec(request.originalUrl ?? "")?.[1];
        if (file && twemojiFile.test(file)) Object.assign(request, { url: `${twemojiPath}${file}` });
        next();
      });
    },
    async writeBundle(options) {
      const target = `${options.dir}/twemoji`;
      const files = (await this.fs.readdir(`${root}${twemojiPath}`)).filter((file) => twemojiFile.test(file));
      await this.fs.mkdir(target, { recursive: true });
      await Promise.all(files.map((file) => this.fs.copyFile(`${root}${twemojiPath}${file}`, `${target}/${file}`)));
    },
  };
};

export default defineConfig({
  plugins: [solid(), twemoji()],
  build: { target: "es2024" },
  worker: { format: "es" },
});
