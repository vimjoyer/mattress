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

const elementCall = (): Plugin => {
  let source = "";
  let target = "";
  return {
    name: "element-call",
    configResolved(config) {
      source = `${config.root}/node_modules/@element-hq/element-call-embedded/dist`;
      target = `${config.publicDir}/element-call`;
    },
    async buildStart() {
      const copy = async (from: string, to: string): Promise<void> => {
        await this.fs.mkdir(to, { recursive: true });
        const entries = await this.fs.readdir(from, { withFileTypes: true });
        await Promise.all(
          entries
            .filter((entry) => !entry.name.endsWith(".map"))
            .map((entry) =>
              entry.isDirectory()
                ? copy(`${from}/${entry.name}`, `${to}/${entry.name}`)
                : this.fs.copyFile(`${from}/${entry.name}`, `${to}/${entry.name}`),
            ),
        );
      };
      await copy(source, target);
    },
  };
};

export default defineConfig({
  plugins: [solid(), twemoji(), elementCall()],
  build: { target: "es2024" },
  worker: { format: "es" },
});
